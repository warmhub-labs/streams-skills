// One read-only check per lease-free saved-item handoff. No event IDs, paths, tokens, or saved content.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SPECIALIST_JOBS = new Set(["auto-tagging", "passages"]);
const OPAQUE_ITEM_ID_RE = /^[0-9a-f]{32}$/;
const GRAPH_REF_RE = /^[^/\s]+\/[^/\s]+$/;
export const WORK_CHECK_MAX_ITEM_IDS = 40;

export const READ_VERIFICATION_REASONS = Object.freeze({
  "read-config-mismatch": "Approved read-only config does not match the expected graph.",
  "read-config-invalid": "Approved read-only config is missing, unreadable, or invalid.",
  "kit-read-unavailable": "Validated local Streams Kit read module is unavailable.",
  "routed-save-unresolved": "Routed save could not be resolved through the Kit read path.",
  "read-refused": "Kit read path refused the routed save check.",
  "read-unavailable": "Kit read path is unavailable."
});

const expandHome = (value, homeDir = homedir()) =>
  value === "~" ? homeDir : value.startsWith("~/") ? join(homeDir, value.slice(2)) : value;

const chunkArray = (items, size) => {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
};

/**
 * Parse `<auto-tagging|passages> [--item-id <32-hex-id>]... [--graph <org/graph>]`.
 * Keeps plain `<job>` invocations backwards compatible with existing callers.
 */
export function parseCheckRecentArgs(argv, env = process.env) {
  const [job, ...rest] = argv;
  if (!SPECIALIST_JOBS.has(job)) {
    return { ok: false, error: "Expected a specialist role and its configured STREAMS_KIT_CONFIG." };
  }
  const itemIds = [];
  const seenIds = new Set();
  let expectedGraph;
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (flag === "--item-id") {
      if (typeof value !== "string" || !OPAQUE_ITEM_ID_RE.test(value.trim())) {
        return { ok: false, error: "Expected --item-id to be a 32-character lowercase hex saved-item id." };
      }
      const id = value.trim();
      if (!seenIds.has(id)) {
        seenIds.add(id);
        itemIds.push(id);
      }
      i += 1;
    } else if (flag === "--graph") {
      if (expectedGraph !== undefined) {
        return { ok: false, error: "Expected --graph at most once." };
      }
      if (typeof value !== "string" || !GRAPH_REF_RE.test(value.trim())) {
        return { ok: false, error: "Expected --graph as <org>/<graph>." };
      }
      expectedGraph = value.trim();
      i += 1;
    } else {
      return { ok: false, error: "Expected a specialist role and its configured STREAMS_KIT_CONFIG." };
    }
  }
  const configPath = typeof env.STREAMS_KIT_CONFIG === "string" ? env.STREAMS_KIT_CONFIG.trim() : "";
  const scopedCheck = itemIds.length > 0 || expectedGraph !== undefined;
  if (configPath === "" && !scopedCheck) {
    return { ok: false, error: "Expected a specialist role and its configured STREAMS_KIT_CONFIG." };
  }
  return { ok: true, job, configPath, itemIds, expectedGraph };
}

/** Validate the approved read-only kit config file without exposing paths or credentials. */
export function validateReadOnlyConfig(configPath, expectedGraph, { homeDir = homedir() } = {}) {
  if (typeof configPath !== "string" || configPath.trim() === "") {
    return { ok: false, reason: "read-config-invalid" };
  }
  let raw;
  try {
    raw = readFileSync(resolve(expandHome(configPath, homeDir)), "utf8");
  } catch {
    return { ok: false, reason: "read-config-invalid" };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "read-config-invalid" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, reason: "read-config-invalid" };
  }
  const fields = ["org", "graph", "person", "personName", "agent"];
  for (const field of fields) {
    if (typeof parsed[field] !== "string" || parsed[field].trim() === "") {
      return { ok: false, reason: "read-config-invalid" };
    }
  }
  const actualGraph = `${parsed.org.trim()}/${parsed.graph.trim()}`;
  if (expectedGraph !== undefined && actualGraph !== expectedGraph) {
    return { ok: false, reason: "read-config-mismatch" };
  }
  return { ok: true, graph: actualGraph };
}

function classifyReadError(error) {
  const queue = [error];
  const seen = new Set();
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === null || current === undefined || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    const tag = typeof current._tag === "string" ? current._tag : "";
    const name = typeof current.name === "string" ? current.name : "";
    if (tag === "KitConfigError" || name === "KitConfigError") return "read-config-invalid";
    if (tag === "KitRefusal" || name === "KitRefusal") return "read-refused";
    if ("cause" in current) queue.push(current.cause);
    if ("error" in current) queue.push(current.error);
    if (Array.isArray(current.errors)) queue.push(...current.errors);
    for (const sym of Object.getOwnPropertySymbols(current)) {
      queue.push(current[sym]);
    }
  }
  return "read-unavailable";
}

/**
 * Verify that the approved read-only config can resolve every ready routed save
 * through the same Kit read path (`runKit` -> `kit.read.inspect`) used for scoring.
 */
export async function verifyAutoTaggingReadPath({
  configPath,
  itemIds,
  expectedGraph,
  kitModulePath,
  homeDir = homedir(),
  loadKit
}) {
  const checked = validateReadOnlyConfig(configPath, expectedGraph, { homeDir });
  if (!checked.ok) return { ok: false, reason: checked.reason };
  if (!Array.isArray(itemIds) || itemIds.length === 0) {
    return { ok: false, reason: "routed-save-unresolved" };
  }

  let kitMod;
  try {
    kitMod = typeof loadKit === "function"
      ? await loadKit(kitModulePath)
      : await import(pathToFileURL(kitModulePath).href);
  } catch {
    return { ok: false, reason: "kit-read-unavailable" };
  }
  if (!kitMod || typeof kitMod.runKit !== "function") {
    return { ok: false, reason: "kit-read-unavailable" };
  }

  const resolvedConfigPath = resolve(expandHome(configPath, homeDir));
  const profile = {
    job: "auto-tagging",
    mode: "scheduled",
    capabilities: { writeKinds: [] }
  };

  let resolvedCount = 0;
  for (const id of itemIds) {
    let detail;
    try {
      detail = await kitMod.runKit({ configPath: resolvedConfigPath, profile }, (kit) => kit.read.inspect(id));
    } catch (error) {
      return { ok: false, reason: classifyReadError(error) };
    }
    if (detail === null || typeof detail !== "object" || detail.attention?.triage === "dismissed") {
      return { ok: false, reason: "routed-save-unresolved" };
    }
    resolvedCount += 1;
  }

  return { ok: true, resolvedCount };
}

function raiseAvailabilityHold(home, job, spawn, env) {
  // The host queue inserts once per job and key. A later good check leaves the report intact.
  const key = createHash("sha256").update(job + ":recent-captures").digest("hex");
  const report = spawn(join(home, "report-error"), ["raise", job, "unavailable", key], { stdio: "ignore", env });
  return report.status === 0;
}

function runWorkCheckOnce(bin, job, itemIds, spawn, env) {
  const workCheckArgs = [
    "work-check",
    "--kind",
    job,
    "--recent-captures",
    "20",
    ...itemIds.flatMap((id) => ["--item-id", id])
  ];
  const result = spawn(bin, workCheckArgs, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    env
  });
  try {
    const parsedOut = JSON.parse(result.stdout);
    const { ready, complete, examined } = parsedOut;
    if (
      typeof ready === "boolean" &&
      typeof complete === "boolean" &&
      Number.isInteger(examined) &&
      examined >= 0 &&
      examined <= 20 &&
      result.status === (ready ? 0 : complete ? 10 : 11)
    ) {
      return { ok: true, ready, complete, examined, status: result.status };
    }
  } catch { /* An unreadable answer is never idle. */ }
  return { ok: false };
}

function deferredResult(home, job, spawn, env, examined, reason) {
  const held = raiseAvailabilityHold(home, job, spawn, env);
  return {
    exitCode: 2,
    stdout: JSON.stringify({
      ready: false,
      complete: false,
      examined,
      readVerified: false,
      deferred: true,
      reason
    }),
    stderr: `Recent check deferred to scheduled review (${reason}). ${held ? "Hold confirmed." : "Hold unconfirmed."}`
  };
}

export async function runCheckRecent(
  argv,
  {
    env = process.env,
    homeDir = homedir(),
    spawn = spawnSync,
    loadKit
  } = {}
) {
  const parsed = parseCheckRecentArgs(argv, env);
  if (!parsed.ok) {
    return { exitCode: 2, stdout: "", stderr: parsed.error };
  }
  const { job, configPath, itemIds, expectedGraph } = parsed;
  const home = join(homeDir, ".local/share/streams-kit");
  const bin = join(home, "validated/node_modules/.bin/streams-kit");
  const kitModulePath = join(home, "validated/node_modules/@warmhub/streams-kit/dist/index.js");
  const scopedCheck = itemIds.length > 0 || expectedGraph !== undefined;

  if (scopedCheck) {
    const configCheck = validateReadOnlyConfig(configPath, expectedGraph, { homeDir });
    if (!configCheck.ok) {
      return deferredResult(home, job, spawn, env, 0, configCheck.reason);
    }
  }

  if (itemIds.length === 0) {
    const workCheck = runWorkCheckOnce(bin, job, [], spawn, env);
    if (!workCheck.ok) {
      if (scopedCheck) {
        return deferredResult(home, job, spawn, env, 0, "read-unavailable");
      }
      const held = raiseAvailabilityHold(home, job, spawn, env);
      return {
        exitCode: 2,
        stdout: "",
        stderr: held ? "Recent check unavailable. Hold confirmed." : "Recent check unavailable. Hold unconfirmed."
      };
    }
    return {
      exitCode: workCheck.status,
      stdout: JSON.stringify({ ready: workCheck.ready, complete: workCheck.complete, examined: workCheck.examined }),
      stderr: ""
    };
  }

  // Chunk scoped IDs to WORK_CHECK_MAX_ITEM_IDS (40) so bursts never exceed work-check's schema cap.
  const chunks = chunkArray(itemIds, WORK_CHECK_MAX_ITEM_IDS);
  const readyChunks = [];
  let allComplete = true;
  let maxExamined = 0;

  for (const chunk of chunks) {
    const workCheck = runWorkCheckOnce(bin, job, chunk, spawn, env);
    if (!workCheck.ok) {
      return deferredResult(home, job, spawn, env, maxExamined, "read-unavailable");
    }
    if (workCheck.examined > maxExamined) maxExamined = workCheck.examined;
    if (workCheck.status === 0) {
      readyChunks.push(chunk);
      if (job !== "auto-tagging") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({ ready: true, complete: false, examined: maxExamined }),
          stderr: ""
        };
      }
    } else if (workCheck.status === 11) {
      allComplete = false;
    }
  }

  if (readyChunks.length === 0) {
    const status = allComplete ? 10 : 11;
    return {
      exitCode: status,
      stdout: JSON.stringify({ ready: false, complete: allComplete, examined: maxExamined }),
      stderr: ""
    };
  }

  // Narrow multi-item ready chunks to the exact ready candidate(s) before verifying kit.read,
  // so an unready readable save can never mask an unreadable ready save.
  const readyItemIds = [];
  let narrowedAllComplete = allComplete;
  for (const chunk of readyChunks) {
    if (chunk.length === 1) {
      readyItemIds.push(chunk[0]);
      continue;
    }
    for (const id of chunk) {
      const single = runWorkCheckOnce(bin, job, [id], spawn, env);
      if (!single.ok) {
        return deferredResult(home, job, spawn, env, maxExamined, "read-unavailable");
      }
      if (single.status === 0) {
        readyItemIds.push(id);
      } else if (single.status === 11) {
        narrowedAllComplete = false;
      }
    }
  }

  if (readyItemIds.length === 0) {
    const status = narrowedAllComplete ? 10 : 11;
    return {
      exitCode: status,
      stdout: JSON.stringify({ ready: false, complete: narrowedAllComplete, examined: maxExamined }),
      stderr: ""
    };
  }

  const readCheck = await verifyAutoTaggingReadPath({
    configPath,
    itemIds: readyItemIds,
    expectedGraph,
    kitModulePath,
    homeDir,
    loadKit
  });
  if (!readCheck.ok) {
    return deferredResult(home, job, spawn, env, maxExamined, readCheck.reason);
  }
  return {
    exitCode: 0,
    stdout: JSON.stringify({
      ready: true,
      complete: false,
      examined: maxExamined,
      readVerified: true,
      resolvedCount: readCheck.resolvedCount
    }),
    stderr: ""
  };
}

const invokedPath = (() => {
  try {
    return process.argv[1] ? realpathSync(process.argv[1]) : undefined;
  } catch {
    return undefined;
  }
})();
if (invokedPath !== undefined && realpathSync(fileURLToPath(import.meta.url)) === invokedPath) {
  const { exitCode, stdout, stderr } = await runCheckRecent(process.argv.slice(2));
  if (stdout) console.log(stdout);
  if (stderr) console.error(stderr);
  process.exitCode = exitCode;
}
