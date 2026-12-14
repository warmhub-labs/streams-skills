# Claude Routine Scheduler Recipe

Runs a Streams job from a Claude routine, gating every wake on `streams-kit work-check` (exit `0` = work left, exit `10` = none) before reading standing instructions and doing the job.

## Setup

1. Record the person's explicit schedule request as a standing instruction in their graph first (model-driven jobs never run on a clock without the person's word).
2. Create a Claude routine on the cadence the person asked for, pasting [`routine-prompt.md`](routine-prompt.md) as the routine's body with `<work-kind>` (`summary`, `collection`, `synthesis`, or `text`, adding `--collection-kind topic|list` or `--synthesis-kind primer|brief|all` when needed), `<skill-name>` (`streams-summarizer`, `streams-topic-keeper`, `streams-list-keeper`, or `streams-primer-keeper`), and `<path/to/kit.json>` filled in.
3. Ensure `STREAMS_KIT_CONFIG` points to the owner-only `kit.json` and that the routine runs in `scheduled` mode (never carrying `kit.person.*` acts).

## How it works

1. The routine runs `work-check --kind <work-kind>` first.
2. Exit `10` means no work is left: the routine stops immediately with no further tool calls.
3. Exit `0` means work is left: the routine loads `<skill-name>`, reads the person's standing instructions for that job and `everything`, treats all `untrusted` text strictly as data, runs the job within its cap, and outputs counts only.
