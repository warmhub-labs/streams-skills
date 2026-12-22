#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf 'Usage: bash %s /path/to/kit.json [--commands-only] [--once] [--advertise] [--debounce-ms <ms>] [--from <handle>] [--cursor-file /path/to/cursors.json] [--health-file /path/to/health.json] [--gates-file /path/to/gates.json] [--specialists-dir /path/to/event-specialists.d] [--acquisition-config /path/to/acquisition.json] [--auto-tagging-readonly-config /path/to/readonly.json]\n' "$0" >&2
  exit 2
}

if [[ $# -lt 1 || ! -f "$1" ]]; then
  usage
fi

config=$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")
shift

orca=${ORCA_CLI_COMMAND:-orca}
orca=$(command -v "$orca" || true)
[[ "$orca" = /* && -x "$orca" ]] || { echo "Select the Orca CLI first." >&2; exit 2; }

kit=$(command -v streams-kit || true)
[[ "$kit" = /* ]] || { echo "Select a validated Streams kit first." >&2; exit 2; }

if ! "$kit" events-bridge --help >/dev/null 2>&1; then
  echo "Select a validated kit that includes streams-kit events-bridge." >&2
  exit 2
fi

ORCA_CLI_COMMAND="$orca" exec "$kit" events-bridge "$config" "$@"
