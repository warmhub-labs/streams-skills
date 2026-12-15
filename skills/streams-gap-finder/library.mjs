#!/usr/bin/env node
// Reads what the person has saved, so a search can leave it out. Writes local files only, nothing to the graph.
//
// usage: npx -y -p @warmhub/streams-kit@latest node library.mjs TOPIC RUN_FOLDER [--hide N]
//
//   held.json      the topic's saved works: title, address, kind
//   library.json   every other saved work, to spot ones saved outside the topic
//   hidden.json    with --hide: N works left out of held.json, to see whether the search finds them;
//                  ignored when the topic has fewer than 20 works
//
// Personal notes are skipped. Prints counts, never titles.
import { mkdirSync, realpathSync, existsSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const at = args.indexOf("--hide");
const hide = at < 0 ? 0 : Number(args.splice(at, 2)[1]);
const [topic, run] = args;
if (!topic || !run || !Number.isInteger(hide) || hide < 0) {
  console.error("usage: npx -y -p @warmhub/streams-kit@latest node library.mjs TOPIC RUN_FOLDER [--hide N]");
  process.exit(2);
}
if (existsSync(join(run, "held.json"))) {
  console.error("this run folder already has a held.json; start a new folder for a new run");
  process.exit(2);
}

// npx puts the kit's command on PATH; the library sits beside it
const bin = process.env.PATH.split(delimiter).map((d) => join(d, "streams-kit")).find(existsSync);
if (!bin) {
  console.error("streams-kit not found: start this script through npx, as in the usage line");
  process.exit(2);
}
const { runKit } = await import(pathToFileURL(join(dirname(realpathSync(bin)), "index.js")).href);
const page = await runKit(
  // no write kinds, so the kit refuses any write from this script
  { profile: { job: "gap-finder", authorLane: "gap-finder", mode: "interactive", capabilities: { writeKinds: [] } } },
  (kit) => kit.read.allItems({}),
);

// `allItems` resolves each work's shown title (including supplied/post text for untitled posts).
const slug = (t) => String(t?.slug ?? t?.recordName ?? t?.name ?? t).replace(/^topic\//, "").replace(/@v\d+$/, "");
const works = page.items
  .filter((i) => i.kind === "resource")
  .map((i) => ({
    title: i.untrusted?.title ?? "",
    address: i.untrusted?.locator ?? "",
    topics: (i.topics ?? []).map(slug),
    savedItem: i.savedItem,
  }));
const held = works.filter((w) => w.topics.includes(slug(topic)));
if (!held.length) {
  console.error(`no saved works found under the topic "${slug(topic)}"; check its slug`);
  process.exit(1);
}

const pick = held.filter((w) => w.title && w.address);
for (let i = pick.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [pick[i], pick[j]] = [pick[j], pick[i]];
}
const hidden = new Set(held.length >= 20 ? pick.slice(0, hide) : []);  // hiding works from a small topic leaves too little to search from

mkdirSync(run, { recursive: true });
const save = (name, rows) => writeFileSync(join(run, name), JSON.stringify(rows, null, 1));
save("held.json", held.filter((w) => !hidden.has(w)).map(({ title, address }) => ({ title, address })));
save("library.json", works.filter((w) => !held.includes(w)));
if (hidden.size) save("hidden.json", [...hidden]);
console.log(JSON.stringify({
  topic: slug(topic),
  held: held.length - hidden.size,
  hidden: hidden.size,
  "saved outside the topic": works.length - held.length,
  "held without an address": held.filter((w) => !w.address).length,
  "whole library read": page.complete,
}));
