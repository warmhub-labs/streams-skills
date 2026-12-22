# macOS `launchd` Scheduler Recipe

Three `launchd` templates for macOS:

- [`com.warmhub.streams-events-bridge.plist.template`](com.warmhub.streams-events-bridge.plist.template): persistent zero-LLM SEP-3415 MCP Events listener (`streams-kit events-bridge`) that dispatches Actions and gated specialist handoffs to Orca and chains targeted non-blocking `scheduled-run --recent-captures 20` acquisition on `capture.saved` bursts.
- [`com.warmhub.streams-acquisition.plist.template`](com.warmhub.streams-acquisition.plist.template): periodic non-model scheduled run (`enrich_resources`, `acquire_text`, `fill_titles` via `streams-kit scheduled-run`). Keeps its own lock and run line. Default `StartInterval` is `3600` (1 hour); once `com.warmhub.streams-events-bridge` owns real-time targeted acquisition (`--acquisition-config`), relax `StartInterval` to `21600` (6 hours) as a background reconciler (`after-acquisition.py` uses an 8-hour same-day window, and RiverKeeper uses `ACQUISITION_MAX_STALE_MS=25200000`).
- [`com.warmhub.streams-job.plist.template`](com.warmhub.streams-job.plist.template): gates any model-driven job on `work-check` first (exit `0` = work left, exit `10` = none) and runs the job command only when exit status is `0`.

## Setup

1. Copy the template you need to `~/Library/LaunchAgents/` without the `.template` suffix.
2. Substitute the placeholders with owner-only local paths:
   - `__STREAMS_KIT_CONFIG__`: path to the schedule's `kit.json` (never a shared or repo-tracked file)
   - `__STREAMS_KIT_RUN_DIR__`: state directory for lock and `runs.jsonl` (e.g. `~/.local/state/streams-kit/<org>--<graph>`)
   - `__PATH__`: `PATH` naming the directories that hold `node` (22 or later), the validated `streams-kit` and the agent's command, not a version manager's per-shell path
   - For `com.warmhub.streams-events-bridge.plist.template`: `__STREAMS_KIT_BIN__` (absolute path to the validated `streams-kit` executable), `__HEALTH_FILE__` (e.g. `~/.local/state/streams-kit/events-bridge/health.json`), `__GATES_FILE__` (copied from `recipes/orca-bot/events-bridge-gates.json.template` with placeholders replaced), `__ACQUISITION_CONFIG__` (acquisition `kit.json` for targeted `--recent-captures 20` runs), `__RUN_DIR__`, `__LOG_DIR__`, and `__ORCA_CLI_COMMAND__`. Keep the scheduled `Poll Streams agent request queue` automation paused once this daemon is loaded so only one router dispatches each event.
   - For `com.warmhub.streams-job.plist.template`: `__JOB_SLUG__` (a plain `Label` segment without spaces, such as `summary`, `topic`, `list`, `primer`, or `text`), `__WORK_KIND__` (`summary`, `collection --collection-kind topic`, `collection --collection-kind list`, `synthesis --synthesis-kind primer`, or `text`), and `__JOB_COMMAND__`, the agent's own command with the matching job skill ([the job command](../README.md#the-job-command-the-persons-agent-with-the-skill) gives Codex and Claude Code).
3. Load only after the person has approved the schedule (for any model-driven job, their explicit word must first be recorded as a standing instruction):

```bash
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/com.warmhub.streams-acquisition.plist
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/com.warmhub.streams-events-bridge.plist
```

To unload:

```bash
launchctl bootout "gui/$(id -u)" ~/Library/LaunchAgents/com.warmhub.streams-acquisition.plist
launchctl bootout "gui/$(id -u)" ~/Library/LaunchAgents/com.warmhub.streams-events-bridge.plist
```
