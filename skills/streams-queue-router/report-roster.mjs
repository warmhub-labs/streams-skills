import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

// One roster per installation. No request has been claimed at this point.
const key = createHash("sha256").update("queue-router:orca-bot-list").digest("hex");
const reporter = join(homedir(), ".local/share/streams-kit/report-error");
const report = (...args) => execFileSync(reporter, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

try {
  const entries = JSON.parse(report("list"));
  if (!Array.isArray(entries)) throw Error();
  if (!entries.some(entry => entry.startsWith("queue-router.") && entry.endsWith("." + key))) {
    report("raise", "queue-router", "runtime", key);
  }
} catch {
  console.error("Router roster hold could not be confirmed.");
  process.exitCode = 2;
}
