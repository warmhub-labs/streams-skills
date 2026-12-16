#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 || ! -f "$1" ]]; then
  printf 'Usage: bash %s /path/to/kit.json\n' "$0" >&2
  exit 2
fi
root=$(cd "$(dirname "$0")/../.." && pwd -P)
config=$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")
pack="$root/bots/synthesizer"

exec "${ORCA_CLI_COMMAND:-orca}" bot create --offer --name 'Streams synthesizer' --agent codex \
  --purpose 'Write proposed Briefs from the saved items in a Streams topic or list.' \
  --watches 'Decision and disagreement requests handed off by the Streams queue router.' \
  --does "Follow $pack/SOUL.md and the installed streams-composite-summarizer skill with $pack/kit-profile.json and config $config." \
  --reports 'Acknowledge a verified Brief in the agent request queue with its opaque synthesis id.'
