# Streams Scheduler Recipes

Host-specific scheduler recipes that trigger Streams jobs against `@warmhub/streams-kit@^0.3.0`. The scheduler is only a trigger: judgment stays in each job's skill and the person's standing instructions in their graph.

These recipes and the skills beside them are mirrored to `warmhub-labs/streams-skills` with each kit release; install the skills from there with `npx skills add warmhub-labs/streams-skills -g`.

## How every recipe gates on `work-check`

Before starting a model-driven job, every scheduler recipe runs the side-effect-free precheck:

```bash
STREAMS_KIT_CONFIG=<path/to/kit.json> npx -y @warmhub/streams-kit@^0.3.0 work-check --kind <kind>
```

Valid `--kind` values are `summary`, `topic-claim`, `placement`, `primer`, and `text`. `work-check` prints counts only (never a saved item's name, title, or locator) and exits with:

| Exit status | Meaning | What the scheduler recipe does |
|---|---|---|
| `0` | Work is left (`doable + stale > 0`) | Start the job |
| `10` | No work is left | Stop cleanly; spend no model tokens |
| `2` | Refused by a rule (bad input or config) | Stop and surface the refusal |
| `1` | Unexpected error | Stop and surface the error |

## The job command: the person's agent, with the skill

The scheduler only wakes the person's own agent. The agent does the job, with the kit's tools and under the job's skill, exactly as it would in conversation, and the person can read and change what it was told. Never replace the agent with a script of your own that calls a model: the person cannot see or steer what such a script does.

Fill `<job-command>` (`__JOB_COMMAND__` in the `launchd` template) with the agent product's own non-interactive command. Two that were run, with the published kit, on 3 December 2026:

**Codex** (`codex exec`):

```bash
codex exec --skip-git-repo-check -s workspace-write \
  -c sandbox_workspace_write.network_access=true \
  --add-dir "$HOME/.cache/streams-kit" \
  "Follow the streams-summarizer skill in scheduled mode against the graph in STREAMS_KIT_CONFIG. Stop when the cap in the person's standing instructions is reached. Report counts only: written, unchanged, and failed separately."
```

Codex's sandbox needs network access for `npx` and the graph, and write access to the kit's text cache (`~/.cache/streams-kit/` by default, or the `cacheDir` in `kit.json`).

**Claude Code** (`claude -p`):

```bash
claude -p "Follow the streams-summarizer skill in scheduled mode against the graph in STREAMS_KIT_CONFIG. Stop when the cap in the person's standing instructions is reached. Report counts only: written, unchanged, and failed separately." \
  --allowedTools "Bash(npx -y @warmhub/streams-kit@^0.3.0 *)" "Read" \
  --add-dir "$HOME/.cache/streams-kit"
```

Change the skill name for the other jobs (`streams-topic-keeper`, `streams-list-keeper`, `streams-primer-keeper`), and `--kind` to match (`topic-claim`, `placement`, `primer`). The skills must already be installed for that agent (`npx skills add warmhub-labs/streams-skills -g -y`).

**Name the installed skill; do not copy it.** The job command names the skill as the agent has it installed, so `npx skills add warmhub-labs/streams-skills -g -y` updates what every later run follows. Do not copy a `SKILL.md` next to the schedule and point the prompt at the copy: a copy never gets fixes, and the person cannot tell which version their schedule runs. The skill version each run followed is in its writes (`skillVersion`).

## Setting up a schedule

- **The person's word first.** Record it as a standing instruction (`instruction_set`, `appliesTo` set to the job) before loading any model-driven schedule, with the cap they gave.
- **Kit files where they last.** `kit.json` and the token file stay in `~/.config/streams-kit/` (where `login` or `agent-token token` writes them), owner-only. Never in `/tmp`, a project folder or the scheduler's own file.
- **A `PATH` that holds still.** Name the directories holding `node` (22 or later), `npx` and the agent's command. Not a version manager's per-shell path, which changes under the schedule.
- **No logic in the scheduler file.** The scheduler runs `work-check`, then the agent's command. Anything more belongs in the skill, where the person can read it.
- **Check for existing schedules first.** Inspect what is already loaded on this host (or in the agent product's own scheduler) before adding a schedule, so you do not create a duplicate for the same job and graph.
- **Try it once by hand.** Run the job command in a terminal with the same `STREAMS_KIT_CONFIG` and watch it finish one item before loading the schedule.
- **Separate manual verification from unattended verification.** A manual trial and `work-check` confirm configuration and the work gate; an unattended schedule is verified only after its first scheduled wake completes and reports `written`, `unchanged`, and `failed` counts separately (never titles, record names, or standing instructions).

## Standing rules for scheduled runs

- **No person acts on a schedule.** A scheduled run never carries the person's acts (`kit.person.*` is refused in `scheduled` mode; `vocabulary_set`, `instruction_set`, `list_set`, `claim_reject`, `primer_set` require the person in conversation).
- **Non-model scheduled run vs. model-driven jobs.** Only the three non-model enrichment passes (`enrich_resources`, `acquire_text`, `fill_titles`, invoked via `scheduled-run`) run on a clock without the person's word. Scheduling any model-driven job (`summarizer`, `topic-keeper`, `list-keeper`, `primer-keeper`, `composite-summarizer`) requires the person's explicit word recorded as a standing instruction in their graph.
- **No secrets or standing instructions in logs.** Never print tokens, `STREAMS_KIT_CONFIG` contents, verbatim standing instructions, saved item titles, or record names in scheduler logs.

## Recipes

| Host | Directory | Purpose |
|---|---|---|
| macOS `launchd` | [launchd/](launchd/README.md) | Non-model hourly `scheduled-run` and `work-check`-gated job templates |
| Linux / Unix `cron` & `systemd` | [cron-systemd/](cron-systemd/README.md) | Crontab line and user `systemd` service + timer gated by `work-check` |
| Orca | [orca-bot/](orca-bot/README.md) | Proposes a scheduled Orca bot with `orca bot create --offer` (never edits `~/.orca/bots/<name>/`) |
| Claude routines | [claude-routine/](claude-routine/README.md) | Routine prompt that runs `work-check` first and reads standing instructions before acting |
| Codex automations | [codex-automation/](codex-automation/README.md) | Isolated/dedicated-chat Codex automation prompt gated by `work-check` with three-stage verification |

## `warmhub-labs/streams-skills` layout

The mirror lays these out as:

```text
warmhub-labs/streams-skills/
├── README.md
├── skills/
│   ├── streams-onboarding/SKILL.md
│   ├── streams-summarizer/SKILL.md
│   ├── streams-topic-keeper/SKILL.md
│   ├── streams-list-keeper/SKILL.md
│   ├── streams-primer-keeper/SKILL.md
│   └── streams-composite-summarizer/SKILL.md
└── recipes/
    ├── README.md
    ├── launchd/
    │   ├── README.md
    │   ├── com.warmhub.streams-acquisition.plist.template
    │   └── com.warmhub.streams-job.plist.template
    ├── cron-systemd/
    │   ├── README.md
    │   ├── streams-job.cron
    │   ├── streams-job.service
    │   └── streams-job.timer
    ├── orca-bot/
    │   ├── README.md
    │   └── propose-bot.sh.template
    ├── claude-routine/
    │   ├── README.md
    │   └── routine-prompt.md
    └── codex-automation/
        ├── README.md
        └── automation-prompt.md
```
