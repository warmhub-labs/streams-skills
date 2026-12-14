# `cron` and `systemd` Scheduler Recipe

Minimal triggers for Linux or Unix hosts using `streams-kit`. Every model-driven job runs `work-check` first (exit `0` = work left, exit `10` = none) so no model tokens are spent when nothing is left to do.

## `cron`

See [`streams-job.cron`](streams-job.cron). Replace the placeholder paths, `--kind` (`summary`, `collection` with `--collection-kind topic|list`, `synthesis` with `--synthesis-kind primer|brief|all`, or `text`), and `<job-command>`, then install with `crontab -e`.

## `systemd` user timer

Copy [`streams-job.service`](streams-job.service) and [`streams-job.timer`](streams-job.timer) into `~/.config/systemd/user/`, replace the placeholders, and enable after the person approves the schedule:

```bash
systemctl --user daemon-reload
systemctl --user enable --now streams-job.timer
```

## Rules

- Only the non-model `scheduled-run` (`enrich_resources`, `acquire_text`, `fill_titles`) runs on a clock without the person's word.
- Scheduling any model-driven job requires the person's explicit word recorded as a standing instruction.
- A scheduled run never carries `kit.person.*` acts.
