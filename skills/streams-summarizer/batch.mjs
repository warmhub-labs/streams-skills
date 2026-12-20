import { spawnSync } from "node:child_process";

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

// Keep in sync with summaryCoverageEffect in summaries.ts.
// Check visible summary coverage via an inspect reader. Rethrows KitRefusal
// (including ontology-mismatch) so callers never swallow rule refusals; maps
// non-refusal failures and unavailable reads to "unknown" without private data.
export async function checkSummaryCoverage(inspectItem, resource) {
  if (typeof resource !== "string" || resource.trim() === "") return "unknown";
  try {
    return summaryCoverageFromInspect(await inspectItem(resource));
  } catch (error) {
    if (isKitRefusal(error)) throw error;
    return "unknown";
  }
}

// One reservation may need several bounded reads. Selection happens before
// drafting so that writes do not change the order between pages.
export async function summaryBatch(readPage, input) {
  let { limit, after } = input;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw Error("Invalid summary limit");
  const cursors = new Set();
  const resources = new Set();
  let batch;
  while (limit > 0) {
    if (cursors.has(after)) throw Error("Summary cursor repeated");
    cursors.add(after);
    const page = await readPage({ ...input, limit, ...(after === undefined ? {} : { after }) });
    if (!page.complete || page.stopped || page.items.length > limit) throw Error("Incomplete summary selection");
    if (!batch) {
      batch = { ...page, items: [], notHandedBack: [], thinPassed: 0, shortPostPassed: 0, completenessPassed: 0, cacheFilesExpired: 0 };
    } else if (JSON.stringify(page.instructions) !== JSON.stringify(batch.instructions)) {
      throw Error("Summary instructions changed");
    }
    for (const item of page.items) {
      if (!resources.has(item.resource)) batch.items.push(item);
      resources.add(item.resource);
    }
    batch.notHandedBack.push(...page.notHandedBack);
    batch.thinPassed += page.thinPassed;
    batch.shortPostPassed += page.shortPostPassed;
    batch.completenessPassed += page.completenessPassed ?? 0;
    batch.cacheFilesExpired += page.cacheFilesExpired;
    limit -= page.items.length;
    after = page.next;
    if (after === undefined) break;
  }
  if (after === undefined) delete batch.next;
  else batch.next = after;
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
  "UNAUTHORIZED", "FORBIDDEN", "RATE_LIMITED", "TOKEN_EXPIRED",
  "INVALID_TOKEN", "AUTH_FAILED", "TIMEOUT", "BAD_GATEWAY",
  "SERVICE_UNAVAILABLE", "GATEWAY_TIMEOUT", "INTERNAL_ERROR", "NETWORK_ERROR",
]);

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
    if (ALLOWLISTED_SYSTEM_CODES.has(token)) return token;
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
      const code = result.status === 2 ? "refused"
        : result.status === 3 ? "graph_refused"
        : result.signal ? "signal"
        : "exit_nonzero";
      const details = extractSafeSelectionDetails(result.stdout, result.stderr);
      const parts = [`exit ${result.status ?? "null"}`, code];
      if (details.rule) parts.push(`rule ${details.rule}`);
      if (details.httpStatus !== undefined) parts.push(`http ${details.httpStatus}`);
      if (details.detailCode) parts.push(details.detailCode);
      throw Object.assign(Error(`Summary read failed (${parts.join(", ")})`), {
        stage: "selection",
        exitStatus: result.status,
        code,
        ...details,
      });
    }
    try {
      return JSON.parse(result.stdout);
    } catch {
      throw Object.assign(Error("Summary read failed (exit 0, invalid_json)"), { stage: "selection", exitStatus: result.status, code: "invalid_json" });
    }
  }, input);
}
