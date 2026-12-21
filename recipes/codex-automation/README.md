# Schedule a Streams job in Codex

Use a dedicated chat for one job and graph. A [heartbeat](https://learn.chatgpt.com/docs/automations?surface=app) returns to that chat with its history. Keep onboarding and unrelated work in other chats. A standalone task starts fresh and may have different permissions.

## Check the existing setup with the person

1. Compare the public catalog and this recipe with what the host loads. Check Codex and local schedulers for the same job and graph. Preserve working schedules, prompts, limits and local edits. Explain any differences before replacing a file or moving a job.
2. Agree on a time ahead of the person's reading window and a per-run cap. Record their exact words with `instruction_set`, `appliesTo` set to the job and slug `schedule-<job>`. Never schedule a model-driven job without that instruction and their approval.
3. [Install the selected skill and select the kit](../README.md) under the job account. Verify the loaded skill and helpers against the catalog. Use absolute paths to Node, the selected `streams-kit` entry point under `current`, and the browser-approved kit configuration. Keep the configuration and token owner-only outside the project. Verify the graph and scopes without opening the token. Install and update separately from scheduled wakes.

## Give the job the access it needs

Use an isolated local folder. Reuse a suitable Codex permission profile if one exists. Otherwise explain the access and offer to create a project-local `.codex/config.toml` in that folder. Preserve existing settings and global defaults. The owner may need to trust the folder and select the profile. Check for conflicting legacy sandbox settings before proceeding. See [configuration precedence](https://developers.openai.com/codex/config-basic/) and [permission profiles](https://learn.chatgpt.com/docs/permissions).

This example lets a summarizer use locally cached text and the WarmHub API. It allows workspace and temporary writes. Set `cacheDir` in the job's kit configuration to a private directory in the workspace. When acquisition supplies the full text, make sure both jobs can use that same cache. Keep it out of version control.

```toml
default_permissions = "streams-scheduled"

[features]
network_proxy = true

[permissions.streams-scheduled]
extends = ":workspace"

[permissions.streams-scheduled.network]
enabled = true

[permissions.streams-scheduled.network.domains]
"api.warmhub.ai" = "allow"
```

The proxy enforces the domain list. With a new profile, verify that an unauthenticated request to an unlisted public destination is blocked. Check the actual endpoints for this job with the owner. For example, reading WarmHub Files may also require `files.warmhubusercontent.com`. Never grant full access or disable approval controls.

If the host provisions `~/.local/share/streams-kit/report-error` for the private error queue, create the `errors/` directory on the host first (`mkdir -p "$HOME/.local/state/streams-kit/<org>--<graph>/errors" && chmod 700 "$HOME/.local/state/streams-kit/<org>--<graph>/errors"`) and grant the sandbox a narrow writable root strictly on `~/.local/state/streams-kit/<org>--<graph>/errors` (never the parent `<org>--<graph>` directory). Scoping write access to `errors/` lets `report-error raise` record opaque hold entries without hitting `state_dir_unwritable`, while keeping `runs.jsonl`, `cursors.json`, `run.lock`, and `resolved/` read-only to the bot.

```toml
# Unobserved in a live Codex desktop run; verify the exact path key against your installed Codex version.
[permissions.streams-scheduled.filesystem]
"<home>/.local/state/streams-kit/<org>--<graph>/errors" = "write"
```

## Create the heartbeat in its own chat

1. Open a fresh chat in the job folder. From **that chat**, test the [prompt's command](automation-prompt.md) with `health '{}'` in place of `work-check --kind <work-kind>`. Require a complete result. Under the same profile, create and remove a disposable file in the actual cache. If the sandbox launcher needs host approval, use the normal approval process for that exact command. Stop on denial.
2. Run the work check and one approved manual example with the same configuration and cap. Verify the write independently. A successful manual check establishes only that the setup works in that turn.
3. Have the dedicated chat create its own **paused heartbeat**. Fill in the prompt with the validated paths, profile, installed skill, graph, work kind, schedule slug and cap. Include any required work filters. Never include credentials or the instruction text. Verify the saved destination is this chat, then check the saved command, prompt, cadence and cap. If anything differs, leave it paused.
4. Enable with the person's approval and show them how to pause it. Observe a real scheduled wake without manual intervention. Check the receipt against the graph and rerun the same work check independently. In a controlled trial capped at one attempt per wake, expect one fewer eligible item after a confirmed write. Verify a complete empty wake stops with exit 10 and no write. An empty wake alone cannot prove a working write. Pause on unexpected errors or approval prompts.

For a bounded trial use only the approved throwaway graph and made-up saves. Count every scheduled start, including failures. At the limit pause any remaining schedule and verify there is no next run. Withdraw the trial instruction and retire temporary credentials as agreed with the owner.
