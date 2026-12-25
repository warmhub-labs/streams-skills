#!/usr/bin/env node
// Read-only helper for Experiment Suggestion Bot turns.
// Reads JSON input from stdin (empty stdin = {}) so private record names,
// locators, and queries stay off the command line. Writes nothing to the graph.
//
// Usage:
//   node read.mjs <config> <action> [--kit <path>] [--profile <path>] [--instructions-only]
//
// Redirect </dev/null for empty input when stdin is a pipe; reads time out after
// 5000 ms (override with STREAMS_READ_STDIN_TIMEOUT_MS, 1..60000).
//
// Actions and stdin JSON input examples:
//   context : {}  (or {"scope":"working-on"}; empty stdin / </dev/null equals {}; pass --instructions-only or {"instructionsOnly":true} for applicable standing instructions only, omitting topics/lists/primers)
//   inspect : {"savedItem":"resource/..."}
//   notes   : {"savedItems":["resource/..."]}  (array, not "savedItem"; or {"topic":"<slug>","limit":20,"after":"<cursor>"})
//   near    : {"savedItem":"resource/..."}
//   search  : {"query":"<terms>","mode":"hybrid","limit":10}  (mode, limit, cursor, maxSummaryChars optional; per-hit summary defaults to 240 chars with summaryTruncated: true, override maxSummaryChars in 0..4000)
//   content : {"savedItem":"resource/...","outlineOnly":true}  (or {"savedItem":"resource/...","section":"Methods","chunk":0,"chunkChars":12000}; "section" is a non-empty heading title string from outlineOnly untrusted.headings[].title, exact or case-insensitive substring match, not a heading index number)
//
// Run `node read.mjs --help` to print usage and per-action JSON examples.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ACTIONS = new Set(["context", "inspect", "notes", "near", "search", "content"]);
const ACTION_EXAMPLES = {
  context:
    '{}  (or {"scope":"working-on"}; empty stdin / </dev/null equals {}; pass --instructions-only or {"instructionsOnly":true} for applicable standing instructions only, omitting topics/lists/primers)',
  inspect: '{"savedItem":"resource/..."}',
  notes: '{"savedItems":["resource/..."]}  (array, not "savedItem"; or {"topic":"<slug>","limit":20,"after":"<cursor>"})',
  near: '{"savedItem":"resource/..."}',
  search:
    '{"query":"<terms>","mode":"hybrid","limit":10}  (mode, limit, cursor, maxSummaryChars optional; per-hit summary defaults to 240 chars with summaryTruncated: true, override maxSummaryChars in 0..4000)',
  content:
    '{"savedItem":"resource/...","outlineOnly":true}  (or {"savedItem":"resource/...","section":"Methods","chunk":0,"chunkChars":12000}; "section" is a non-empty heading title string from outlineOnly untrusted.headings[].title, exact or case-insensitive substring match, not a heading index number)'
};
const DEFAULT_STDIN_TIMEOUT_MS = 5_000;
const MAX_STDIN_TIMEOUT_MS = 60_000;
const DEFAULT_SEARCH_SUMMARY_CHARS = 240;
const MAX_SEARCH_SUMMARY_CHARS = 4_000;
const SEARCH_HIT_KEYS = ["items", "throughCaptures", "throughSummaries"];
const REFUSAL_RULES = new Set([
  "vocabulary-writer-rule",
  "agent-commentary-rule",
  "list-writer-rule",
  "placement-rule",
  "primer-writer-rule",
  "brief-writer-rule",
  "episode-writer-rule",
  "summary-writer-rule",
  "everything-else-is-refused",
  "standing-instruction",
  "the-persons-own-words",
  "not-a-saved-item",
  "ontology-mismatch",
  "bad-request"
]);
const DEFAULT_JOB_SCOPE = "experiment-suggestion";
const USAGE =
  "usage: node read.mjs <config> <context|inspect|notes|near|search|content> [--kit <path>] [--profile <path>] [--instructions-only]";
const HELP_TEXT = [
  USAGE,
  "",
  "Reads JSON input from stdin (redirect </dev/null for empty input; 5000 ms timeout,",
  "override with STREAMS_READ_STDIN_TIMEOUT_MS in 1..60000). Writes nothing to the graph.",
  "",
  "Per-action stdin JSON examples:",
  ...Object.entries(ACTION_EXAMPLES).map(([name, example]) => `  ${name.padEnd(8)} ${example}`)
].join("\n");
const DEFAULT_PROFILE = join(dirname(fileURLToPath(import.meta.url)), "kit-profile.json");
const DEFAULT_KIT_INDEX = join(
  homedir(),
  ".local",
  "share",
  "streams-kit",
  "current",
  "node_modules",
  "@warmhub",
  "streams-kit",
  "dist",
  "index.js"
);

function fail(code, message, extra) {
  console.error(JSON.stringify(extra ? { error: message, ...extra } : { error: message }));
  process.exit(code);
}

function refusalRule(err) {
  for (const candidate of [err, err && typeof err === "object" ? err.cause : undefined]) {
    if (
      candidate &&
      typeof candidate === "object" &&
      (candidate._tag === "KitRefusal" || candidate.name === "KitRefusal") &&
      typeof candidate.rule === "string" &&
      REFUSAL_RULES.has(candidate.rule)
    ) {
      return candidate.rule;
    }
  }
  return undefined;
}

function resolveStdinTimeoutMs() {
  const raw = process.env.STREAMS_READ_STDIN_TIMEOUT_MS;
  if (raw === undefined || raw === "") return DEFAULT_STDIN_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_STDIN_TIMEOUT_MS) {
    fail(2, `stdin timeout must be an integer between 1 and ${MAX_STDIN_TIMEOUT_MS} ms`);
  }
  return parsed;
}

function readStdin(timeoutMs) {
  return new Promise((resolveStdin, rejectStdin) => {
    const chunks = [];
    let settled = false;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      process.stdin.off("error", onError);
      process.stdin.pause();
      fn(value);
    };
    const onData = (chunk) => chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    const onEnd = () => done(resolveStdin, Buffer.concat(chunks).toString("utf8"));
    const onError = (err) => done(rejectStdin, err);
    const timer = setTimeout(() => {
      done(rejectStdin, new Error("stdin-timeout"));
    }, timeoutMs);
    process.stdin.on("data", onData);
    process.stdin.on("end", onEnd);
    process.stdin.on("error", onError);
    process.stdin.resume();
  });
}

function parseArgs(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP_TEXT);
    process.exit(0);
  }
  let kitArg;
  let profileArg;
  let instructionsOnlyFlag = false;
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--instructions-only") {
      if (instructionsOnlyFlag) fail(2, USAGE, { actions: ACTION_EXAMPLES });
      instructionsOnlyFlag = true;
      continue;
    }
    if (token === "--kit" || token === "--profile") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) fail(2, USAGE, { actions: ACTION_EXAMPLES });
      if (token === "--kit") {
        if (kitArg !== undefined) fail(2, USAGE, { actions: ACTION_EXAMPLES });
        kitArg = value;
      } else {
        if (profileArg !== undefined) fail(2, USAGE, { actions: ACTION_EXAMPLES });
        profileArg = value;
      }
      i++;
      continue;
    }
    if (token.startsWith("--")) fail(2, "unsupported flag");
    positional.push(token);
  }
  const [configArg, action, ...extra] = positional;
  if (!configArg || !action || extra.length > 0 || !ACTIONS.has(action)) {
    fail(2, USAGE, { actions: ACTION_EXAMPLES });
  }
  if (instructionsOnlyFlag && action !== "context") {
    fail(2, "--instructions-only is only supported with the context action", { example: ACTION_EXAMPLES.context });
  }
  return {
    configPath: resolve(configArg),
    action,
    profilePath: resolve(profileArg ?? DEFAULT_PROFILE),
    kitArg,
    instructionsOnlyFlag
  };
}

function resolveKitIndex(kitArg) {
  if (kitArg !== undefined) {
    const candidate = resolve(kitArg);
    if (!existsSync(candidate)) fail(2, "configured streams-kit module was not found");
    const real = realpathSync(candidate);
    if (real.endsWith("/bin.js") || real.endsWith("/streams-kit")) {
      const sibling = join(dirname(real), "index.js");
      if (existsSync(sibling)) return sibling;
    }
    return real;
  }
  const pathEnv = process.env.PATH ?? "";
  const bin = pathEnv
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, "streams-kit"))
    .find(existsSync);
  if (bin) {
    const sibling = join(dirname(realpathSync(bin)), "index.js");
    if (existsSync(sibling)) return sibling;
  }
  if (existsSync(DEFAULT_KIT_INDEX)) return DEFAULT_KIT_INDEX;
  fail(2, "streams-kit runtime was not found; pass --kit or place streams-kit on PATH");
}

async function readJsonStdin(timeoutMs) {
  if (process.stdin.isTTY) return {};
  let raw;
  try {
    raw = (await readStdin(timeoutMs)).trim();
  } catch (err) {
    if (err instanceof Error && err.message === "stdin-timeout") {
      fail(2, "timed out waiting for stdin; close stdin or redirect </dev/null for empty input");
    }
    fail(2, "could not read stdin");
  }
  if (raw === "") return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail(2, "stdin must be a valid JSON object");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    fail(2, "stdin must be a JSON object");
  }
  return parsed;
}

function truncateSummaryText(text, maxChars) {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= maxChars) return { text: flat, truncated: false };
  if (maxChars === 0) return { text: undefined, truncated: true };
  const maxBody = Math.max(0, maxChars - 1);
  let cut = flat.slice(0, maxBody).replace(/[\uD800-\uDBFF]$/, "");
  if (cut.length < flat.length && !/\s/.test(flat.charAt(cut.length))) {
    const space = cut.lastIndexOf(" ");
    if (space > Math.floor(maxBody / 2)) {
      cut = cut.slice(0, space).replace(/[,;:\-\u2013\u2014]+$/, "");
    }
  }
  return { text: `${cut.trimEnd()}…`, truncated: true };
}

function boundSearchHit(hit, maxSummaryChars) {
  if (!hit || typeof hit !== "object") return { hit, truncated: false };
  const untrusted = hit.untrusted;
  if (!untrusted || typeof untrusted !== "object" || typeof untrusted.summary !== "string") {
    return { hit, truncated: false };
  }
  const { text, truncated } = truncateSummaryText(untrusted.summary, maxSummaryChars);
  if (!truncated) return { hit, truncated: false };
  const nextUntrusted = { ...untrusted };
  if (text === undefined) {
    delete nextUntrusted.summary;
  } else {
    nextUntrusted.summary = text;
  }
  return {
    hit: { ...hit, untrusted: nextUntrusted, summaryTruncated: true },
    truncated: true
  };
}

function boundSearchResult(result, maxSummaryChars) {
  if (!result || typeof result !== "object") return result;
  let truncatedHits = 0;
  let changed = false;
  const next = { ...result };
  for (const key of SEARCH_HIT_KEYS) {
    if (!Array.isArray(result[key])) continue;
    next[key] = result[key].map((hit) => {
      const bounded = boundSearchHit(hit, maxSummaryChars);
      if (bounded.truncated) {
        truncatedHits++;
        changed = true;
      }
      return bounded.hit;
    });
  }
  if (!changed) return result;
  return {
    ...next,
    summaryTruncation: { maxSummaryChars, truncatedHits }
  };
}

function resolveProfileJob(profilePath) {
  try {
    const parsed = JSON.parse(readFileSync(profilePath, "utf8"));
    if (parsed && typeof parsed === "object" && typeof parsed.job === "string" && parsed.job.trim() !== "") {
      return parsed.job.trim();
    }
  } catch {
    // Fall back to default job scope if profile cannot be parsed here; runKit validates it.
  }
  return DEFAULT_JOB_SCOPE;
}

function projectInstructionsOnly(result, scope, profileJob) {
  if (!result || typeof result !== "object") return result;
  const trimmedScope = typeof scope === "string" ? scope.trim() : "";
  const allowedScopes =
    trimmedScope !== "" ? new Set(["everything", trimmedScope]) : new Set(["everything", "working-on", profileJob]);
  const rawInstructions = Array.isArray(result.instructions) ? result.instructions : [];
  const instructions = rawInstructions.filter(
    (entry) => entry && typeof entry === "object" && allowedScopes.has(String(entry.appliesTo ?? ""))
  );
  return {
    instructions,
    ...(typeof result.complete === "boolean" ? { complete: result.complete } : {})
  };
}

const { configPath, action, profilePath, kitArg, instructionsOnlyFlag } = parseArgs(process.argv.slice(2));
const stdinTimeoutMs = resolveStdinTimeoutMs();
if (!existsSync(configPath)) fail(2, "reader config file was not found");
if (!existsSync(profilePath)) fail(2, "kit profile file was not found");
const input = await readJsonStdin(stdinTimeoutMs);
const requireString = (field) => {
  const value = input[field];
  if (typeof value !== "string" || value.trim() === "") {
    fail(2, `missing required string field: ${field}`, { example: ACTION_EXAMPLES[action] });
  }
  return value;
};

if (action === "context") {
  if (
    Object.prototype.hasOwnProperty.call(input, "scope") &&
    input.scope !== undefined &&
    typeof input.scope !== "string"
  ) {
    fail(2, 'context "scope" must be a string', { example: ACTION_EXAMPLES.context });
  }
  if (
    Object.prototype.hasOwnProperty.call(input, "instructionsOnly") &&
    input.instructionsOnly !== undefined &&
    typeof input.instructionsOnly !== "boolean"
  ) {
    fail(2, 'context "instructionsOnly" must be a boolean', { example: ACTION_EXAMPLES.context });
  }
  if (instructionsOnlyFlag && input.instructionsOnly === false) {
    fail(2, 'conflicting "--instructions-only" flag and stdin "instructionsOnly": false', {
      example: ACTION_EXAMPLES.context
    });
  }
}
const instructionsOnly = action === "context" && (instructionsOnlyFlag || input.instructionsOnly === true);

if (action === "notes" && Object.prototype.hasOwnProperty.call(input, "savedItem") && input.savedItems === undefined) {
  fail(2, 'notes expects "savedItems" (an array of resource names) or "topic", not "savedItem"', {
    example: ACTION_EXAMPLES.notes
  });
}
if (
  action === "content" &&
  Object.prototype.hasOwnProperty.call(input, "section") &&
  input.section !== undefined &&
  (typeof input.section !== "string" || input.section.trim() === "")
) {
  fail(
    2,
    'content "section" must be a non-empty heading title string from outlineOnly untrusted.headings[].title (exact or case-insensitive substring match, not a heading index number)',
    { example: ACTION_EXAMPLES.content }
  );
}
const savedItem = action === "inspect" || action === "near" || action === "content" ? requireString("savedItem") : undefined;
const query = action === "search" ? requireString("query") : undefined;
let searchMaxSummaryChars = DEFAULT_SEARCH_SUMMARY_CHARS;
if (
  action === "search" &&
  Object.prototype.hasOwnProperty.call(input, "maxSummaryChars") &&
  input.maxSummaryChars !== undefined
) {
  if (
    typeof input.maxSummaryChars !== "number" ||
    !Number.isInteger(input.maxSummaryChars) ||
    input.maxSummaryChars < 0 ||
    input.maxSummaryChars > MAX_SEARCH_SUMMARY_CHARS
  ) {
    fail(2, `search "maxSummaryChars" must be an integer between 0 and ${MAX_SEARCH_SUMMARY_CHARS}`, {
      example: ACTION_EXAMPLES.search
    });
  }
  searchMaxSummaryChars = input.maxSummaryChars;
}

const kitIndex = resolveKitIndex(kitArg);

let runKit;
try {
  ({ runKit } = await import(pathToFileURL(kitIndex).href));
} catch {
  fail(1, "could not load streams-kit module");
}
if (typeof runKit !== "function") fail(1, "streams-kit module does not export runKit");

try {
  const result = await runKit({ configPath, profilePath }, (kit) => {
    switch (action) {
      case "context":
        return kit.read.context(instructionsOnly ? { ...input, instructionsOnly: true } : input);
      case "inspect":
        return kit.read.inspect(savedItem);
      case "notes":
        return kit.read.notes(input);
      case "near":
        return kit.read.near(savedItem);
      case "search":
        return kit.read.search(query, {
          ...(input.mode !== undefined ? { mode: input.mode } : {}),
          ...(input.limit !== undefined ? { limit: input.limit } : {}),
          ...(input.cursor !== undefined ? { cursor: input.cursor } : {})
        });
      case "content":
        return kit.content.read(savedItem, {
          ...(input.outlineOnly !== undefined ? { outlineOnly: input.outlineOnly } : {}),
          ...(input.section !== undefined ? { section: input.section } : {}),
          ...(input.chunk !== undefined ? { chunk: input.chunk } : {}),
          ...(input.chunkChars !== undefined ? { chunkChars: input.chunkChars } : {})
        });
    }
  });
  if (action === "content" && result && typeof result === "object" && result.reason === "section-not-found") {
    fail(
      2,
      'content "section" did not match any heading title; run with {"savedItem":"resource/...","outlineOnly":true} and pass a heading title string from untrusted.headings[].title (exact or case-insensitive substring match, not a heading index number)',
      { reason: "section-not-found", example: ACTION_EXAMPLES.content }
    );
  }
  const output =
    action === "search"
      ? boundSearchResult(result, searchMaxSummaryChars)
      : action === "context" && instructionsOnly
        ? projectInstructionsOnly(result, input.scope, resolveProfileJob(profilePath))
        : result;
  console.log(JSON.stringify(output));
} catch (err) {
  const rule = refusalRule(err);
  if (rule !== undefined) {
    fail(2, "read refused", rule === "bad-request" ? { rule, example: ACTION_EXAMPLES[action] } : { rule });
  }
  fail(1, "read failed");
}
