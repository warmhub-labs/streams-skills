#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf 'Usage: bash %s offer|schedule /path/to/read-only-kit.json | bash %s update /path/to/read-only-kit.json <automation-id>\n' "$0" "$0" >&2
  exit 2
}

mode="${1:-}"
config_arg="${2:-}"
automation_id="${3:-}"
case "$mode" in
  offer|schedule)
    [[ $# -eq 2 && -f "$config_arg" ]] || usage
    ;;
  update)
    [[ $# -eq 3 && -f "$config_arg" && -n "$automation_id" && "$automation_id" != -* ]] || usage
    ;;
  *)
    usage
    ;;
esac

root=$(cd "$(dirname "$0")/../.." && pwd -P)
config=$(cd "$(dirname "$config_arg")" && pwd -P)/$(basename "$config_arg")
pack="$root/bots/experiment-suggestion"
name='Experiment Suggestion Bot'

orca=${ORCA_CLI_COMMAND:-orca}
orca=$(command -v "$orca" || true)
[[ "$orca" = /* && -x "$orca" ]] || { echo "Select the Orca CLI first." >&2; exit 2; }

if [[ "$mode" == offer ]]; then
  exec "$orca" bot create --offer --name "$name" --agent codex \
    --purpose 'Propose falsifiable experiments from recent Streams saves in my private Orca chat.' \
    --watches 'Recently saved papers and repositories with acquired text.' \
    --does "Use the read-only charter at $pack/SOUL.md for every turn." \
    --reports 'Only to the owner in the bot Home Chat.'
fi

kit=$(command -v streams-kit || true)
[[ "$kit" = /* ]] || { echo "Select a validated Streams kit first." >&2; exit 2; }
printf -v precheck '%q experiment-check precheck %q' "$kit" "$config"
printf -v candidates '%q experiment-check candidates %q' "$kit" "$config"
printf -v record '%q experiment-check record %q' "$kit" "$config"
printf -v read_cmd 'node %q %q <action> --kit %q' "$pack/read.mjs" "$config" "$kit"
printf -v read_help 'node %q --help' "$pack/read.mjs"
prompt="Use the validated kit at $kit. Read the charter at $pack/SOUL.md. Run this private candidate gate first: $candidates
Handle its exit code: exit 0 means eligible candidates were found (proceed, though complete may still be false if the candidate limit or page bound was hit); exit 10 means a complete check with no new candidates (stop cleanly and report as a normal quiet day, not a failure, or note if authorized is false); exit 11 means an incomplete check (inspect reason, remaining, capturePageTruncated, and nextCursor; stop and report as an incomplete check unless resuming via --cursor); any other nonzero exit (e.g. 1 or 2) is an error (stop and report failure). For all reads use configPath $config and profilePath $pack/kit-profile.json with runKit, or run $read_cmd with JSON on stdin (or </dev/null for empty input) for context, inspect, notes, near, search, or content (run $read_help for per-action JSON examples). Consult the applicable standing instructions, then follow the charter and report only in this private Home Chat. After reporting, run this record command with each reported candidate.resource reference (not the whole candidate object): $record <resource...>"

if [[ "$mode" == update ]]; then
  node=$(command -v node || true)
  [[ "$node" = /* && -x "$node" ]] || { echo "Select Node first." >&2; exit 2; }
  "$node" -e '
    const { execFileSync } = require("node:child_process");
    const [orca, automationId, botName] = process.argv.slice(1);
    const readJson = (args) => JSON.parse(execFileSync(orca, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
    let botsResp;
    let autoResp;
    try {
      botsResp = readJson(["bot", "list", "--json"]);
      autoResp = readJson(["automations", "show", automationId, "--json"]);
    } catch {
      console.error("Refusing to update: could not verify target automation ownership.");
      process.exit(2);
    }
    const bots = botsResp?.result?.bots ?? botsResp?.bots ?? [];
    const matchingBotIds = new Set(bots.filter((b) => b && b.name === botName && typeof b.id === "string").map((b) => b.id));
    const automation = autoResp?.result?.automation ?? autoResp?.automation ?? autoResp?.result;
    const ownerBotId = automation?.bot?.botId;
    if (!automation || automation.id !== automationId || typeof ownerBotId !== "string" || !matchingBotIds.has(ownerBotId)) {
      console.error(`Refusing to update: automation does not belong to ${botName}.`);
      process.exit(2);
    }
  ' "$orca" "$automation_id" "$name"
  exec "$orca" automations edit "$automation_id" \
    --precheck "$precheck" --prompt "$prompt"
fi

exec "$orca" automations create --bot "$name" --name 'Daily Streams experiment proposals' \
  --trigger daily --time 14:00 --timezone Etc/UTC --runs-in chat --results-to chat \
  --precheck "$precheck" --disabled --prompt "$prompt"
