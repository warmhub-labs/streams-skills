// Run from an approved job's environment. An unsuccessful validation leaves current untouched.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";

const home = resolve(process.env.STREAMS_KIT_RUNTIME || join(homedir(), ".local/share/streams-kit"));
const run = (bin, args) => execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const pkg = "@warmhub/streams-kit";
try {
  if (!process.env.STREAMS_KIT_CONFIG) throw Error();
  const requested = process.argv[2] || "latest";
  const version = requested === "latest" ? run("npm", ["view", pkg + "@latest", "version", "--prefer-online"]) : requested;
  const current = join(home, "current");
  const selected = join(current, "node_modules", pkg, "package.json");
  const catalog = JSON.parse(readFileSync(join(import.meta.dirname, "../catalog.json"), "utf8"));
  const compare = (a, b) => a.localeCompare(b, "en", { numeric: true });
  const compatible = v => /^\d+\.\d+\.\d+$/.test(v) && catalog.skills.every(skill => compare(v, skill.minimumKit) >= 0);
  if (!compatible(version)) throw Error();
  // A private fix can have the release's version. Preserve it until a newer release or an explicit selection.
  if (requested === "latest" && existsSync(selected)) {
    const installed = JSON.parse(readFileSync(selected, "utf8")).version;
    if (compatible(installed) && compare(installed, version) >= 0 &&
        run(join(current, "node_modules/.bin/streams-kit"), ["--version"]) === installed) {
      console.log("Keeping selected Streams kit " + installed);
      process.exit(0);
    }
  }
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const candidate = join(home, version);
  const metadata = join(candidate, "node_modules", pkg, "package.json");
  if (!existsSync(metadata)) {
    const stage = mkdtempSync(join(home, "install-"));
    run("npm", ["install", "--prefix", stage, "--ignore-scripts", "--no-audit", "--no-fund", pkg + "@" + version]);
    renameSync(stage, candidate);
  }
  if (JSON.parse(readFileSync(metadata, "utf8")).version !== version) throw Error();
  const bin = join(candidate, "node_modules/.bin/streams-kit");
  if (run(bin, ["--version"]) !== version) throw Error();
  const tools = JSON.parse(run(bin, ["tools"]));
  for (const name of ["enrich_resources", "acquire_text", "fill_titles", "health"]) {
    if (!tools.some(tool => tool.name === name)) throw Error();
  }
  const health = JSON.parse(run(bin, ["health", "{}"]));
  if (!health.complete || !Number.isInteger(health.savedItems)) throw Error();
  // Health is a read and bypasses the ontology guard. A title preview runs that guard without submitting changes.
  const fill = tools.find(tool => tool.name === "fill_titles");
  if (fill.inputSchema?.properties?.dryRun?.type !== "boolean") throw Error();
  const previewRun = spawnSync(bin, ["fill_titles", JSON.stringify({ dryRun: true, limit: 1 })], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"]
  });
  if (previewRun.status !== 0) {
    let rule;
    try {
      rule = JSON.parse((previewRun.stdout || "").trim()).refused?.rule;
    } catch {}
    throw Object.assign(Error("fill_titles preview failed"), { rule });
  }
  const preview = JSON.parse((previewRun.stdout || "").trim());
  if (preview.dryRun !== true || preview.complete !== true) throw Error();
  const next = join(home, "next-" + process.pid);
  symlinkSync(candidate, next);
  renameSync(next, current);
  console.log("Validated Streams kit " + version);
} catch (err) {
  if (err?.rule === "ontology-mismatch") {
    console.error("Kit selection failed (ontology-mismatch). Run streams-kit graph plan with the candidate kit and coordinate writers before upgrading the graph. Previous selection retained.");
  } else {
    console.error("Kit selection failed. Check the release, PATH, and job configuration. Previous selection retained.");
  }
  process.exitCode = 1;
}
