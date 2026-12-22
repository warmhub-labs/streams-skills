#!/usr/bin/env node
// Run acts_find, acts_prepare or acts_apply through the validated local kit in aggregate-only mode, with no shell.
// The JSON input comes from an owner-only file (or defaults to `{}` for acts_find), never from argv, and reaches the
// kit on its stdin through spawnSync, so a host's command guard never sees a pipeline. stdout carries only the kit's
// aggregate summary; opaque ids stay in the 0600 journal. Errors are sanitized reason codes without paths or values.
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

export const ACT_TOOLS = Object.freeze(["acts_find", "acts_prepare", "acts_apply"]);

const expandHome = (value) => (value === "~" || value.startsWith("~/") ? homedir() + value.slice(1) : value);

const fail = (code, exitCode = 2) => ({ ok: false, code, exitCode });

/** Parse `<tool> --journal <path> [--input-file <path>] [--kit <path>]`. */
export function parseActsArgs(argv) {
  const [tool, ...rest] = argv;
  if (!ACT_TOOLS.includes(tool)) return fail("unknown-tool");
  const options = { tool };
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    const value = rest[i + 1];
    const key = { "--journal": "journal", "--input-file": "inputFile", "--kit": "kit" }[flag];
    if (key === undefined) return fail("unknown-flag");
    if (value === undefined || value === "" || value.startsWith("--")) return fail("missing-value");
    if (options[key] !== undefined) return fail("repeated-flag");
    options[key] = expandHome(value);
    i += 1;
  }
  if (options.journal === undefined) return fail("missing-journal");
  if (options.inputFile === undefined && tool !== "acts_find") return fail("missing-input");
  return { ok: true, ...options };
}

/** Read an owner-only, non-symlink JSON object file. */
export function readActsInput(inputFile) {
  if (inputFile === undefined) return { ok: true, text: "{}" };
  let stat;
  try {
    stat = lstatSync(inputFile);
  } catch {
    return fail("unreadable-input");
  }
  if (!stat.isFile()) return fail("unreadable-input");
  if (process.platform !== "win32" && (stat.mode & 0o077) !== 0) return fail("input-not-owner-only");
  let text;
  try {
    text = readFileSync(inputFile, "utf8");
    const parsed = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return fail("malformed-input");
  } catch {
    return fail("malformed-input");
  }
  return { ok: true, text };
}

/** The kit command: `--kit`, else STREAMS_KIT_BIN, else `streams-kit` on PATH. A `.js` path runs under this node. */
export function kitCommand(kit = process.env.STREAMS_KIT_BIN) {
  const target = kit && kit.trim() !== "" ? expandHome(kit) : "streams-kit";
  return /\.[cm]?js$/.test(target) ? [process.execPath, [target]] : [target, []];
}

/** Run one act tool. Returns `{ exitCode, stdout }`; stdout is the kit's aggregate summary or a sanitized code. */
export function runActs(argv, { spawn = spawnSync } = {}) {
  const args = parseActsArgs(argv);
  if (!args.ok) return { exitCode: args.exitCode, stdout: JSON.stringify({ ok: false, code: args.code }) };
  const input = readActsInput(args.inputFile);
  if (!input.ok) return { exitCode: input.exitCode, stdout: JSON.stringify({ ok: false, tool: args.tool, code: input.code }) };
  const [command, prefix] = kitCommand(args.kit);
  const result = spawn(command, [...prefix, args.tool, "--aggregate-only", "--journal", args.journal], {
    input: input.text,
    encoding: "utf8",
    shell: false,
    stdio: ["pipe", "pipe", "ignore"],
    env: process.env
  });
  if (result.error || typeof result.status !== "number") {
    return { exitCode: 1, stdout: JSON.stringify({ ok: false, tool: args.tool, code: "kit-unavailable" }) };
  }
  return { exitCode: result.status, stdout: (result.stdout ?? "").trim() };
}

const invokedPath = (() => {
  try {
    return process.argv[1] ? realpathSync(process.argv[1]) : undefined;
  } catch {
    return undefined;
  }
})();
if (invokedPath !== undefined && realpathSync(fileURLToPath(import.meta.url)) === invokedPath) {
  const { exitCode, stdout } = runActs(process.argv.slice(2));
  if (stdout) console.log(stdout);
  process.exitCode = exitCode;
}
