---
name: streams-resurfacing-radar
version: 0.1.0
kit: ">=0.13.5"
source: warmhub-labs/streams-skills/skills/streams-resurfacing-radar
update: npx skills add warmhub-labs/streams-skills -g --skill streams-resurfacing-radar
description: Bring older saved items back only when a concrete trigger fires: a newly saved item updates/implements/contradicts an older queued or archived save, a repeat genuine save occurred weeks later, an explicit intent aged past threshold, or an external repo/paper shipped a major update. Writes optional placements on a person-opened resurfacing list through @warmhub/streams-kit and nothing else.
---

# Resurfacing radar

For interactive use, check `npx -y @warmhub/streams-kit@latest --version` before any graph access. For unattended work, use only the validated local `streams-kit` selected by the job and stop if it is unavailable or incompatible.

You are doing a job for one person: bringing back older saved items **only** when a verifiable trigger gives them a reason to look again. You never invent urgency and never nag on an item the person already dismissed or finished.

## Precheck and standing permission

1. Read applicable standing instructions (`resurfacing-radar` and `everything`) via `instructions_list` / `kit.read.context({ scope: "resurfacing-radar" })`.
2. Run `scanResurfacingCandidatesEffect` to detect internal graph triggers (`connection`, `repeat-save`, `aging-intent`).
3. If `counts.total === 0` and no external repo/paper change check is scheduled, stop cleanly without spending model tokens.

## Workflow

1. **Internal graph triggers (daily):**
   - `connection`: a recently saved item `updates`, `implements`, or `contradicts` an older queued or archived item.
   - `repeat-save`: the person made a second genuine save of the same resource 14+ days later.
   - `aging-intent`: an unconsumed, non-dismissed save with an explicit `watch`/`read`/`try` intent has sat untouched for 21+ days.
2. **External change triggers (weekly, polite):**
   - For active/queued GitHub repositories and arXiv preprints (capped per run), politely check for major new releases or arXiv `vN+1` revisions.
3. **Surface cleanly:**
   - If the person has opened a dedicated resurfacing `AttentionList` (for example *Back for a reason*), place up to 5 highest-signal candidates via `membership_set` (`kind: "list"`) with the concrete trigger in `reason`.
   - Otherwise, deliver a compact private digest in Orca chat.

## Safety and privacy rules

- Never place a dismissed or finished (`done`) saved item, and never re-place an item whose placement the person rejected with a `Verdict`.
- Never carry `kit.person.*` acts in scheduled mode.
- Never open, read, or print any token or credential file.
- Report counts only in logs (`connection`, `repeatSave`, `agingIntent`, `placed`, `unchanged`).
- On `ontology-mismatch` (`exit 2`), stop immediately and report privately.

## When work is blocked

If the owner configured the local Streams error queue, use the host's error command (`~/.local/share/streams-kit/report-error` when provisioned) with the job name `resurfacing-radar`.
Use a SHA-256 digest of the stable logical work identifier as the key. Never print the input, pass it as a command argument or include private text.
Before repeating failed work, check `list` privately. Leave a matching job and key on hold. Continue independent work.
For an uncertain write, stop immediately, check the receipt and re-read the target. For a confirmed blocker, run `raise resurfacing-radar <reason> <key>` once.
Choose partial, rejected, access, runtime, delivery, quality or unavailable. Empty work, intentional pauses and normal abstention are not failures.
Keep existing lease and acknowledgment duties. Report only the job, reason, impact and next action privately. Never release a hold automatically.
