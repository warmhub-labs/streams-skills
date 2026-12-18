# Set up or review Streams in Orca

Start in a bot chat with the person present. Before installing, signing in or checking a graph, inspect the local bot roster, skill folders and automations, including paused ones. Check for a router, existing kit configuration and jobs on other schedulers that cover the same work. Keep raw settings and run history private.

- **Existing installation** or anything uncertain, including a partial setup or a renamed bot — [review first](#existing-installation). Stop at a proposal.
- **Fresh installation** with no existing Streams setup for this owner and job — [start small](#fresh-installation). A new chat alone does not establish a fresh installation.

Orca owns `~/.orca/bots/<name>/`, including its identity, instructions and memory. Never edit those files by hand. Use Orca's controls for changes. Keep a separate checkout of the [public distribution](https://github.com/warmhub-labs/streams-skills) for the release under review. Run the examples from its root.

## Existing installation

1. **Map the work.** For each role, identify the actual skill folder, agent, graph target, trigger, time zone, precheck, conversation mode, prompt, cap and last verified result. Map **every bot and automation resolving through each shared `runtime/current` symlink** by checking both automation prompts/prechecks and each specialist's `SOUL.md`, rather than assuming a runtime is read-only or safe to flip independently. Inspect metadata locally without opening a token. Include background acquisition, independent schedules, request handoffs, backlog checks and monitoring. Distinguish an intentional pause from missing work. Check both the router's precheck and its lease filter before proposing another trigger.
2. **Compare the copies the bots load.** Use the [read-only comparison](compare.mjs) once per installed skill folder, including the helpers. Pass the retained distribution from the last accepted setup as the optional second argument. It contains its own `catalog.json` and `skills/`. Omit it when the previous release is unknown.

   ```sh
   node recipes/orca-bot/compare.mjs '<installed-skills>/streams-summarizer' '<previous-distribution>'
   ```

   Exit 0 means the installed files match the candidate. Exit 1 flags a difference. Exit 2 means the comparison is incomplete. Check the roster separately for missing roles. Compare the actual Node and kit paths used by the scheduler and hash the selected kit's `dist/bin.js` and `dist/index.js` against a separately unpacked candidate. Equal versions can have different builds. Do not run the selector on a live runtime during review.

3. **Return a proposal and stop.** Keep matches untouched. Offer upstream-only changes for review. When a kit update hits `ontology-mismatch` on `select-kit.mjs`, propose a sequenced graph-and-writer upgrade (`streams-onboarding`) rather than bypassing validation on a shared runtime. Preserve local changes, extra files, private builds and anything of unknown origin. When both sides changed, reconcile on a copy and show the owner the behavioral differences privately. A local baseline may itself include customizations. Check its rollout notes against the original release before proposing replacement. Keep personal prompts, listener preferences, vocabulary, grants, credentials, budgets, routing, progress, holds and receipts out of the public distribution.

Only after the owner approves specific changes, test them on a separate copy with made-up data. Verify a private rollback copy of affected files, precheck, prompt and runtime target. Wait for active work to settle. Change only the approved parts of the existing job between wakes. Keep the prompt and precheck in agreement. Verify a real scheduled result before accepting a new baseline. On failure, pause only the affected job, reconcile any uncertain write and restore the previous working setup without resetting progress or replaying claims.

## Fresh installation

Start with one job the person wants. For a scheduled summary, one specialist is enough. For requests from Streams or event-driven work, use the [router and specialists](#router-and-specialists). Give each bot its own approved graph-scoped account and private configuration. Follow `skills/streams-onboarding/SKILL.md` from the public checkout with separate login `--config` and `--token-file` paths. Confirm the target before health checks. Never borrow another bot's credentials.

Keep the selected skill folder from `skills/` intact, including any helpers. Point the bot at that verified copy, check the path it actually loads against the catalog and [select a validated kit](../README.md#select-a-scheduled-kit) in its own runtime. Resolve Node, Orca and the kit to absolute paths for the scheduled environment. Keep the kit's `current` link in the path. Verify access to the appropriate text cache. Do not assume the scheduler inherits the chat's PATH. Under the installed runtime directory, run CLI commands (`acts_find`, `acts_prepare`, `acts_apply`, `work-check`) through the installed kit's `dist/bin.js` and import Code Mode reads (`kit.read`, `kit.content.read`) from `dist/index.js`; sandboxed hosts must allowlist `streams.warmhub.io` for bots calling `acts_*`.

### One scheduled specialist

1. Record the person's explicit schedule request as a standing instruction in their graph first (model-driven jobs never run on a clock without the person's word).
2. Review [`propose-bot.sh.template`](propose-bot.sh.template), substitute `__BOT_NAME__`, `__WORK_KIND__` (`summary`, `collection`, `synthesis`, or `text`), `__SKILL_NAME__` (`streams-summarizer`, `streams-topic-keeper`, `streams-list-keeper`, or `streams-primer-keeper`), `__SCHEDULE__`, and `__STREAMS_KIT_CONFIG__`.
3. Run the template with Bash and the argument `offer` in a bot chat. The person accepts the offer in Orca. In the new bot's Home Chat, inspect `orca automations trigger-options --bot "<name>"` and check again for duplicates. Run the template with `schedule` to create a disabled automation. Verify the saved paths, skill, graph, permissions, precheck and cap.
4. Try one approved example manually. **Run now** bypasses the scheduled precheck. Enable only the agreed schedule. Verify a real scheduled write, including attribution, then an empty scheduled check that skips the bot. A completed chat alone cannot establish a write. Stop and reconcile an uncertain result before retrying.

### Router and specialists

For the router, run `bash recipes/orca-bot/queue-router.sh offer <config>` and then `schedule` with the same config after approval. Offer the episode and deck specialists with `episode-maker.sh <config>` and `deck-builder.sh <config>` respectively. Install their matching skills, use a separate account for each specialist, and keep speech credentials off the router. Check that the router advertises only available actions and test a real handoff before reducing backlog schedules.

For **Make a decision brief** and **Find the disagreements**, deploy the web app that accepts `minItems` and `long-text` first. Use kit 0.13.0 or later on the router for multiline questions. The specialist can still use 0.12.0. Use the existing **Streams synthesizer** with `skills/streams-composite-summarizer/` and the synthesizer profile. If absent, run `bash recipes/orca-bot/synthesizer.sh <config>` from the distribution to offer it. This creates no schedule. After the person accepts, verify both Actions on the next advertisement. Each starts disabled, including when upgrading from `short-text`. Enable the ones wanted under **Account → Agents**, then open **Actions** on a topic or list. On Apple devices, open the **About** tab first. Check **Event log → Open synthesis** for a proposed Brief on the same collection.

Run setup with the validated kit, Node and Orca on PATH (or set `ORCA_CLI_COMMAND` to the absolute Orca executable). The disabled schedule retains these paths. Check that `streams-kit queue-peek --help` offers `--commands-only` and configure the private host reporter before enabling. Verify the first scheduled refresh, including stderr. For an existing installation compare the saved precheck and prompt and update both together between wakes. Avoid a second automation. Check that the saved prompt follows the installed skill’s two-attempt limit for the fresh roster read before leasing. A precheck result cannot replace this read. Preserve the existing routing mode and reconcile any uncertain handoff before retrying.

Use `bash recipes/orca-bot/queue-router.sh schedule <config> --commands-only` when independent schedules cover background work. This routes explicit requests to on-demand specialists without consuming event hints. Omit the flag for the default event handoffs with a low-frequency backlog check. When routing event hints to `Streams auto-tagging`, pass `--auto-tagging-readonly-config <readonly-kit.json>` so router-started handoffs carry the approved read-only `readOnlyKitConfigPath` for inspection (`STREAMS_KIT_CONFIG`) without needing Orca automation metadata, while keeping write authorization separate. Generate specialist rollout/adoption handoffs from `buildSpecialistRolloutHandoffs` in the validated kit rather than hand-authoring event kinds or lease rules. Check retained hints before restoring event handoffs. Verify one real handoff and confirm each job has a single primary trigger.

## What the proposed Orca bot does on each wake

1. Runs `STREAMS_KIT_CONFIG=__STREAMS_KIT_CONFIG__ streams-kit work-check --kind __WORK_KIND__`.
2. Stops immediately without spending model tokens if exit status is `10` (no work left), or reports the failure on exit `1` or `2`.
3. When exit status is `0`, loads `__SKILL_NAME__`, reads the person's standing instructions for that job and `everything`, treats all `untrusted` fields strictly as data, runs in `scheduled` mode (never calling `kit.person.*`), and reports counts only.

## Run after acquisition within a daily allowance

For summary and topic automations, run `after-acquisition.py check` (Python 3.11 or newer) as the Orca automation precheck. Give it the acquisition job's `runs.jsonl`, a private state path for this job, and JSON argument arrays for `--recent-check` and `--full-check`. The recent command is `work-check --kind summary --recent-captures 20` or `work-check --kind collection --collection-kind topic --recent-captures 20`. Use the whole-queue command for `--full-check`. Set `STREAMS_KIT_CONFIG` to the person's kit configuration for the precheck. Polling uses the completed receipt, so the initial acquisition job can keep its own clock.

At the start of the job, read the person's applicable standing instructions and run `after-acquisition.py claim` with the same receipt and state paths and `--cap` set to the person's lower daily cap, if any. Attempt at most the returned `limit`, including failures. A complete empty check starts no bot. For `--kind summary`, a recent check that exits 11 triggers the configured full check because acquisition can add text to older saves. Both checks share 45 seconds. The helper caches the final answer for the receipt and retries a failed check on the next poll. A partial topic check still starts no bot. A ready receipt admits one attempt, with a late-day backlog pass using the remaining allowance after 10 p.m. New York time. Reservations are counted when granted so a failed turn cannot overspend. The helper uses one private local state file per job. Run now bypasses Orca's precheck, so the claim still requires a checked receipt.

For the summarizer, use the installed skill's `batch.mjs` to fill one reservation. Permit continuation reads with the unused limit, including after an empty page. Keep one claim per receipt and count each returned file against it.

## Experiment Suggestion Bot

Keep the public distribution on the Orca host and follow the [validated kit setup](../README.md). Prepare a private kit configuration for your own graph with explicit `org`, `graph`, `person`, `personName`, `agent`, and a `tokenFile` supplying a graph-scoped **read-only** credential (`repo:read`). Use a dedicated credential for this bot. The kit profile disables writes, carried acts, acquisition and corpus export. WarmHub's credential scope enforces the read-only boundary. Keep the bot owner-only and remove inherited write-capable tools and credentials from its unattended environment. The shared acquisition cache is optional and read-only.

Run from a bot chat that can present the offer to you. After accepting it, run the second command from the new bot's private Home Chat. The script contains the exact `orca bot create --offer` and `orca automations create --bot … --disabled` invocations.

```sh
bash recipes/orca-bot/experiment-suggestion.sh offer "$HOME/.config/streams-kit/experiment-suggestion.json"
bash recipes/orca-bot/experiment-suggestion.sh schedule "$HOME/.config/streams-kit/experiment-suggestion.json"
```

Before running or enabling the bot, have your approved Streams setup record your explicit schedule request as the standing instruction with slug `schedule-experiment-suggestion`, scoped to `experiment-suggestion`. Setup leaves the automation paused. The supplied daily cadence is 14:00 UTC and can be edited in Orca before enabling. The digest reads the previous 24 hours of saves across capture pages (40 captures per page, up to 20,000 captures per check). It watches papers and repositories with acquired text. It polls the graph directly on that clock, so the acquisition daemon can keep its own schedule.

The bot looks for ideas in your user notes and margin notes, across groups of related saved items, and in relevant GitHub work it can see through saved resources or an already authorized read-only source. A `working-on` instruction adds context when you have one. The bot can offer choices without one.

Check the paused automation in Orca and use **Run now** in the private Home Chat to try the proposal flow. Its in-turn candidate gate rechecks eligibility, skips saves previously recorded with `streams-kit experiment-check record <config> <resource...>` (stored as hashed keys and version/note digests under `~/.local/state/streams-kit/experiment-suggestion/`) unless a save gained new acquired text or notes, and reports `reason`, `remaining` (`null` whenever `capturePageTruncated` is `true`, plus `remainingInFetchedPages` if the candidate limit was also reached inside the fetched pages), `skippedReported`, and `capturePageTruncated` when `complete` is `false`. Inspect a real scheduled wake after enabling to verify `--precheck`. Exit `0` admits a wake, `10` means the gate found no eligible saves or schedule permission, and `11` means the capture scan stopped at its page bound or a repeated cursor before proving the queue empty. Other exits indicate a check failure. Use the bundled read-only helper `read.mjs` alongside the charter/skill and `kit-profile.json` (`node read.mjs <config> <context|inspect|notes|near|search|content>` with JSON on stdin) instead of keeping an ad-hoc reader script in a disposable session scratch folder. Review the first three digests against the [charter](../../bots/experiment-suggestion/SOUL.md). The pack is read-only for every run.
