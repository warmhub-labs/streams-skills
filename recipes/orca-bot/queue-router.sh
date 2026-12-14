#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 2 || $# -gt 3 || ( "$1" != offer && "$1" != schedule ) || ! -f "$2" ||
      ( $# == 3 && ( "$1" != schedule || "$3" != --commands-only ) ) ]]; then
  printf 'Usage: bash %s offer|schedule /path/to/kit.json [--commands-only]\n' "$0" >&2
  exit 2
fi
root=$(cd "$(dirname "$0")/../.." && pwd -P)
config=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
pack="$root/bots/queue-router"
name='Streams queue router'

orca=${ORCA_CLI_COMMAND:-orca}
orca=$(command -v "$orca" || true)
[[ "$orca" = /* && -x "$orca" ]] || { echo "Select the Orca CLI first." >&2; exit 2; }

if [[ "$1" == offer ]]; then
  exec "$orca" bot create --offer --name "$name" --agent codex \
    --purpose 'Poll the Streams agent request queue, lease ready items, and hand each one off to its configured specialist Orca bot.' \
    --watches 'Ready items in the Streams EditionRoomDO agent request queue.' \
    --does "Follow $pack/SOUL.md using config $config." \
    --reports 'Hands off to specialist bots via orca orchestration send --chat new --type handoff; reports counts only.'
fi

kit=$(command -v streams-kit || true)
[[ "$kit" = /* ]] || { echo "Select a validated Streams kit first." >&2; exit 2; }
node=$(command -v node || true)
[[ "$node" = /* && -x "$node" ]] || { echo "Select Node first." >&2; exit 2; }
if ! usage=$("$kit" queue-peek --help) || [[ "$usage" != *--commands-only* ]]; then
  echo "Select a validated kit with queue-peek --commands-only and refresh monitoring." >&2
  exit 2
fi
# The scheduler does not inherit the interactive shell's search path.
printf -v precheck 'PATH=%q:"$PATH" ORCA_CLI_COMMAND=%q %q queue-peek %q --advertise' "$(dirname "$node")" "$orca" "$kit" "$config"
printf -v selected '%q' "$orca"
prompt="Use the validated kit at $kit. Use the selected Orca executable for every call, including $selected bot list --json before leasing. Read the charter at $pack/SOUL.md and the installed streams-queue-router skill. Use configPath $config and profilePath $pack/kit-profile.json to lease ready items from the Streams agent request queue and hand each off to its specialist bot via $selected orchestration send --to bot:<name> --chat new --type handoff --body-file <file>. Follow the installed skill before leasing. Allow at most two attempts for the standalone roster read only. Never replay a lease, handoff, acknowledgment or write under this rule. Report counts only except for the roster failure category and hold confirmation."

if [[ ${3:-} == --commands-only ]]; then
  precheck+=" --commands-only"
  prompt+=" Commands only (--commands-only). Require a fresh readable roster. Use routableKinds(available, true) for both peek and lease. Stop if empty or if any kind is outside episode.requested and action.requested. Never lease or fan out event hints."
fi

exec "$orca" automations create --bot "$name" --name 'Poll Streams agent request queue' \
  --trigger '*/5 * * * *' --runs-in new --results-to none \
  --precheck "$precheck" --disabled --prompt "$prompt"
