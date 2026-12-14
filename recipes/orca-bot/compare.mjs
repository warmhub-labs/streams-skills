// Read one skill as installed. Never execute it or print local content.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";

function digest(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile()) throw Error();
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function manifest(root, name) {
  const catalog = JSON.parse(readFileSync(join(root, "catalog.json"), "utf8"));
  const files = catalog.skills.find(skill => skill.name === name)?.files;
  if (!files?.["SKILL.md"]) throw Error();
  for (const [file, hash] of Object.entries(files)) {
    if (!/^[\w-]+\.(md|mjs|json|py)$/.test(file) || digest(join(root, "skills", name, file)) !== hash) throw Error();
  }
  return files;
}

function compare(installed, baseline) {
  const name = basename(resolve(installed));
  if (!/^streams-[a-z0-9-]+$/.test(name)) throw Error();
  const next = manifest(resolve(import.meta.dirname, "../.."), name);
  const old = baseline ? manifest(baseline, name) : {};
  const extra = new Set(readdirSync(installed));
  let review = false;
  for (const [file, incoming] of Object.entries(next)) {
    extra.delete(file);
    const local = digest(join(installed, file));
    const previous = old[file];
    let status = "match";
    if (!local) status = "missing locally";
    else if (local !== incoming) {
      if (!previous) status = "unknown origin";
      else if (local === previous) status = "upstream change";
      else if (incoming === previous) status = "local change";
      else status = "both changed";
    }
    console.log(file, status);
    if (status !== "match") review = true;
  }
  if (extra.size || Object.keys(old).some(file => !(file in next))) {
    console.log("Additional local or retired files need review");
    review = true;
  }
  return review ? 1 : 0;
}

try {
  if (process.argv.length < 3 || process.argv.length > 4) throw Error();
  process.exitCode = compare(process.argv[2], process.argv[3]);
} catch {
  console.error("Comparison incomplete. Check the installed skill directory and distribution files.");
  process.exitCode = 2;
}
