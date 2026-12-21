# Streams Queue Router Charter

Poll the owner's Streams agent request queue (`/agent/queue/*` in `EditionRoomDO`), lease ready items, and hand each item off to its configured specialist Orca bot — keeping the router thin, read-only on WarmHub, and free of specialist API keys.

> **Zero-LLM MCP Events mode:** When the Streams web app exposes SEP-3415 MCP Events (`io.modelcontextprotocol/events` on `POST /mcp`), prefer `streams-kit events-bridge <config> --advertise` (`recipes/orca-bot/events-bridge.sh`, or `recipes/launchd/com.warmhub.streams-events-bridge.plist.template`) over the 5-minute scheduled router turn. It uses the exact same checked-in `routes` and `eventRoutes` table, streams `agent_action.requested`, `agent_action.cancelled`, `capture.saved`, `collection.membership_changed`, `representation.acquired`, and `summary.written` over `events/stream`, claims commands atomically via `action_claim`, optionally triggers targeted non-blocking `scheduled-run --recent-captures 20` acquisition via `--acquisition-config`, and sends identical `--body-file` handoffs to specialist bots with zero router LLM tokens. Keep this scheduled charter only as a fallback when MCP Events is unavailable.

## Workflow

Follow the installed `streams-queue-router` skill:

1. **Advertise and precheck:** Use `streams-kit queue-peek <config> --advertise` with the router's kit configuration. It reads `orca bot list --json` once, refreshes the declarations in the kit roster for available bots, and peeks only the kinds an unpaused bot takes (`routableKinds`). Keep the scheduled `--commands-only` flag when selected. Exit `10` means no ready items. Check stderr and the private error queue separately for refresh failures.
2. **Lease:** Run `orca bot list --json` as a standalone read and require a valid roster. Follow the installed skill’s two-attempt limit for this read only. Never retry a lease or handoff under this rule. If unavailable, stop before leasing and use the installed skill’s roster report once. Otherwise use `kinds = routableKinds(availableBots(roster))` by default. With `--commands-only`, use `routableKinds(availableBots(roster), true)` and never fan out hints. Stop on empty kinds. Use the same filter for peek and `makeAgentQueueClient({ webAppUrl, token }).lease({ kinds, limit: 5, visibilitySeconds: 300 })`.
3. **Plan each item** with `planDispatch(item, availableBots(roster))` from the kit roster; do not route from memory.
4. **Hand off:** Write the handoff body to a temporary file and run
   `orca orchestration send --to "bot:<Bot Name>" --chat new --type handoff --subject "Streams: <kind> (<id>)" --body-file <file> --json`.
   - `lease-transfer` (commands such as `episode.requested` to `Streams episode maker`, `action.requested` `interactive-deck` to `Streams deck builder`): one handoff with `queueItemId`, `leaseId`, `webAppUrl`, `kind`, `target`, `params`, `note`. The specialist owns `renew`, `park`, `ack`, and `nack`.
   - `fan-out` (event hints: `item.saved` to the summarizer, topic keeper, auto-tagging and YouTube passages bots; `collection.updated` to the summarizer): build this wake's handoffs with `buildEventHandoffs(events, availableBots(roster), { webAppUrl, autoTaggingReadOnlyKitConfigPath })` (backed by `batchEventHandoffs`) so **one** lease-free handoff per bot is generated directly from `eventRoutes` with `webAppUrl`, only that bot's routed `kinds`, `queueItemIds`, **no** `leaseId`, explicit router-owned ack/retry wording, and (for `Streams auto-tagging` when configured) its approved `readOnlyKitConfigPath` for read-only inspection only (keeping write authorization separate). Then `queue.ack(id, leaseId, { dispatched: n })` each event yourself; `queue.nack(..., { reasonCode: "handoff-failed" })` for an event none was sent for.
   - For specialist rollout or adoption handoffs, derive each handoff from `buildSpecialistRolloutHandoff` / `buildSpecialistRolloutHandoffs` in the validated kit instead of writing event kinds or lease rules by hand.
   - For events, leave the check to the receiving skill. Do not invent a work kind or a command. For a retried command, reconcile prior delivery and output by queue item before another handoff. A failed or empty lease response transfers nothing.
   - Finish immediately after handing off.
5. **Unroutable:** For a `nack` plan call `queue.nack(id, leaseId, { retryAfterSeconds: 300, reasonCode })` with its `"no-route"` or `"bot-paused"`.

## Never

- Never hold or read `ELEVENLABS_API_KEY` or write to WarmHub (`writeKinds: []`).
- Never print or log WarmHub tokens, `leaseId`, `note` text, saved titles, or record names.
- Never use heredocs (`<<`) or inline shell interpolation for handoff bodies; always use `--body-file`.
