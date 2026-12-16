---
name: streams-import
version: 0.1.3
kit: ">=0.7.5"
source: warmhub-labs/streams-skills/skills/streams-import
update: npx skills add warmhub-labs/streams-skills -g --skill streams-import
description: Help a person bring existing saves (browser bookmarks, reading-app exports, spreadsheets, X bookmarks, or links they previously shared in Slack) into their Streams capture graph through interactive conversation, dry-run validation, and receipt-first delivery with a short-lived personal capture token. Interactive only; never run on a schedule.
---

# Importing existing saves into Streams

For interactive use, resolve `@warmhub/streams-kit@latest` and check the minimum version above before writing. For unattended work, use the validated local `streams-kit` executable for all commands, including examples below. Stop if it is unavailable or incompatible.

This is an interactive conversation with the person, never a background job. You help them choose what history to bring in, write whatever small throwaway script fits their source format to emit `streams-kit capture` JSONL, check counts before touching the graph, and send idempotently using a short-lived **personal** capture token.

Reference worked examples (including a standalone script and sample JSONL fixture) sit in `import/` at `github.com/warmhub-labs/streams-examples`.

## Why a short-lived personal capture token (never `agent-token`)

Every Streams save records `PersonalAttention` under the authenticated user ID of the capture token. Your standing `agent-token` (`~/.config/streams-kit/agent-token`) belongs to a service account, so saves sent with it would belong to the agent's account instead of the person — and `streams-kit capture --send` refuses service-account tokens. Importing therefore uses a short-lived **personal** PAT scoped only to `<org>/<graph>` with `repo:read` and `repo:write`, verified at runtime and revoked immediately after the import finishes.

## Workflow

1. **Ask what they want to bring in and confirm scope.** Never browse files, browser profiles, cookies, local history databases, or Slack channels on your own. Ask which sources they want to survey:
   - **Browser bookmarks or reading-app exports** (Netscape HTML, CSV, JSON, Markdown): ask them to export and give you the file path, or confirm an export they already saved.
   - **Historical Slack links** (when your session has a Slack connector): ask which public channels (or explicitly named private channels) to search, how far back, and what internal/employer domains to leave out. Search **only** the person's own messages (`has:link`, `from:<their user>`, `include_context: false`). Never read direct messages, surrounding messages, or private channels they did not name, and never copy quoted lines from someone else into `note`.
   - **Other lists or feeds:** any list of `http`/`https` links with dates and notes works.

2. **Adjudicate filtering and tags with the person before preparing records.**
   - **Leave-out list:** summarize domains or paths that look internal, personal, or noisy (work wikis, dashboards, meeting links, Slack permalinks) and agree on an outside-repo leave-out filter before emitting JSONL.
   - **Folders as tags:** off by default (`no tags`), because old folders (`Bookmarks Bar`, `Misc`, `2021`) clutter Streams tags. Show top folder names by count if the export has folders and ask whether to map selected folders or omit tags.
   - **Original dates and notes:** keep each source's original RFC-3339 save timestamp (`savedAt`, with timezone offset — never `now()`), put only the person's own words in `note`, put the originating post/message permalink in `discoveredVia`, and pick the matching adapter: `"slack-import"` for Slack messages, `"x-bookmarks-import"` for X bookmarks, `"reminders-import"` for Reminders, `"browser-bookmarks-import"` for a browser's own bookmarks, or `"cli"` for reading-app exports, CSV/JSON files, and other sources.
   - **One route for browser bookmarks:** before preparing records, ask whether these bookmarks were already imported, either by the Streams repository's own importer (`pnpm history:import --source bookmarks`) or by this skill before version `0.1.3`, which sent them as `"cli"`. Either way they have different capture ids, so sending them again gives every bookmark a second capture. Leave out what was already imported. For the rest, omit `externalRecordId` and `revision` so the kit derives both from the URL and `savedAt`; never try to reproduce the importer's ids.

3. **Write a throwaway transform in `/tmp` or an outside-repo scratch folder and validate with `--dry-run`.**
   Emit JSONL (one JSON object per line, or a JSON array) in one of these forms:

   - Single save:
     ```json
     {"url":"https://example.org/post","savedAt":"2025-11-04T15:20:00Z","title":"Optional title","note":"Optional reason saved","tags":["optional"],"discoveredVia":"https://example.org/thread","adapter":"cli"}
     ```
   - One browser bookmark (`savedAt` is the export's `ADD_DATE`, whole seconds since 1970, written as RFC 3339):
     ```json
     {"url":"https://example.org/guide","savedAt":"2023-11-14T22:15:00Z","title":"Optional title","adapter":"browser-bookmarks-import"}
     ```
   - Grouped record (up to `20` items under one source record, sharing `externalRecordId` and `savedAt`, e.g. one Slack message with multiple links):
     ```json
     {"externalRecordId":"C01234567:1700000200.000200","revision":"1700000200.000200","savedAt":"2023-11-14T22:16:40Z","adapter":"slack-import","items":[{"url":"https://example.org/a","note":"Worth reading"},{"url":"https://example.org/b","discoveredVia":"https://team.slack.com/archives/C01234567/p1700000200000200"}]}
     ```

   Run the dry run (reads nothing sensitive into reports, prints counts only, exits `0` when valid and `2` if any line failed):

   ```bash
   npx -y @warmhub/streams-kit@latest capture --file /path/to/import.jsonl
   ```

   Report the counts back (`recordsRead`, `validRequests`, `validItems`, `invalidLines`, `byAdapter`, `carries`) and pause for the person's go-ahead before touching the graph. If `invalidReasons` counts `invalid-adapter` for browser bookmarks, the kit is older than `0.7.5`: stop and update it, and never send them as `"cli"` instead.

4. **Confirm target graph and mint a temporary personal capture token (`0600`).**
   Verify the person's target `<org>/<graph>` from their setup (`~/.config/streams-kit/kit.json` or explicit confirmation). Never ask the person to paste a token into chat, and never print or read the token file back.

   If they have WarmHub CLI (`wh auth login` as themselves), guide creating a 4-hour single-graph capture token directly into an owner-only temp file outside any repository:

   ```bash
   umask 077
   mkdir -p ~/.config/streams-kit/tmp
   TOKEN_NAME="streams-import-$(date -u +%Y%m%d%H%M%S)"
   wh token create \
     --name "$TOKEN_NAME" \
     --description "Temporary Streams import token" \
     --scope "<org>/<graph>=repo:read,repo:write" \
     --expires 4h \
     --json | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));if(!d.token)process.exit(1);process.stdout.write(d.token)' \
     > ~/.config/streams-kit/tmp/capture-token
   chmod 600 ~/.config/streams-kit/tmp/capture-token
   echo "Minted $TOKEN_NAME (kept outside chat)"
   ```

   If `wh` is not installed or signed in, pause and ask the person to place a short-lived personal PAT scoped strictly to `<org>/<graph>` (`repo:read`, `repo:write`) into `~/.config/streams-kit/tmp/capture-token` (`chmod 600`), then continue.

5. **Try five records first, verify, then send the rest.**
   Always start with a 5-record trial:

   ```bash
   npx -y @warmhub/streams-kit@latest capture \
     --file /path/to/import.jsonl \
     --send \
     --graph <org>/<graph> \
     --token-file ~/.config/streams-kit/tmp/capture-token \
     --limit 5
   ```

   Confirm `saved` + `alreadySaved` counts, and check the graph with `npx -y @warmhub/streams-kit@latest health '{}'` or ask the person to check `https://streams.warmhub.io` (saved dates, notes, and tags). If anything looks wrong (unexpected tags, noisy hosts, wrong dates), fix the transform before sending more.

   When the trial looks right, send the whole batch. `streams-kit capture --send` checks each `captureId` receipt before posting, so re-running after a partial batch or pause adds no duplicates (`alreadySaved` counts items already recorded):

   ```bash
   npx -y @warmhub/streams-kit@latest capture \
     --file /path/to/import.jsonl \
     --send \
     --graph <org>/<graph> \
     --token-file ~/.config/streams-kit/tmp/capture-token
   ```

6. **Revoke the temporary token, clean up, and trigger enrichment.**
   Immediately revoke the temporary capture token and discard temporary secret files (`trash`, never leave tokens lying around):

   ```bash
   wh token revoke --name "$TOKEN_NAME"
   trash ~/.config/streams-kit/tmp/capture-token # or remove this temporary file
   ```

   Offer to run `STREAMS_KIT_CONFIG=~/.config/streams-kit/kit.json npx -y @warmhub/streams-kit@latest scheduled-run` (or let their hourly acquisition schedule run) so newly imported saved items get metadata, source text, and useful titles, then revisit `work-check` to start summaries, topics, or lists.

## What never to do

- Never run `streams-import` on a schedule.
- Never send captures with the standing `agent-token`, and never print, read back, or log a capture token, raw URLs, titles, notes, or tags.
- Never silently scan browser profile directories, SQLite history databases, cookies, Slack DMs, or channels the person did not approve.
- Never import into a graph other than the one the person confirmed in this conversation.
- Never skip the dry-run count check or the 5-record trial before sending a larger batch.
