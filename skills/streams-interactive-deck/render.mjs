import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const [source, destination] = process.argv.slice(2);
if (!source || !destination) throw new Error("Usage: node render.mjs <slides.json> <output directory>");
const input = await readFile(source, "utf8");
let spec;
try {
  spec = JSON.parse(input);
} catch {
  // The default syntax error includes fragments of the private input.
  throw Error("Invalid deck JSON.");
}
if (process.argv.includes("--survey") || spec?.sections !== undefined) {
  const { renderSurvey } = await import("./survey.mjs");
  await renderSurvey(spec, destination);
  process.exit(0);
}
const { title, slides } = spec ?? {};
const validText = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const group = (items, max) => Array.isArray(items) && items.length >= 2 && items.length <= max &&
  items.every(item => validText(item?.label, 48) && validText(item.result, 260)) &&
  ["label","result"].every(key => new Set(items.map(item => item[key].trim().toLowerCase())).size === items.length);
function validSlide(s, i) {
  if (!validText(s?.heading, 100) || !validText(s.text, 650)) return false;
  if (s.challenge !== undefined && typeof s.challenge !== "boolean") return false;
  if (s.challenge && !s.choices) return false;
  if (s.source !== undefined && !validText(s.source, 500)) return false;
  if ([s.choices,s.checks,s.records].filter(v => v !== undefined).length > 1) return false;
  if (s.records !== undefined) return i > 0 && s.source && Array.isArray(s.records) &&
    s.records.length >= 3 && s.records.length <= 6 && s.records.every(r => validText(r?.label, 60) && typeof r.needed === "boolean") &&
    s.records.some(r => r.needed) && s.records.some(r => !r.needed) && validText(s.explanation, 200);
  if (s.choices !== undefined) return i > 0 && s.source && group(s.choices, 3) &&
    s.choices.every(c => Array.isArray(c.steps) && c.steps.length >= 1 && c.steps.length <= 4 && c.steps.every(step => validText(step, 70)));
  if (s.checks !== undefined) return i > 0 && s.source && group(s.checks, 5) && validText(s.done, 260);
  return true;
}
if (!validText(title, 100) || !Array.isArray(slides) || slides.length < 2 || slides.length > 20 ||
    !slides.every(validSlide)) throw Error("Invalid deck or incomplete interaction.");
const publishable = process.argv.includes("--publishable");
if (publishable && (!slides.every(s => s.source) ||
    !slides.some(s => s.choices) || !slides.at(-1).checks ||
    slides.some((s, i) => s.text.length > 240 || s.heading.length > 65 || (i && !s.choices && !s.checks && !s.records)))) {
  throw Error("Provide concise sourced scenes, a comparison and a final exercise.");
}
const escape = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const styles = `
*{box-sizing:border-box}
:root{--ink:#222d25;--paper:#faf8ef;--rust:#a14025;--rule:#cccab9;--accent:#eea17b}
body{margin:auto;max-width:1380px;padding:0 5vw;color:var(--ink);background:var(--paper);font:18px/1.48 "Avenir Next","Segoe UI",sans-serif;overflow-wrap:anywhere}
header,nav,.controls,.options{display:flex;align-items:center;gap:14px}
header,nav{justify-content:space-between;padding:20px 0}
header{border-bottom:1px solid var(--rule)}
small,header,.number,summary,.mark{font:600 13px/1.45 "SFMono-Regular",Consolas,monospace;text-transform:uppercase;letter-spacing:.09em}
.number,summary,.mark{color:var(--rust)}
main{display:grid;align-items:center;grid-template-columns:1fr 1.07fr;gap:6%;min-height:clamp(480px,72vh,870px);padding:32px 0}
section:first-of-type main{grid-template-columns:1.15fr 1fr}
h1,h2{font:normal clamp(40px,5.1vw,80px)/1.02 Georgia,serif;letter-spacing:-.045em;margin:22px 0;text-wrap:balance}
h1{font-size:clamp(48px,6.4vw,98px)}
h1:focus,h2:focus{outline:none}
p{max-width:46ch;margin:0 0 20px;white-space:pre-line}
summary,button,label,input{cursor:pointer}
summary{padding:12px 0}
details{font-size:16px;max-width:48ch}
svg{display:block;width:100%;height:auto}
figure{margin:0}
figcaption{text-align:center;font:italic 18px Georgia,serif}
.lab{background:var(--ink);color:var(--paper);padding:clamp(20px,3vw,46px);border-radius:3px}
.lab small{color:var(--accent)}
.options{flex-wrap:wrap;gap:8px;margin:16px 0 24px}
button,label{font:inherit;font-weight:600;font-size:16px;line-height:1.3;color:inherit;min-height:44px}
button{border:1px solid currentColor;border-radius:24px;background:transparent;padding:10px 18px}
button:hover:enabled,button[aria-pressed=true],#next:enabled{background:var(--rust);color:white;border-color:var(--rust)}
.lab button[aria-pressed=true],.lab button:hover{color:var(--ink);background:var(--accent);border-color:var(--accent)}
button:disabled{opacity:.45;cursor:default}
:focus-visible{outline:3px solid #c46836;outline-offset:4px}
ol{list-style:none;margin:0;padding:0;counter-reset:stage}
li,label{display:flex;align-items:baseline;gap:14px;padding:10px 0;border-top:1px solid #667064}
li:before{counter-increment:stage;content:"0" counter(stage);font:14px monospace;color:var(--accent)}
output{display:block;font:23px/1.3 Georgia,serif;margin-top:14px}
label{align-items:center}
input{width:20px;height:20px;flex:none;accent-color:var(--accent)}
.controls,.number{flex:none;white-space:nowrap}
nav{border-top:1px solid var(--rule)}
meter{display:block;width:100%;height:14px;margin:4px 0}
meter::-webkit-meter-optimum-value{background:var(--accent)}
meter::-moz-meter-bar{background:var(--accent)}
progress{flex:1;width:auto;min-width:0;height:6px;accent-color:var(--rust)}
@media(prefers-reduced-motion:no-preference){section:not([hidden]),li{animation:enter .34s ease-out both}li:nth-child(2){animation-delay:.09s}li:nth-child(3){animation-delay:.18s}@keyframes enter{from{transform:translateY(8px)}to{transform:none}}}
@media(max-width:760px){body{font-size:17px}main,section:first-of-type main{grid-template-columns:minmax(0,1fr);gap:18px;padding:24px 0;min-height:0}header,nav{padding:14px 0}header{font-size:11px}figure{max-width:320px;margin:auto}.controls{gap:6px}nav button{padding:9px 12px}nav{gap:8px}output{font-size:21px}h1,h2{margin:14px 0}}
@media print{nav{display:none}section[hidden]{display:block}section{break-after:page}.lab,.lab small,output{background:white;color:black}main{display:block}}
`;
const engraving = Array.from({length:55}, (_,i) => {
  const y = 30 + i*6.2, end = 90 + i*4;
  return `<path d="M16 ${y} C168 ${y-100},168 ${400-y},250 200 S354 ${end-110},486 ${end}"
    stroke="${i === 27 ? "#b34621" : "#4a6046"}" stroke-width="${i === 27 ? 5 : 1.15}"/>`;
}).join("");
const cover = `<figure><svg viewBox="0 0 510 400" aria-hidden="true" fill="none">${engraving}
<circle cx="250" cy="200" r="16" fill="#faf8ef" stroke="#b34621" stroke-width="3"/><circle cx="250" cy="200" r="7" fill="#b34621"/></svg>
<figcaption>One path through many possibilities</figcaption></figure>`;
const panel = s => {
  if (s.records) return `<div class="lab"><small>Select the evidence to send</small>
  ${s.records.map(c => `<label><input type="checkbox" checked>${escape(c.label)}</label>`).join("")}
  <small>Rows sent</small><meter min="0" max="${s.records.length}" aria-label="Rows selected"></meter>
  <output></output></div>`;
  if (s.choices) return `<div class="lab"><small>${s.challenge ? "Predict the outcome" : "Compare the paths"}</small>
  <div class="options">${s.choices.map(c => `<button aria-pressed="false">${escape(c.label)}</button>`).join("")}</div>
  <div aria-live="polite"><ol></ol><output>Choose a path to reveal what happens.</output></div></div>`;
  if (s.checks) return `<div class="lab"><small>Try it yourself</small>
  ${s.checks.map(c => `<label><input type="checkbox">${escape(c.label)}</label>`).join("")}
  <small>Next step</small><output></output></div>`;
  return "";
};
const slide = (s,i) => {
  const h = i ? "h2" : "h1";
  return `<section${i ? " hidden" : ""}><main><div><span class="mark">${i ? s.records ? "Evidence exercise" : s.checks ? "Field test" : s.challenge ? "Decision point" : "Case study" : "An interactive field guide"}</span>
  <${h} tabindex="-1">${escape(s.heading)}</${h}><p>${escape(s.text)}</p>
  ${s.source ? `<details><summary>Evidence &amp; limits</summary>${escape(s.source)}</details>` : ""}</div>
  ${i ? panel(s) : cover}</main></section>`;
};
const documentFor = body => `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escape(title)}</title><style>${styles}</style><body>
<header><span>${escape(title)}</span><span class="number" role="status">01 / ${slides.length}</span></header>${body}</body></html>`;
// Only carry fields used by the interaction into the download.
const interactions = slides.map(s => ({
  challenge: s.challenge === true,
  choices: s.choices?.map(({steps,result}) => ({steps,result})),
  records: s.records?.map(r => ({needed:r.needed})),
  checks: s.checks?.map(c => ({result:c.result})),
  done: s.checks ? s.done : undefined,
  explanation: s.records ? s.explanation : undefined
}));
const controls = `<nav aria-label="Slides"><progress value="1" max="${slides.length}" aria-label="Progress"></progress>
<div class="controls"><button id="previous" disabled>Previous</button><button id="next">Explore →</button></div></nav>
<script>
const data = ${JSON.stringify(interactions).replaceAll("<","\\u003c")};
const pages = [...document.querySelectorAll("section")];
pages.forEach((page,i) => {
  const s = data[i], answer = page.querySelector("output");
  if (s.choices) {
    const options = [...page.querySelectorAll("button")];
    function choose(j) {
      options.forEach((b,k) => b.setAttribute("aria-pressed",String(k === j)));
      page.querySelector("ol").replaceChildren(...s.choices[j].steps.map(step => {
        const li = document.createElement("li"); li.textContent = step; return li;
      }));
      answer.textContent = s.choices[j].result;
    }
    options.forEach((button,j) => button.onclick = () => choose(j));
    if (!s.challenge) choose(0);
  } else if (s.records) {
    const boxes = [...page.querySelectorAll("input")];
    function filter() {
      const n = boxes.filter(box => box.checked).length;
      const missing = s.records.some((r,j) => r.needed && !boxes[j].checked);
      const excess = s.records.some((r,j) => !r.needed && boxes[j].checked);
      page.querySelector("meter").value = n;
      answer.textContent = n + " of " + boxes.length + " rows. " + (missing ? "A necessary detail is missing. Try again." :
        excess ? "Enough evidence. Can you send less?" : s.explanation);
    }
    boxes.forEach(box => box.onchange = filter);
    filter();
  } else if (s.checks) {
    const boxes = [...page.querySelectorAll("input")];
    function update(){
      const j = boxes.findIndex(box => !box.checked);
      answer.textContent = j < 0 ? s.done : s.checks[j].result;
    }
    boxes.forEach(box => box.onchange = update);
    update();
  }
});
let index = 0;
const previous = document.querySelector("#previous"), next = document.querySelector("#next");
function move(delta) {
  if (!pages[index + delta]) return;
  pages[index].hidden = true;
  index += delta;
  pages[index].hidden = false;
  document.querySelector(".number").textContent = String(index+1).padStart(2,"0") + " / " + pages.length;
  document.querySelector("progress").value = index+1;
  previous.disabled = !index;
  next.disabled = index === pages.length-1;
  next.textContent = index ? "Next →" : "Explore →";
  pages[index].querySelector("h1,h2").focus({preventScroll:true});
  window.scrollTo(0,0);
}
previous.onclick = () => move(-1);
next.onclick = () => move(1);
document.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1);
  }
});
</script>`;
// Only scratch copies contain the probe. No source text or page contents go to logs.
function exercise(width) {
  function expect(ok) {
    if (!ok || document.documentElement.scrollWidth > innerWidth) throw Error("Deck check failed");
  }
  const pages = [...document.querySelectorAll("section")];
  const next = document.querySelector("#next");
  const prev = document.querySelector("#previous");
  expect(innerWidth === width && next.offsetHeight < 60 && prev.offsetHeight < 60);
  expect(prev.disabled && (pages[0].getBoundingClientRect().bottom <= innerHeight + 1 || innerWidth < 760));
  for (const [i, page] of pages.entries()) {
    expect(!page.hidden && page.querySelector("details").textContent.trim().length > 18);
    page.querySelector("summary").click();
    expect(page.querySelector("details").open);
    page.querySelector("summary").click();
    const buttons = page.querySelectorAll("button");
    const boxes = page.querySelectorAll("input");
    const result = () => page.querySelector("output").textContent.trim();
    if (buttons.length) {
      if (data[i].challenge) expect(!page.querySelector("li") && !page.querySelector('[aria-pressed="true"]'));
      const answers = new Set(), paths = new Set();
      for (const button of buttons) {
        button.click();
        expect(button.getAttribute("aria-pressed") === "true" && result());
        answers.add(result());
        paths.add(page.querySelector("ol").textContent.trim());
      }
      expect(answers.size === buttons.length && paths.size === buttons.length);
    } else if (boxes.length) {
      if (data[i].records) {
        const flags = data[i].records.map(r => r.needed);
        expect(result().includes("Enough evidence"));
        boxes.forEach((box,j) => { if (!flags[j]) box.click(); });
        expect(result().endsWith(data[i].explanation));
        boxes[flags.indexOf(true)].click();
        expect(result().includes("missing"));
        boxes.forEach(box => { if (!box.checked) box.click(); });
      } else {
        expect(result() === data[i].checks[0].result);
        boxes.forEach((box,j) => {
          box.click();
          expect(result() === (data[i].checks[j+1]?.result ?? data[i].done));
        });
      }
    } else expect(i === 0);
    expect(next.disabled === (i === pages.length-1));
    if (!next.disabled) next.click();
  }
  for (let i = pages.length-1; i > 0; i--) {
    prev.click();
    expect(!pages[i-1].hidden);
  }
  window.parent.document.body.dataset.verified = "yes";
}
const deck = documentFor(slides.map(slide).join("") + controls);
const output = resolve(destination);
const scratch = await mkdtemp(join(tmpdir(), "streams-deck-"));
// The scratch directory holds the first slide's text and a Chrome profile; remove it on every path.
try {
  const firstSlide = join(scratch, "first-slide.html");
  await writeFile(firstSlide, documentFor(slide(slides[0], 0)), { mode: 0o600 });
  const chrome = process.env.STREAMS_DECK_CHROME ?? (
    process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "chromium"
  );
  const profile = join(scratch, "chrome");
  const run = (...args) => promisify(execFile)(chrome, [
    "--headless", "--hide-scrollbars", "--disable-background-networking", "--no-first-run",
    `--user-data-dir=${profile}`, "--force-device-scale-factor=1", ...args
  ], { timeout: 30_000 }).catch(() => { throw Error("Chromium could not render the deck."); });
  if (publishable) {
    const probe = join(scratch, "trial.html");
    for (const size of ["1200,675", "390,844"]) {
      const width = Number(size.split(",")[0]);
      // Chromium may enforce a minimum window width. Use a same-origin frame of the exact test size.
      const trial = deck.replace("</body>", () => `<script>(${exercise.toString()})(${width});</script></body>`);
      const frame = `<!doctype html><body><iframe width="${width}" height="${size.split(",")[1]}" srcdoc="${escape(trial).replaceAll('"',"&quot;")}"></iframe>`;
      await writeFile(probe, frame, { mode: 0o600 });
      const { stdout } = await run("--window-size=" + size, "--dump-dom", pathToFileURL(probe).href);
      if (!stdout.includes('<body data-verified="yes">')) throw Error("Deck failed interaction or layout checks at " + size);
    }
  }
  const poster = join(output, "poster.png");
  await run("--window-size=1200,675", `--screenshot=${poster}`, pathToFileURL(firstSlide).href);
  const image = await readFile(poster);
  if (image.length < 24 || image.toString("ascii", 12, 16) !== "IHDR" ||
    image.readUInt32BE(16) !== 1200 || image.readUInt32BE(20) !== 675) {
    throw new Error("Chromium did not produce a 1200 × 675 PNG poster.");
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
await writeFile(join(output, "deck.html"), deck, { mode: 0o600 });
