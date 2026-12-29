#!/usr/bin/env node
// A decision about evidence only. This helper has no authority to submit writes.
export function review({ scores, checks, evidenceReady, eligible }) {
  if (eligible === false) return "abstain";
  if (evidenceReady !== true || !Array.isArray(scores) || scores.length !== 3) return "pending";
  for (const score of scores) {
    if (!Number.isFinite(score) || score < 0 || score > 1) return "pending";
  }
  if (!scores.every(score => score >= 0.90)) return "abstain";
  if (!Array.isArray(checks) || checks.length !== 2) return "pending";
  for (const check of checks) {
    if (typeof check !== "boolean") return "pending";
  }
  return checks.every(Boolean) ? "qualified" : "abstain";
}

export function candidates(ranked) {
  // Keep the original two slots even when a candidate is later ruled out.
  return ranked.slice(0, 2).map(candidate => ({
    ...candidate, decision: review(candidate),
  }));
}

// Aggregate counts only for trace output; never emits private pair identifiers or words.
export function summarizeDecisions(evaluated) {
  const counts = { evaluated: 0, qualified: 0, abstain: 0, pending: 0 };
  if (!Array.isArray(evaluated)) return counts;
  for (const entry of evaluated) {
    counts.evaluated += 1;
    const decision = entry && typeof entry === "object" && typeof entry.decision === "string"
      ? entry.decision
      : review(entry ?? {});
    if (decision === "qualified") counts.qualified += 1;
    else if (decision === "abstain") counts.abstain += 1;
    else counts.pending += 1;
  }
  return counts;
}

// Two fresh requests to the approved local Kev service. Neither sees the
// ranking, the three scores, the other question or the other answer.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { chmod, lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { homedir } from "node:os";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";

// Fixed, sanitized reason codes and messages for private JSON run input failures.
// Never interpolate file paths, raw file contents, tokens, or opaque record IDs.
export const PRIVATE_RUN_INPUT_REASONS = Object.freeze({
  "missing-input": "Private run input is missing or empty (pass a readable JSON file path or pipe JSON on stdin).",
  "unreadable-file": "Private run input could not be read.",
  "malformed-input": "Private run input is malformed (expected a valid JSON object matching the required shape).",
  "unwritable-output": "Private decision output could not be written.",
});

export const PRIVATE_RUN_INPUT_DETAILS = Object.freeze({
  "invalid-argv": "invalid-argv",
  "unknown-flag": "unknown-flag",
  "duplicate-input": "duplicate-input",
  "invalid-json": "invalid-json",
  "non-object-root": "non-object-root",
  "validation-failed": "validation-failed",
  "validator-non-boolean": "validator-non-boolean",
  "missing-field": "missing-field",
  "invalid-type": "invalid-type",
  "invalid-value": "invalid-value",
  "invalid-length": "invalid-length",
  "schema-mismatch": "schema-mismatch",
});

const DEFAULT_STDIN_TIMEOUT_MS = 2000;

const PRIVATE_RUN_INPUT_FS_CODES = new Set([
  "ENOENT", "EACCES", "EPERM", "EISDIR", "ENOTDIR", "ELOOP", "ENAMETOOLONG", "EBUSY", "EMFILE", "ENFILE",
]);

const ALLOWED_FIELD_SEGMENTS = new Set([
  // auto-tagging-snapshot.v1
  "snapshot", "schemaVersion", "generatedAt", "graph", "mode", "cutoff",
  "vocabularyHash", "vocabulary", "counts", "skipReasons", "items", "pending",
  "id", "kind", "createdOnMs", "modality", "provider", "evidenceFingerprint",
  "existingTags", "excludedTags", "candidateTags", "evidenceReady", "readiness",
  "evidence", "untrusted", "stage", "bypassedByGraceWindow", "hasAcquiredText",
  "hasCurrentSummary", "representationKind", "completeness", "reason", "waitingFor",
  "requested", "resolved", "ready", "alreadyReviewed", "missingEvidence", "skipped",
  "unresolved", "dismissed", "beforeCutoff", "missingCreatedOn",
  // Kev score row, manifest, and decision entries
  "kev", "rows", "status", "candidates", "rounds", "wall_ms", "tag", "word", "mean", "score",
  "scores", "checks", "decision", "ranked", "pairId", "itemId",
  "sha256", "checkpoint", "repeats", "threshold", "eligible",
  // acts_find / acts_* private journal
  "version", "updatedAt", "agentAccountId", "delegations", "batches",
  "delegationState", "acts", "expiresAt", "act", "job", "state",
  "itemCount", "selectionIds", "delegation", "applyPending", "lastApplyAttemptAt",
]);

const FIELD_SEGMENT_RE = /^([a-zA-Z0-9_]+)(?:\[\d{1,5}\])?$/;

function sanitizeFieldPath(field) {
  if (typeof field !== "string") return undefined;
  const trimmed = field.trim();
  if (trimmed.length === 0 || trimmed.length > 96) return undefined;
  const segments = trimmed.split(".");
  if (segments.length > 6) return undefined;
  for (const segment of segments) {
    const match = FIELD_SEGMENT_RE.exec(segment);
    if (!match || !ALLOWED_FIELD_SEGMENTS.has(match[1])) return undefined;
  }
  return trimmed;
}

function sanitizeDetail(detail) {
  return typeof detail === "string" && Object.hasOwn(PRIVATE_RUN_INPUT_DETAILS, detail)
    ? PRIVATE_RUN_INPUT_DETAILS[detail]
    : undefined;
}

function privateRunInputFailure(reason, code, meta = {}) {
  const safeReason = Object.hasOwn(PRIVATE_RUN_INPUT_REASONS, reason) ? reason : "malformed-input";
  const safeCode = typeof code === "string" && PRIVATE_RUN_INPUT_FS_CODES.has(code) ? code : undefined;
  const safeField = safeReason === "malformed-input" ? sanitizeFieldPath(meta?.field) : undefined;
  const safeDetail = safeReason === "malformed-input" ? sanitizeDetail(meta?.detail) : undefined;
  return {
    ok: false,
    reason: safeReason,
    ...(safeCode ? { code: safeCode } : {}),
    ...(safeField ? { field: safeField } : {}),
    ...(safeDetail ? { detail: safeDetail } : {}),
    message: PRIVATE_RUN_INPUT_REASONS[safeReason],
    exitCode: 2,
  };
}

export function formatPrivateRunInputError(result) {
  const failure = privateRunInputFailure(result?.reason, result?.code, {
    field: result?.field,
    detail: result?.detail,
  });
  return JSON.stringify({
    ok: false,
    reason: failure.reason,
    ...(failure.code ? { code: failure.code } : {}),
    ...(failure.field ? { field: failure.field } : {}),
    ...(failure.detail ? { detail: failure.detail } : {}),
    message: failure.message,
  });
}

function parsePrivateRunInputArgv(argv) {
  let filePath;
  let explicitStdin = false;
  let optionsEnded = false;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (typeof token !== "string") return { error: "malformed-input", detail: "invalid-argv" };
    if (!optionsEnded && token === "--") {
      optionsEnded = true;
      continue;
    }
    if (!optionsEnded && (token === "--input" || token === "--file" || token === "--input-file")) {
      if (filePath !== undefined || explicitStdin) return { error: "malformed-input", detail: "duplicate-input" };
      const value = argv[i + 1];
      if (typeof value !== "string" || value.trim() === "" || (value.startsWith("--") && value !== "-")) {
        return { error: "missing-input" };
      }
      if (value === "-") explicitStdin = true;
      else filePath = value.trim();
      i += 1;
    } else if (
      !optionsEnded &&
      (token.startsWith("--input=") || token.startsWith("--file=") || token.startsWith("--input-file="))
    ) {
      if (filePath !== undefined || explicitStdin) return { error: "malformed-input", detail: "duplicate-input" };
      const value = token.slice(token.indexOf("=") + 1).trim();
      if (value === "") return { error: "missing-input" };
      if (value === "-") explicitStdin = true;
      else filePath = value;
    } else if (!optionsEnded && token === "-") {
      if (filePath !== undefined || explicitStdin) return { error: "malformed-input", detail: "duplicate-input" };
      explicitStdin = true;
    } else if (!optionsEnded && token.startsWith("-")) {
      return { error: "malformed-input", detail: "unknown-flag" };
    } else {
      if (filePath !== undefined || explicitStdin) return { error: "malformed-input", detail: "duplicate-input" };
      if (token.trim() === "") return { error: "missing-input" };
      filePath = token.trim();
    }
  }
  return { filePath };
}

function readStreamBounded(stream, timeoutMs) {
  return new Promise(resolve => {
    const chunks = [];
    let settled = false;
    let timer;

    const clearIdleTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };

    const cleanup = () => {
      clearIdleTimer();
      stream.removeListener?.("data", onData);
      stream.removeListener?.("end", onEnd);
      stream.removeListener?.("error", onError);
      stream.removeListener?.("close", onClose);
    };

    const finish = result => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onData = chunk => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : Buffer.from(chunk);
      if (buf.length > 0) clearIdleTimer();
      chunks.push(buf);
    };

    const onEnd = () => {
      finish({ ok: true, text: Buffer.concat(chunks).toString("utf8") });
    };

    const onClose = () => {
      finish({ ok: true, text: Buffer.concat(chunks).toString("utf8") });
    };

    const onError = error => {
      finish({ ok: false, reason: "unreadable-file", code: error?.code });
    };

    timer = setTimeout(() => {
      stream.pause?.();
      stream.unref?.();
      finish({ ok: false, reason: "missing-input" });
    }, timeoutMs);

    stream.on("data", onData);
    stream.on("end", onEnd);
    stream.on("error", onError);
    stream.on("close", onClose);
    stream.resume?.();
  });
}

const isPlainObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isStringArray = value => Array.isArray(value) && value.every(entry => typeof entry === "string");
const isFiniteUnitScore = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

function interpretValidatorResult(verdict) {
  if (verdict === true) return { ok: true };
  if (verdict === false) return { ok: false, detail: "validation-failed" };
  if (
    verdict !== null &&
    (typeof verdict === "object" || typeof verdict === "function") &&
    typeof verdict.then === "function"
  ) {
    // Prevent unhandled rejections from crashing Node or leaking raw error messages to stderr.
    try {
      verdict.then(() => {}, () => {});
    } catch {
      // Ignore synchronous getter/then throws; still fail closed below.
    }
    return { ok: false, detail: "validator-non-boolean" };
  }
  if (isPlainObject(verdict) && Object.hasOwn(verdict, "ok")) {
    if (verdict.ok === true) return { ok: true };
    if (verdict.ok === false) {
      return {
        ok: false,
        field: verdict.field,
        detail: verdict.detail ?? "validation-failed",
      };
    }
    return {
      ok: false,
      field: verdict.field,
      detail: "validator-non-boolean",
    };
  }
  return { ok: false, detail: "validator-non-boolean" };
}

function invalidField(field, detail) {
  return { ok: false, field, detail };
}

// Validate `streams-kit auto-tagging-snapshot` (`auto-tagging-snapshot.v1`) output without leaking private values.
export function validateSnapshotInput(data) {
  if (!isPlainObject(data)) return invalidField(undefined, "non-object-root");
  if (data.schemaVersion !== "auto-tagging-snapshot.v1") {
    return invalidField("schemaVersion", data.schemaVersion === undefined ? "missing-field" : "schema-mismatch");
  }
  for (const field of ["generatedAt", "mode", "vocabularyHash"]) {
    if (typeof data[field] !== "string" || data[field].trim() === "") {
      return invalidField(field, data[field] === undefined ? "missing-field" : "invalid-type");
    }
  }
  if (typeof data.graph !== "string") {
    return invalidField("graph", data.graph === undefined ? "missing-field" : "invalid-type");
  }
  if (data.cutoff !== undefined && (typeof data.cutoff !== "string" || data.cutoff.trim() === "")) {
    return invalidField("cutoff", "invalid-type");
  }
  if (!isStringArray(data.vocabulary)) {
    return invalidField("vocabulary", data.vocabulary === undefined ? "missing-field" : "invalid-type");
  }
  if (!isPlainObject(data.counts)) {
    return invalidField("counts", data.counts === undefined ? "missing-field" : "invalid-type");
  }
  if (!isPlainObject(data.skipReasons)) {
    return invalidField("skipReasons", data.skipReasons === undefined ? "missing-field" : "invalid-type");
  }
  if (!Array.isArray(data.items)) {
    return invalidField("items", data.items === undefined ? "missing-field" : "invalid-type");
  }
  for (let i = 0; i < data.items.length; i += 1) {
    const item = data.items[i];
    if (!isPlainObject(item)) return invalidField(`items[${i}]`, "invalid-type");
    for (const field of ["id", "kind", "modality", "evidenceFingerprint", "evidence"]) {
      if (typeof item[field] !== "string" || item[field].trim() === "") {
        return invalidField(`items[${i}].${field}`, item[field] === undefined ? "missing-field" : "invalid-type");
      }
    }
    if (item.createdOnMs !== undefined && (typeof item.createdOnMs !== "number" || !Number.isFinite(item.createdOnMs))) {
      return invalidField(`items[${i}].createdOnMs`, "invalid-type");
    }
    if (item.provider !== undefined && typeof item.provider !== "string") {
      return invalidField(`items[${i}].provider`, "invalid-type");
    }
    if (typeof item.evidenceReady !== "boolean") {
      return invalidField(`items[${i}].evidenceReady`, item.evidenceReady === undefined ? "missing-field" : "invalid-type");
    }
    for (const field of ["existingTags", "excludedTags", "candidateTags"]) {
      if (!isStringArray(item[field])) {
        return invalidField(`items[${i}].${field}`, item[field] === undefined ? "missing-field" : "invalid-type");
      }
    }
    for (const field of ["readiness", "untrusted"]) {
      if (!isPlainObject(item[field])) {
        return invalidField(`items[${i}].${field}`, item[field] === undefined ? "missing-field" : "invalid-type");
      }
    }
  }
  if (!Array.isArray(data.pending)) {
    return invalidField("pending", data.pending === undefined ? "missing-field" : "invalid-type");
  }
  for (let i = 0; i < data.pending.length; i += 1) {
    if (!isPlainObject(data.pending[i])) return invalidField(`pending[${i}]`, "invalid-type");
  }
  return { ok: true };
}

const SCORED_KEV_STATUSES = new Set(["ok", "candidates", "no-candidate"]);

// Validate one Kev JSONL score row (`{ id, status, candidates, rounds, wall_ms }`) without leaking private values.
// Scored rows (`"candidates"`, `"no-candidate"`, and legacy `"ok"`) require 3 rounds, a candidates array, and `wall_ms`.
// Non-scored rows (e.g. status: "insufficient-evidence", "error", "timeout") are accepted with optional/partial
// candidates, rounds, and wall_ms so deferrals and scorer failures leave the item pending instead of exiting 2 as malformed-input.
export function validateKevScoreRow(data) {
  if (!isPlainObject(data)) return invalidField(undefined, "non-object-root");
  for (const field of ["id", "status"]) {
    if (typeof data[field] !== "string" || data[field].trim() === "") {
      return invalidField(field, data[field] === undefined ? "missing-field" : "invalid-type");
    }
  }
  const isScored = SCORED_KEV_STATUSES.has(data.status);
  if (isScored || data.candidates !== undefined) {
    if (!Array.isArray(data.candidates)) {
      return invalidField("candidates", data.candidates === undefined ? "missing-field" : "invalid-type");
    }
    for (let i = 0; i < data.candidates.length; i += 1) {
      if (!isPlainObject(data.candidates[i])) return invalidField(`candidates[${i}]`, "invalid-type");
    }
  }
  if (isScored || data.rounds !== undefined) {
    if (!Array.isArray(data.rounds)) {
      return invalidField("rounds", data.rounds === undefined ? "missing-field" : "invalid-type");
    }
    if (isScored && data.rounds.length !== 3) {
      return invalidField("rounds", "invalid-length");
    }
    if (!isScored && data.rounds.length > 3) {
      return invalidField("rounds", "invalid-length");
    }
    for (let r = 0; r < data.rounds.length; r += 1) {
      const round = data.rounds[r];
      if (!isPlainObject(round)) return invalidField(`rounds[${r}]`, "invalid-type");
      for (const value of Object.values(round)) {
        if (!isFiniteUnitScore(value)) return invalidField(`rounds[${r}]`, "invalid-value");
      }
    }
  }
  if (isScored || data.wall_ms !== undefined) {
    if (typeof data.wall_ms !== "number" || !Number.isFinite(data.wall_ms) || data.wall_ms < 0) {
      return invalidField("wall_ms", data.wall_ms === undefined ? "missing-field" : "invalid-value");
    }
  }
  return { ok: true };
}

// Validate the private `--journal` file written by `acts_find` / `acts_prepare` / `acts_apply`.
export function validateActsJournalInput(data) {
  if (!isPlainObject(data)) return invalidField(undefined, "non-object-root");
  const validVersion =
    (typeof data.version === "number" && Number.isInteger(data.version) && data.version >= 1) ||
    (typeof data.version === "string" && data.version.trim() !== "");
  if (!validVersion) {
    return invalidField("version", data.version === undefined ? "missing-field" : "invalid-value");
  }
  if (typeof data.updatedAt !== "string" || data.updatedAt.trim() === "") {
    return invalidField("updatedAt", data.updatedAt === undefined ? "missing-field" : "invalid-type");
  }
  if (data.agentAccountId !== undefined && (typeof data.agentAccountId !== "string" || data.agentAccountId.trim() === "")) {
    return invalidField("agentAccountId", "invalid-type");
  }
  if (!Array.isArray(data.delegations)) {
    return invalidField("delegations", data.delegations === undefined ? "missing-field" : "invalid-type");
  }
  for (let i = 0; i < data.delegations.length; i += 1) {
    if (!isPlainObject(data.delegations[i])) return invalidField(`delegations[${i}]`, "invalid-type");
  }
  if (!isPlainObject(data.batches)) {
    return invalidField("batches", data.batches === undefined ? "missing-field" : "invalid-type");
  }
  return { ok: true };
}

// Build ranked candidate entries for `candidates()` / `review()` from one snapshot item and its matching Kev score row.
// Preserves original slot positions so excluded or out-of-vocabulary entries stay in place (`eligible: false`) and
// `candidates()` never promotes a 3rd-ranked tag into the top two.
export function rankedCandidatesFromKevRow(snapshotItem, kevRow) {
  if (!isPlainObject(snapshotItem) || !isPlainObject(kevRow) || snapshotItem.id !== kevRow.id) return [];
  if (typeof kevRow.status === "string" && !SCORED_KEV_STATUSES.has(kevRow.status)) return [];
  const excluded = new Set([
    ...(Array.isArray(snapshotItem.existingTags) ? snapshotItem.existingTags : []),
    ...(Array.isArray(snapshotItem.excludedTags) ? snapshotItem.excludedTags : []),
  ]);
  const allowedCandidates = Array.isArray(snapshotItem.candidateTags)
    ? new Set(snapshotItem.candidateTags)
    : undefined;
  const rounds = Array.isArray(kevRow.rounds) ? kevRow.rounds : [];
  const rawCandidates = Array.isArray(kevRow.candidates) ? kevRow.candidates : [];
  const orderedTags = [];
  const seen = new Set();
  for (const entry of rawCandidates) {
    const tag = typeof entry?.tag === "string" ? entry.tag : typeof entry?.word === "string" ? entry.word : undefined;
    if (typeof tag === "string" && tag.trim() !== "" && !seen.has(tag)) {
      seen.add(tag);
      orderedTags.push(tag);
    }
  }
  return orderedTags.map(tag => {
    const scores = rounds.map(round => (isPlainObject(round) ? round[tag] : undefined));
    const inVocabulary = allowedCandidates === undefined || allowedCandidates.has(tag);
    const eligible = !excluded.has(tag) && inVocabulary;
    return {
      pairId: `${snapshotItem.id}:${tag}`,
      itemId: snapshotItem.id,
      tag,
      eligible,
      evidenceReady: snapshotItem.evidenceReady === true,
      scores,
    };
  });
}

export async function readPrivateRunInput(options = {}) {
  let resolvedPath;
  if (Object.hasOwn(options, "filePath") && options.filePath !== undefined) {
    if (typeof options.filePath !== "string" || options.filePath.trim() === "") {
      return privateRunInputFailure("missing-input");
    }
    if (options.filePath.trim() !== "-") resolvedPath = options.filePath.trim();
  } else if (Array.isArray(options.argv)) {
    const parsed = parsePrivateRunInputArgv(options.argv);
    if (parsed.error) return privateRunInputFailure(parsed.error, undefined, { detail: parsed.detail });
    resolvedPath = parsed.filePath;
  }

  let rawText;
  if (resolvedPath !== undefined) {
    try {
      rawText = await readFile(resolvedPath, "utf8");
    } catch (error) {
      return privateRunInputFailure("unreadable-file", error?.code);
    }
  } else {
    const stream = options.stdin ?? process.stdin;
    const isTTY = typeof options.isTTY === "boolean" ? options.isTTY : Boolean(stream?.isTTY);
    if (!stream || isTTY) return privateRunInputFailure("missing-input");
    const timeoutMs =
      typeof options.stdinTimeoutMs === "number" && Number.isFinite(options.stdinTimeoutMs) && options.stdinTimeoutMs > 0
        ? options.stdinTimeoutMs
        : DEFAULT_STDIN_TIMEOUT_MS;
    const streamResult = await readStreamBounded(stream, timeoutMs);
    if (!streamResult.ok) return privateRunInputFailure(streamResult.reason, streamResult.code);
    rawText = streamResult.text;
  }

  rawText = typeof rawText === "string" ? rawText.replace(/^\uFEFF/, "") : "";
  if (rawText.trim().length === 0) {
    return privateRunInputFailure("missing-input");
  }

  let data;
  try {
    data = JSON.parse(rawText);
  } catch {
    return privateRunInputFailure("malformed-input", undefined, { detail: "invalid-json" });
  }

  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return privateRunInputFailure("malformed-input", undefined, { detail: "non-object-root" });
  }

  if (typeof options.validate === "function") {
    try {
      const verdict = interpretValidatorResult(options.validate(data));
      if (!verdict.ok) {
        return privateRunInputFailure("malformed-input", undefined, {
          field: verdict.field,
          detail: verdict.detail,
        });
      }
    } catch {
      return privateRunInputFailure("malformed-input", undefined, { detail: "validation-failed" });
    }
  }

  return { ok: true, data };
}

const directory = join(homedir(), "Library", "Application Support", "Streams Kev");
const socketPath = join(directory, "score.sock");
const checkpoint = "jaredpalmer/kev-4b@6cfce5c2fa4b4bd64026336ab649c5ca78857d52";

function localRequest(body) {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath, agent: false, method: body ? "POST" : "GET",
      path: body ? "/v1/systemone" : "/v1/models",
      headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(90000),
    }, res => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { data += chunk; });
      res.on("error", reject);
      res.on("end", () => {
        if (res.statusCode !== 200) return reject();
        try { resolve(JSON.parse(data)); } catch { reject(); }
      });
    });
    req.on("error", reject);
    req.end(body && JSON.stringify(body));
  });
}

const present = value => typeof value === "string" && value.trim().length > 0;

export async function evidenceChecks({ evidence, tag, assigned, existingTags }) {
  const currentAssigned = assigned ?? existingTags;
  if (!present(evidence) || /^https?:\/\/\S+$/i.test(evidence.trim()) ||
      !present(tag) || !Array.isArray(currentAssigned) || !currentAssigned.every(present)) return [];
  if (currentAssigned.includes(tag)) return [];
  try {
    const dir = await lstat(directory);
    const sock = await lstat(socketPath);
    if (!dir.isDirectory() || !sock.isSocket() || [dir, sock].some(file =>
      file.uid !== process.getuid() || (file.mode & 0o077) !== 0)) return [];
    const model = (await localRequest()).models.find(card => card.name === "kev-latest");
    if (model.backend !== "mlx" || model.run !== checkpoint) return [];
    const state = JSON.stringify({ evidence, existingTags: currentAssigned });
    const topic = JSON.stringify(tag);
    const questions = [
      `Is ${topic} a substantive subject worth indexing separately from existing tags?`,
      `Would a reader searching for ${topic} find useful coverage beyond existing tags?`,
    ];
    const criteria = {
      yes: "The item directly develops the subject and adds distinct retrieval value.",
      no: "Missing, incidental, redundant or uncertain match.",
    };
    return await Promise.all(questions.map(async instructions => {
      const result = await localRequest({ model: model.name, state,
        questions: { review: { type: "choice", instructions, criteria } } });
      const answer = result.answers.review;
      if (result.model !== model.name || result.truncated || result.usage?.truncated ||
          answer.type !== "choice" || !["yes", "no"].includes(answer.choice)) {
        throw Error("Unavailable evidence check");
      }
      return answer.choice === "yes";
    }));
  } catch {
    return [];
  }
}

export const AUTO_TAGGING_DECISIONS_SCHEMA_VERSION = "auto-tagging-decisions.v1";

const expandHome = value => (value === "~" || value.startsWith("~/") ? homedir() + value.slice(1) : value);

export function parseDecideArgv(argv) {
  if (!Array.isArray(argv)) return privateRunInputFailure("malformed-input", undefined, { detail: "invalid-argv" });
  let idx = 0;
  if (argv[0] === "decide") {
    idx = 1;
  } else if (typeof argv[0] === "string" && !argv[0].startsWith("-")) {
    return privateRunInputFailure("malformed-input", undefined, { detail: "unknown-flag" });
  }
  let snapshotFile;
  const kevFiles = [];
  let outputFile;
  for (; idx < argv.length; idx += 1) {
    const token = argv[idx];
    if (typeof token !== "string") return privateRunInputFailure("malformed-input", undefined, { detail: "invalid-argv" });
    let flag = token;
    let value;
    let hasInlineValue = false;
    const eqIndex = token.indexOf("=");
    if (token.startsWith("--") && eqIndex !== -1) {
      flag = token.slice(0, eqIndex);
      value = token.slice(eqIndex + 1);
      hasInlineValue = true;
    }
    const readFlagValue = () => {
      const raw = hasInlineValue ? value : argv[idx + 1];
      if (!hasInlineValue) idx += 1;
      if (typeof raw !== "string" || raw.trim() === "" || (!hasInlineValue && raw.startsWith("--"))) {
        return undefined;
      }
      return expandHome(raw.trim());
    };
    if (flag === "--snapshot-file" || flag === "--snapshot") {
      if (snapshotFile !== undefined) {
        return privateRunInputFailure("malformed-input", undefined, { detail: "duplicate-input" });
      }
      const parsed = readFlagValue();
      if (parsed === undefined) return privateRunInputFailure("missing-input");
      snapshotFile = parsed;
    } else if (flag === "--kev-file" || flag === "--kev") {
      const parsed = readFlagValue();
      if (parsed === undefined) return privateRunInputFailure("missing-input");
      kevFiles.push(parsed);
    } else if (flag === "--output" || flag === "--output-file") {
      if (outputFile !== undefined) {
        return privateRunInputFailure("malformed-input", undefined, { detail: "duplicate-input" });
      }
      const parsed = readFlagValue();
      if (parsed === undefined) return privateRunInputFailure("missing-input");
      outputFile = parsed;
    } else {
      return privateRunInputFailure("malformed-input", undefined, { detail: "unknown-flag" });
    }
  }
  if (snapshotFile === undefined || kevFiles.length === 0 || outputFile === undefined) {
    return privateRunInputFailure("missing-input");
  }
  return { ok: true, snapshotFile, kevFiles, outputFile };
}

// Read one Kev score file: single JSON row object, JSON array of row objects, or JSONL of row objects.
export async function readKevScoreRowsFile(filePath) {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    return privateRunInputFailure("missing-input");
  }
  let rawText;
  try {
    rawText = await readFile(filePath, "utf8");
  } catch (error) {
    return privateRunInputFailure("unreadable-file", error?.code);
  }
  rawText = rawText.replace(/^\uFEFF/, "");
  if (rawText.trim().length === 0) {
    return privateRunInputFailure("missing-input");
  }
  let rows;
  let multiRow = false;
  try {
    const parsed = JSON.parse(rawText);
    if (Array.isArray(parsed)) {
      rows = parsed;
      multiRow = true;
    } else if (isPlainObject(parsed)) {
      rows = [parsed];
    } else {
      return privateRunInputFailure("malformed-input", undefined, { detail: "non-object-root" });
    }
  } catch {
    const lines = rawText.split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 0);
    rows = [];
    multiRow = true;
    for (let i = 0; i < lines.length; i += 1) {
      let parsedLine;
      try {
        parsedLine = JSON.parse(lines[i]);
      } catch {
        return privateRunInputFailure("malformed-input", undefined, { field: `rows[${i}]`, detail: "invalid-json" });
      }
      if (!isPlainObject(parsedLine)) {
        return privateRunInputFailure("malformed-input", undefined, { field: `rows[${i}]`, detail: "non-object-root" });
      }
      rows.push(parsedLine);
    }
  }
  for (let i = 0; i < rows.length; i += 1) {
    const verdict = validateKevScoreRow(rows[i]);
    if (!verdict.ok) {
      const field = multiRow
        ? (verdict.field ? `rows[${i}].${verdict.field}` : `rows[${i}]`)
        : verdict.field;
      return privateRunInputFailure("malformed-input", undefined, {
        field,
        detail: verdict.detail ?? "validation-failed",
      });
    }
  }
  return { ok: true, rows };
}

async function writePrivateJsonAtomic(targetPath, value) {
  const resolved = resolvePath(targetPath);
  try {
    const existing = await lstat(resolved);
    if (!existing.isFile()) {
      return privateRunInputFailure("unwritable-output", existing.isDirectory() ? "EISDIR" : "ELOOP");
    }
  } catch (error) {
    if (error?.code !== "ENOENT") {
      return privateRunInputFailure("unwritable-output", error?.code);
    }
  }
  const dir = dirname(resolved);
  const tempPath = `${resolved}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    if (process.platform !== "win32") await chmod(tempPath, 0o600);
    await rename(tempPath, resolved);
    return { ok: true };
  } catch (error) {
    await unlink(tempPath).catch(() => {});
    return privateRunInputFailure("unwritable-output", error?.code);
  }
}

// Directly evaluate a validated `auto-tagging-snapshot.v1` object and validated Kev score rows.
export async function decideFromSnapshotAndKev({
  snapshot,
  kevRows,
  checkEvidence = evidenceChecks,
  generatedAt = new Date().toISOString(),
}) {
  const snapVerdict = validateSnapshotInput(snapshot);
  if (!snapVerdict.ok) {
    return privateRunInputFailure("malformed-input", undefined, {
      field: snapVerdict.field,
      detail: snapVerdict.detail ?? "validation-failed",
    });
  }
  if (!Array.isArray(kevRows)) {
    return privateRunInputFailure("malformed-input", undefined, { field: "rows", detail: "invalid-type" });
  }
  const kevById = new Map();
  for (let i = 0; i < kevRows.length; i += 1) {
    const row = kevRows[i];
    const rowVerdict = validateKevScoreRow(row);
    if (!rowVerdict.ok) {
      return privateRunInputFailure("malformed-input", undefined, {
        field: rowVerdict.field ? `rows[${i}].${rowVerdict.field}` : `rows[${i}]`,
        detail: rowVerdict.detail ?? "validation-failed",
      });
    }
    if (kevById.has(row.id)) {
      return privateRunInputFailure("malformed-input", undefined, {
        field: `rows[${i}].id`,
        detail: "duplicate-input",
      });
    }
    kevById.set(row.id, row);
  }

  const matchedIds = new Set();
  const itemDecisions = [];
  const allEvaluatedCandidates = [];
  const tagToIds = new Map();
  let itemsQualified = 0;
  let itemsAbstained = 0;
  let itemsPending = 0;
  let kevInsufficientEvidence = 0;
  let kevNonOk = 0;
  let missingKevRows = 0;

  for (const snapshotItem of snapshot.items) {
    const kevRow = kevById.get(snapshotItem.id);
    if (kevRow === undefined) {
      missingKevRows += 1;
      itemsPending += 1;
      itemDecisions.push({
        id: snapshotItem.id,
        evidenceFingerprint: snapshotItem.evidenceFingerprint,
        status: "pending",
        pendingReason: "missing-kev-row",
        kevStatus: "missing",
        qualifiedTags: [],
        rejectedTags: [],
        candidates: [],
      });
      continue;
    }
    matchedIds.add(snapshotItem.id);
    if (kevRow.status === "insufficient-evidence") {
      kevInsufficientEvidence += 1;
      itemsPending += 1;
      itemDecisions.push({
        id: snapshotItem.id,
        evidenceFingerprint: snapshotItem.evidenceFingerprint,
        status: "pending",
        pendingReason: "insufficient-evidence",
        kevStatus: kevRow.status,
        qualifiedTags: [],
        rejectedTags: [],
        candidates: [],
      });
      continue;
    }
    if (!SCORED_KEV_STATUSES.has(kevRow.status)) {
      kevNonOk += 1;
      itemsPending += 1;
      itemDecisions.push({
        id: snapshotItem.id,
        evidenceFingerprint: snapshotItem.evidenceFingerprint,
        status: "pending",
        pendingReason: "kev-non-ok",
        kevStatus: kevRow.status,
        qualifiedTags: [],
        rejectedTags: [],
        candidates: [],
      });
      continue;
    }

    const ranked = rankedCandidatesFromKevRow(snapshotItem, kevRow);
    const prepared = [];
    for (let slot = 0; slot < ranked.length; slot += 1) {
      const entry = ranked[slot];
      const clearedScores =
        slot < 2 &&
        entry.eligible === true &&
        entry.evidenceReady === true &&
        Array.isArray(entry.scores) &&
        entry.scores.length === 3 &&
        entry.scores.every(s => typeof s === "number" && Number.isFinite(s) && s >= 0.90);
      if (clearedScores) {
        const checks = await checkEvidence({
          evidence: snapshotItem.evidence,
          tag: entry.tag,
          assigned: snapshotItem.existingTags,
        });
        prepared.push({ ...entry, checks });
      } else {
        prepared.push(entry);
      }
    }

    const evaluated = candidates(prepared);
    allEvaluatedCandidates.push(...evaluated);
    const qualifiedTags = [];
    const rejectedTags = [];
    let hasPending = false;
    let checksUnavailable = false;
    for (const entry of evaluated) {
      if (entry.decision === "qualified") {
        qualifiedTags.push(entry.tag);
        const list = tagToIds.get(entry.tag) ?? [];
        list.push(snapshotItem.id);
        tagToIds.set(entry.tag, list);
      } else if (entry.decision === "pending") {
        hasPending = true;
        const scoresValid =
          Array.isArray(entry.scores) &&
          entry.scores.length === 3 &&
          entry.scores.every(s => typeof s === "number" && Number.isFinite(s) && s >= 0.90);
        if (scoresValid) checksUnavailable = true;
      } else if (entry.eligible !== false) {
        rejectedTags.push(entry.tag);
      }
    }

    let status;
    let pendingReason;
    if (hasPending) {
      status = "pending";
      pendingReason = checksUnavailable ? "evidence-checks-unavailable" : "incomplete-scores";
      itemsPending += 1;
    } else if (qualifiedTags.length > 0) {
      status = "qualified";
      itemsQualified += 1;
    } else {
      status = "abstained";
      itemsAbstained += 1;
    }

    itemDecisions.push({
      id: snapshotItem.id,
      evidenceFingerprint: snapshotItem.evidenceFingerprint,
      status,
      ...(pendingReason ? { pendingReason } : {}),
      kevStatus: kevRow.status,
      qualifiedTags,
      rejectedTags,
      candidates: evaluated,
    });
  }

  let unmatchedKevRows = 0;
  for (const id of kevById.keys()) {
    if (!matchedIds.has(id)) unmatchedKevRows += 1;
  }

  const candidateCounts = summarizeDecisions(allEvaluatedCandidates);
  const tagGroups = [...tagToIds.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([tag, itemIds]) => ({ tag, itemIds }));

  const summary = {
    items: snapshot.items.length,
    snapshotPending: snapshot.pending.length,
    evaluated: candidateCounts.evaluated,
    qualified: candidateCounts.qualified,
    abstain: candidateCounts.abstain,
    pending: candidateCounts.pending,
    itemsQualified,
    itemsAbstained,
    itemsPending,
    kevRows: kevRows.length,
    kevInsufficientEvidence,
    kevNonOk,
    missingKevRows,
    unmatchedKevRows,
    tagsToApply: tagGroups.length,
  };

  const artifact = {
    schemaVersion: AUTO_TAGGING_DECISIONS_SCHEMA_VERSION,
    generatedAt,
    graph: snapshot.graph,
    vocabularyHash: snapshot.vocabularyHash,
    summary,
    items: itemDecisions,
    pending: snapshot.pending,
    tagGroups,
  };

  return { ok: true, artifact, summary };
}

// Run the direct decision CLI: `node review.mjs decide --snapshot-file <path> --kev-file <path> [--kev-file <path>...] --output <path>`.
// Stdout carries only privacy-safe aggregate counts; stderr carries sanitized JSON errors on exit 2.
export async function runDecideCli(argv, options = {}) {
  const parsed = parseDecideArgv(argv);
  if (!parsed.ok) {
    return { exitCode: parsed.exitCode, stdout: "", stderr: formatPrivateRunInputError(parsed) };
  }

  const snapResult = await readPrivateRunInput({
    filePath: parsed.snapshotFile,
    validate: validateSnapshotInput,
  });
  if (!snapResult.ok) {
    return { exitCode: snapResult.exitCode, stdout: "", stderr: formatPrivateRunInputError(snapResult) };
  }

  const kevRows = [];
  for (const kevFile of parsed.kevFiles) {
    const kevResult = await readKevScoreRowsFile(kevFile);
    if (!kevResult.ok) {
      return { exitCode: kevResult.exitCode, stdout: "", stderr: formatPrivateRunInputError(kevResult) };
    }
    kevRows.push(...kevResult.rows);
  }

  const decided = await decideFromSnapshotAndKev({
    snapshot: snapResult.data,
    kevRows,
    checkEvidence: options.checkEvidence,
    generatedAt: options.generatedAt,
  });
  if (!decided.ok) {
    return { exitCode: decided.exitCode, stdout: "", stderr: formatPrivateRunInputError(decided) };
  }

  const written = await writePrivateJsonAtomic(parsed.outputFile, decided.artifact);
  if (!written.ok) {
    return { exitCode: written.exitCode, stdout: "", stderr: formatPrivateRunInputError(written) };
  }

  return {
    exitCode: 0,
    stdout: JSON.stringify({
      ok: true,
      schemaVersion: AUTO_TAGGING_DECISIONS_SCHEMA_VERSION,
      outputWritten: true,
      ...decided.summary,
    }),
    stderr: "",
  };
}

const SNAPSHOT_ITEM_ID_RE = /^[0-9a-f]{32}$/;
const MAX_SNAPSHOT_ITEM_IDS = 40;
const MIN_SNAPSHOT_CHUNK_CHARS = 500;
const MAX_SNAPSHOT_CHUNK_CHARS = 64000;

function resolveKitCommand(kit = process.env.STREAMS_KIT_BIN) {
  const target = kit && kit.trim() !== "" ? expandHome(kit.trim()) : "streams-kit";
  return /\.[cm]?js$/.test(target) ? [process.execPath, [target]] : [target, []];
}

// Parse CLI arguments for `node review.mjs snapshot --output <path> (--item-id <32-hex>... | --input-file <path> | --recent-captures <1..40>) [--progress-file <path>] [--cutoff <iso>] [--chunk-chars <n>] [--kit <path>]`.
export function parseSnapshotArgv(argv) {
  if (!Array.isArray(argv)) return privateRunInputFailure("missing-input");
  const args = argv[0] === "snapshot" ? argv.slice(1) : argv.slice();
  if (args.length === 0) return privateRunInputFailure("missing-input");

  let outputFile;
  let inputFile;
  let progressFile;
  let cutoff;
  let recentCaptures;
  let chunkChars;
  let kit;
  const itemIds = [];

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (typeof token !== "string" || !token.startsWith("--")) {
      return privateRunInputFailure("malformed-input", undefined, { detail: "invalid-argv" });
    }
    const eqIndex = token.indexOf("=");
    const flag = eqIndex >= 0 ? token.slice(0, eqIndex) : token;
    const readFlagValue = () => {
      if (eqIndex >= 0) {
        const inline = token.slice(eqIndex + 1).trim();
        return inline.length > 0 ? inline : undefined;
      }
      const next = args[i + 1];
      if (typeof next !== "string" || next.trim().length === 0 || next.startsWith("--")) {
        return undefined;
      }
      i += 1;
      return next.trim();
    };

    if (flag === "--output" || flag === "--output-file") {
      if (outputFile !== undefined) return privateRunInputFailure("malformed-input", undefined, { detail: "duplicate-input" });
      const parsed = readFlagValue();
      if (parsed === undefined) return privateRunInputFailure("missing-input");
      outputFile = expandHome(parsed);
    } else if (flag === "--input-file") {
      if (inputFile !== undefined) return privateRunInputFailure("malformed-input", undefined, { detail: "duplicate-input" });
      const parsed = readFlagValue();
      if (parsed === undefined) return privateRunInputFailure("missing-input");
      inputFile = expandHome(parsed);
    } else if (flag === "--item-id" || flag === "--itemId") {
      const parsed = readFlagValue();
      if (parsed === undefined) return privateRunInputFailure("missing-input");
      if (!SNAPSHOT_ITEM_ID_RE.test(parsed)) {
        return privateRunInputFailure("malformed-input", undefined, { field: "itemId", detail: "invalid-value" });
      }
      itemIds.push(parsed);
    } else if (flag === "--progress-file") {
      if (progressFile !== undefined) return privateRunInputFailure("malformed-input", undefined, { detail: "duplicate-input" });
      const parsed = readFlagValue();
      if (parsed === undefined) return privateRunInputFailure("missing-input");
      progressFile = expandHome(parsed);
    } else if (flag === "--cutoff") {
      if (cutoff !== undefined) return privateRunInputFailure("malformed-input", undefined, { detail: "duplicate-input" });
      const parsed = readFlagValue();
      if (parsed === undefined) return privateRunInputFailure("missing-input");
      cutoff = parsed;
    } else if (flag === "--recent-captures" || flag === "--recentCaptures") {
      if (recentCaptures !== undefined) return privateRunInputFailure("malformed-input", undefined, { detail: "duplicate-input" });
      const parsed = readFlagValue();
      if (parsed === undefined) return privateRunInputFailure("missing-input");
      const num = Number(parsed);
      if (!Number.isInteger(num) || num < 1 || num > MAX_SNAPSHOT_ITEM_IDS) {
        return privateRunInputFailure("malformed-input", undefined, { detail: "invalid-value" });
      }
      recentCaptures = num;
    } else if (flag === "--chunk-chars" || flag === "--chunkChars") {
      if (chunkChars !== undefined) return privateRunInputFailure("malformed-input", undefined, { detail: "duplicate-input" });
      const parsed = readFlagValue();
      if (parsed === undefined) return privateRunInputFailure("missing-input");
      const num = Number(parsed);
      if (!Number.isInteger(num) || num < MIN_SNAPSHOT_CHUNK_CHARS || num > MAX_SNAPSHOT_CHUNK_CHARS) {
        return privateRunInputFailure("malformed-input", undefined, { detail: "invalid-value" });
      }
      chunkChars = num;
    } else if (flag === "--kit") {
      if (kit !== undefined) return privateRunInputFailure("malformed-input", undefined, { detail: "duplicate-input" });
      const parsed = readFlagValue();
      if (parsed === undefined) return privateRunInputFailure("missing-input");
      kit = expandHome(parsed);
    } else {
      return privateRunInputFailure("malformed-input", undefined, { detail: "unknown-flag" });
    }
  }

  if (outputFile === undefined) {
    return privateRunInputFailure("missing-input");
  }
  const uniqueItemIds = [...new Set(itemIds)];
  if (uniqueItemIds.length > MAX_SNAPSHOT_ITEM_IDS) {
    return privateRunInputFailure("malformed-input", undefined, { field: "items", detail: "invalid-length" });
  }
  const hasItemIds = uniqueItemIds.length > 0;
  const hasInputFile = inputFile !== undefined;
  const hasRecent = recentCaptures !== undefined;
  if (hasRecent && (hasItemIds || hasInputFile)) {
    return privateRunInputFailure("malformed-input", undefined, { detail: "invalid-value" });
  }
  if (!hasRecent && !hasItemIds && !hasInputFile) {
    return privateRunInputFailure("missing-input");
  }

  return {
    ok: true,
    outputFile,
    ...(hasItemIds ? { itemIds: uniqueItemIds } : {}),
    ...(hasInputFile ? { inputFile } : {}),
    ...(hasRecent ? { recentCaptures } : {}),
    ...(progressFile !== undefined ? { progressFile } : {}),
    ...(cutoff !== undefined ? { cutoff } : {}),
    ...(chunkChars !== undefined ? { chunkChars } : {}),
    ...(kit !== undefined ? { kit } : {}),
  };
}

function sanitizeSnapshotSummary(raw) {
  if (!isPlainObject(raw) || raw.ok !== true) return undefined;
  const out = { ok: true };
  if (typeof raw.schemaVersion === "string") out.schemaVersion = raw.schemaVersion;
  if (typeof raw.mode === "string") out.mode = raw.mode;
  if (typeof raw.snapshotWritten === "boolean") out.snapshotWritten = raw.snapshotWritten;
  if (typeof raw.snapshotPath === "string") out.snapshotPath = raw.snapshotPath;
  if (typeof raw.vocabularyCount === "number" && Number.isFinite(raw.vocabularyCount)) {
    out.vocabularyCount = raw.vocabularyCount;
  }
  if (isPlainObject(raw.counts)) {
    const counts = {};
    for (const key of ["requested", "resolved", "ready", "alreadyReviewed", "missingEvidence", "skipped"]) {
      if (typeof raw.counts[key] === "number" && Number.isFinite(raw.counts[key])) {
        counts[key] = raw.counts[key];
      }
    }
    out.counts = counts;
  }
  for (const key of ["ready", "alreadyReviewed", "missingEvidence", "skipped"]) {
    if (typeof raw[key] === "number" && Number.isFinite(raw[key])) {
      out[key] = raw[key];
    }
  }
  if (isPlainObject(raw.skipReasons)) {
    const skipReasons = {};
    for (const key of ["unresolved", "dismissed", "beforeCutoff", "missingCreatedOn"]) {
      if (typeof raw.skipReasons[key] === "number" && Number.isFinite(raw.skipReasons[key])) {
        skipReasons[key] = raw.skipReasons[key];
      }
    }
    out.skipReasons = skipReasons;
  }
  return out;
}

// Create the mode-0600 snapshot input file (when `--item-id` is supplied) and invoke
// `streams-kit auto-tagging-snapshot` without any shell or redirections.
// Stdout carries only privacy-safe aggregate counts; stderr carries sanitized JSON errors.
export async function runSnapshotCli(argv, options = {}) {
  const parsed = parseSnapshotArgv(argv);
  if (!parsed.ok) {
    return { exitCode: parsed.exitCode, stdout: "", stderr: formatPrivateRunInputError(parsed) };
  }

  const resolvedOutput = resolvePath(parsed.outputFile);
  let resolvedInputFile = parsed.inputFile !== undefined ? resolvePath(parsed.inputFile) : undefined;

  if (parsed.itemIds !== undefined) {
    if (resolvedInputFile === undefined) {
      resolvedInputFile = `${resolvedOutput}.input.json`;
    }
    if (resolvedInputFile === resolvedOutput) {
      return {
        exitCode: 2,
        stdout: "",
        stderr: formatPrivateRunInputError(privateRunInputFailure("malformed-input", undefined, { detail: "invalid-value" })),
      };
    }
    const written = await writePrivateJsonAtomic(resolvedInputFile, { itemIds: parsed.itemIds });
    if (!written.ok) {
      return { exitCode: written.exitCode, stdout: "", stderr: formatPrivateRunInputError(written) };
    }
  } else if (resolvedInputFile !== undefined) {
    let stat;
    try {
      stat = await lstat(resolvedInputFile);
    } catch (error) {
      return {
        exitCode: 2,
        stdout: "",
        stderr: formatPrivateRunInputError(privateRunInputFailure("unreadable-file", error?.code)),
      };
    }
    if (!stat.isFile()) {
      return {
        exitCode: 2,
        stdout: "",
        stderr: formatPrivateRunInputError(privateRunInputFailure("unreadable-file", stat.isDirectory() ? "EISDIR" : "ELOOP")),
      };
    }
    if (process.platform !== "win32" && (stat.mode & 0o077) !== 0) {
      return {
        exitCode: 2,
        stdout: "",
        stderr: formatPrivateRunInputError(privateRunInputFailure("unreadable-file", "EPERM")),
      };
    }
  }

  const kitArgs = ["auto-tagging-snapshot", "--output", resolvedOutput];
  if (resolvedInputFile !== undefined) {
    kitArgs.push("--input-file", resolvedInputFile);
  } else if (parsed.recentCaptures !== undefined) {
    kitArgs.push("--recent-captures", String(parsed.recentCaptures));
  }
  if (parsed.progressFile !== undefined) {
    kitArgs.push("--progress-file", resolvePath(parsed.progressFile));
  }
  if (parsed.cutoff !== undefined) {
    kitArgs.push("--cutoff", parsed.cutoff);
  }
  if (parsed.chunkChars !== undefined) {
    kitArgs.push("--chunk-chars", String(parsed.chunkChars));
  }

  const spawn = options.spawn ?? spawnSync;
  const [command, prefix] = resolveKitCommand(parsed.kit ?? options.kit);
  const result = spawn(command, [...prefix, ...kitArgs], {
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "ignore"],
    env: options.env ?? process.env,
  });

  if (result.error || typeof result.status !== "number") {
    return {
      exitCode: 1,
      stdout: "",
      stderr: JSON.stringify({ ok: false, code: "kit-unavailable" }),
    };
  }

  const rawStdout = (result.stdout ?? "").trim();
  let parsedStdout;
  if (rawStdout.length > 0) {
    try {
      parsedStdout = JSON.parse(rawStdout);
    } catch {
      parsedStdout = undefined;
    }
  }

  if (result.status === 0) {
    const summary = sanitizeSnapshotSummary(parsedStdout);
    if (summary !== undefined) {
      return { exitCode: 0, stdout: JSON.stringify(summary), stderr: "" };
    }
    return {
      exitCode: 1,
      stdout: "",
      stderr: JSON.stringify({ ok: false, code: "snapshot-invalid-output" }),
    };
  }

  if (
    result.status === 2 &&
    isPlainObject(parsedStdout) &&
    isPlainObject(parsedStdout.refused) &&
    typeof parsedStdout.refused.rule === "string" &&
    typeof parsedStdout.refused.why === "string"
  ) {
    return {
      exitCode: 2,
      stdout: JSON.stringify({
        ok: false,
        refused: { rule: parsedStdout.refused.rule, why: parsedStdout.refused.why },
      }),
      stderr: "",
    };
  }

  return {
    exitCode: result.status,
    stdout: "",
    stderr: JSON.stringify({ ok: false, code: "snapshot-failed" }),
  };
}

export async function runReviewCli(argv, options = {}) {
  if (Array.isArray(argv) && argv[0] === "snapshot") {
    return runSnapshotCli(argv, options);
  }
  return runDecideCli(argv, options);
}

const invokedPath = (() => {
  try {
    return process.argv[1] ? realpathSync(process.argv[1]) : undefined;
  } catch {
    return undefined;
  }
})();
if (invokedPath !== undefined && realpathSync(fileURLToPath(import.meta.url)) === invokedPath) {
  runReviewCli(process.argv.slice(2)).then(
    ({ exitCode, stdout, stderr }) => {
      if (stdout) process.stdout.write(`${stdout}\n`);
      if (stderr) process.stderr.write(`${stderr}\n`);
      process.exitCode = exitCode;
    },
    () => {
      process.stderr.write(`${formatPrivateRunInputError({ reason: "malformed-input" })}\n`);
      process.exitCode = 2;
    }
  );
}
