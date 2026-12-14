# Summarize saved resources in Claude Desktop

Use the **Code** tab and a [local scheduled task](https://code.claude.com/docs/en/desktop-scheduled-tasks) when the full text is on this computer. Keep Claude Desktop open and the computer awake. Each start gets a fresh session. A [cloud routine](../claude-routine/README.md) cannot rely on this computer's files.

## Set up in a dedicated folder

1. Open the job folder in a local Code chat. Confirm the graph, agent, schedule, time zone and maximum attempts with the person. Check **Scheduled** for an existing task for this job and graph, including paused tasks. Preserve any local edits. Keep onboarding interactive.
2. From that folder, keep a checkout of the [public distribution](https://github.com/warmhub-labs/streams-skills). For a fresh install run the commands below. On an update compare the installed files with their original release first. Ask before replacing edits. Verify the files Claude will read against `catalog.json` in the checkout, including `batch.mjs`. Use the project paths even if the same skills are installed globally.

   ```sh
   git clone --depth 1 https://github.com/warmhub-labs/streams-skills.git distribution
   npx --yes skills add ./distribution --agent claude-code --skill streams-onboarding streams-summarizer -y
   ```

3. Follow `.claude/skills/streams-onboarding/SKILL.md` for sign-in. Use the approved graph's own configuration and token file outside the project. If supplied, check that configuration before any graph call and skip login when healthy. Never read the token or fall back to a default graph. With Node 22 or newer, select the [scheduled kit](../README.md#select-a-scheduled-kit) using a dedicated runtime. Substitute absolute paths.

   ```sh
   export STREAMS_KIT_CONFIG='<path/to/kit.json>'
   export STREAMS_KIT_RUNTIME='<path/to/job-runtime>'
   node distribution/recipes/select-kit.mjs
   node "$STREAMS_KIT_RUNTIME/current/node_modules/@warmhub/streams-kit/dist/bin.js" health '{}'
   ```

4. Require complete health and access to the same text cache used for acquisition. Verify a disposable write in that cache. Confirm the person's schedule and cap are recorded for `summarizer` as described in onboarding. Reuse their current instruction when it already covers this job. Keep its words out of the task.

## Prove the task before leaving it running

Ask the setup chat to create one persistent **local** Desktop task with **Manual only** and the filled [task prompt](task-prompt.md). Use Desktop's scheduled task tools, not a session timer. Keep the literal `current` path. Inspect the saved folder, model, permissions, graph, paths and cap in **Scheduled**. Use normal approvals. Stop on denial and leave unrelated settings alone.

With permission, use **Run now** on one eligible example with a cap of one. Check its summary and attribution in the graph. An empty check alone cannot prove a write. If the ongoing cap differs, inspect the revised prompt before scheduling. Have the same chat update that task to the approved cadence. Confirm the next start and time zone. The chat can set shorter intervals than the form.

Watch **History** for a real unattended write and a complete empty wake. A skipped time has no session. A failed start counts. **Run now** is separate. If a tool needs approval, a write is uncertain or the test is over, turn off **Enabled** and verify **Paused** with no next run. Reconcile any uncertain write before retrying. For a bounded trial, monitor starts and pause at the agreed count. A recurring schedule does not stop itself.
