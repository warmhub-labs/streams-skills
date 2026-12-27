// A decision about evidence only. This helper has no authority to submit writes.
export function review({ scores, checks, evidenceReady, eligible }) {
  if (eligible === false) return "abstain";
  if (evidenceReady !== true || !Array.isArray(scores) || scores.length !== 3 ||
      !Array.isArray(checks) || checks.length !== 2) return "pending";
  for (const score of scores) {
    if (!Number.isFinite(score) || score < 0 || score > 1) return "pending";
  }
  for (const check of checks) {
    if (typeof check !== "boolean") return "pending";
  }
  return scores.every(score => score >= 0.90) && checks.every(Boolean)
    ? "qualified" : "abstain";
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
import { request } from "node:http";
import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// Fixed, sanitized reason codes and messages for private JSON run input failures.
// Never interpolate file paths, raw file contents, tokens, or opaque record IDs.
export const PRIVATE_RUN_INPUT_REASONS = Object.freeze({
  "missing-input": "Private run input is missing or empty (pass a readable JSON file path or pipe JSON on stdin).",
  "unreadable-file": "Private run input could not be read.",
  "malformed-input": "Private run input is malformed (expected a valid JSON object matching the required shape).",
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
  "status", "candidates", "rounds", "wall_ms", "tag", "word", "mean",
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

// Validate one Kev JSONL score row (`{ id, status, candidates, rounds, wall_ms }`) without leaking private values.
// Non-"ok" scorer rows (e.g. status: "error" / "timeout") are accepted with optional/partial candidates, rounds,
// and wall_ms so scorer failures leave the item pending instead of exiting 2 as malformed-input.
export function validateKevScoreRow(data) {
  if (!isPlainObject(data)) return invalidField(undefined, "non-object-root");
  for (const field of ["id", "status"]) {
    if (typeof data[field] !== "string" || data[field].trim() === "") {
      return invalidField(field, data[field] === undefined ? "missing-field" : "invalid-type");
    }
  }
  const isOk = data.status === "ok";
  if (isOk || data.candidates !== undefined) {
    if (!Array.isArray(data.candidates)) {
      return invalidField("candidates", data.candidates === undefined ? "missing-field" : "invalid-type");
    }
    for (let i = 0; i < data.candidates.length; i += 1) {
      if (!isPlainObject(data.candidates[i])) return invalidField(`candidates[${i}]`, "invalid-type");
    }
  }
  if (isOk || data.rounds !== undefined) {
    if (!Array.isArray(data.rounds)) {
      return invalidField("rounds", data.rounds === undefined ? "missing-field" : "invalid-type");
    }
    if (isOk && data.rounds.length !== 3) {
      return invalidField("rounds", "invalid-length");
    }
    if (!isOk && data.rounds.length > 3) {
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
  if (isOk || data.wall_ms !== undefined) {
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
  if (typeof kevRow.status === "string" && kevRow.status !== "ok") return [];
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
