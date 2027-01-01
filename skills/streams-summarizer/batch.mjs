import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Keep in sync with summaryCoverageFromInspect in summaries.ts.
// kit.read.inspect omits untrusted.summary when no visible current summary exists.
export function summaryCoverageFromInspect(detail) {
  if (detail === null || typeof detail !== "object" || Array.isArray(detail)) return "unknown";
  const untrusted = detail.untrusted;
  if (untrusted === null || typeof untrusted !== "object" || Array.isArray(untrusted)) return "unknown";
  const summary = untrusted.summary;
  if (summary === undefined || summary === null) return "missing";
  if (typeof summary === "object" && !Array.isArray(summary)) {
    const hasText = typeof summary.text === "string" && summary.text.trim() !== "";
    const hasRecord = typeof summary.record === "string" && summary.record.trim() !== "";
    if (hasText || hasRecord) return "visible";
  }
  return "unknown";
}

function isKitRefusal(error) {
  return (
    error !== null &&
    typeof error === "object" &&
    (error._tag === "KitRefusal" || error.name === "KitRefusal")
  );
}

const EFFECT_V3_TYPE_ID = Symbol.for("effect/Effect");

function isUnevaluatedEffect(value) {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    ("~effect/Effect" in value || EFFECT_V3_TYPE_ID in value)
  );
}

function isProgrammingOrContractError(error) {
  if (
    error instanceof TypeError ||
    error instanceof ReferenceError ||
    error instanceof SyntaxError ||
    error instanceof RangeError
  ) {
    return true;
  }
  if (error !== null && typeof error === "object") {
    if (
      error._tag === "KitInvalidCallbackError" ||
      error.name === "KitInvalidCallbackError" ||
      error.code === "invalid_kit_callback" ||
      error.code === "unevaluated_effect_reader" ||
      error.code === "invalid_coverage_reader"
    ) {
      return true;
    }
  }
  return false;
}

// Keep in sync with summaryCoverageEffect in summaries.ts.
// Check visible summary coverage via an async/Promise inspect reader. Rethrows
// KitRefusal (including ontology-mismatch) and programming/contract errors
// (including unevaluated Effect readers, TypeError, ReferenceError, SyntaxError,
// RangeError, and KitInvalidCallbackError) so callers never swallow defects or
// rule refusals; maps operational/read failures and unavailable reads to
// "unknown" without private data.
export async function checkSummaryCoverage(inspectItem, resource) {
  if (typeof inspectItem !== "function") {
    throw Object.assign(
      new TypeError("checkSummaryCoverage requires an async/Promise inspectItem function."),
      { stage: "coverage", code: "invalid_coverage_reader" }
    );
  }
  if (typeof resource !== "string" || resource.trim() === "") return "unknown";
  try {
    const detail = await inspectItem(resource);
    if (isUnevaluatedEffect(detail)) {
      throw Object.assign(
        new TypeError(
          "checkSummaryCoverage received an unevaluated Effect instead of an inspect result. Use summaryCoverageEffect inside runKit for Effect readers, or pass an async/Promise inspectItem function."
        ),
        { stage: "coverage", code: "unevaluated_effect_reader" }
      );
    }
    return summaryCoverageFromInspect(detail);
  } catch (error) {
    if (isKitRefusal(error) || isProgrammingOrContractError(error)) throw error;
    return "unknown";
  }
}

const VALID_COMPLETENESS = new Set(["whole", "cut-short", "not-recorded"]);
const KNOWN_COVERAGE = new Set(["missing", "visible"]);
const ALL_COVERAGE = new Set(["missing", "visible", "unknown"]);

// Validate and project selected summary batch items for split chunk handoffs.
// Preserves exact item order and known coverage ("missing" | "visible") from
// the validated batch so child workers never re-select or re-check coverage.
// Rejects absent or invalid coverage when requireKnownCoverage is true (default).
export function projectSummaryChunk(items, options = {}) {
  const { requireKnownCoverage = true } = options ?? {};
  if (!Array.isArray(items)) {
    throw Object.assign(new TypeError("Invalid summary chunk items"), {
      stage: "handoff",
      code: "invalid_chunk_items",
    });
  }
  const seen = new Set();
  const projected = [];
  for (const item of items) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      throw Object.assign(new TypeError("Invalid summary chunk item"), {
        stage: "handoff",
        code: "invalid_chunk_item",
      });
    }
    if (typeof item.resource !== "string" || item.resource.trim() === "") {
      throw Object.assign(new TypeError("Invalid summary chunk item resource"), {
        stage: "handoff",
        code: "invalid_chunk_item",
      });
    }
    if (seen.has(item.resource)) {
      throw Object.assign(new TypeError("Duplicate summary chunk item resource"), {
        stage: "handoff",
        code: "duplicate_chunk_item",
      });
    }
    seen.add(item.resource);

    let coverage = item.coverage;
    if (requireKnownCoverage) {
      if (typeof coverage !== "string" || !KNOWN_COVERAGE.has(coverage)) {
        throw Object.assign(new TypeError("Summary chunk item must carry known coverage (missing or visible)"), {
          stage: "handoff",
          code: "invalid_item_coverage",
        });
      }
    } else if (coverage === undefined) {
      coverage = "unknown";
    } else if (typeof coverage !== "string" || !ALL_COVERAGE.has(coverage)) {
      throw Object.assign(new TypeError("Invalid summary chunk item coverage"), {
        stage: "handoff",
        code: "invalid_item_coverage",
      });
    }

    if (item.completeness !== undefined && (typeof item.completeness !== "string" || !VALID_COMPLETENESS.has(item.completeness))) {
      throw Object.assign(new TypeError("Invalid summary chunk item completeness"), {
        stage: "handoff",
        code: "invalid_chunk_item",
      });
    }

    const untrusted = item.untrusted;
    if (
      untrusted === null ||
      typeof untrusted !== "object" ||
      Array.isArray(untrusted) ||
      typeof untrusted.file !== "string" ||
      untrusted.file.trim() === "" ||
      !Number.isInteger(untrusted.bytes) ||
      untrusted.bytes < 0 ||
      !Number.isInteger(untrusted.characters) ||
      untrusted.characters < 0
    ) {
      throw Object.assign(new TypeError("Invalid summary chunk item untrusted file descriptor"), {
        stage: "handoff",
        code: "invalid_chunk_item",
      });
    }

    const next = {
      resource: item.resource,
      coverage,
      untrusted: {
        file: untrusted.file,
        bytes: untrusted.bytes,
        characters: untrusted.characters,
      },
    };
    if (typeof item.representation === "string" && item.representation.trim() !== "") {
      next.representation = item.representation;
    }
    if (item.completeness !== undefined) {
      next.completeness = item.completeness;
    }
    if (typeof item.savedAt === "string" && item.savedAt.trim() !== "") {
      next.savedAt = item.savedAt;
    }
    if (typeof item.moreThanStored === "boolean") {
      next.moreThanStored = item.moreThanStored;
    }
    if (item.readAgain === true) {
      next.readAgain = true;
    }
    if (typeof item.beginsWithStoredText === "boolean") {
      next.beginsWithStoredText = item.beginsWithStoredText;
    }
    projected.push(next);
  }
  return projected;
}

// Split a validated summary batch into ordered chunks using projectSummaryChunk,
// keeping one claim, the daily cap, no refill, and no child re-selection intact.
export function splitSummaryBatch(batch, options = {}) {
  if (batch === null || typeof batch !== "object" || Array.isArray(batch) || !Array.isArray(batch.items)) {
    throw Object.assign(new TypeError("Invalid summary batch"), {
      stage: "handoff",
      code: "invalid_chunk_items",
    });
  }
  const { chunkSize, requireKnownCoverage = true } = options ?? {};
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw Object.assign(new TypeError("Invalid summary chunkSize"), {
      stage: "handoff",
      code: "invalid_chunk_size",
    });
  }
  const projected = projectSummaryChunk(batch.items, { requireKnownCoverage });
  const chunks = [];
  for (let start = 0; start < projected.length; start += chunkSize) {
    chunks.push(projected.slice(start, start + chunkSize));
  }
  return chunks;
}

const SKIP_REASON_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
const HEX_32_RE = /[0-9a-f]{32}/i;
const MAX_SKIP_REASONS = 64;

// Keep in sync with summarySkipReasons in run-log.ts.
// Splits batch notHandedBack / blockedLegacyPassed into sanitized snake_case
// skipReasons with explicit cache_miss_no_network and legacy_cut_short_blocked counts.
export function summarySkipReasons(batch) {
  const counts = {
    cache_miss_no_network: 0,
    legacy_cut_short_blocked: 0,
  };
  if (batch === null || typeof batch !== "object" || Array.isArray(batch)) {
    return counts;
  }
  let keyCount = 2;
  if (Array.isArray(batch.notHandedBack)) {
    for (const entry of batch.notHandedBack) {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
      if (typeof entry.why !== "string") continue;
      const key = entry.why.trim().toLowerCase().replace(/-/g, "_");
      if (!SKIP_REASON_KEY_RE.test(key) || HEX_32_RE.test(key)) continue;
      if (!(key in counts)) {
        if (keyCount >= MAX_SKIP_REASONS) continue;
        counts[key] = 0;
        keyCount += 1;
      }
      counts[key] += 1;
    }
  }
  const blocked = batch.blockedLegacyPassed;
  if (
    typeof blocked === "number" &&
    Number.isInteger(blocked) &&
    blocked >= 0 &&
    blocked <= Number.MAX_SAFE_INTEGER &&
    blocked > counts.legacy_cut_short_blocked
  ) {
    counts.legacy_cut_short_blocked = blocked;
  }
  return counts;
}

const UNKNOWN_ALLOW_READ_AGAIN_RE = /\bhas no input named allowReadAgain\b/;
const UNKNOWN_ALLOW_READ_AGAIN = Symbol("unknownAllowReadAgain");
const UNKNOWN_ITEM_IDS_RE = /^summaries_left has no input named itemIds$/;
const OPAQUE_ITEM_ID_RE = /^[0-9a-f]{32}$/;

function isUnknownAllowReadAgainJson(stdout, stderr) {
  for (const raw of [stdout, stderr]) {
    const parsed = tryParseJsonObject(raw);
    const refused = parsed?.refused;
    if (
      refused !== null &&
      typeof refused === "object" &&
      !Array.isArray(refused) &&
      refused.rule === "bad-request" &&
      typeof refused.why === "string" &&
      UNKNOWN_ALLOW_READ_AGAIN_RE.test(refused.why)
    ) {
      return true;
    }
  }
  return false;
}

function isUnknownAllowReadAgainError(error) {
  if (error === null || typeof error !== "object") return false;
  if (error[UNKNOWN_ALLOW_READ_AGAIN] === true) return true;
  return (
    isKitRefusal(error) &&
    error.rule === "bad-request" &&
    typeof error.message === "string" &&
    UNKNOWN_ALLOW_READ_AGAIN_RE.test(error.message)
  );
}

// One reservation may need several bounded reads. Selection happens before
// drafting so that writes do not change the order between pages.
export async function summaryBatch(readPage, input) {
  let { limit, after } = input;
  const { allowReadAgain, maxPages, ...restInput } = input;
  const hasItemIds = restInput.itemIds !== undefined;
  if (hasItemIds) {
    if (
      !Array.isArray(restInput.itemIds) ||
      restInput.itemIds.length < 1 ||
      restInput.itemIds.length > 50 ||
      !restInput.itemIds.every(id => typeof id === "string" && OPAQUE_ITEM_ID_RE.test(id))
    ) {
      throw Object.assign(Error("Invalid summary itemIds"), { stage: "selection", code: "invalid_item_ids" });
    }
    if (limit === undefined) {
      limit = restInput.itemIds.length;
    }
  }
  const resolvedAllowReadAgain = allowReadAgain === undefined ? false : allowReadAgain;
  let omitAllowReadAgain = false;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw Object.assign(Error("Invalid summary limit"), { stage: "selection", code: "invalid_limit" });
  }
  if (maxPages !== undefined && (!Number.isInteger(maxPages) || maxPages < 1)) {
    throw Object.assign(Error("Invalid summary maxPages"), { stage: "selection", code: "invalid_limit" });
  }
  const cursors = new Set();
  const resources = new Set();
  let pagesRead = 0;
  let batch;
  while (limit > 0) {
    if (cursors.has(after)) {
      throw Object.assign(Error("Summary cursor repeated"), { stage: "selection", code: "cursor_repeated" });
    }
    cursors.add(after);
    const buildPageInput = () => ({
      ...restInput,
      ...(omitAllowReadAgain ? {} : { allowReadAgain: resolvedAllowReadAgain }),
      limit,
      ...(after === undefined ? {} : { after }),
    });
    let page;
    try {
      page = await readPage(buildPageInput());
    } catch (error) {
      if (!omitAllowReadAgain && isUnknownAllowReadAgainError(error)) {
        omitAllowReadAgain = true;
        page = await readPage(buildPageInput());
      } else {
        throw error;
      }
    }
    if (!page.complete || page.stopped || page.items.length > limit || (hasItemIds && page.next !== undefined)) {
      const safeStopped =
        typeof page.stopped === "string" && SAFE_RULE_PATTERN.test(page.stopped) ? page.stopped : undefined;
      throw Object.assign(Error("Incomplete summary selection"), {
        stage: "selection",
        code: page.stopped ? "stopped" : "incomplete_selection",
        ...(safeStopped !== undefined ? { stopped: safeStopped } : {}),
      });
    }
    if (!batch) {
      batch = { ...page, items: [], notHandedBack: [], thinPassed: 0, shortPostPassed: 0, completenessPassed: 0, blockedLegacyPassed: 0, cacheFilesExpired: 0 };
    } else if (JSON.stringify(page.instructions) !== JSON.stringify(batch.instructions)) {
      throw Object.assign(Error("Summary instructions changed"), { stage: "selection", code: "instructions_changed" });
    }
    for (const item of page.items) {
      if (!resources.has(item.resource)) batch.items.push(item);
      resources.add(item.resource);
    }
    batch.notHandedBack.push(...page.notHandedBack);
    batch.thinPassed += page.thinPassed;
    batch.shortPostPassed += page.shortPostPassed;
    batch.completenessPassed += page.completenessPassed ?? 0;
    batch.blockedLegacyPassed += page.blockedLegacyPassed ?? 0;
    batch.cacheFilesExpired += page.cacheFilesExpired;
    limit -= page.items.length;
    after = page.next;
    pagesRead += 1;
    if (after === undefined || (maxPages !== undefined && pagesRead >= maxPages)) break;
  }
  if (after === undefined) delete batch.next;
  else batch.next = after;
  batch.skipReasons = summarySkipReasons(batch);
  return batch;
}

const SAFE_RULE_PATTERN = /^[a-z0-9._-]{1,64}$/i;

const ALLOWLISTED_SYSTEM_CODES = new Set([
  // Network / socket / DNS / fetch
  "ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "ECONNABORTED", "ENOTFOUND",
  "EAI_AGAIN", "EAI_NONAME", "EHOSTUNREACH", "ENETUNREACH", "EPIPE",
  "ESHUTDOWN", "EPROTO", "ABORT_ERR",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET", "UND_ERR_ABORTED",
  // TLS / certificates
  "CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID",
  "ERR_SSL_WRONG_VERSION_NUMBER",
  // Filesystem / OS / resource
  "EACCES", "EPERM", "ENOENT", "EISDIR", "ENOTDIR", "ENOSPC", "EROFS",
  "ENOMEM", "ENOBUFS", "EMFILE", "ENFILE", "EMSGSIZE", "EBUSY",
  // Node module / runtime
  "ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND", "ERR_UNSUPPORTED_ESM_URL_SCHEME",
  "ERR_INVALID_PACKAGE_CONFIG", "ERR_PACKAGE_PATH_NOT_EXPORTED",
  "ERR_REQUIRE_ESM", "ERR_INVALID_ARG_TYPE", "ERR_INVALID_URL",
]);

const ALLOWLISTED_JSON_ERROR_CODES = new Set([
  ...ALLOWLISTED_SYSTEM_CODES,
  "UNAUTHORIZED", "UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND", "CONFLICT", "BAD_REQUEST",
  "RATE_LIMITED", "TOO_MANY_REQUESTS", "TOKEN_EXPIRED",
  "INVALID_TOKEN", "AUTH_FAILED", "TIMEOUT", "BAD_GATEWAY",
  "SERVICE_UNAVAILABLE", "UNAVAILABLE", "GATEWAY_TIMEOUT", "INTERNAL_ERROR",
  "BACKEND", "NETWORK", "NETWORK_ERROR", "VALIDATION_ERROR", "VALIDATION_FAILED",
  "CANCELLED", "CLIENT_INCOMPATIBLE", "VIRTUAL_GRAPH_UNSUPPORTED",
  "ONTOLOGY_MISMATCH", "UNSUPPORTED_ITEM_IDS", "CONFIG_NOT_FOUND", "CONFIG_INVALID",
  "CONFIG_UNREADABLE", "CREDENTIAL_UNREADABLE", "CACHE_UNWRITABLE",
  "STDIN_READ_FAILED", "RUNTIME_ERROR", "EMPTY_ERROR_OUTPUT",
]);

const SAFE_TEXT_FAILURE_PATTERNS = [
  [/\bcould not find kit config\b/i, "CONFIG_NOT_FOUND"],
  [/\b(?:kit config is not valid JSON|invalid kit config|kit config must specify|person, personName and agent must be non-empty|cacheDays must be|cacheMaxBytes must be)\b/i, "CONFIG_INVALID"],
  [/\bcould not read kit config\b/i, "CONFIG_UNREADABLE"],
  [/\bcould not read credential env file\b/i, "CREDENTIAL_UNREADABLE"],
  [/\btext cache\b[\s\S]{0,200}\bcannot be written\b/i, "CACHE_UNWRITABLE"],
  [/\breading the input on stdin failed\b/i, "STDIN_READ_FAILED"],
  [/\bontology-mismatch\b/i, "ONTOLOGY_MISMATCH"],
  [/\bvirtual graph\b/i, "VIRTUAL_GRAPH_UNSUPPORTED"],
  [/\b(?:fetch failed|socket hang up|network error|failed to fetch|unable to connect to)\b/i, "NETWORK_ERROR"],
  [/\b(?:timed out|request timeout|operation was aborted|aborterror|timeouterror)\b/i, "TIMEOUT"],
  [/\b(?:invalid or expired token|token expired|expired token|invalid token|unauthorized|authentication failed)\b/i, "UNAUTHORIZED"],
  [/\b(?:rate limit|too many requests)\b/i, "RATE_LIMITED"],
  [/\b(?:heap out of memory|out of memory)\b/i, "ENOMEM"],
  [/\ban internal error occurred\b/i, "INTERNAL_ERROR"],
  [/\bpaginated result\b/i, "VALIDATION_ERROR"],
  [/\b(?:SyntaxError|ReferenceError|TypeError|RangeError):/, "RUNTIME_ERROR"],
];

function tryParseJsonObject(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function asHttpStatus(value) {
  const num = typeof value === "number" ? value
    : typeof value === "string" && /^[45]\d{2}$/.test(value.trim()) ? Number(value.trim())
    : NaN;
  return Number.isInteger(num) && num >= 400 && num <= 599 ? num : undefined;
}

function extractHttpStatusFromText(text) {
  if (typeof text !== "string" || text === "") return undefined;
  const patterns = [
    /\bHTTP(?:\/\d(?:\.\d)?)?\s+([45]\d{2})\b/i,
    /\b(?:status(?:\s*code)?|httpStatus)\s*[:=]\s*([45]\d{2})\b/i,
    /\b([45]\d{2})\s+(?:Bad Request|Unauthorized|Forbidden|Not Found|Method Not Allowed|Request Timeout|Conflict|Gone|Payload Too Large|Unprocessable Entity|Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)\b/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) {
      const status = asHttpStatus(match[1]);
      if (status !== undefined) return status;
    }
  }
  return undefined;
}

function extractSystemCodeFromText(text) {
  if (typeof text !== "string" || text === "") return undefined;
  for (const match of text.matchAll(/\b([A-Z][A-Z0-9_]{2,40})\b/g)) {
    const token = match[1];
    if (ALLOWLISTED_JSON_ERROR_CODES.has(token)) return token;
  }
  return undefined;
}

function extractSafeKitFailureCodeFromText(text) {
  if (typeof text !== "string" || text === "") return undefined;
  for (const [pattern, code] of SAFE_TEXT_FAILURE_PATTERNS) {
    if (pattern.test(text)) return code;
  }
  return undefined;
}

// Inspect child stdout/stderr strictly for allowlisted non-private signals;
// never copy raw output slices, titles, record names, paths, or tokens.
function extractSafeSelectionDetails(stdout, stderr) {
  const details = {};
  const parsedStdout = tryParseJsonObject(stdout);
  const parsedStderr = tryParseJsonObject(stderr);
  for (const parsed of [parsedStdout, parsedStderr]) {
    if (!parsed) continue;
    if (
      details.rule === undefined &&
      parsed.refused !== null &&
      typeof parsed.refused === "object" &&
      !Array.isArray(parsed.refused) &&
      typeof parsed.refused.rule === "string" &&
      SAFE_RULE_PATTERN.test(parsed.refused.rule)
    ) {
      details.rule = parsed.refused.rule;
      if (
        details.detailCode === undefined &&
        parsed.refused.rule === "bad-request" &&
        typeof parsed.refused.why === "string" &&
        UNKNOWN_ITEM_IDS_RE.test(parsed.refused.why.trim())
      ) {
        details.detailCode = "UNSUPPORTED_ITEM_IDS";
      }
    }
    if (
      details.stopped === undefined &&
      typeof parsed.stopped === "string" &&
      SAFE_RULE_PATTERN.test(parsed.stopped)
    ) {
      details.stopped = parsed.stopped;
    }
    const errObj =
      parsed.error !== null && typeof parsed.error === "object" && !Array.isArray(parsed.error)
        ? parsed.error
        : null;
    if (details.httpStatus === undefined) {
      for (const candidate of [
        parsed.httpStatus, parsed.statusCode, parsed.status,
        errObj?.httpStatus, errObj?.statusCode, errObj?.status,
      ]) {
        const status = asHttpStatus(candidate);
        if (status !== undefined) {
          details.httpStatus = status;
          break;
        }
      }
    }
    if (details.detailCode === undefined) {
      for (const candidate of [parsed.code, parsed.errorCode, errObj?.code, errObj?.errorCode]) {
        if (typeof candidate !== "string") continue;
        const normalized = candidate.trim().toUpperCase();
        if (ALLOWLISTED_JSON_ERROR_CODES.has(normalized)) {
          details.detailCode = normalized;
          break;
        }
      }
    }
  }
  const textStreams = [];
  if (!parsedStderr) textStreams.push(stderr);
  if (!parsedStdout) textStreams.push(stdout);
  for (const raw of textStreams) {
    if (details.httpStatus === undefined) {
      const status = extractHttpStatusFromText(raw);
      if (status !== undefined) details.httpStatus = status;
    }
    if (details.detailCode === undefined) {
      const code = extractSystemCodeFromText(raw);
      if (code !== undefined) details.detailCode = code;
    }
  }
  if (
    details.detailCode === undefined &&
    details.httpStatus === undefined &&
    details.rule === undefined &&
    details.stopped === undefined
  ) {
    for (const raw of textStreams) {
      const code = extractSafeKitFailureCodeFromText(raw);
      if (code !== undefined) {
        details.detailCode = code;
        break;
      }
    }
  }
  return details;
}

// Keep private inputs off the command line and capture output in memory.
export function localSummaryBatch(bin, input) {
  return summaryBatch(page => {
    const result = spawnSync(process.execPath, [bin, "summaries_left"], {
      input: JSON.stringify(page), encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
    });
    if (result.error) {
      const code = typeof result.error.code === "string" && /^[A-Z0-9_]+$/.test(result.error.code)
        ? result.error.code
        : "spawn_error";
      throw Object.assign(Error(`Summary read failed (${code})`), { stage: "selection", exitStatus: result.status, code });
    }
    if (result.status !== 0) {
      const details = extractSafeSelectionDetails(result.stdout, result.stderr);
      if (
        result.status !== 2 &&
        result.status !== 3 &&
        !result.signal &&
        details.stopped === undefined &&
        details.rule === undefined &&
        details.httpStatus === undefined &&
        details.detailCode === undefined &&
        (result.stdout ?? "").trim() === "" &&
        (result.stderr ?? "").trim() === ""
      ) {
        details.detailCode = "EMPTY_ERROR_OUTPUT";
      }
      const code = result.status === 2 ? "refused"
        : result.status === 3 ? "graph_refused"
        : result.signal ? "signal"
        : details.stopped ? "stopped"
        : "exit_nonzero";
      const parts = [`exit ${result.status ?? "null"}`, code];
      if (details.rule) parts.push(`rule ${details.rule}`);
      if (details.stopped) parts.push(details.stopped);
      if (details.httpStatus !== undefined) parts.push(`http ${details.httpStatus}`);
      if (details.detailCode) parts.push(details.detailCode);
      throw Object.assign(Error(`Summary read failed (${parts.join(", ")})`), {
        stage: "selection",
        exitStatus: result.status,
        code,
        ...details,
        ...(result.status === 2 && isUnknownAllowReadAgainJson(result.stdout, result.stderr)
          ? { [UNKNOWN_ALLOW_READ_AGAIN]: true }
          : {}),
      });
    }
    try {
      return JSON.parse(result.stdout);
    } catch {
      throw Object.assign(Error("Summary read failed (exit 0, invalid_json)"), { stage: "selection", exitStatus: result.status, code: "invalid_json" });
    }
  }, input);
}

const SAFE_FAILURE_FIELDS = ["stage", "code", "exitStatus", "rule", "stopped", "httpStatus", "detailCode"];

// Standing instructions stay off stdout: the command writes them to a new
// owner-only file (0600) in a new owner-only directory (0700) and prints only
// its path. The agent reads the file in its own context and deletes the
// directory when finished. Returns undefined when the file cannot be written,
// leaving nothing behind.
export function writeInstructionsFile(instructions, parent = tmpdir()) {
  let dir;
  try {
    dir = mkdtempSync(join(parent, "streams-summarizer-instructions-"));
    chmodSync(dir, 0o700);
    const file = join(dir, "instructions.json");
    writeFileSync(file, JSON.stringify(instructions ?? []), { encoding: "utf8", mode: 0o600, flag: "wx" });
    chmodSync(file, 0o600);
    return file;
  } catch {
    if (dir !== undefined) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
    return undefined;
  }
}

// Command form, so an unattended run selects its batch in one call without writing
// a wrapper script: `node batch.mjs <kit bin.js>` with the input as JSON on stdin
// (an inline argument is for input that names nothing private). Prints the batch as one JSON line,
// with `instructionsFile` (see writeInstructionsFile) in place of `instructions`. On failure prints
// only the allowlisted diagnostic fields and exits 2 (refused), 3 (graph refused) or 1.
export async function runBatchCommand(argv, readStdin = () => readFileSync(0, "utf8")) {
  const [bin, inline] = argv;
  if (typeof bin !== "string" || bin === "") {
    return { status: 1, out: { stage: "selection", code: "missing_input" } };
  }
  let input;
  try {
    const raw = inline ?? readStdin();
    input = JSON.parse(raw === undefined || raw.trim() === "" ? "{}" : raw);
  } catch {
    return { status: 1, out: { stage: "selection", code: "invalid_json" } };
  }
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return { status: 1, out: { stage: "selection", code: "invalid_json" } };
  }
  let batch;
  try {
    batch = await localSummaryBatch(bin, input);
  } catch (error) {
    const out = { stage: "selection", code: "unexpected_error" };
    for (const key of SAFE_FAILURE_FIELDS) {
      if (error?.[key] !== undefined) out[key] = error[key];
    }
    return { status: out.code === "refused" ? 2 : out.code === "graph_refused" ? 3 : 1, out };
  }
  const instructionsFile = writeInstructionsFile(batch.instructions);
  if (instructionsFile === undefined) {
    return { status: 1, out: { stage: "instructions", code: "instructions_file_unwritable" } };
  }
  const { instructions: _instructions, ...out } = batch;
  return { status: 0, out: { ...out, instructionsFile } };
}

const invokedDirectly = (() => {
  try {
    return typeof process.argv[1] === "string" && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  const { status, out } = await runBatchCommand(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(out)}\n`);
  process.exitCode = status;
}
