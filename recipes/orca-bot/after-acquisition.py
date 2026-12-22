"""Admit one Orca job after each completed acquisition, within its daily allowance."""

import argparse
from datetime import datetime, timedelta
import fcntl
import json
import os
from pathlib import Path
import subprocess
import tempfile
from time import monotonic
from zoneinfo import ZoneInfo

DAILY_CAP = 20
MAX_CAP = 100
ACQUISITION_WINDOW = timedelta(hours=8)
ZONE = ZoneInfo("America/New_York")
ACQUISITION_STEPS = ["enrich_resources", "acquire_text", "fill_titles"]


def completed_acquisition(path, now):
    # A receipt is small and appended once, after all three steps have returned.
    with path.open("rb") as receipts:
        end = receipts.seek(0, os.SEEK_END)
        receipts.seek(max(0, end - 65536))
        if receipts.tell():
            receipts.readline()
        lines = receipts.read().splitlines()
    for line in reversed(lines):
        row = json.loads(line)
        if row.get("skipped"):
            continue
        steps = row["steps"]
        finished = datetime.fromisoformat(row["at"]) + timedelta(milliseconds=row["ms"])
        if [step["tool"] for step in steps] != ACQUISITION_STEPS:
            return None
        if finished.astimezone(ZONE).date() != now.date() or not timedelta(0) <= now - finished <= ACQUISITION_WINDOW:
            return None
        return row["at"]
    return None


def replace_state(path, state):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as staged:
        json.dump(state, staged)
    os.replace(staged.name, path)


def decide(args, now):
    receipt = completed_acquisition(args.receipts, now)
    if receipt is None:
        return 10, 0
    day = now.date().isoformat()
    with args.state.with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = json.loads(args.state.read_text()) if args.state.exists() else {}
        if state.get("day") != day:
            state = {"day": day, "cap": args.cap, "reserved": 0}
        limit = max(0, state["cap"] - state["reserved"])
        if limit == 0 or state.get("claimed") == receipt:
            return 10, 0
        # Use the remaining daily allowance on a late acquisition for older work.
        backlog = now.hour >= 22 and not state.get("backlogClaimed", False)
        if args.action == "check":
            recent = args.recent_check or []
            summary = ("--kind", "summary") in zip(recent, recent[1:])
            # Recheck a partial result cached by an older gate, including the recent check's permission guard.
            cached = state.get("checked") == receipt and state.get("backlog") == backlog
            if cached and not (summary and state["outcome"] == 11):
                return state["outcome"], 0

            deadline = monotonic() + 45

            def check(command):
                return subprocess.run(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                      timeout=deadline - monotonic(), check=False).returncode

            outcome = check(args.full_check if backlog else recent)
            if outcome == 11 and summary and not backlog:
                # Acquisition can add text to older saves. Keep the daytime reservation at one.
                outcome = check(args.full_check)
            allowed = (0, 10) if summary or backlog else (0, 10, 11)
            if outcome not in allowed:
                return 1, 0
            state.update(checked=receipt, outcome=outcome, backlog=backlog)
            replace_state(args.state, state)
            return outcome, 0
        if state.get("checked") != receipt or state.get("outcome") != 0:
            return 10, 0
        state["cap"] = min(state["cap"], args.cap)
        limit = min(max(0, state["cap"] - state["reserved"]), state["cap"] if state["backlog"] else 1)
        state["reserved"] += limit
        state["claimed"] = receipt
        state["backlogClaimed"] = state.get("backlogClaimed", False) or state["backlog"]
        replace_state(args.state, state)
        return (0 if limit else 10), limit


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["check", "claim"])
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--receipts", type=Path, required=True)
    parser.add_argument("--recent-check", type=json.loads)
    parser.add_argument("--full-check", type=json.loads)
    parser.add_argument("--cap", type=int, choices=range(MAX_CAP + 1), default=DAILY_CAP)
    args = parser.parse_args()
    try:
        status, limit = decide(args, datetime.now(ZONE))
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired):
        status, limit = 1, 0
    print(json.dumps({"status": status, "limit": limit}))
    raise SystemExit(status)


if __name__ == "__main__":
    main()
