---
name: streams-riverkeeper
version: 0.3.5
kit: ">=0.13.10"
source: warmhub-labs/streams-skills/skills/streams-riverkeeper
update: npx skills add warmhub-labs/streams-skills -g --skill streams-riverkeeper
description: Inspect Streams acquisition receipts, installed skills and local Orca schedules for drift and operational failures.
---

# RiverKeeper

Read the pending counts grouped by job and reason. A new held item changes the signature even when its category was already active. Report the affected job, count, what is still working, and the smallest owner action. Exit 10 from a work check means no work. A held item stays open even after a clean run. Never release it or resubmit work. Require receipt and target read-back for ambiguous writes. Report when the queue clears. A successful check is distinct from successful delivery of the alert.

Use the check.mjs beside this file. Run `node check.mjs <runs.jsonl> <public distribution directory> <installed skills directory>` under the local owner. A cataloged skill counts as drift when its installed version differs in either direction or a listed file is missing or differs by SHA-256. For multiple skill roots run the check for each root. Set STREAMS_KIT_RUNTIME to the scheduled kit's directory to check its selected version. Set EVENTS_BRIDGE_HEALTH to the `events-bridge` `health.json` path to check SSE heartbeat liveness, gate errors (`eventsBridgeGateErrors`), and handoff dispatch failures (`eventsBridgeCommandFailures`), set `ACQUISITION_MAX_STALE_MS` (default `7200000`, e.g. `25200000` for a 6-hour reconciliation cadence) when relaxing `com.warmhub.streams-acquisition`, set `BOT_RUNS_LOG` to a `bot-runs.jsonl` path (or leave unset to auto-read sibling `bot-runs.jsonl` beside `<runs.jsonl>` when present) to include the 24-hour `botRuns` summary (`windowHours`, `totalRuns`, `byJob` with outcome/count totals, `backlogRemaining`, `lastOutcome`, `lastReasonCode`, and `lastTs`; omitted with no signature impact when absent), and generate `PIPELINE_HEALTH_REPORT` via `streams-kit pipeline-health --window-hours 72 --grace-minutes 120` (when the summarizer's `after-acquisition.py` state file shows `day` equal to today in `America/New_York` and `reserved >= cap`, also pass `--summary-daily-cap-exhausted --summary-daily-cap-since <iso>` with `<iso>` set to the ISO-8601 start of that New York cap day, e.g. `2026-12-21T00:00:00-05:00` or its UTC equivalent; items acquired within that cap day while exhausted are reported as `stalled.summaryDeferredDailyCap` / `deferred:daily-cap` and kept out of `signature` alerts, while older items remain `stalled.summary` / `missing-summary`) to inspect stalled stages (`stalledBySource`, `stalledByReason`, and `bypassedByGraceWindow`) while keeping `deferred:daily-cap` distinct from failures. Pass the last reported signature as an optional fourth argument to suppress unchanged categories and detect recovery. The host retains only that signature after notifying the owner. Exit 0 means a finding or recovery, 10 means quiet, 2 means the diagnostic itself failed. Use an approved precheck before a scheduled wake. Only send the person changed findings or a recovery. Inspect counts and fixed reason codes only. Never copy prompts, output snapshots, tokens, record names, titles or standing instructions into reports.

Check whether a paused job is intentional before recommending changes. Compare the actual executable in the scheduler PATH with the catalog and check the schedule's time zone, budget and last successful run. For an authorized agent, use its validated kit health check and queue peek to distinguish access failure from a growing backlog. Distinguish an `ontology-mismatch` refusal (or `select-kit.mjs` holding an older kit while awaiting a coordinated graph upgrade) from a broken install or expired token: report the rule code, affected job and installed kit version privately, and recommend an owner-led `streams-onboarding` upgrade sequence without bypassing `select-kit.mjs` or mutating graphs. Investigate a stuck lease only after its visibility period. Check per-operation outcomes before recommending any retry.

Propose one bounded repair at a time and how to verify it. Leave schedules, grants, credentials, installed skills, caches and graphs untouched. Ask the owner to reauthorize an expired agent through browser approval. Do not read private graph content to diagnose the host.

## When work is blocked

If the owner configured the local Streams error queue, use the host's error command (`~/.local/share/streams-kit/report-error` when provisioned) with the job name `riverkeeper`.
Use a SHA-256 digest of the stable logical work identifier as the key. Never print the input, pass it as a command argument or include private text.
Before repeating failed work, check `list` privately. Leave a matching job and key on hold. Continue independent work.
For an uncertain write, stop immediately, check the receipt and re-read the target. For a confirmed blocker, run `raise riverkeeper <reason> <key>` once.
Choose partial, rejected, access, runtime, delivery, quality or unavailable. Empty work, intentional pauses and normal abstention are not failures.
Keep existing lease and acknowledgment duties. Report only the job, reason, impact and next action privately. Never release a hold automatically.
