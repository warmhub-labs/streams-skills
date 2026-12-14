# Orca Bot Scheduler Recipe

Proposes a scheduled Orca bot that gates every wake on `streams-kit work-check` (exit `0` = work left, exit `10` = none) and then runs the matching Streams job skill.

## Ownership boundary

Orca owns `~/.orca/bots/<name>/` (`bot.json`, `AGENTS.md`, `CLAUDE.md`). **Never hand-author or edit files inside `~/.orca/bots/<name>/`.** This recipe only proposes an Orca bot with `orca bot create --offer` so the person approves and creates it inside Orca.

## Usage

1. Record the person's explicit schedule request as a standing instruction in their graph first (model-driven jobs never run on a clock without the person's word).
2. Review [`propose-bot.sh.template`](propose-bot.sh.template), substitute `__BOT_NAME__`, `__WORK_KIND__` (`summary`, `collection`, `synthesis`, or `text`), `__SKILL_NAME__` (`streams-summarizer`, `streams-topic-keeper`, `streams-list-keeper`, or `streams-primer-keeper`), `__SCHEDULE__`, and `__STREAMS_KIT_CONFIG__`.
3. Run the template with Bash and the argument `offer` in an Orca chat. After acceptance, inspect `orca automations trigger-options --bot "<name>"` and check for existing schedules. Run the template with `schedule` to create a disabled automation. Verify the scheduled PATH and precheck before enabling it.

For the router, run `bash recipes/orca-bot/queue-router.sh offer <config>` and then `schedule` with the same config after approval. Offer the episode and deck specialists with `episode-maker.sh <config>` and `deck-builder.sh <config>` respectively. Install their matching skills, use a separate account for each specialist, and keep speech credentials off the router. Check that the router advertises only available actions and test a real handoff before reducing backlog schedules.

Run setup with the validated kit, Node and Orca on PATH (or set `ORCA_CLI_COMMAND` to the absolute Orca executable). The disabled schedule retains these paths. Check that `streams-kit queue-peek --help` offers `--commands-only` and configure the private host reporter before enabling. Verify the first scheduled refresh, including stderr. For an existing installation compare the saved precheck and prompt and update both together between wakes. Avoid a second automation.

Use `bash recipes/orca-bot/queue-router.sh schedule <config> --commands-only` when independent schedules cover the specialists. Omit the flag to include event hints. Check retained hints before restoring event handoffs.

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

Before running or enabling the bot, have your approved Streams setup record your explicit schedule request as the standing instruction with slug `schedule-experiment-suggestion`, scoped to `experiment-suggestion`. Setup leaves the automation paused. The supplied daily cadence is 14:00 UTC and can be edited in Orca before enabling. The digest uses the previous 24 hours of saves in one page of up to 40 captures. It watches papers and repositories with acquired text. It polls the graph directly on that clock, so the acquisition daemon can keep its own schedule.

The bot looks for ideas in your user notes and margin notes, across groups of related saved items, and in relevant GitHub work it can see through saved resources or an already authorized read-only source. A `working-on` instruction adds context when you have one. The bot can offer choices without one.

Check the paused automation in Orca and use **Run now** in the private Home Chat to try the proposal flow. Its in-turn candidate gate rechecks eligibility. Inspect a real scheduled wake after enabling to verify `--precheck`. Exit `0` admits a wake, `10` means the gate found no eligible saves or schedule permission, and `11` means the bounded page ended before proving the queue empty. Other exits indicate a check failure. Review the first three digests against the [charter](../../bots/experiment-suggestion/SOUL.md). The pack is read-only for every run.
