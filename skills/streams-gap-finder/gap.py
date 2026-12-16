#!/usr/bin/env python3
"""Search for works a collection is missing, and keep everything the search returns.

usage: gap.py RUN_FOLDER <command> ...

Search (each one saves all its results to RUN_FOLDER/seen.jsonl, then prints the first few):
  papers "words"           three paper indexes at once: Semantic Scholar, OpenAlex, arXiv
  repos "words"            GitHub repositories (uses gh)
  refs ID                  papers it cites
  cites ID                 papers that cite it
  similar ID               papers like it, from both of Semantic Scholar's pools (recent, and all years)
  chase [ID ...]           refs, cites and similar for every held paper and any IDs given; --skip-held leaves the held ones out
  add ROUTE "query"        results from any other search, on standard input, one per line: title | address | note
                           with no lines, records that the search found nothing
Then:
  status                   what was searched, what was found, empty or cut short, and which searches failed
  retry                    run only the searches that failed and haven't worked since, unless the service doesn't know the paper
  pool [--terms a,b]       fold duplicates, drop held works, write numbered batches to judge
  list                     check that every candidate was judged, and write the lists, with the judge's picks.json first
  check-urls               fetch candidate URLs on stdin (url or title | url), follow redirects, log to saves.jsonl, and hold back non-200s

ID is an arXiv number (2404.07439) or DOI:10.x/y. No keys or personal details are sent. --show N prints more than 25.
"""
import argparse, collections, datetime, glob, hashlib, http.client, json, os, re, subprocess, sys, time
import urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET

GAP = {"api.semanticscholar.org": 3.5, "api.openalex.org": 1.5, "export.arxiv.org": 3.5}  # seconds between requests
S2 = "https://api.semanticscholar.org/graph/v1/paper/"
RECS = "https://api.semanticscholar.org/recommendations/v1/papers/forpaper/"
FIELDS = "title,publicationDate,year,citationCount,externalIds"
RECENT_DAYS = 183
LINKS = ("refs", "cites", "similar recent", "similar all years")  # routes that start from a paper, not from words
MOST = {"refs": 500, "cites": 1000}  # the most one lookup returns
TRACKING = set("fbclid gclid dclid msclkid mc_cid mc_eid igshid ref_src ref_url spm _hsenc _hsmi mkt_tok vero_id twclid _bhlid".split())
quote = urllib.parse.quote
RUN = ""


class Failed(Exception):
    pass


# ---------- one work, whatever address it came with

def norm(t):
    return "".join(c for c in (t or "").lower() if c.isalnum())


def key(address):
    """One key for the pages that show the same work: an arXiv page, its PDF, its DOI and its mirrors."""
    a = (address or "").strip()
    low = a.lower()
    m = re.search(r"(?:arxiv\.org/(?:abs|pdf|html)/|alphaxiv\.org/(?:abs|pdf|overview)/|huggingface\.co/papers/|arxiv[:.])(\d{4}\.\d{4,5})", low)
    if m:
        return "arxiv:" + m[1]
    m = re.search(r"\b(10\.\d{4,9}/[^\s?#]+)", low)
    if m:
        return "doi:" + m[1].rstrip("/.")
    m = re.search(r"github\.com/([^/\s]+)/([^/?#\s]+)/?(?:tree/[^/]+/?)?(?:[?#].*)?$", low)
    if m:
        return f"github:{m[1]}/{m[2].removesuffix('.git')}"
    m = re.search(r"(?:^|//|\.)(?:x|twitter)\.com/[^/]+(?:/web)?/status/(\d+)", low)
    if m:
        return "x:" + m[1]
    m = re.search(r"(?:youtube\.com/(?:watch\?(?:.*&)?v=|shorts/)|youtu\.be/)([\w-]{11})", a)
    if m:
        return "youtube:" + m[1]
    # Any other page keeps its query, as Streams does: openreview.net/forum?id=... names the work there.
    try:
        u = urllib.parse.urlsplit(a if "://" in a else "//" + a)
    except ValueError:
        return low
    query = sorted((k, v) for k, v in urllib.parse.parse_qsl(u.query, keep_blank_values=True)
                   if not k.lower().startswith(("utm_", "mtm_", "pk_")) and k.lower() not in TRACKING
                   and not (k == "si" and "youtube.com" in u.netloc.lower()))
    return u.netloc.lower().removeprefix("www.") + u.path.rstrip("/") + ("?" + urllib.parse.urlencode(query) if query else "")


def keys(x):
    """Every key this record answers to. A short title could belong to several works, so it's used only when there is no address."""
    out = {key(a) for a in [x.get("address"), *(x.get("also") or [])] if a}
    t = norm(x.get("title"))
    if len(t) >= 15 or (t and not out):
        out.add("title:" + t)
    return out


def dated(w):
    """The work's date, or the month in its arXiv number when the search gave none or only a year."""
    d = w.get("date") or ""
    m = next((re.match(r"arxiv:(\d\d)(\d\d)\.", k) for k in sorted(w["keys"]) if k.startswith("arxiv:")), None)
    return f"20{m[1]}-{m[2]}" if m and len(d) < 7 else d


def kind(x):
    ks = {k.split(":")[0] for k in keys(x)}
    for k, name in (("arxiv", "paper"), ("doi", "paper"), ("github", "repository"), ("x", "post"), ("youtube", "video")):
        if k in ks:
            return name
    a = x.get("address") or ""
    return "paper" if not a or "semanticscholar.org/paper" in a or "openalex.org/" in a else "page"  # only a paper index gives no address


# ---------- lookups

def fetch(url, body=None, tries=6):
    cache = os.path.join(RUN, ".cache")
    os.makedirs(cache, exist_ok=True)
    sent = json.dumps(body).encode() if body is not None else None
    saved = os.path.join(cache, hashlib.sha256(url.encode() + (sent or b"")).hexdigest())
    if os.path.exists(saved):
        return open(saved, encoding="utf-8").read()
    host = urllib.parse.urlparse(url).netloc
    stamp, err = os.path.join(cache, "last-" + host), None
    for attempt in range(tries):
        last = os.path.getmtime(stamp) if os.path.exists(stamp) else 0
        time.sleep(max(0, GAP[host] - (time.time() - last)))
        try:
            head = {"User-Agent": "literature-research-script/1.0", "Content-Type": "application/json"}
            text = urllib.request.urlopen(urllib.request.Request(url, data=sent, headers=head), timeout=60).read().decode()
            (ET.fromstring if host == "export.arxiv.org" else json.loads)(text)  # an unreadable reply is a failure, and isn't kept
            open(saved, "w", encoding="utf-8").write(text)
            return text
        except urllib.error.HTTPError as e:
            err = f"HTTP {e.code}"
            if e.code in (400, 404):
                break
        except (OSError, http.client.HTTPException, ValueError, ET.ParseError) as e:
            err = f"{type(e).__name__}: {e}"
        finally:
            open(stamp, "w").close()
        if attempt < tries - 1:
            time.sleep(min(45, 4 * 2 ** attempt))
    raise Failed(f"{err}: {url[:120]}")


def pid(x):
    m = re.match(r"^(?:arxiv:)?(\d{4}\.\d{4,5})(?:v\d+)?$", x, re.I)
    return "arXiv:" + m[1] if m else x


def s2(d):
    e = d.get("externalIds") or {}
    all_ = [site + e[k] for k, site in (("ArXiv", "https://arxiv.org/abs/"), ("DOI", "https://doi.org/")) if e.get(k)]
    if not all_ and d.get("paperId"):
        all_ = ["https://www.semanticscholar.org/paper/" + d["paperId"]]
    return {"title": d.get("title") or "", "address": all_[0] if all_ else "",  # an unidentified reference has only its title
            "also": all_[1:], "date": d.get("publicationDate") or str(d.get("year") or ""), "citations": d.get("citationCount")}


def s2_search(q):
    return [s2(d) for d in json.loads(fetch(f"{S2}search?query={quote(q)}&limit=20&fields={FIELDS}", tries=3)).get("data") or []]


def openalex(q):
    u = f"https://api.openalex.org/works?search={quote(q)}&per-page=20&select=id,title,doi,publication_date,cited_by_count"
    return [{"title": d["title"] or "", "address": d["doi"] or d["id"], "date": d["publication_date"], "citations": d["cited_by_count"]}
            for d in json.loads(fetch(u))["results"]]


def arxiv(q):
    words = " AND ".join("all:" + w for w in re.findall(r"[\w-]+", q))
    ns = {"a": "http://www.w3.org/2005/Atom"}
    tree = ET.fromstring(fetch(f"https://export.arxiv.org/api/query?search_query={quote(words)}&max_results=20&sortBy=relevance"))
    return [{"title": " ".join(x.find("a:title", ns).text.split()), "date": x.find("a:published", ns).text[:10],
             "address": "https://arxiv.org/abs/" + re.sub(r"v\d+$", "", x.find("a:id", ns).text.split("/abs/")[-1]),
             "note": " ".join(x.find("a:summary", ns).text.split())} for x in tree.findall("a:entry", ns)]


def github(q):
    r = subprocess.run(["gh", "search", "repos", "--limit", "30", "--json", "fullName,description,stargazersCount,createdAt,url",
                        "--", *q.split()],  # one argument would be searched as an exact phrase
                       capture_output=True, text=True)
    if r.returncode:
        raise Failed(r.stderr.strip()[:200])
    return [{"title": d["fullName"], "address": d["url"], "date": d["createdAt"][:10], "note": d["description"] or "",
             "stars": d["stargazersCount"]} for d in json.loads(r.stdout)]


def linked(x, which):
    k = "citedPaper" if which == "references" else "citingPaper"
    rows = json.loads(fetch(f"{S2}{quote(pid(x))}/{which}?limit={MOST['refs' if which == 'references' else 'cites']}&fields={FIELDS}")).get("data") or []
    return [s2(d[k]) for d in rows if d.get(k) and d[k].get("title")]


def alike(x, pool):
    u = f"{RECS}{quote(pid(x))}?from={pool}&limit=100&fields={FIELDS}"
    return [s2(d) for d in json.loads(fetch(u)).get("recommendedPapers") or []]


def record(route, query, rows=None, error=None):
    outcome = "failed" if error else "found" if rows else "empty"
    with open(os.path.join(RUN, "seen.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"at": datetime.datetime.now().astimezone().isoformat(timespec="seconds"), "route": route, "query": query,
                            "outcome": outcome, "error": error, "results": rows or []}, ensure_ascii=False) + "\n")


def look(route, query, f, *a):
    try:
        rows = f(*a)
    except Failed as e:
        record(route, query, error=str(e))
        print(f"! {route} failed, recorded as failed: {e}")
        return []
    record(route, query, rows)
    if not rows:
        print(f"! {route} found nothing, recorded as empty")
    elif len(rows) >= MOST.get(route, 10 ** 9) * 0.9:
        print(f"! {route} {query}: stopped at the limit of {MOST[route]}, so there may be more")
    return rows


def still_failing():
    last = {(s["route"], s["query"]): s for s in searches()}
    return [(r, q, s["error"]) for (r, q), s in last.items() if s["outcome"] == "failed"]


def follow(route, x):
    """Both similar-paper pools are asked because each covers dates the other leaves out."""
    f = {"refs": (linked, x, "references"), "cites": (linked, x, "citations"),
         "similar recent": (alike, x, "recent"), "similar all years": (alike, x, "all-cs")}[route]
    return look(route, x, *f)


def show(rows, n):
    seen, shown = set(), 0
    for x in rows:
        if keys(x) & seen:
            continue
        seen |= keys(x)
        shown += 1
        if shown <= n:
            print(" | ".join(str(v) for v in (x["title"], x.get("date") or "no date", x["address"])))
    print(f"-- {min(shown, n)} shown of {shown}; all saved")


# ---------- after the search

def load(name, default=None):
    p = os.path.join(RUN, name)
    if not os.path.exists(p):
        if default is None:
            sys.exit(f"{name} is missing from {RUN}")
        return default
    return json.load(open(p, encoding="utf-8"))


def save(name, rows):
    p = os.path.join(RUN, name)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(rows, f, indent=1, ensure_ascii=False)


def searches():
    p = os.path.join(RUN, "seen.jsonl")
    return [json.loads(l) for l in open(p, encoding="utf-8")] if os.path.exists(p) else []


def fold(log):
    """Join every record of one work, through any address or title they share."""
    parent = {}

    def root(k):
        parent.setdefault(k, k)
        while parent[k] != k:
            parent[k] = parent[parent[k]]
            k = parent[k]
        return k

    for s in log:
        for x in s["results"]:
            ks = sorted(keys(x))
            for k in ks[1:]:
                parent[root(k)] = root(ks[0])
    works = {}
    for s in log:
        for place, x in enumerate(s["results"], 1):
            ks = keys(x)
            if not ks:
                continue
            w = works.setdefault(root(min(ks)), {"keys": set(), "routes": set(), "searched": False, "from": set(), "similar": 0.0, "indexed": False})
            w["keys"] |= ks
            w["routes"].add(s["route"])
            w["searched"] |= s["route"] not in LINKS
            if s["route"] in LINKS:
                w["from"].add(pid(s["query"]))
                if "similar" in s["route"]:
                    w["similar"] += 1 / (60 + place)
            indexed = s["route"] in LINKS or s["route"] in INDEXES or s["route"] == "github"
            if x.get("title") and indexed and not w["indexed"]:
                w["title"], w["indexed"] = x["title"], True  # a title typed in from a web result may be a placeholder
            for f in ("title", "address", "date", "citations", "stars"):
                if x.get(f) not in (None, ""):
                    w.setdefault(f, x[f])
            if len(x.get("note") or "") > len(w.get("note") or ""):
                w["note"] = x["note"]
    return list(works.values())


def make_pool(terms, cap):
    log = searches()
    if not log:
        sys.exit("nothing searched yet")
    if glob.glob(os.path.join(RUN, "judged", "*.json")):
        sys.exit("judged/ already has files for an earlier pool; move them away first, since the numbers will change")
    held = set().union(*(keys(x) for x in load("held.json")), set())
    works = fold(log)
    left = [dict(w, address=w.get("address", "")) for w in works if not w["keys"] & held and w.get("title")]
    today = datetime.date.today()
    since = (today - datetime.timedelta(days=RECENT_DAYS)).isoformat()
    for w in left:
        w["date"] = dated(w)
        w["recent"] = len(w["date"]) >= 7 and w["date"] >= since[:len(w["date"])]

    # What a word search returned is always judged. Links from papers can return thousands, so that part is capped,
    # with half the places kept for recent work, which has few links and would otherwise be ranked out.
    chosen = [w for w in left if w["searched"]]
    for recent in (True, False):
        rest = [w for w in left if not w["searched"] and w["recent"] == recent]
        order = lambda f: iter(sorted((w for w in rest if f(w)), key=lambda w: (-f(w), -(w.get("citations") or 0), w["title"])))
        ways = [order(lambda w: sum(bool(re.search(r"\b" + re.escape(t), w["title"].lower())) for t in terms)), order(lambda w: len(w["from"])), order(lambda w: w["similar"])]
        taken = []
        while ways and len(taken) < cap // 2:
            for way in list(ways):
                w = next((w for w in way if not w.get("taken")), None)
                if w is None:
                    ways.remove(way)
                elif len(taken) < cap // 2:
                    w["taken"] = True
                    taken.append(w)
        chosen += taken
    picked = {id(w) for w in chosen}
    cut = [w for w in left if id(w) not in picked]

    want = {}
    for w in chosen:
        i = next((k for k in sorted(w["keys"]) if k.startswith(("arxiv:", "doi:"))), None)
        if i and (len(w.get("note") or "") < 200 or not w["indexed"]):
            want[i.replace("arxiv:", "arXiv:").replace("doi:", "DOI:")] = w
    ids, missing = list(want), 0
    for n in range(0, len(ids), 100):
        try:
            got = json.loads(fetch(f"{S2}batch?fields=title,abstract", {"ids": ids[n:n + 100]}))
        except Failed as e:
            print(f"! abstracts not fetched for {len(ids[n:n + 100])} works: {e}")
            continue
        for i, d in zip(ids[n:n + 100], got):
            if (d or {}).get("abstract"):
                want[i]["note"] = d["abstract"]
            if (d or {}).get("title") and not want[i]["indexed"]:
                want[i]["title"] = d["title"]
                want[i]["keys"] |= keys(d)
    chosen = [w for w in chosen if not w["keys"] & held]  # a title just looked up can show the work is already held

    rows = []
    for w in chosen:
        missing += not w.get("note")
        rows.append({"n": len(rows) + 1, "title": w["title"], "address": w["address"], "kind": kind(w), "date": w.get("date") or "",
                     "recent": w["recent"], "about": " ".join((w.get("note") or "").split())[:700], "citations": w.get("citations"),
                     "routes": sorted(w["routes"]), "keys": sorted(w["keys"])})
    for p in glob.glob(os.path.join(RUN, "batches", "*.json")):
        os.rename(p, p + ".old")  # an earlier pool's batches must not be judged by mistake
    os.makedirs(os.path.join(RUN, "judged"), exist_ok=True)
    save("pool.json", rows)
    save("cut.json", [{"title": w["title"], "address": w["address"], "date": w.get("date"), "linked from": len(w["from"])} for w in cut])
    for b in range(0, len(rows), 50):
        save(f"batches/{b // 50 + 1:02}.json", [{k: r[k] for k in ("n", "title", "kind", "date", "about")} for r in rows[b:b + 50]])
    print(json.dumps({"different works returned": len(works), "already in the topic, dropped": len(works) - len([w for w in works if not w["keys"] & held]),
                      "to judge": len(rows), "of these recent": sum(r["recent"] for r in rows), "with no description": missing,
                      "cut by the cap, in cut.json": len(cut), "batches": -(-len(rows) // 50)}, indent=1))


def make_list():
    pool = {r["n"]: r for r in load("pool.json")}
    verdicts, problems = {}, []
    for p in sorted(glob.glob(os.path.join(RUN, "judged", "*.json"))):
        for j in json.load(open(p, encoding="utf-8")):
            if j.get("n") not in pool or j.get("verdict") not in ("yes", "unsure", "no") or j["n"] in verdicts:
                problems.append(f"{os.path.basename(p)}: bad or repeated entry {j.get('n')}")
            else:
                verdicts[j["n"]] = j
    missing = sorted(set(pool) - set(verdicts))
    if problems or missing:
        sys.exit("\n".join(problems[:20] + [f"not judged: {missing[:60]}" if missing else ""]))

    picks = load("picks.json", [])
    wrong = [n for n in picks if verdicts.get(n, {}).get("verdict") not in ("yes", "unsure")]
    if wrong or len(set(picks)) != len(picks):
        sys.exit(f"picks.json names works twice, or works not judged yes or unsure: {wrong}")

    hidden = [(x, keys(x)) for x in load("hidden.json", [])]
    library = collections.defaultdict(list)
    for x in load("library.json", []):
        for k in keys(x):
            library[k].append(x)
    everything = set().union(*(keys(x) for s in searches() for x in s["results"]), set())
    found = {"returned by a search": 0, "put in the pool": 0, "judged yes or unsure": 0}
    for _, ks in hidden:
        hits = [n for n, r in pool.items() if ks & set(r["keys"])]
        found["returned by a search"] += bool(ks & everything)
        found["put in the pool"] += bool(hits)
        found["judged yes or unsure"] += any(verdicts[n]["verdict"] != "no" for n in hits)

    out = {"new": [], "established": [], "not papers": [], "saved, not in this topic": [], "unsure": [], "rejected": []}
    for n, r in pool.items():
        v = verdicts[n]
        if any(ks & set(r["keys"]) for _, ks in hidden):
            continue
        row = {k: r[k] for k in ("n", "title", "address", "kind", "date", "routes")} | {"score": v.get("score") or 0, "reason": v.get("reason", "")}
        saved = next((library[k][0] for k in r["keys"] if k in library), None)
        if v["verdict"] == "no":
            place = "rejected"
        elif saved:
            place, row["savedItem"], row["topics"] = "saved, not in this topic", saved["savedItem"], saved["topics"]
        elif v["verdict"] == "unsure":
            place = "unsure"
        else:
            place = "not papers" if r["kind"] != "paper" else "new" if r["recent"] else "established"
        out[place].append(row)
    for rows in out.values():
        rows.sort(key=lambda x: (-x["score"], x["title"]))
    save("lists.json", out)
    where = {x["n"]: x for rows in out.values() for x in rows}
    with open(os.path.join(RUN, "lists.md"), "w", encoding="utf-8") as f:
        for name, rows in {"the judge's shortlist": [where[n] for n in picks if n in where], **out}.items():
            if name != "rejected":
                f.write(f"## {name.capitalize()} ({len(rows)})\n\n")
                for x in rows:
                    title = x["title"].translate({91: "(", 93: ")"})
                    if x["address"]:
                        title = f"[{title}]({x['address']})"
                    f.write(f"- {title} ({x['kind']}, {x['date'] or 'no date'}): {x['reason']}\n")
                f.write("\n")
    kinds = ", ".join(f"{n} {k}" for k, n in collections.Counter(kind(x) for x, _ in hidden).items())
    print(json.dumps({k: len(v) for k, v in out.items()} | ({f"of {len(hidden)} hidden works ({kinds})": found} if hidden else {}), indent=1))


INDEXES = {"semantic scholar": s2_search, "openalex": openalex, "arxiv": arxiv}
SECRET_PARAM_RE = re.compile(
    r"^(token|access_token|refresh_token|id_token|api_key|apikey|key|secret|password|passwd|auth|authorization|"
    r"code|session|session_id|jwt|bearer|sig|signature|x-amz-signature|x-amz-security-token|x-api-key|client_secret)$",
    re.I,
)
SECRET_FRAGMENT_RE = re.compile(
    r"(token|access_token|secret|auth|code)=|\b(Bearer\s+[A-Za-z0-9._\-+/=]{8,}|"
    + "|".join(p + r"[A-Za-z0-9\-_]{12,}" for p in ("gh" + "p_", "github" + "_pat_", "sk-", "wh_"))
    + r")\b",
    re.I,
)


def data_dir():
    base = os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")
    return os.path.join(base, "streams-gap-finder")


def sanitize_url(raw_url):
    """Strip userinfo, secret query parameters, and secret fragments before logging or returning a URL."""
    s = (raw_url or "").strip()
    try:
        u = urllib.parse.urlsplit(s)
    except ValueError:
        return ""
    if u.scheme.lower() not in ("http", "https") or not u.hostname:
        return ""
    host = f"[{u.hostname}]" if ":" in u.hostname else u.hostname
    netloc = f"{host}:{u.port}" if u.port is not None else host
    params = [(k, v) for k, v in urllib.parse.parse_qsl(u.query, keep_blank_values=True) if not SECRET_PARAM_RE.match(k)]
    query = urllib.parse.urlencode(params)
    fragment = "" if (u.fragment and SECRET_FRAGMENT_RE.search(u.fragment)) else u.fragment
    return urllib.parse.urlunsplit((u.scheme, netloc, u.path, query, fragment))


def check_url(url, timeout=30):
    """Fetch a candidate URL, follow redirects, and return (status_code_or_none, sanitized_canonical_url, reason_or_none)."""
    safe_in = sanitize_url(url)
    if not safe_in:
        return None, "", "invalid-url"
    req = urllib.request.Request(url, headers={"User-Agent": "literature-research-script/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = getattr(resp, "status", None)
            if status is None:
                status = resp.getcode()
            final_url = sanitize_url(resp.geturl() or url) or safe_in
            return status, final_url, None if status == 200 else f"http-{status}"
    except urllib.error.HTTPError as e:
        raw_final = getattr(e, "url", None) or url
        final_url = sanitize_url(raw_final) or safe_in
        return e.code, final_url, f"http-{e.code}"
    except TimeoutError:
        return None, safe_in, "timeout"
    except (OSError, http.client.HTTPException, ValueError):
        return None, safe_in, "network-error"


def check_urls(lines):
    """Resolve candidate URLs before saving, append sanitized status records to saves.jsonl in the data folder, and separate ready vs held-back works."""
    candidates = []
    for raw in lines:
        line = raw.strip()
        if not line:
            continue
        if " | " in line:
            _, url = (p.strip() for p in line.rsplit(" | ", 1))
        else:
            url = line
        candidates.append(url)
    if not candidates:
        sys.exit("no URLs given on stdin; pass one URL or `title | https://address` per line")
    folder = data_dir()
    os.makedirs(folder, exist_ok=True)
    log_path = os.path.join(folder, "saves.jsonl")
    run_name = os.path.basename(os.path.normpath(RUN))
    ready, held_back = [], []
    with open(log_path, "a", encoding="utf-8") as f:
        for url in candidates:
            safe_url = sanitize_url(url)
            status, canonical_url, reason = check_url(url)
            outcome = "ready" if status == 200 else "held-back"
            entry = {
                "at": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
                "run": run_name,
                "url": safe_url,
                "canonicalUrl": canonical_url,
                "status": status,
                "outcome": outcome,
            }
            if reason:
                entry["reason"] = reason
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
            (ready if outcome == "ready" else held_back).append(entry)
    print(json.dumps({"savesLog": log_path, "ready": ready, "heldBack": held_back}, indent=1, ensure_ascii=False))


def main():
    global RUN
    ap = argparse.ArgumentParser(usage=__doc__)
    ap.add_argument("run")
    ap.add_argument("command")
    ap.add_argument("args", nargs="*")
    ap.add_argument("--terms", default="")
    ap.add_argument("--cap", type=int, default=300)
    ap.add_argument("--show", type=int, default=25)
    ap.add_argument("--skip-held", action="store_true")
    o = ap.parse_intermixed_args()  # options may come before the IDs; on older Pythons parse_args refuses that
    RUN, c = o.run, o.command
    if not os.path.isdir(RUN):
        sys.exit(f"no such run folder: {RUN}")
    if c in ("papers", "repos", "refs", "cites", "similar") and len(o.args) != 1:
        sys.exit(f"{c} takes one argument; put several words in quotes")
    a = o.args[0] if o.args else ""
    if c == "papers":
        found = [look(n, a, f, a) for n, f in INDEXES.items()]
        show([r[i] for i in range(20) for r in found if i < len(r)], o.show)
    elif c == "repos":
        show(look("github", a, github, a), o.show)
    elif c in ("refs", "cites"):
        show(follow(c, a), o.show)
    elif c == "similar":
        found = [follow(r, a) for r in LINKS[2:]]
        show([r[i] for i in range(100) for r in found if i < len(r)], o.show)
    elif c == "chase":
        ids = [] if o.skip_held else [k.replace("arxiv:", "").replace("doi:", "DOI:") for x in load("held.json")
                                      for k in [key(x["address"])] if k.startswith(("arxiv:", "doi:"))]
        ids += [i for i in dict.fromkeys(o.args) if i not in ids]
        if not ids:
            sys.exit("no paper to follow; give the IDs of papers your search found")
        rows = collections.defaultdict(lambda: [set(), None])
        for n, i in enumerate(ids, 1):
            print(f"following {i}, {n} of {len(ids)}", file=sys.stderr, flush=True)
            for route in LINKS:
                for x in follow(route, i):
                    e = rows[key(x["address"]) or norm(x["title"])]
                    e[0].add(i)
                    e[1] = x
        top = sorted(rows.values(), key=lambda e: (-len(e[0]), -(e[1]["citations"] or 0)))
        print(f"followed {len(ids)} papers with {len(ids) * len(LINKS)} lookups; first, the works linked to the most of those papers:")
        show([e[1] for e in top], o.show)
    elif c == "add":
        if len(o.args) != 2:
            sys.exit('add takes a route and the query, such as: add web "agent state machines"')
        rows = []
        for line in filter(None, (l.strip() for l in sys.stdin)):
            p = [x.strip() for x in line.split(" | ", 2)]
            if len(p) < 2 or not re.match(r"https?://", p[1]):
                sys.exit(f"nothing saved; this line isn't `title | https://address | note`: {line[:120]}")
            rows.append({"title": p[0], "address": p[1], "note": p[2] if len(p) > 2 else ""})
        record(o.args[0], o.args[1], rows)
        print(f"{len(rows)} saved")
    elif c == "status":
        count = collections.Counter((s["route"], s["outcome"]) for s in searches())
        for (route, outcome), n in sorted(count.items()):
            print(f"{route}: {n} {outcome}")
        print(f"{len(fold(searches()))} different works returned")
        for s in searches():
            if s["route"] in MOST and len(s["results"]) >= MOST[s["route"]] * 0.9:
                print(f"! cut short at {MOST[s['route']]}: {s['route']} {s['query']}")
        for route, query, error in still_failing():
            print(f"! still failing: {route} \"{query}\" ({error[:60]})")
    elif c == "retry":
        for route, query, error in still_failing():
            if error.startswith("HTTP 404"):
                continue  # the service doesn't know this paper, so asking again can't help
            if route in LINKS:
                follow(route, query)
            elif route in INDEXES:
                look(route, query, INDEXES[route], query)
            elif route == "github":
                look(route, query, github, query)
        print(f"{len(still_failing())} still failing")
    elif c == "pool":
        make_pool([t.strip().lower() for t in o.terms.split(",") if t.strip()], o.cap)
    elif c == "list":
        make_list()
    elif c == "check-urls":
        check_urls(sys.stdin)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
