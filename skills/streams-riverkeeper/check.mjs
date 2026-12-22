import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { installedSkillDrift } from "./skill-drift.mjs";

const [receipts, distribution, installed, previous] = process.argv.slice(2);
const read = path => readFileSync(path, "utf8");
const orca = (...args) => JSON.parse(execFileSync("orca", [...args, "--json"], {
  encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 16 * 1024 * 1024
})).result;
try {
  const runs = read(receipts).trim().split("\n").filter(Boolean).slice(-24).map(line => JSON.parse(line)).filter(row => !row.skipped);
  const last = runs.at(-1);
  const maxAcquisitionStaleMs = Number(process.env.ACQUISITION_MAX_STALE_MS ?? 7200000);
  const findings = {
    acquisitionStale: !last || !Number.isFinite(Date.parse(last.at)) || Date.now() - Date.parse(last.at) > maxAcquisitionStaleMs,
    failedRuns: runs.filter(row => row.exit !== 0).length,
    partialRuns: runs.filter(row => row.steps.some(step => step.reasons?.["graph-partial_stream_submission"])).length,
    skillDrift: 0, duplicateSchedules: 0, missingPrecheck: 0, failedPrecheck: 0, failedDispatch: 0,
    missedWakes: 0, incompatibleKit: false,
    eventsBridgeStale: false, eventsBridgeGateErrors: 0, eventsBridgeCommandFailures: 0,
    pipelineStalled: 0
  };
  let pipelineDeferredDailyCap = 0;
  let pipelineDiagnostics;
  if (process.env.EVENTS_BRIDGE_HEALTH) {
    try {
      const h = JSON.parse(read(process.env.EVENTS_BRIDGE_HEALTH));
      const hb = Date.parse(String(h.lastHeartbeatAt ?? ""));
      const maxStaleMs = Number(process.env.EVENTS_BRIDGE_MAX_STALE_MS ?? 120000);
      findings.eventsBridgeStale = !Number.isFinite(hb) || Date.now() - hb > maxStaleMs ||
        !Array.isArray(h.connectedStreams) || h.connectedStreams.length === 0;
      findings.eventsBridgeGateErrors = Number(h.counts?.gateErrors ?? 0) || 0;
      findings.eventsBridgeCommandFailures = Number(h.counts?.commandsFailed ?? 0) || 0;
    } catch {
      findings.eventsBridgeStale = true;
    }
  }
  if (process.env.PIPELINE_HEALTH_REPORT && existsSync(process.env.PIPELINE_HEALTH_REPORT)) {
    const p = JSON.parse(read(process.env.PIPELINE_HEALTH_REPORT));
    findings.pipelineStalled =
      (Number(p.stalled?.saved ?? 0) || 0) +
      (Number(p.stalled?.youtubeTranscript ?? 0) || 0) +
      (Number(p.stalled?.summary ?? 0) || 0);
    pipelineDeferredDailyCap = Number(p.stalled?.summaryDeferredDailyCap ?? 0) || 0;
    pipelineDiagnostics = {
      stalled: p.stalled ?? {},
      bypassedByGraceWindow: Number(p.bypassedByGraceWindow ?? 0) || 0,
      stalledBySource: p.stalledBySource ?? {},
      stalledByReason: p.stalledByReason ?? {}
    };
  }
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
  findings.skillDrift = installedSkillDrift(catalog, installed).length;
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
  console.log(JSON.stringify({ ...findings, pipelineDeferredDailyCap, pending, ...(pipelineDiagnostics ? { pipelineDiagnostics } : {}), signature }));
  process.exitCode = signature === (previous ?? "healthy") ? 10 : 0;
} catch {
  console.error("riverkeeper-check-failed");
  process.exitCode = 2;
}
