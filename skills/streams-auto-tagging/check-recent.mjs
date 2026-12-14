// One read-only check per lease-free item.saved handoff. No event IDs or saved content.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

const [job, ...extra] = process.argv.slice(2);
if (!["auto-tagging", "passages"].includes(job) || extra.length || !process.env.STREAMS_KIT_CONFIG) {
  console.error("Expected a specialist role and its configured STREAMS_KIT_CONFIG.");
  process.exit(2);
}
const home = join(homedir(), ".local/share/streams-kit");
const bin = join(home, "validated/node_modules/.bin/streams-kit");
const result = spawnSync(bin, ["work-check", "--kind", job, "--recent-captures", "20"], {
  encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]
});
try {
  const { ready, complete, examined } = JSON.parse(result.stdout);
  if (typeof ready === "boolean" && typeof complete === "boolean" &&
      Number.isInteger(examined) && examined >= 0 && examined <= 20 &&
      result.status === (ready ? 0 : complete ? 10 : 11)) {
    console.log(JSON.stringify({ ready, complete, examined }));
    process.exit(result.status);
  }
} catch { /* An unreadable answer is never idle. */ }

// The host queue inserts once per job and key. A later good check leaves the report intact.
const key = createHash("sha256").update(job + ":recent-captures").digest("hex");
const report = spawnSync(join(home, "report-error"), ["raise", job, "unavailable", key], { stdio: "ignore" });
console.error(report.status === 0 ? "Recent check unavailable. Hold confirmed." : "Recent check unavailable. Hold unconfirmed.");
process.exitCode = 2;
