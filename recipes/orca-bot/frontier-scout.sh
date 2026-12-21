#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 || ! -f "$2" ]]; then
  printf 'Usage: bash %s <offer|schedule> /path/to/readonly-kit.json\n' "$0" >&2
  exit 2
fi
action="$1"
root=$(cd "$(dirname "$0")/../.." && pwd -P)
config=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
pack="$root/bots/frontier-scout"
name='Streams frontier scout'

case "$action" in
  offer)
    exec "${ORCA_CLI_COMMAND:-orca}" bot create --offer --name "$name" --agent codex \
      --purpose 'Weekly read-only external discovery digest for missing topic works, new paper implementations, and follow-up citations.' \
      --watches 'Weekly schedule scanning active topics and high-signal saved papers.' \
      --does "Follow $pack/SOUL.md and the installed streams-frontier-scout skill with $pack/kit-profile.json and read-only config $config." \
      --reports 'Weekly private digest of up to 8 deduplicated external candidates (zero autonomous saves).'
    ;;
  schedule)
    kit=$(command -v streams-kit)
    [[ "$kit" = /* ]] || { printf 'streams-kit must resolve to an absolute path\n' >&2; exit 2; }
    exec "${ORCA_CLI_COMMAND:-orca}" automations create --bot "$name" --name "$name" \
      --trigger '0 6 * * 6' --disabled --runs-in new --results-to owner \
      --prompt "Use $kit with read-only configuration $config and profile $pack/kit-profile.json. Follow $pack/SOUL.md and streams-frontier-scout in strictly read-only mode. Always deduplicate via check_locators. Never attempt any graph write."
    ;;
  *)
    printf 'Expected offer or schedule\n' >&2
    exit 2
    ;;
esac
