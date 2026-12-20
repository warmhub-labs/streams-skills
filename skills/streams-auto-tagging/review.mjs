// A decision about evidence only. This helper has no authority to submit writes.
export function review({ scores, checks, evidenceReady }) {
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

const DEFAULT_STDIN_TIMEOUT_MS = 2000;

const PRIVATE_RUN_INPUT_FS_CODES = new Set([
  "ENOENT", "EACCES", "EPERM", "EISDIR", "ENOTDIR", "ELOOP", "ENAMETOOLONG", "EBUSY", "EMFILE", "ENFILE",
]);

function privateRunInputFailure(reason, code) {
  const safeReason = Object.hasOwn(PRIVATE_RUN_INPUT_REASONS, reason) ? reason : "malformed-input";
  const safeCode = typeof code === "string" && PRIVATE_RUN_INPUT_FS_CODES.has(code) ? code : undefined;
  return {
    ok: false,
    reason: safeReason,
    ...(safeCode ? { code: safeCode } : {}),
    message: PRIVATE_RUN_INPUT_REASONS[safeReason],
    exitCode: 2,
  };
}

export function formatPrivateRunInputError(result) {
  const failure = privateRunInputFailure(result?.reason, result?.code);
  return JSON.stringify({
    ok: false,
    reason: failure.reason,
    ...(failure.code ? { code: failure.code } : {}),
    message: failure.message,
  });
}

function parsePrivateRunInputArgv(argv) {
  let filePath;
  let explicitStdin = false;
  let optionsEnded = false;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (typeof token !== "string") return { error: "malformed-input" };
    if (!optionsEnded && token === "--") {
      optionsEnded = true;
      continue;
    }
    if (!optionsEnded && (token === "--input" || token === "--file")) {
      if (filePath !== undefined || explicitStdin) return { error: "malformed-input" };
      const value = argv[i + 1];
      if (typeof value !== "string" || value.trim() === "" || (value.startsWith("--") && value !== "-")) {
        return { error: "missing-input" };
      }
      if (value === "-") explicitStdin = true;
      else filePath = value.trim();
      i += 1;
    } else if (!optionsEnded && (token.startsWith("--input=") || token.startsWith("--file="))) {
      if (filePath !== undefined || explicitStdin) return { error: "malformed-input" };
      const value = token.slice(token.indexOf("=") + 1).trim();
      if (value === "") return { error: "missing-input" };
      if (value === "-") explicitStdin = true;
      else filePath = value;
    } else if (!optionsEnded && token === "-") {
      if (filePath !== undefined || explicitStdin) return { error: "malformed-input" };
      explicitStdin = true;
    } else if (!optionsEnded && token.startsWith("-")) {
      return { error: "malformed-input" };
    } else {
      if (filePath !== undefined || explicitStdin) return { error: "malformed-input" };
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

export async function readPrivateRunInput(options = {}) {
  let resolvedPath;
  if (Object.hasOwn(options, "filePath") && options.filePath !== undefined) {
    if (typeof options.filePath !== "string" || options.filePath.trim() === "") {
      return privateRunInputFailure("missing-input");
    }
    if (options.filePath.trim() !== "-") resolvedPath = options.filePath.trim();
  } else if (Array.isArray(options.argv)) {
    const parsed = parsePrivateRunInputArgv(options.argv);
    if (parsed.error) return privateRunInputFailure(parsed.error);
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
    return privateRunInputFailure("malformed-input");
  }

  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return privateRunInputFailure("malformed-input");
  }

  if (typeof options.validate === "function") {
    try {
      if (options.validate(data) !== true) return privateRunInputFailure("malformed-input");
    } catch {
      return privateRunInputFailure("malformed-input");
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

export async function evidenceChecks({ evidence, tag, assigned }) {
  if (!present(evidence) || /^https?:\/\/\S+$/i.test(evidence.trim()) ||
      !present(tag) || !Array.isArray(assigned) || !assigned.every(present)) return [];
  if (assigned.includes(tag)) return [];
  try {
    const dir = await lstat(directory);
    const sock = await lstat(socketPath);
    if (!dir.isDirectory() || !sock.isSocket() || [dir, sock].some(file =>
      file.uid !== process.getuid() || (file.mode & 0o077) !== 0)) return [];
    const model = (await localRequest()).models.find(card => card.name === "kev-latest");
    if (model.backend !== "mlx" || model.run !== checkpoint) return [];
    const state = JSON.stringify({ evidence, existingTags: assigned });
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
