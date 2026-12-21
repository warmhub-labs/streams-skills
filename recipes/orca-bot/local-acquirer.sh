#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 || ! -f "$2" ]]; then
  printf 'Usage: bash %s <offer|schedule> /path/to/kit.json\n' "$0" >&2
  exit 2
fi
action="$1"
root=$(cd "$(dirname "$0")/../.." && pwd -P)
config=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
pack="$root/bots/local-acquirer"
name='Streams local acquirer'

case "$action" in
  offer)
    exec "${ORCA_CLI_COMMAND:-orca}" bot create --offer --name "$name" --agent codex \
      --purpose 'Overnight local transcription, PDF OCR, and open-access preprint fallback into Streams.' \
      --watches 'Overnight schedule scanning captionless videos, thin PDFs, and missing-text saves.' \
      --does "Follow $pack/SOUL.md and the installed streams-local-acquirer skill with $pack/kit-profile.json and config $config." \
      --reports 'Counts only (videosTranscribed, pdfsOcred, preprintsLinked, unchanged, skipped).'
    ;;
  schedule)
    kit=$(command -v streams-kit)
    [[ "$kit" = /* ]] || { printf 'streams-kit must resolve to an absolute path\n' >&2; exit 2; }
    exec "${ORCA_CLI_COMMAND:-orca}" automations create --bot "$name" --name "$name" \
      --trigger '0 2 * * *' --disabled --runs-in new --results-to none \
      --prompt "Use $kit with configuration $config and profile $pack/kit-profile.json. Follow $pack/SOUL.md and streams-local-acquirer in scheduled mode under applicable standing instructions. Use only owner-allowed local routes. Never carry person acts. Report counts only."
    ;;
  *)
    printf 'Expected offer or schedule\n' >&2
    exit 2
    ;;
esac
