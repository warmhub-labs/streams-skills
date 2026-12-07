# Codex Automation Scheduler Recipe

Runs a Streams job on Codex's native scheduler, gating every wake on `@warmhub/streams-kit@^0.3.0 work-check` (exit `0` = work left, exit `10` = none) before reading standing instructions and doing the job.

## Prerequisites

1. **The person's word first.** Record the person's explicit schedule request and per-run cap as a standing instruction in their graph first (`instruction_set`, `appliesTo` set to the job, `slug` `schedule-<job>`). Model-driven jobs never run on a clock without the person's word kept.
2. **Browser-approved kit config.** `~/.config/streams-kit/kit.json` and the owner-only (`0600`) agent token file exist and pass `STREAMS_KIT_CONFIG=~/.config/streams-kit/kit.json npx -y @warmhub/streams-kit@^0.3.0 health '{}'`.
3. **Installed skills.** `npx skills add warmhub-labs/streams-skills -g -y` has installed current skills where Codex loads them (`~/.agents/skills/`; warn and ask before touching any older copy in `~/.codex/skills/`).
4. **Unattended permissions.** The Codex automation environment can reach npm / the WarmHub API (`network_access`) and write to `~/.cache/streams-kit` (or `cacheDir` in `kit.json`) without an interactive approval prompt.

## Thread isolation and schedule setup

1. **Check for existing schedules first.** Inspect local schedules (`launchd`, cron/systemd, and existing Codex automations) so you do not create a duplicate for the same job and graph.
2. **Use an isolated run or a dedicated chat.** Configure the automation to start an isolated run or target a chat dedicated solely to that Streams job. **Do not** attach a `heartbeat` automation to an interactive onboarding chat or a multi-topic thread: a heartbeat inherits that chat's prior context and can mix unrelated handoffs or edits alongside the Streams run report.
3. **Pick run time from reading time.** Use the person's reading window (`your-time`) so daily jobs finish before they open Streams (for example, `FREQ=DAILY;BYHOUR=2;BYMINUTE=0;BYSECOND=0` overnight in local time) rather than defaulting to daytime hours.
4. **Paste [`automation-prompt.md`](automation-prompt.md)** with `<org>/<graph>`, `<skill-name>`, `<work-kind>`, `<path/to/kit.json>`, `<cap>`, and `<schedule-slug>` filled in.

## Three-stage verification

Do not count an interactive trial or manual check as proof that an unattended schedule works. Verify each stage separately:

1. **Configuration verified:** `kit.json`, skill versions, standing instruction (`instruction/<schedule-slug>`), thread isolation, and schedule recurrence (`rrule`) are in place without duplicates.
2. **Manual `work-check` and bounded trial passed:** Run `work-check --kind <work-kind>` and a small hand-approved interactive run in conversation to confirm receipts and output quality.
3. **First unattended wake verified:** After the first scheduled run fires, confirm zero non-zero tool exits, zero re-approval prompts, confirmed write receipts matching the run report (`written`, `unchanged`, `failed` counts only), and an independent read-only `work-check --kind <work-kind>` showing the expected decrease in eligible items.

## Observed run note

Observed on a real capture graph on Monday, 7 December 2026 for the `streams-summarizer` job (`FREQ=DAILY;BYHOUR=2;BYMINUTE=0;BYSECOND=0`, cap `20`):
- **Scheduled wake:** Fired at 2:01:49 a.m. local time and completed at 2:09:20 a.m. (`7m 31s`), with zero non-zero tool exits and no re-approval prompt. Pre-run `work-check --kind summary` reported `1,217` doable, `0` stale, and `286` blocked for lack of usable text; the run attempted `20` distinct saved items and confirmed `20` new write receipts (`written: 20`, `unchanged: 0`, `failed: 0`, `sourceChanged: 0`).
- **Independent verification:** A read-only `work-check --kind summary` run later that morning reported `1,197` doable (`-20`), `0` stale, and `286` blocked, matching the confirmed writes.
- **Lesson recorded:** That first run used a `heartbeat` attached to the interactive onboarding chat and inherited unrelated prior context in its final message, motivating the isolated/dedicated-chat rule above.
