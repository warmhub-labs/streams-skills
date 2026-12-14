import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

const [receipts, distribution, installed, previous] = process.argv.slice(2);
const read = path => readFileSync(path, "utf8");
const orca = (...args) => JSON.parse(execFileSync("orca", [...args, "--json"], {
  encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 16 * 1024 * 1024
})).result;
try {
  const runs = read(receipts).trim().split("\n").filter(Boolean).slice(-24).map(line => JSON.parse(line)).filter(row => !row.skipped);
  const last = runs.at(-1);
  const findings = {
    acquisitionStale: !last || !Number.isFinite(Date.parse(last.at)) || Date.now() - Date.parse(last.at) > 7200000,
    failedRuns: runs.filter(row => row.exit !== 0).length,
    partialRuns: runs.filter(row => row.steps.some(step => step.reasons?.["graph-partial_stream_submission"])).length,
    skillDrift: 0, duplicateSchedules: 0, missingPrecheck: 0, failedPrecheck: 0, failedDispatch: 0,
    missedWakes: 0, incompatibleKit: false
  };
  const catalog = JSON.parse(read(join(distribution, "catalog.json")));
  const dir = join(dirname(receipts), "errors");
  const roles = new Set(["acquisition", ...catalog.skills.map(skill => skill.name.slice("streams-".length))]);
  const entries = existsSync(dir) ? readdirSync(dir).sort().filter(file =>
    roles.has(file.split(".")[0]) &&
    /^[a-z-]+\.(partial|rejected|access|runtime|delivery|quality|unavailable)\.[a-f0-9]{64}$/.test(file)) : [];
  const pending = {};
  for (const entry of entries) {
    const group = entry.split(".").slice(0, 2).join(".");
    pending[group] = (pending[group] ?? 0) + 1;
  }
  if (process.env.STREAMS_KIT_RUNTIME) {
    const release = join(process.env.STREAMS_KIT_RUNTIME, "current/node_modules/@warmhub/streams-kit/package.json");
    const version = existsSync(release) ? JSON.parse(read(release)).version : "";
    findings.incompatibleKit = !/^\d+\.\d+\.\d+$/.test(version) ||
      catalog.skills.some(skill => version.localeCompare(skill.minimumKit, "en", { numeric: true }) < 0);
  }
  for (const skill of catalog.skills) {
    const dir = join(installed, skill.name);
    if (!existsSync(dir)) continue;
    if (Object.entries(skill.files).some(([file, hash]) => {
      const path = join(dir, file);
      return !existsSync(path) || createHash("sha256").update(readFileSync(path)).digest("hex") !== hash;
    })) findings.skillDrift++;
  }
  const bots = new Set(orca("bot", "list").bots.filter(bot => catalog.bots.includes(bot.name)).map(bot => bot.id));
  const seen = new Set();
  for (const job of orca("automations", "list").automations) {
    if (!job.enabled || job.once || !bots.has(job.bot?.botId)) continue;
    if (seen.has(job.bot.botId)) findings.duplicateSchedules++;
    seen.add(job.bot.botId);
    if (!job.precheck?.command) findings.missingPrecheck++;
    if (job.nextRunAt && job.nextRunAt + (job.missedRunGraceMinutes ?? 0) * 60000 < Date.now()) findings.missedWakes++;
    const run = orca("automations", "runs", "--id", job.id, "--limit", "1").runs[0];
    if (run?.status === "skipped_precheck" && run.precheckResult?.exitCode !== 10) findings.failedPrecheck++;
    if (["dispatch_failed", "failed"].includes(run?.status)) findings.failedDispatch++;
  }
  const active = Object.keys(findings).filter(key => findings[key]);
  if (entries.length) active.push("queue-" + createHash("sha256").update(entries.join("\n")).digest("hex").slice(0,16));
  const signature = active.join(",") || "healthy";
  console.log(JSON.stringify({ ...findings, pending, signature }));
  process.exitCode = signature === (previous ?? "healthy") ? 10 : 0;
} catch {
  console.error("riverkeeper-check-failed");
  process.exitCode = 2;
}
