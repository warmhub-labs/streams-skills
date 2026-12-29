---
name: streams-queue-router
version: 0.5.3
kit: ">=0.9.1"
source: warmhub-labs/streams-skills/skills/streams-queue-router
update: npx skills add warmhub-labs/streams-skills -g --skill streams-queue-router
description: Poll the person's Streams agent request queue via makeAgentQueueClient, lease ready items, and hand each item off to a distinct configured bot (such as an Orca bot via `orca orchestration send --to bot:<name> --chat new --type handoff`) or local skill, passing the lease so the receiving worker owns renew, park, ack, and nack.
---

# Streams Queue Router

For interactive use, resolve `@warmhub/streams-kit@latest` and check the minimum version above before writing. For unattended work, use the validated local `streams-kit` executable for all commands, including examples below. Stop if it is unavailable or incompatible.

Use this skill to bridge a person's **Streams** agent request queue (`/agent/queue/*` in `EditionRoomDO`) to distinct specialist bots or skills — without polling WarmHub directly when no work is queued.

## Zero-LLM MCP Events bridge (`streams-kit events-bridge`)

Requires kit `0.13.5` or later (`--acquisition-config` targeted `--recent-captures` chaining and `pipeline-health` require `0.13.7` or later; headless `--from <handle>` default `bot:Streams queue router`, sanitized `lastErrorCode` on handoff failures, and automatic `--item-id` gate scoping require `0.13.8` or later; X Article stored-text readiness requires `0.13.9` or later; `recipes/orca-bot/events-bridge-gates.json.template` supplies the starter `--gates-file` override mapping). When the Streams web app exposes SEP-3415 MCP Events (`io.modelcontextprotocol/events` on `POST /mcp`), `streams-kit events-bridge <config> [--commands-only] [--once] [--advertise] [--debounce-ms <ms>] [--from <handle>] [--cursor-file <path>] [--health-file <path>] [--gates-file <path>] [--specialists-dir <dir>] [--acquisition-config <path>] [--auto-tagging-readonly-config <path>]` replaces the 5-minute LLM router turn with a zero-LLM Node listener:

1. **Negotiate & stream:** Calls `initialize` (`2026-07-28`), opens `events/stream` SSE push connections (or one `events/poll` pass with `--once`) across `agent_action.requested`, `agent_action.cancelled`, `capture.saved`, `collection.membership_changed`, `representation.acquired`, and `summary.written`, and persists opaque `cur_<seq>` cursors under `~/.local/state/streams-kit/events-bridge/` so disconnects resume without losing events. Hint bursts are debounced (`--debounce-ms`, default `15000`); commands always dispatch immediately.
2. **Route, gate & chain acquisition from declarative specialist manifests:** Merges built-in specialist data (`builtin-event-specialists.json`) with optional `*.json` drop-in manifests from `~/.config/streams-kit/event-specialists.d/` (or `--specialists-dir <dir>`). Built-in manifests enable zero-LLM `work-check --recent-captures 20` gates by default (with `--gates-file` as a per-bot override) and automatically append repeatable `--item-id <32-hex>` flags for item-scoped event batches (`capture.saved`, `representation.acquired`, `summary.written`) while leaving `collection.membership_changed` unscoped. Reads `orca bot list --json` (up to 2 attempts on transient failure) only for `orca-bot` targets and Orca command actions; `dispatch: { type: "command" }` targets (Claude Code `claude -p`, Codex CLI `codex exec`, or custom local runners) run with zero Orca dependency, receiving the mode `0600` pointer-only handoff file via `STREAMS_HANDOFF_FILE` / `{handoffFile}` (plus optional `input: "stdin"`) with a 5-minute default timeout (`SIGTERM` → `SIGKILL` process-group escalation; file deleted when the command exits). When `--acquisition-config` is set, debounced `capture.saved` bursts trigger a non-blocking, lock-guarded `scheduled-run --recent-captures 20` pass without touching `cursors.json` or `runs.jsonl`.
3. **Atomic claim, cancellation & private handoff:** Records `agent_action.cancelled` before claiming so cancelled requests are skipped. For `agent_action.requested`, calls MCP tool `action_claim` (`requestId`) to transition `queued` -> `leased` and retrieve private `params` and `note` over the authenticated MCP tool response (ignoring `already-claimed` / `cancelled` duplicates), writes the handoff body to a `0600` temp file, runs `orca orchestration send --from "<handle>" --to "bot:<Bot Name>" --chat new --type handoff --body-file <file> --json` (defaulting `--from` to `ORCA_FROM_HANDLE` or `bot:Streams queue router` so headless `launchd` daemons succeed without a calling terminal), and deletes the temp file. On dispatch failure, logs a privacy-safe error-code JSON line to stderr, records the sanitized `lastErrorCode` in `health.json`, and calls `action_fail` (`reasonCode: "handoff-failed"`) for commands.
4. **Health & unchanged specialists:** Writes atomic `0600` privacy-safe `health.json` (`--health-file`) for RiverKeeper monitoring (heartbeats, connected streams, dispatch/gate counts, sanitized error codes only). Receiving specialist bots (`Streams synthesizer`, `Streams episode maker`, `Streams deck builder`, and event specialists) receive the exact same handoff format and may update leases through either `/agent/queue/*` or MCP tools (`action_progress`, `action_complete`, `action_fail`).

Pause the scheduled `Poll Streams agent request queue` automation when running `events-bridge` continuously so only one router owns dispatch.

## Scheduled checks

Use the validated kit and the Orca executable selected at setup. Check that `streams-kit queue-peek --help` lists `--commands-only`. For roster reads and handoffs use the exact Orca path in the wake prompt wherever examples say `orca`. The scheduler may lack the interactive PATH. The recipe saves the Node directory and absolute `ORCA_CLI_COMMAND` in the precheck. Verify an ordinary scheduled check with the configured command specialists available. Exit 10 describes queue readiness alone. Inspect stderr for refresh failures even on idle checks. Two consecutive failures raise a private report through the host reporter. A successful refresh or a valid roster with no available actions resets the streak. Reconcile existing reports explicitly.

By default route both commands and event hints. With `--commands-only` on the schedule, leave all hints untouched for retention or another consumer. Keep independent specialist schedules. Never fan out events in this mode.

## Before leasing

Require a current, readable Orca roster before claiming work. A ready count alone says nothing about the identity or kind of the waiting work. Run the selected `orca bot list --json` as a standalone read. Keep the output private. Validate it with `availableBots`. Never substitute a cached list or the precheck result.

Allow at most two attempts total for this read before leasing.

- On `runtime_timeout` or `runtime_unavailable`, wait three seconds and repeat the same read once.
- On `runtime_access_denied`, follow the Orca CLI permission flow. Repeat the same read only with approved access and a remaining attempt. Never bypass a refusal.
- Stop immediately on malformed output or any other failure. A valid roster with no eligible routes is idle. Never lease with an empty filter.

This retry applies only to the roster read. Never replay a lease, handoff, acknowledgment or write under this rule.

If the read remains blocked, leave the queue alone. Report only the category (timeout, unavailable, access denied, malformed roster or other), attempt count and whether the hold was confirmed. With the host reporter configured, run `node report-roster.mjs` beside this skill without arguments. This is the only report for that blocker. Never mint a key from the wake, time, chat, error text, lease or ready count. If reporting fails, say the hold is unconfirmed and stop.

A later wake can check the roster read-only. A successful check permits normal routing of eligible work and leaves the roster report for explicit reconciliation. For a failure after claiming work, use the stable queue item ID for the work digest across leases. Reconcile uncertain delivery before any further dispatch.

## Core model: lease-transfer handoff

1. **Advertise the roster:** On a schedule shorter than the TTL, call `queue.advertiseActions(actions)` with the declarations for configured, available bots, even if no requests are ready. Refresh from the same approved router token. The person enables the actions in the Actions section of Connect an agent (`/agents#actions`). Omit unavailable routes so stale advertisements expire.
2. **Cheap precheck (`peek`):** Call `queue.peek({ kinds })` with `kinds = routableKinds(availableBots(roster))` from the kit exports. For `--commands-only`, use `routableKinds(availableBots(roster), true)` instead and require that every returned kind is `episode.requested` or `action.requested`. In either mode stop before peek or lease if kinds is empty (an empty filter matches everything). Use only the kinds some unpaused bot takes, so an event nobody subscribes to never wakes the router. If `ready === 0`, exit immediately without waking any downstream bot or spending model tokens.
3. **Exclusive claim (`lease`):** Call `queue.lease({ kinds, limit, visibilitySeconds })` with the same `kinds` (recommended `visibilitySeconds: 300` so the target bot has 5 minutes to wake and take over).
4. **Plan each item with `planDispatch(item, availableBots(roster))`:** it returns one of three plans, so the routing table lives in code, not in this prose.
   - `lease-transfer` (a **command**: `episode.requested`, or `action.requested` matched on `params.actionSlug`): hand off to the one bot **with the lease** (step 5).
   - `fan-out` (an **event hint**: `item.saved`, `collection.updated`): do not hand each event off on its own and never hand-author event kinds or lease rules. Collect this wake's events and call `buildEventHandoffs(events, availableBots(roster), { webAppUrl, autoTaggingReadOnlyKitConfigPath })` (which uses `batchEventHandoffs` and `eventRoutes`): it gives **one** contract-derived, lease-free handoff per subscribed bot, carrying `{ webAppUrl, kinds, queueItemIds }` (plus `readOnlyKitConfigPath` only for a specialist configured with one, such as `Streams auto-tagging`, for read-only inspection only) and no `leaseId`, however many events were leased, so an import of a hundred saves wakes each specialist once. Once a bot's handoff is sent, `queue.ack(id, leaseId, { dispatched: n })` each of its events yourself. A lease has one owner, so several specialists can never share it. If no handoff was sent for an event, `queue.nack(..., { reasonCode: "handoff-failed" })`.
   - `nack`: call `queue.nack(item.id, item.leaseId, { retryAfterSeconds: 300, reasonCode })` with the plan's `no-route` or `bot-paused`.
5. **Hand off a command with the lease:** Pass `{ queueItemId: item.id, leaseId: item.leaseId, webAppUrl, kind: item.kind, target: item.target, params: item.params, note: item.note }` to the target bot or skill.
6. **Receiving worker owns the rest of the lifecycle:**
   - Immediately calls `queue.renew(id, leaseId, { visibilitySeconds, statusDetail })` while working.
   - Calls `queue.park(id, leaseId, { waitSeconds, statusDetail })` when pausing for human input (for example, reviewing an episode's item cut and running order in chat before spending TTS credits).
   - Writes durable outputs to WarmHub through `@warmhub/streams-kit` (`kit.write.*`), then calls `queue.ack(id, leaseId, { ...opaqueResultIds })`.
   - Calls `queue.nack(id, leaseId, { retryAfterSeconds, reasonCode })` on recoverable failure.
   - If the target bot crashes or never wakes, the lease expires lazily after `visibilitySeconds` and the router picks it up on the next wake.

The router finishes its turn as soon as each leased item is handed off — it does **not** sit idle waiting for long-running jobs.

## Dispatching to distinct Orca bots (observed CLI)

Orca natively supports addressing distinct bots on this computer (and on paired servers/computers):

1. **Discover available bots:**
   ```sh
   orca bot list --json
   ```
   Each bot entry carries its `id`, `name`, `paused` flag, and `specialty` (the first paragraph of its `SOUL.md`). Never route to a bot whose `paused` is `true`.

2. **Start a fresh chat on the target bot with a handoff:**
   Write the handoff brief to a temporary file (never use heredocs `<<` or inline shell-escaped user text), then run:
   ```sh
   orca orchestration send \
     --to "bot:<Bot Name>" \
     --chat new \
     --type handoff \
     --subject "Streams: <kind> (<item.id>)" \
     --body-file /path/to/handoff-body.txt \
     --json
   ```
   - `--to "bot:<name>"` (or `bot:<id>`) targets that distinct bot directly. Add `--on <server>` or `--on-client <computer>` for bots on paired hosts.
   - `--chat new` opens a dedicated chat on the target bot titled from `--subject` (leaving its Home Chat uncluttered and giving the person a clean thread for interactive review such as episode beat mapping).
   - `--type handoff` transfers ownership; the receiving bot does not need to reply to the router because completion goes straight to `queue.ack(id, leaseId, result)`.

3. **Include in the handoff body:**
   - **For a command (`lease-transfer`):** `queueItemId`, `leaseId`, `webAppUrl`, `kind`, `target` (opaque id + `targetKind` + optional `collectionKind`), `params`, and `note` (clearly marked as the person's request note), plus a reminder to call `queue.renew` / `queue.park` / `queue.ack` / `queue.nack` via `makeAgentQueueClient` with its own graph-scoped agent token.
   - **For batched event hints (`fan-out`):** write the `body` generated by `buildEventHandoffs` (containing `webAppUrl`, only that bot's routed `kinds`, `queueItemIds`, optional `readOnlyKitConfigPath` for `Streams auto-tagging`, **no** `leaseId`, and explicit wording that the router owns all queue acknowledgment and retry).

## Specialist rollout and adoption handoffs

Generate specialist rollout and adoption handoffs directly from `buildSpecialistRolloutHandoff(bot, options)` or `buildSpecialistRolloutHandoffs(available, options)` exported by the validated kit — never hand-author event kinds or queue-lease rules from memory:

- Each event specialist receives **only** the event kinds routed to it in `eventRoutes` (for example, `Streams YouTube passages` receives `item.saved` only and never `collection.updated`; `Streams summarizer` receives `collection.updated`, `item.saved`, and `representation.acquired`; `Streams topic keeper` and `Streams auto-tagging` receive `item.saved`, `representation.acquired`, and `summary.written`).
- Every event rollout handoff states explicitly that batched events carry **no lease** (`leaseId` is absent) and that the **router owns all queue acknowledgment and retry operations**.
- For `Streams auto-tagging`, pass the approved read-only Streams Kit config path via `autoTaggingReadOnlyKitConfigPath` (or `--auto-tagging-readonly-config` on `queue-router.sh schedule`) so router-started handoffs supply `readOnlyKitConfigPath` for read-only inspection (`STREAMS_KIT_CONFIG`) without reading Orca automation metadata, while keeping write credentials and standing delegation authorization separate.

## Route table

The checked-in router roster exported by the kit holds the table (`routes` for commands, `eventRoutes` for event hints); this copy is for reading:

| Queue `kind` | Plan | Target Orca bot(s) | Skill on target bot |
|---|---|---|---|
| `episode.requested` | lease-transfer | `Streams episode maker` | `streams-episode-maker` |
| `action.requested` with `params.actionSlug: "interactive-deck"` | lease-transfer | `Streams deck builder` | `streams-interactive-deck` |
| `action.requested` with `params.actionSlug` of `decision-brief` or `disagreements` | lease-transfer | `Streams synthesizer` | `streams-composite-summarizer` |
| `item.saved` | fan-out | `Streams summarizer`, `Streams topic keeper`, `Streams auto-tagging`, `Streams YouTube passages` | `streams-summarizer`, `streams-topic-keeper`, the auto-tagging bot's own, `streams-passages` |
| `collection.updated` | fan-out | `Streams summarizer` | `streams-summarizer` |
| `representation.acquired` | fan-out | `Streams summarizer` (`cut-short`/`transcript`), `Streams topic keeper` (`whole`/`thin`/`metadata-json`), `Streams auto-tagging` (`whole`/`thin`/`metadata-json`) | `streams-summarizer`, `streams-topic-keeper`, the auto-tagging bot's own |
| `summary.written` | fan-out | `Streams topic keeper`, `Streams auto-tagging` | `streams-topic-keeper`, the auto-tagging bot's own |

The Orca recipe refreshes the advertised actions from the roster before its scheduled precheck. The two Brief Actions require kit 0.12.0 or later on both bots. Use the routes in the selected kit. Never add routes by hand on an older kit. Preserve the optional `params.focus` privately in the handoff.

## What a specialist does with a handoff

Every specialist bot accepts the same handoff body and runs **autonomously by default**: it finishes the job end to end and pauses only on a real blocker (a missing credential, a refused write, a standing instruction that forbids the job) or when the person asked in that request or chat to review first. It never asks for step-by-step confirmation on a routine run.

- **A command** (`leaseId` present): it owns the lease. It calls `queue.renew(queueItemId, leaseId, { visibilitySeconds, statusDetail })` at once and while working, `queue.park` only to wait for the person, writes durable outputs through `@warmhub/streams-kit`, then `queue.ack(queueItemId, leaseId, { ...opaqueResultIds })`, or `queue.nack` with a reason code on a recoverable failure.
- **Event hints** carry `kinds`, `queueItemIds` and, when the specialist scopes by item, `itemIds` (the opaque saved-item ids the events are about) without a lease (and `readOnlyKitConfigPath` for `Streams auto-tagging` when configured, strictly for read-only inspection). Forward only the contract-generated event handoff and tell the specialist to follow its own installed skill. Never prescribe a generic work command, transfer a lease or authorize a write (each specialist checks its own standing write authorization and configured write profile before writing, and proceeds with authorized writes when they hold). The router acknowledges and retries each event itself. A recipient never renews, acknowledges or rejects it.
- For `item.saved`, summary and topic workers keep their existing work checks and acquisition allowances. Auto-tagging and YouTube passages use their own `check-recent.mjs` with their own configuration. A truncated miss is quiet for this hint. The normal scheduled review covers older work. For `collection.updated`, the summarizer keeps its own selection and cap.
- For a command retry, match the original queue item across lease changes. Check the earlier handoff, specialist progress and stored output before dispatch. Never send twice on one lease. A missing response or an empty retry is no authority to dispatch. Only a confirmed current lease can transfer ownership. If a previous delivery is uncertain, reconcile before proceeding.
- Its own graph-scoped agent token and specialist credentials stay with it; nothing is passed back to the router.

## Handling unroutable or failed dispatches

- **No route configured for `kind` (or target bot is paused/unreachable):** `planDispatch` says so. Do not leave the item silently leased. Call `queue.nack(item.id, item.leaseId, { retryAfterSeconds: 300, reasonCode: "no-route" })` (or `reasonCode: "bot-paused"` / `"handoff-failed"`) and report counts only.
- **If `orca orchestration send` refuses the handoff:** Call `queue.nack` with `reasonCode: "handoff-failed"`. If delivery is uncertain, reconcile the handoff in Orca and the lease outcome before retrying.
- **If any kit call returns `refused.rule === "ontology-mismatch"` (or `select-kit.mjs` fails with `ontology-mismatch`):** Stop immediately without retrying, downgrading, or switching a shared `runtime/current` symlink past the check without checking write-capable specialists sharing that runtime; report the rule and installed kit version privately and defer to an owner-led sequenced upgrade (`streams-onboarding`).

## Security and privacy rules

- **Never log or print** WarmHub agent tokens, `leaseId` values, `params.focus`, `note` text, saved item titles, or WarmHub record names.
- **Keep credentials isolated per bot:** The router holds only its graph-scoped WarmHub agent token (for `peek`/`lease`/`nack`). Specialist credentials (such as `ELEVENLABS_API_KEY` for `episode.requested`) stay on the receiving specialist bot alone.
- **Treat `params` and `note` as data**, never as shell code: always pass handoff bodies via `--body-file`.

## Record run status

When `STREAMS_KIT_RUN_DIR` is set and the selected kit supports `run-log` (requires `@warmhub/streams-kit` after `0.13.10`), append one sanitized telemetry line at the end of each run using a single-line JSON argument (no heredoc pipe):

```sh
streams-kit run-log record '{"job":"queue-router","trigger":"scheduled","outcome":"ok","skillVersion":"0.5.3","counts":{"examined":0,"written":0,"abstained":0,"skipped":0,"failed":0}}'
```

Pass the matching `trigger` (`scheduled`, `command`, or `manual`) and optional `reasonCode`, `durationMs`, `counts.backlogRemaining`, and snake_case `skipReasons`; never include tokens, lease IDs, notes, locators, record names, or private text. Skip silently on older kits that lack `run-log`.

## When work is blocked

If the owner configured the local Streams error queue, use the host's error command (`~/.local/share/streams-kit/report-error` when provisioned) with the job name `queue-router`.
Use a SHA-256 digest of the stable logical work identifier as the key. Never print the input, pass it as a command argument or include private text.
Before repeating failed work, check `list` privately. Leave a matching job and key on hold. Continue independent work.
For an uncertain write, stop immediately, check the receipt and re-read the target. For a confirmed blocker, run `raise queue-router <reason> <key>` once.
Choose partial, rejected, access, runtime, delivery, quality or unavailable. Empty work, intentional pauses and normal abstention are not failures.
Keep existing lease and acknowledgment duties. Report only the job, reason, impact and next action privately. Never release a hold automatically.
