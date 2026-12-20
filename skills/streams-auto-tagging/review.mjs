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
import { lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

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
