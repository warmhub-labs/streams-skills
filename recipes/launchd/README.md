# macOS `launchd` Scheduler Recipe

Two `launchd` templates for macOS:

- [`com.warmhub.streams-acquisition.plist.template`](com.warmhub.streams-acquisition.plist.template): hourly non-model scheduled run (`enrich_resources`, `acquire_text`, `fill_titles` via `streams-kit scheduled-run`). Keeps its own lock and run line.
- [`com.warmhub.streams-job.plist.template`](com.warmhub.streams-job.plist.template): gates any model-driven job on `work-check` first (exit `0` = work left, exit `10` = none) and runs the job command only when exit status is `0`.

## Setup

1. Copy the template you need to `~/Library/LaunchAgents/` without the `.template` suffix.
2. Substitute the placeholders with owner-only local paths:
   - `__STREAMS_KIT_CONFIG__`: path to the schedule's `kit.json` (never a shared or repo-tracked file)
   - `__STREAMS_KIT_RUN_DIR__`: state directory for lock and `runs.jsonl` (e.g. `~/.local/state/streams-kit/<org>--<graph>`)
   - `__PATH__`: `PATH` naming the directories that hold `node` (22 or later), the validated `streams-kit` and the agent's command, not a version manager's per-shell path
   - For `com.warmhub.streams-job.plist.template`: `__JOB_SLUG__` (a plain `Label` segment without spaces, such as `summary`, `topic`, `list`, `primer`, or `text`), `__WORK_KIND__` (`summary`, `collection --collection-kind topic`, `collection --collection-kind list`, `synthesis --synthesis-kind primer`, or `text`), and `__JOB_COMMAND__`, the agent's own command with the matching job skill ([the job command](../README.md#the-job-command-the-persons-agent-with-the-skill) gives Codex and Claude Code).
3. Load only after the person has approved the schedule (for any model-driven job, their explicit word must first be recorded as a standing instruction):

```bash
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/com.warmhub.streams-acquisition.plist
```

To unload:

```bash
launchctl bootout "gui/$(id -u)" ~/Library/LaunchAgents/com.warmhub.streams-acquisition.plist
```
