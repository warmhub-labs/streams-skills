import { spawnSync } from "node:child_process";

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
      batch = { ...page, items: [], notHandedBack: [], thinPassed: 0, shortPostPassed: 0, cacheFilesExpired: 0 };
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
    if (result.status !== 0) throw Error("Summary read failed");
    return JSON.parse(result.stdout);
  }, input);
}
