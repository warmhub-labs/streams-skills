import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const requireField = (ok, group) => {
  if (!ok) throw Error("Invalid survey " + group);
};
const text = (value, max = 5000) => typeof value === "string" && value.trim() && value.length <= max;
const array = (value, min, max = Infinity) => Array.isArray(value) && value.length >= min && value.length <= max;
const index = (n, size) => Number.isInteger(n) && n >= 1 && n <= size;
const unique = values => new Set(values).size === values.length;
const key = value => String(value).trim().toLowerCase();
const esc = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");

export function validateSurvey(input) {
  const { title, intro, scope, sections, sources } = input ?? {};
  requireField(text(title, 110) && text(intro, 900) && text(scope), "orientation");
  requireField(array(sources, 2) && unique(sources.map(s => key(s?.label))), "bibliography");
  for (const s of sources) {
    requireField(text(s?.label, 220) && text(s.note), "source");
    if (s.url !== undefined) {
      const u = typeof s.url === "string" && URL.canParse(s.url) && new URL(s.url);
      requireField(u && u.protocol === "https:" && !u.username && !u.password && !u.search, "source link");
    }
  }
  const used = new Set();
  function cite(block) {
    const refs = block?.refs;
    requireField(array(refs, 1) && unique(refs) && refs.every(n => index(n, sources.length)), "citation");
    for (const n of refs) used.add(n);
  }
  requireField(array(sections, 3) && unique(sections.map(s => key(s?.heading))), "sections");
  for (const section of sections) {
    requireField(text(section?.heading, 170) && array(section.paragraphs, 1), "section");
    for (const p of section.paragraphs) {
      requireField(text(p?.text), "paragraph");
      cite(p);
    }
    const q = section.queue;
    if (q !== undefined) {
      cite(q);
      requireField(text(q.caption) && index(q.arrivals, 40) && index(q.capacity, 40), "queue");
    }
    const f = section.figure;
    if (f === undefined) continue;
    cite(f);
    requireField(text(f.caption) && array(f.nodes, 3, 6) && f.nodes.every(n => text(n, 26)) &&
      unique(f.nodes.map(key)) && array(f.traces, 2, 4), "figure");
    for (const t of f.traces) {
      requireField(text(t?.label, 72) && text(t.note) && array(t.path, 2, 12) &&
        t.path.every((n, i) => index(n, f.nodes.length) && n !== t.path[i-1]), "trace");
    }
    requireField(unique(f.traces.map(t => key(t.label))) && unique(f.traces.map(t => key(t.note))) &&
      unique(f.traces.map(t => t.path.join(","))), "comparison");
  }
  requireField(sections.some(s => s.figure) && used.size === sources.length, "coverage");
}

const cite = block => block.refs.map(n => ` <sup><a href="#ref-${n}" aria-label="Source ${n}">${n}</a></sup>`).join("");
const number = n => String(n).padStart(2, "0");

function diagram(f, id) {
  const y = n => 30 + 62 * (n - 1);
  const routes = f.traces.map(({path}, j) => {
    const lines = path.slice(1).map((to, k) => {
      const from = path[k];
      const x = to > from ? 280 : 80;
      const bend = x + (to > from ? 1 : -1) * (38 + 8 * Math.abs(to-from));
      return `<path data-step="${k+1}" d="M${x} ${y(from)} C${bend} ${y(from)},${bend} ${y(to)},${x} ${y(to)}" marker-end="url(#tip${id})" pathLength="1"/>`;
    });
    return `<g class="route" opacity="${j ? 0 : 1}">${lines.join("")}</g>`;
  });
  const nodes = f.nodes.map((label,i) => `<g class="node" transform="translate(80 ${y(i+1)-20})">
    <rect width="200" height="40" rx="7"/><text x="100" y="25" text-anchor="middle">${esc(label)}</text></g>`);
  return `<svg viewBox="0 0 360 ${f.nodes.length*62}" role="img" aria-label="${esc(f.caption)}">
    <defs><marker id="tip${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto">
    <path d="M0 0L10 5L0 10Z" fill="#ab492a"/></marker></defs>${routes.join("")}${nodes.join("")}</svg>`;
}

function figure(f,i) {
  return `<figure><figcaption><small>Figure ${number(i)}</small>${esc(f.caption)}${cite(f)}</figcaption>
    <div class="pair">${diagram(f,i)}<div>
    <div class="switch" hidden>${f.traces.map(t=>`<button aria-pressed="false">${esc(t.label)}</button>`).join("")}</div>
    <div aria-live="polite">${f.traces.map(t=>`<div class="trace" data-path="${t.path.join(",")}"><b>${esc(t.label)}</b>
      <p class="walk">${t.path.map(n=>esc(f.nodes[n-1])).join(" → ")}</p><p>${esc(t.note)}</p></div>`).join("")}</div>
    <div class="playback" hidden><button>Play</button><button>Step</button><button>Reset</button></div>
    <output></output></div></div></figure>`;
}

// Constant daily arrivals and service, empty initial queue. Keep the initial result in print.
function queueFigure(q,i) {
  const labels = ["Arrivals per day", "Daily capacity"];
  return `<figure class="queue"><figcaption><small>Figure ${number(i)} · Illustrative model</small>
    ${esc(q.caption)}${cite(q)}</figcaption>
    <p>Start empty. Each day, arrivals enter together before processing. Every item takes equal effort. Unfinished items carry forward.</p>
    <div class="sliders">${[q.arrivals,q.capacity].map((v,j)=>`<label>${labels[j]} <b>${v}</b>
      <input type="range" min="1" max="40" value="${v}"></label>`).join("")}</div>
    <svg viewBox="0 0 360 155" role="img" aria-label="Daily completed work and outstanding backlog, days one to five">
      ${[1,2,3,4,5].map(d=>`<g transform="translate(0 ${d*29-10})"><text font-size="11" fill="#4c603f">Day ${d}</text>
      <rect x="42" y="-11" height="13" fill="#526845"/><rect y="-11" height="13" fill="#b14c2e"/>
      <text x="352" text-anchor="end" font-size="11"></text></g>`).join("")}</svg>
    <output>At ${q.arrivals} arrivals and ${q.capacity} capacity per day, ${5*Math.min(q.arrivals,q.capacity)} finish in five days and ${5*Math.max(0,q.arrivals-q.capacity)} wait.</output>
    <p>Green shows cumulative completions. Rust shows work still waiting. Each bar uses the same scale of 200 items.</p></figure>`;
}

// This function is embedded verbatim. All authored words enter through escaped text nodes.
function activate() {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  for (const q of document.querySelectorAll(".queue")) {
    const inputs = [...q.querySelectorAll("input")];
    const draw = () => {
      const [a,b] = inputs.map(input => input.valueAsNumber);
      inputs.forEach(input => input.parentNode.querySelector("b").textContent = input.value);
      const rate = Math.min(a,b);
      q.querySelectorAll("svg g").forEach((row,i) => {
        const done = rate*(i+1), waiting = (a-rate)*(i+1);
        const [left,right] = row.querySelectorAll("rect");
        left.setAttribute("width", done*1.14);
        right.setAttribute("x", 42+done*1.14);
        right.setAttribute("width", waiting*1.14);
        row.lastElementChild.textContent = done + " / " + waiting;
      });
      q.querySelector("output").textContent = "Day 5 · " + 5*rate + " complete · " + 5*(a-rate) + " waiting";
    };
    for (const input of inputs) input.oninput = draw;
    draw();
  }
  for (const f of document.querySelectorAll("figure:not(.queue)")) {
    const all = selector => [...f.querySelectorAll(selector)];
    const traces = all(".trace"), nodes = all(".node"), routes = all(".route"), buttons = all(".switch button");
    const [play, step, reset] = all(".playback button");
    const status = f.querySelector("output");
    let current, path, position, timer;
    function stop() {
      clearInterval(timer);
      timer = undefined;
      play.textContent = "Play";
    }
    function show(n) {
      position = n;
      nodes.forEach((node,i) => {
        node.classList.toggle("active", path[n] === i+1);
        node.classList.toggle("dim", !path.includes(i+1));
      });
      [...routes[current].children].forEach((edge,i) => edge.classList.toggle("lit", i+1 === n));
      status.textContent = n < 0 ? "" : (n+1) + " / " + path.length + "  ·  " + nodes[path[n]-1].textContent.trim();
      if (n === path.length - 1) stop();
    }
    function select(j) {
      stop();
      current = j;
      path = traces[j].dataset.path.split(",").map(Number);
      buttons.forEach((button,i) => {
        button.setAttribute("aria-pressed", String(i === j));
        traces[i].hidden = i !== j;
        routes[i].setAttribute("opacity", i === j ? "1" : "0");
      });
      show(-1);
    }
    buttons.forEach((b,i) => b.onclick = () => select(i));
    step.onclick = () => { stop(); show((position+1)%path.length); };
    reset.onclick = () => select(current);
    play.onclick = () => {
      if (timer) return stop();
      if (position === path.length-1) show(-1);
      timer = setInterval(() => show(position+1), 1450);
      play.textContent = "Pause";
      show(position+1);
    };
    reduced.onchange = () => { stop(); play.hidden = reduced.matches; };
    play.hidden = reduced.matches;
    f.querySelector(".switch").hidden = f.querySelector(".playback").hidden = false;
    select(0);
  }
}

const css = `
*{box-sizing:border-box}
:root{--ink:#20281f;--paper:#faf9f5;--clay:#a44122;--line:#d6d2c3;--olive:#4c603f}
body{margin:0 auto;padding:0 5vw 10vh;max-width:1120px;background:var(--paper);color:var(--ink);font:18px/1.65 "Avenir Next","Segoe UI",sans-serif;overflow-wrap:anywhere}
header,footer{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--ink);padding:22px 0}
small,header,footer,output,.index{font:600 12px/1.6 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.1em;color:var(--olive)}
small{display:block;margin-bottom:10px;color:var(--clay)}
h1,h2,.lead,figcaption{font:normal clamp(35px,4vw,56px)/1.1 Georgia,serif;letter-spacing:-.03em;text-wrap:balance}
h1{font-size:clamp(46px,7.6vw,94px);margin:6vh 0 24px;line-height:1}
h2{margin:12px 0 26px}
.lead{max-width:45em;font-size:clamp(23px,3vw,33px);line-height:1.35;letter-spacing:-.015em}
nav{margin:40px 0;display:grid;grid-template-columns:repeat(2,1fr);gap:0 30px}
nav a{border-top:1px solid var(--line);display:flex;gap:14px;padding:12px 0;text-decoration:none;color:var(--ink)}
nav a:hover,.index,sup a{color:var(--clay)}
article,aside{max-width:735px;margin:auto}
aside,.scope{font-size:16px;color:#4a5146}
section,aside{padding:42px 0 10px;border-top:1px solid var(--line);margin-top:40px}
a{color:var(--clay);text-underline-offset:4px}sup a{font:600 12px monospace}
li{padding:12px 4px}li:target{background:#efe8d5}li b{display:block}
figure{margin:38px 0;background:#f1efe6;border-block:1px solid var(--line);padding:24px}
figcaption{font-size:25px;letter-spacing:-.01em;line-height:1.3}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:3%;align-items:center;margin-top:12px;font-size:16px;line-height:1.5}
svg{width:100%;display:block}
.node rect{fill:#fffefa;stroke:#8b987f}.node text{font:15px "Avenir Next",sans-serif;fill:var(--ink)}
.route{stroke:#ab492a;fill:none;stroke-width:2}.node.active rect{fill:var(--olive)}.active text{fill:white}
.dim{opacity:.46}.route .lit{stroke-width:3;animation:flow 1s ease-out}
@keyframes flow{from{stroke-dasharray:1;stroke-dashoffset:1}to{stroke-dasharray:1;stroke-dashoffset:0}}
button{font:inherit;background:transparent;border:1px solid #7b8070;color:var(--ink);padding:8px 12px;margin:4px 5px 4px 0;border-radius:5px;cursor:pointer;min-height:44px}
button[aria-pressed=true]{background:var(--ink);color:white}button:hover{border-color:var(--clay)}
:focus-visible{outline:3px solid var(--clay);outline-offset:3px}
.sliders{display:flex;gap:20px;flex-wrap:wrap}.sliders label{flex:1 1 175px}
input[type=range]{display:block;width:100%;accent-color:var(--olive);min-height:36px}
.queue rect{transition:width .28s,x .28s}.queue p{font-size:15px}
.walk{font:15px/1.5 ui-monospace,monospace;color:var(--olive)}.trace{margin-top:16px}output{display:block;min-height:2em}
@media(max-width:740px){nav,.pair{display:block}figure{padding:16px;margin-inline:-2vw}.pair svg{max-width:380px;margin:12px auto}body{font-size:17px}}
@media(prefers-reduced-motion:reduce){.queue rect{transition:none}.route .lit{animation:none}}
@media print{nav,button,output,footer{display:none}.trace[hidden]{display:block}.pair{display:block}.pair svg{max-width:270px}.node{opacity:1}h2,figcaption{break-after:avoid}.trace,li{break-inside:avoid}}
`;

export function surveyHtml(spec, poster = false) {
  validateSurvey(spec);
  const {title,intro,scope,sections,sources} = spec;
  const leadFigure = sections.find(s => s.figure).figure;
  const head = `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="referrer" content="no-referrer">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>${esc(title)}</title><style>${css}</style><body id="top">
    <header><span>Streams &nbsp; / &nbsp; Field survey</span><span>${number(sources.length)} sources</span></header>`;
  if (poster) return head + `<style>body{max-width:none}main{display:grid;grid-template-columns:58% 39%;gap:3%;align-items:center;height:580px}h1{margin:0 0 40px;font-size:${title.length>60?52:72}px}main svg{max-height:500px}</style>
    <main><div><small>Interactive primer</small><h1>${esc(title)}</h1><span class="index">${number(sections.length)} sections &nbsp; / &nbsp; ${number(sections.reduce((n,s)=>n+Number(!!s.figure)+Number(!!s.queue),0))} figures</span></div>${diagram(leadFigure,0)}</main></body></html>`;
  let fig = 0;
  return head + `<main><h1>${esc(title)}</h1><p class="lead">${esc(intro)}</p>
    <nav aria-label="Contents">${sections.map((s,i)=>`<a href="#part-${i+1}"><span class="index">${number(i+1)}</span>${esc(s.heading)}</a>`).join("")}
    <a href="#sources"><span class="index">↳</span>Sources and further reading</a></nav>
    <article><div class="scope"><small>Scope</small>${esc(scope)}</div>
    ${sections.map((s,i)=>`<section id="part-${i+1}"><small>Section ${number(i+1)}</small><h2>${esc(s.heading)}</h2>
      ${s.paragraphs.map(p=>`<p>${esc(p.text)}${cite(p)}</p>`).join("")}
      ${s.figure ? figure(s.figure,++fig) : ""}${s.queue ? queueFigure(s.queue,++fig) : ""}</section>`).join("")}</article>
    <aside id="sources"><h2>Sources and further reading</h2><ol>${sources.map((s,i)=>`<li id="ref-${i+1}"><b>${s.url ? `<a rel="noreferrer" href="${esc(s.url)}">${esc(s.label)}</a>` : esc(s.label)}</b>${esc(s.note)}</li>`).join("")}</ol></aside>
    </main><footer>Streams <a href="#top">Back to contents ↑</a></footer>
    <script>(${activate.toString()})()</script></body></html>`;
}

function probe(width) {
  const check = ok => { if (!ok || document.documentElement.scrollWidth > innerWidth) throw Error("Survey layout"); };
  check(innerWidth === width && [...document.links].every(a => !a.hash || a.origin !== location.origin || document.getElementById(a.hash.slice(1))));
  for (const q of document.querySelectorAll(".queue")) {
    const [a,b] = q.querySelectorAll("input");
    a.value = "30";
    b.value = "10";
    b.dispatchEvent(new Event("input"));
    check(q.querySelector("output").textContent.includes("50 complete · 100 waiting"));
    b.value = "40";
    b.dispatchEvent(new Event("input"));
    check(q.querySelector("output").textContent.includes("150 complete · 0 waiting"));
  }
  for (const f of document.querySelectorAll("figure:not(.queue)")) {
    const [play,step,reset] = f.querySelectorAll(".playback button");
    for (const [i,b] of [...f.querySelectorAll(".switch button")].entries()) {
      b.click();
      const trace = f.querySelectorAll(".trace")[i];
      check(!trace.hidden && b.getAttribute("aria-pressed")==="true");
      for (const n of trace.dataset.path.split(",")) {
        step.click();
        check(f.querySelectorAll(".node")[Number(n)-1].classList.contains("active"));
      }
      reset.click();
      check(!f.querySelector(".active"));
      if (!play.hidden) {
        play.click();
        check(play.textContent==="Pause");
        play.click();
        check(play.textContent==="Play");
        reset.click();
      }
    }
  }
  window.parent.document.body.dataset.verified = "yes";
}

export async function renderSurvey(spec, destination) {
  const html = surveyHtml(spec);
  const temp = await mkdtemp(join(tmpdir(),"streams-survey-"));
  const chrome = process.env.STREAMS_DECK_CHROME ?? (process.platform === "darwin" ?
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "chromium");
  const page = join(temp,"page.html");
  async function run(args) {
    try {
      return (await promisify(execFile)(chrome,["--headless","--disable-background-networking","--no-first-run",
        "--hide-scrollbars","--force-device-scale-factor=1","--user-data-dir="+join(temp,"profile"),
        ...args,pathToFileURL(page).href],{timeout:30000,maxBuffer:8*1024*1024})).stdout;
    } catch { throw Error("Chromium could not render the survey"); }
  }
  try {
    for (const [width,height] of [[1200,675],[390,844]]) {
      const trial = html.replace("</body>",()=>`<script>(${probe.toString()})(${width})</script></body>`);
      await writeFile(page,`<!doctype html><body><iframe width="${width}" height="${height}" srcdoc="${esc(trial)}"></iframe>`,{mode:0o600});
      const dump = await run(["--dump-dom","--window-size="+width+","+height,...(width===390?["--force-prefers-reduced-motion"]:[])]);
      if (!dump.includes('<body data-verified="yes">')) throw Error("Survey check failed at "+width);
    }
    await writeFile(page,surveyHtml(spec,true));
    const poster = join(temp,"poster.png");
    await run(["--window-size=1200,675","--screenshot="+poster]);
    const png = await readFile(poster);
    if (png.toString("ascii",12,16)!=="IHDR" || png.readUInt32BE(16)!==1200 || png.readUInt32BE(20)!==675)
      throw Error("Invalid survey poster");
    await writeFile(join(destination,"poster.png"),png,{mode:0o600});
    await writeFile(join(destination,"deck.html"),html,{mode:0o600});
  } finally {
    await rm(temp,{recursive:true,force:true});
  }
}
