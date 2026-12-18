#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 || ( "$1" != offer && "$1" != schedule ) || ! -f "$2" ]]; then
  printf 'Usage: bash %s offer|schedule /path/to/read-only-kit.json\n' "$0" >&2
  exit 2
fi
root=$(cd "$(dirname "$0")/../.." && pwd -P)
config=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
pack="$root/bots/experiment-suggestion"
name='Experiment Suggestion Bot'

if [[ "$1" == offer ]]; then
  exec orca bot create --offer --name "$name" --agent codex \
    --purpose 'Propose falsifiable experiments from recent Streams saves in my private Orca chat.' \
    --watches 'Recently saved papers and repositories with acquired text.' \
    --does "Use the read-only charter at $pack/SOUL.md for every turn." \
    --reports 'Only to the owner in the bot Home Chat.'
fi

kit=$(command -v streams-kit)
[[ "$kit" = /* ]] || { echo "Select a validated Streams kit first." >&2; exit 2; }
printf -v precheck '%q experiment-check precheck %q' "$kit" "$config"
printf -v candidates '%q experiment-check candidates %q' "$kit" "$config"
printf -v record '%q experiment-check record %q' "$kit" "$config"
printf -v read_cmd 'node %q %q <action> --kit %q' "$pack/read.mjs" "$config" "$kit"
prompt="Use the validated kit at $kit. Read the charter at $pack/SOUL.md. Run this private candidate gate first: $candidates
Stop on a nonzero exit. For all reads use configPath $config and profilePath $pack/kit-profile.json with runKit, or run $read_cmd with JSON on stdin (or </dev/null for empty input) for context, inspect, notes, near, search, or content. Consult the applicable standing instructions, then follow the charter and report only in this private Home Chat. After reporting, record the reported candidate resource references with: $record <resource...>"

exec orca automations create --bot "$name" --name 'Daily Streams experiment proposals' \
  --trigger daily --time 14:00 --timezone Etc/UTC --runs-in chat --results-to chat \
  --precheck "$precheck" --disabled --prompt "$prompt"
