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
      throw Object.assign(Error(`Summary read failed (exit ${result.status ?? "null"}, ${code})`), { stage: "selection", exitStatus: result.status, code });
    }
    try {
      return JSON.parse(result.stdout);
    } catch {
      throw Object.assign(Error("Summary read failed (exit 0, invalid_json)"), { stage: "selection", exitStatus: result.status, code: "invalid_json" });
    }
  }, input);
}
