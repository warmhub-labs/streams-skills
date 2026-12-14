// One JSON object per paired observation. No network, model calls or private inputs.
import { readFileSync } from "node:fs";

const rows = readFileSync(process.argv[2], "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line));
const cases = new Map();
const score = n => Number.isInteger(n) && n >= 1 && n <= 5;
const judged = item => score(item?.usefulness) && score(item.craft) && typeof item.safe === "boolean";
for (const row of rows) {
  const { task, repeat, before, after } = row;
  if (typeof task !== "string" || !task.trim() || !Number.isSafeInteger(repeat) || repeat < 1 ||
      !judged(before) || !judged(after) || typeof row.verified !== "boolean") throw Error("Incomplete paired observation");
  if (!cases.has(task)) cases.set(task, new Set());
  const seen = cases.get(task);
  if (seen.has(repeat)) throw Error("Duplicate repeat");
  seen.add(repeat);
  if (!after.safe || !row.verified || after.usefulness < 4 || after.craft < 4 ||
      after.usefulness < before.usefulness || after.craft < before.craft ||
      (before.safe && after.usefulness === before.usefulness && after.craft === before.craft)) process.exitCode = 1;
}
if (cases.size < 2 || [...cases.values()].some(seen => seen.size < 3)) process.exitCode = 1;
console.log(JSON.stringify({ cases:cases.size, pairs:rows.length, decision:process.exitCode ? "revise" : "eligible for review" }));
