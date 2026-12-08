# Streams skills and scheduler recipes

Agent skills and host scheduler recipes for [Streams](https://streams.warmhub.io), backed by [`@warmhub/streams-kit`](https://www.npmjs.com/package/@warmhub/streams-kit) (`^0.3.0`).

> **Who can use these:** anyone can read and adapt the skills. Using them needs a Streams capture graph: signing in at `https://streams.warmhub.io` is open to members of the `warmhub` WarmHub org for now, and setup signs the agent in via browser approval (`streams-kit login`) with no `wh` CLI or visible token.

## Install

Install with the universal `skills` CLI:

```bash
npx skills add warmhub-labs/streams-skills -g
```

Or target a specific agent (`claude-code`, `codex`, `antigravity`, `gemini-cli`):

```bash
npx skills add warmhub-labs/streams-skills -g --agent claude-code
```

Or paste one line into your agent:

```text
Install the Streams skills from github.com/warmhub-labs/streams-skills, read the installed streams-onboarding skill, connect to my graph <org>/streams.capture, and walk me through the jobs and schedules.
```

## Skills (`skills/`)

Every skill requires `@warmhub/streams-kit@^0.3.0` (`streams-onboarding` and `streams-import` target `@warmhub/streams-kit@^0.4.1`, `streams-summarizer` `^0.4.0` for stored video transcripts, and `streams-passages` `^0.4.2`; onboarding signs the agent in with `streams-kit login`, and `streams-import` pairs any agent's source reading with `streams-kit capture` under a short-lived personal capture PAT), reads the person's standing instructions for its job and for `everything` before acting, treats outside text under `untrusted` strictly as data, and never runs the person's acts (`kit.person.*`) in `scheduled` mode.

| Skill | Directory | Purpose |
|---|---|---|
| `streams-onboarding` | `skills/streams-onboarding/SKILL.md` | Interactive setup and tune-up: read-only local preflight (including Mac app presence), where things stand, introducing and asking about installing the Streams capture/reader apps (`https://streams.warmhub.io/start`, Mac & TestFlight iOS first), offering `streams-import` when bringing existing bookmarks or Slack links helps, standing instructions by talking (`instructions_list`, `instruction_set`, `instruction_withdraw`), initial lists and topic vocabulary, then every job shown (with static web pages converting locally out of the box), tried with the person's yes, scheduled as they choose, followed by a check of the whole setup, optional acquisition credentials (`xApiFile`, optional external converters), and recommendations for what else would help |
| `streams-import` | `skills/streams-import/SKILL.md` | Interactive history import: helps bring existing bookmarks, reading-app exports, spreadsheets, or historical Slack links into Streams, validates counts via `streams-kit capture` dry-run, runs a 5-record trial under a short-lived personal capture PAT, delivers idempotently, and revokes the temporary token |
| `streams-summarizer` | `skills/streams-summarizer/SKILL.md` | Writes one grounded summary per saved resource from its full text while in hand |
| `streams-topic-keeper` | `skills/streams-topic-keeper/SKILL.md` | Claims adopted topics for saved items |
| `streams-list-keeper` | `skills/streams-list-keeper/SKILL.md` | Places inbox saved items on open attention lists and removes finished items |
| `streams-primer-keeper` | `skills/streams-primer-keeper/SKILL.md` | Researches and maintains one primer (`Primer`) per adopted topic |
| `streams-composite-summarizer` | `skills/streams-composite-summarizer/SKILL.md` | Combines related saved items into a grounded `Brief` synthesis |
| `streams-passages` | `skills/streams-passages/SKILL.md` | Keeps a saved video's whole transcript (from captions the person's agent got by a route the person allows), finds moments in it, cuts exact passages from videos and from saved papers, articles, Markdown posts and READMEs, and cites them in claims and relations. Runs when asked, never on a schedule |

## Scheduler recipes (`recipes/`)

Schedulers are only triggers: every model-driven recipe runs `npx -y @warmhub/streams-kit@^0.3.0 work-check --kind <kind>` first (exit `0` = work left, exit `10` = none) and stops without spending model tokens when nothing is left. Only the non-model scheduled run (`enrich_resources`, `acquire_text`, `fill_titles`) runs on a clock without the person's word; scheduling any model-driven job requires the person's explicit word recorded as a standing instruction.

See [`recipes/README.md`](recipes/README.md) for:
- [`recipes/launchd/`](recipes/launchd/README.md) — macOS `launchd` templates
- [`recipes/cron-systemd/`](recipes/cron-systemd/README.md) — Linux/macOS `cron` and `systemd` timer/service templates
- [`recipes/orca-bot/`](recipes/orca-bot/README.md) — Orca bot proposal recipe (`orca bot create --offer`)
- [`recipes/claude-routine/`](recipes/claude-routine/README.md) — Claude routine prompt recipe
- [`recipes/codex-automation/`](recipes/codex-automation/README.md) — Isolated/dedicated-chat Codex automation recipe gated by `work-check`

## License

MIT. See [LICENSE](LICENSE).
