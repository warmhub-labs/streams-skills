#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 || ! -f "$1" ]]; then
  printf 'Usage: bash %s /path/to/kit.json\n' "$0" >&2
  exit 2
fi
root=$(cd "$(dirname "$0")/../.." && pwd -P)
config=$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")
pack="$root/bots/deck-builder"

exec orca bot create --offer --name 'Streams deck builder' --agent codex \
  --purpose 'Produce researched interactive field surveys and posters from Streams Collections.' \
  --watches 'Interactive deck requests handed off by the Streams queue router.' \
  --does "Follow $pack/SOUL.md and its kit profile using config $config." \
  --reports 'Acknowledges completed requests with an opaque synthesis id.'
