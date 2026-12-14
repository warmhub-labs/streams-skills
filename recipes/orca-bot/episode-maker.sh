#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 || ! -f "$1" ]]; then
  printf 'Usage: bash %s /path/to/kit.json\n' "$0" >&2
  exit 2
fi
root=$(cd "$(dirname "$0")/../.." && pwd -P)
config=$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")
pack="$root/bots/episode-maker"
name='Streams episode maker'

exec orca bot create --offer --name "$name" --agent claude \
  --purpose 'Produce grounded two-host spoken Episodes from Streams Collections with list review and beat mapping before audio synthesis.' \
  --watches 'Direct requests in chat and episode.requested handoffs from the Streams queue router.' \
  --does "Follow $pack/SOUL.md using config $config." \
  --reports 'In the handoff chat or Home Chat, and acks completion to the Streams agent request queue.'
