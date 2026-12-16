#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf 'Usage: bash %s offer|schedule /path/to/kit.json [--commands-only] [--auto-tagging-readonly-config /path/to/auto-tagging-readonly.json]\n' "$0" >&2
  exit 2
}

if [[ $# -lt 2 || ( "$1" != offer && "$1" != schedule ) || ! -f "$2" ]]; then
  usage
fi

mode=$1
config_arg=$2
shift 2

commands_only=0
auto_tagging_config=""
if [[ "$mode" == offer && $# -gt 0 ]]; then
  usage
fi
while [[ $# -gt 0 ]]; do
  case "$1" in
    --commands-only)
      [[ "$commands_only" -eq 0 ]] || usage
      commands_only=1
      shift
      ;;
    --auto-tagging-readonly-config)
      [[ $# -ge 2 && -z "$auto_tagging_config" && -f "$2" ]] || usage
      auto_tagging_config=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
      shift 2
      ;;
    *)
      usage
      ;;
  esac
done
if [[ "$commands_only" -eq 1 && -n "$auto_tagging_config" ]]; then
  usage
fi

root=$(cd "$(dirname "$0")/../.." && pwd -P)
config=$(cd "$(dirname "$config_arg")" && pwd -P)/$(basename "$config_arg")
pack="$root/bots/queue-router"
name='Streams queue router'

orca=${ORCA_CLI_COMMAND:-orca}
orca=$(command -v "$orca" || true)
[[ "$orca" = /* && -x "$orca" ]] || { echo "Select the Orca CLI first." >&2; exit 2; }

if [[ "$mode" == offer ]]; then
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
if ! help_out=$("$kit" queue-peek --help) || [[ "$help_out" != *--commands-only* ]]; then
  echo "Select a validated kit with queue-peek --commands-only and refresh monitoring." >&2
  exit 2
fi
# The scheduler does not inherit the interactive shell's search path.
printf -v precheck 'PATH=%q:"$PATH" ORCA_CLI_COMMAND=%q %q queue-peek %q --advertise' "$(dirname "$node")" "$orca" "$kit" "$config"
printf -v selected '%q' "$orca"
prompt="Use the validated kit at $kit. Use the selected Orca executable for every call, including $selected bot list --json before leasing. Read the charter at $pack/SOUL.md and the installed streams-queue-router skill. Use configPath $config and profilePath $pack/kit-profile.json to lease ready items from the Streams agent request queue and hand each off to its specialist bot via $selected orchestration send --to bot:<name> --chat new --type handoff --body-file <file>. Build event handoff bodies with buildEventHandoffs from the validated kit so every specialist receives only its routed event kinds with no lease and router-owned acknowledgment/retry wording. Follow the installed skill before leasing. Allow at most two attempts for the standalone roster read only. Never replay a lease, handoff, acknowledgment or write under this rule. Report counts only except for the roster failure category and hold confirmation."

if [[ -n "$auto_tagging_config" ]]; then
  prompt+=" For Streams auto-tagging event handoffs, pass autoTaggingReadOnlyKitConfigPath $auto_tagging_config to buildEventHandoffs (approved read-only Streams Kit config path for inspection only; write authorization stays separate)."
fi

if [[ "$commands_only" -eq 1 ]]; then
  precheck+=" --commands-only"
  prompt+=" Commands only (--commands-only). Require a fresh readable roster. Use routableKinds(available, true) for both peek and lease. Stop if empty or if any kind is outside episode.requested and action.requested. Never lease or fan out event hints."
fi

exec "$orca" automations create --bot "$name" --name 'Poll Streams agent request queue' \
  --trigger '*/5 * * * *' --runs-in new --results-to none \
  --precheck "$precheck" --disabled --prompt "$prompt"
