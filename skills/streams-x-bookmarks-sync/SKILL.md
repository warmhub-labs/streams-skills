---
name: streams-x-bookmarks-sync
version: 0.1.0
kit: ">=0.13.16"
source: warmhub-labs/streams-skills/skills/streams-x-bookmarks-sync
update: npx skills add warmhub-labs/streams-skills -g --skill streams-x-bookmarks-sync
description: Set up and run recurring X Bookmarks syncing into a person's Streams capture graph using streams-kit x-bookmarks-sync (1-tap Bookmark on X -> automatic Streams save), with dry-run verification, headless auth hygiene, and stale-cache detection.
---

# Syncing X Bookmarks into Streams

For interactive setup, resolve `@warmhub/streams-kit@latest` and check the minimum version above before writing. For unattended scheduled runs, use only the validated local `streams-kit` executable selected by the job. Stop if it is unavailable or incompatible.

On iOS, X's custom share drawer puts a 3-tap floor (`Share -> Share via... -> Streams`) on any Share Extension, while X's native **Bookmark** button is 1 tap. This skill pairs an upstream X bookmarks puller (such as `ft sync` / Field Theory CLI, or any exporter writing `bookmarks.jsonl`) with `streams-kit x-bookmarks-sync` (`adapter: "x-bookmarks-import"`).

## Security and privacy rules

- **Personal capture token only:** Every save records `PersonalAttention` under the authenticated user ID of the token. `streams-kit x-bookmarks-sync --send` refuses service-account `agent-token` credentials. Use a personal capture token scoped strictly to `<org>/<graph>=repo:read,repo:write` stored in an owner-only (`chmod 600`) file outside any repository.
- **Never log private data:** Never print, read back, or log capture tokens, post text, titles, URLs, or tags. `streams-kit x-bookmarks-sync` prints counts only.
- **No checkpoint database:** Recovery is re-running `streams-kit x-bookmarks-sync --send` against the same `bookmarks.jsonl`. Deterministic `externalRecordId` (`x-bookmark:<tweetId>`) and Streams' receipt-first skip-existing capture contract ensure re-runs add zero duplicates.

## Interactive setup workflow

1. **Confirm the upstream bookmark puller and cache path.**
   Ask the person where their local X bookmarks export/cache lives (for example `~/.local/share/field-theory/bookmarks.jsonl` or a custom path). Never browse browser profiles, cookies, or local databases without explicit permission.

2. **Check headless/background auth before scheduling.**
   Background jobs (`launchd`, `cron`, `systemd`) often fail silently when a bookmark puller tries to read Chrome's `Cookies` SQLite database under macOS TCC (`EPERM` / Full Disk Access lock).
   - Prefer explicit headless credentials (such as X API OAuth / bearer credentials or a dedicated headless session supported by the upstream puller) rather than reading an interactive browser's live `Cookies` DB.
   - Always pass `--max-cache-age-hours <n>` (for example `24`) and `--fail-on-stale` on scheduled runs so a stalled upstream pull exits `2` (`stale-cache`) loudly instead of silently reporting zero new saves on a frozen cache.

3. **Dry-run first and inspect counts.**
   Run a network-free dry run against the cache file:

   ```bash
   npx -y @warmhub/streams-kit@latest x-bookmarks-sync \
     --file /path/to/bookmarks.jsonl \
     --max-cache-age-hours 24
   ```

   Inspect the JSON counts (`recordsRead`, `duplicatesSkipped`, `validRequests`, `validItems`, `invalidLines`, `cacheAgeHours`, `cacheStale`). If `invalidLines > 0`, fix the upstream export format before sending.

4. **Confirm target `<org>/<graph>` and provision an owner-only (`0600`) capture token.**
   Confirm the target capture graph with the person (never guess or use another person's graph). Guide creating a scoped personal capture token into an owner-only file outside any repository (never paste tokens into chat):

   ```bash
   umask 077
   mkdir -p ~/.config/streams-kit/x-bookmarks
   wh token create \
     --name "streams-x-bookmarks-sync" \
     --description "Streams X bookmarks sync" \
     --scope "<org>/<graph>=repo:read,repo:write" \
     --expires 30d \
     --json | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));if(!d.token)process.exit(1);process.stdout.write(d.token)' \
     > ~/.config/streams-kit/x-bookmarks/capture-token
   chmod 600 ~/.config/streams-kit/x-bookmarks/capture-token
   ```

5. **Run a 5-bookmark trial, verify, then send the rest.**

   ```bash
   npx -y @warmhub/streams-kit@latest x-bookmarks-sync \
     --file /path/to/bookmarks.jsonl \
     --send \
     --graph <org>/<graph> \
     --token-file ~/.config/streams-kit/x-bookmarks/capture-token \
     --limit 5
   ```

   Confirm `saved` + `alreadySaved` counts and ask the person to verify those 5 items in Streams (original timestamp, post text, linked URLs with `discoveredVia`). Once confirmed, run without `--limit`.

6. **Schedule recurring sync (execution-platform agnostic).**
   Wire a two-step local job in the person's preferred scheduler (`launchd`, `cron`, `systemd`, or their agent platform's scheduler):
   1. Refresh the local `bookmarks.jsonl` with the upstream puller (using headless auth).
   2. Run the validated local `streams-kit x-bookmarks-sync --file <path> --send --graph <org>/<graph> --token-file <path> --max-cache-age-hours 24 --fail-on-stale`.

   If the job exits `2` with `stale-cache`, notify the person that their upstream X bookmark puller needs attention (for example expired cookies/auth). If it exits `2` with `401` / expired token, rotate the capture token and re-run.
