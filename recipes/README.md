# Streams Scheduler Recipes

Host-specific scheduler recipes that trigger Streams jobs against `streams-kit`. The scheduler is only a trigger: judgment stays in each job's skill and the person's standing instructions in their graph.

Install selected skills with `npx skills add warmhub-labs/streams-skills -g --skill streams-onboarding`.


The recipes invoke the installed `streams-kit` CLI. For automation that imports
the kit from JavaScript, follow the migration in the installed package’s
`CODE-MODE.md` when upgrading to the breaking release.

## Install a skill

Use `npx skills add warmhub-labs/streams-skills -g --skill streams-onboarding --agent codex`. Substitute `claude-code`, `gemini-cli` or `antigravity` for other hosts. Check the loaded folder against the catalog hashes. Run `npx -y @warmhub/streams-kit@latest --version` and compare the result with `minimumKit` before starting browser approval. Install each additional skill selected by the person with the same command and its own name. A successful install only establishes file discovery. Verify one real invocation and an empty work check in the host.

## Select a scheduled kit

Keep the public distribution in a durable directory. From its root run the following under the job account with Node 22 or later. Set the config path to the approved job's own file.

```sh
export STREAMS_KIT_CONFIG="$HOME/.config/streams-kit/kit.json"
node recipes/select-kit.mjs
export PATH="$HOME/.local/share/streams-kit/current/node_modules/.bin:$PATH"
```

Use this PATH in the scheduler too. Use a separate `STREAMS_KIT_RUNTIME` directory per independent rollout and substitute it for `$HOME/.local/share/streams-kit` above. Before switching or bypassing `current`, list every bot and automation sharing that `STREAMS_KIT_RUNTIME` directory, including write-capable specialists sharing a runtime with a read-only router. Run the selector from the host’s update job to check `@latest`. Keep the literal `current` path in prompts and prechecks so the next invocation follows the selection. Automatic selection preserves an equal or newer installed build. For an upgrade the selector installs an exact release, checks tools, health and a non-writing title preview, then switches the current symlink. If `select-kit.mjs` fails with `ontology-mismatch`, do not bypass it by pointing `current` at the candidate by hand; run `streams-kit graph plan` with the staged candidate kit and follow `streams-onboarding` ("Upgrading an existing graph") to coordinate writers and the graph upgrade in the right order. Pass a previous compatible version to select it again. Keep the previous directory. For Code Mode run scripts under the selected directory so Node resolves the same package. Verify the chosen job before enabling it.

## Gate model work

Before starting a model-driven job, every scheduler recipe runs the side-effect-free precheck:

```bash
STREAMS_KIT_CONFIG=<path/to/kit.json> streams-kit work-check --kind <kind>
```

Valid `--kind` values are `summary`, `collection` (narrowed with `--collection-kind topic` or `--collection-kind list`), `synthesis` (narrowed with `--synthesis-kind primer`, `--synthesis-kind brief`, or `all`), and `text`. `work-check` prints counts only (never a saved item's name, title, or locator) and exits with:

| Exit status | Meaning | What the scheduler recipe does |
|---|---|---|
| `0` | Work is left (`doable + stale > 0`) | Start the job |
| `10` | No work is left | Stop on a complete empty result. A chat may already have used model tokens. |
| `2` | Refused by a rule (bad input or config) | Stop and surface the refusal |
| `1` | Unexpected error | Stop and surface the error |

For scheduled `auto-tagging`, also run the read-only capability and standing-grant preflight with the job's actual `streams-kit` executable and credential before scoring:

```bash
STREAMS_KIT_CONFIG=<path/to/kit.json> streams-kit preflight --kind auto-tagging [--cutoff <ISO cutoff>] --job auto-tagging --graph <org>/<graph>
```

Exit `0` confirms required reads, `acts_prepare`/`acts_apply`, and an active standing grant (without `coin-tag`) matching the job and graph (covering all active saves without a restricting cutoff when `--cutoff` is omitted, or matching the fixed cutoff when `--cutoff` is supplied); exit `2` stops before scoring without mutations or private graph text and prints either `{ ok: false, ..., blockers }` (when a preflight check fails, no `refused` key) or `{ refused: { rule, why } }` (on invalid flags/input or a `--graph` mismatch, no `blockers` key). Missing/unreadable config or unexpected errors exit `1` on stderr. During scheduled submission and reconciliation on `@warmhub/streams-kit` versions after `0.13.4`, run `acts_find`, `acts_prepare`, and `acts_apply` with `--aggregate-only --journal <private-journal-path>` and stdin JSON so the kit CLI emits only counts and sanitized refusal/status codes while opaque IDs stay in the mode `0600` private journal.

## The job command: the person's agent, with the skill

The scheduler only wakes the person's own agent. The agent does the job, with the kit's tools and under the job's skill, exactly as it would in conversation, and the person can read and change what it was told. Never replace the agent with a script of your own that calls a model: the person cannot see or steer what such a script does.

Fill `<job-command>` (`__JOB_COMMAND__` in the `launchd` template) with the agent product's own non-interactive command. Two that were run, with the published kit, on 3 December 2026:

**Codex CLI** (`codex exec` under an external scheduler). For Codex desktop use the [dedicated heartbeat recipe](codex-automation/README.md). The legacy CLI flags below override named permission profiles.

```bash
codex exec --skip-git-repo-check -s workspace-write \
  -c sandbox_workspace_write.network_access=true \
  --add-dir "$HOME/.cache/streams-kit" \
  --add-dir "$HOME/.local/state/streams-kit/<org>--<graph>/errors" \
  "Follow the streams-summarizer skill in scheduled mode against the graph in STREAMS_KIT_CONFIG. Stop when the cap in the person's standing instructions is reached. Report counts only: written, unchanged, and failed separately."
```

Codex's sandbox needs network access for the graph, and write access to the kit's text cache (`~/.cache/streams-kit/` by default, or the `cacheDir` in `kit.json`). When the host provisions `~/.local/share/streams-kit/report-error`, create the `errors/` directory first (`mkdir -p "$HOME/.local/state/streams-kit/<org>--<graph>/errors" && chmod 700 "$HOME/.local/state/streams-kit/<org>--<graph>/errors"`) and grant the narrow writable root `$HOME/.local/state/streams-kit/<org>--<graph>/errors` (scoping to `errors/` rather than the parent run directory keeps `runs.jsonl`, `cursors.json`, `run.lock`, and `resolved/` read-only while letting `report-error raise` record hold entries without `state_dir_unwritable`).

**Claude Code** (`claude -p`). For local scheduling from the Code tab use the [Claude Desktop recipe](claude-desktop/README.md).

```bash
claude -p "Follow the streams-summarizer skill in scheduled mode against the graph in STREAMS_KIT_CONFIG. Stop when the cap in the person's standing instructions is reached. Report counts only: written, unchanged, and failed separately." \
  --allowedTools "Bash(streams-kit *)" "Read" \
  --add-dir "$HOME/.cache/streams-kit"
```

Change the skill name for the other jobs (`streams-topic-keeper`, `streams-list-keeper`, `streams-primer-keeper`), and `--kind` to match (`collection --collection-kind topic`, `collection --collection-kind list`, `synthesis --synthesis-kind primer`). The skills must already be installed for that agent (`npx skills add warmhub-labs/streams-skills -g --skill <selected-skill> -y`).

**Name the installed skill; do not copy it.** The job command names the skill as the agent has it installed, so `npx skills add warmhub-labs/streams-skills -g --skill <selected-skill> -y` updates what every later run follows. Do not copy a `SKILL.md` next to the schedule and point the prompt at the copy: a copy never gets fixes, and the person cannot tell which version their schedule runs. The skill version each run followed is in its writes (`skillVersion`).

## Setting up a schedule

- **The person's word first.** Record it as a standing instruction (`instruction_set`, `appliesTo` set to the job) before loading any model-driven schedule, with the cap they gave.
- **Kit files where they last.** `kit.json` and the token file stay in `~/.config/streams-kit/` (where `login` or `agent-token token` writes them), owner-only. Never in `/tmp`, a project folder or the scheduler's own file.
- **A `PATH` that holds still.** Name the directories holding `node` (22 or later), the validated `streams-kit` and the agent's command. Not a version manager's per-shell path, which changes under the schedule.
- **No logic in the scheduler file.** The scheduler runs `work-check`, then the agent's command. Anything more belongs in the skill, where the person can read it.
- **Check for existing schedules first.** Inspect what is already loaded on this host (or in the agent product's own scheduler) before adding a schedule, so you do not create a duplicate for the same job and graph.
- **Try it once by hand.** Run the job command in a terminal with the same `STREAMS_KIT_CONFIG` and watch it finish one item before loading the schedule.
- **Separate manual verification from unattended verification.** A manual trial and `work-check` confirm configuration and the work gate; an unattended schedule is verified only after its first scheduled wake completes and reports `written`, `unchanged`, and `failed` counts separately (never titles, record names, or standing instructions).

## Standing rules for scheduled runs

- **No person acts on a schedule.** A scheduled run never carries the person's acts (`kit.person.*` is refused in `scheduled` mode; `collection_set` with `personSaid`, `instruction_set`, `instruction_withdraw`, `verdict_set` require the person in conversation).
- **Non-model scheduled run vs. model-driven jobs.** Only the three non-model enrichment passes (`enrich_resources`, `acquire_text`, `fill_titles`, invoked via `scheduled-run`) run on a clock without the person's word. Scheduling any model-driven job (`summarizer`, `topic-keeper`, `list-keeper`, `primer-keeper`, `composite-summarizer`) requires the person's explicit word recorded as a standing instruction in their graph.
- **No secrets or standing instructions in logs.** Never print tokens, `STREAMS_KIT_CONFIG` contents, verbatim standing instructions, saved item titles, or record names in scheduler logs.

## Recipes

| Host | Directory | Purpose |
|---|---|---|
| macOS `launchd` | [launchd/](launchd/README.md) | Non-model hourly `scheduled-run` and `work-check`-gated job templates |
| Linux / Unix `cron` & `systemd` | [cron-systemd/](cron-systemd/README.md) | Crontab line and user `systemd` service + timer gated by `work-check` |
| Orca | [Fresh installation](orca-bot/README.md#fresh-installation) or [existing installation](orca-bot/README.md#existing-installation) | Offer new bots for acceptance or review existing skills and schedules without changing them |
| Claude Desktop local tasks | [claude-desktop/](claude-desktop/README.md) | Project skills, Manual only, Run now and an unattended summary check |
| Claude routines | [claude-routine/](claude-routine/README.md) | Routine prompt that runs `work-check` first and reads standing instructions before acting |
| Codex automations | [codex-automation/](codex-automation/README.md) | Dedicated chat, permission profile, paused heartbeat and scheduled verification |
