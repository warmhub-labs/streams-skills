#!/usr/bin/env node
// Read-only helper for Experiment Suggestion Bot turns.
// Reads JSON input from stdin (empty stdin = {}) so private record names,
// locators, and queries stay off the command line. Writes nothing to the graph.
//
// Usage:
//   node read.mjs <config> <action> [--kit <path>] [--profile <path>]
//
// Actions: context | inspect | notes | near | search | content
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ACTIONS = new Set(["context", "inspect", "notes", "near", "search", "content"]);
const USAGE = "usage: node read.mjs <config> <context|inspect|notes|near|search|content> [--kit <path>] [--profile <path>]";
const DEFAULT_PROFILE = join(dirname(fileURLToPath(import.meta.url)), "kit-profile.json");
const DEFAULT_KIT_INDEX = join(
  homedir(),
  ".local",
  "share",
  "streams-kit",
  "current",
  "node_modules",
  "@warmhub",
  "streams-kit",
  "dist",
  "index.js"
);

function fail(code, message) {
  console.error(JSON.stringify({ error: message }));
  process.exit(code);
}

function parseArgs(argv) {
  let kitArg;
  let profileArg;
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--kit" || token === "--profile") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) fail(2, USAGE);
      if (token === "--kit") {
        if (kitArg !== undefined) fail(2, USAGE);
        kitArg = value;
      } else {
        if (profileArg !== undefined) fail(2, USAGE);
        profileArg = value;
      }
      i++;
      continue;
    }
    if (token.startsWith("--")) fail(2, "unsupported flag");
    positional.push(token);
  }
  const [configArg, action, ...extra] = positional;
  if (!configArg || !action || extra.length > 0 || !ACTIONS.has(action)) fail(2, USAGE);
  return {
    configPath: resolve(configArg),
    action,
    profilePath: resolve(profileArg ?? DEFAULT_PROFILE),
    kitArg
  };
}

function resolveKitIndex(kitArg) {
  if (kitArg !== undefined) {
    const candidate = resolve(kitArg);
    if (!existsSync(candidate)) fail(2, "configured streams-kit module was not found");
    const real = realpathSync(candidate);
    if (real.endsWith("/bin.js") || real.endsWith("/streams-kit")) {
      const sibling = join(dirname(real), "index.js");
      if (existsSync(sibling)) return sibling;
    }
    return real;
  }
  const pathEnv = process.env.PATH ?? "";
  const bin = pathEnv
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, "streams-kit"))
    .find(existsSync);
  if (bin) {
    const sibling = join(dirname(realpathSync(bin)), "index.js");
    if (existsSync(sibling)) return sibling;
  }
  if (existsSync(DEFAULT_KIT_INDEX)) return DEFAULT_KIT_INDEX;
  fail(2, "streams-kit runtime was not found; pass --kit or place streams-kit on PATH");
}

function readJsonStdin() {
  if (process.stdin.isTTY) return {};
  const raw = readFileSync(0, "utf8").trim();
  if (raw === "") return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail(2, "stdin must be a valid JSON object");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    fail(2, "stdin must be a JSON object");
  }
  return parsed;
}

const { configPath, action, profilePath, kitArg } = parseArgs(process.argv.slice(2));
if (!existsSync(configPath)) fail(2, "reader config file was not found");
if (!existsSync(profilePath)) fail(2, "kit profile file was not found");
const input = readJsonStdin();
const requireString = (field) => {
  const value = input[field];
  if (typeof value !== "string" || value.trim() === "") fail(2, `missing required string field: ${field}`);
  return value;
};

const savedItem = action === "inspect" || action === "near" || action === "content" ? requireString("savedItem") : undefined;
const query = action === "search" ? requireString("query") : undefined;

const kitIndex = resolveKitIndex(kitArg);

let runKit;
try {
  ({ runKit } = await import(pathToFileURL(kitIndex).href));
} catch {
  fail(1, "could not load streams-kit module");
}
if (typeof runKit !== "function") fail(1, "streams-kit module does not export runKit");

try {
  const result = await runKit({ configPath, profilePath }, (kit) => {
    switch (action) {
      case "context":
        return kit.read.context(input);
      case "inspect":
        return kit.read.inspect(savedItem);
      case "notes":
        return kit.read.notes(input);
      case "near":
        return kit.read.near(savedItem);
      case "search":
        return kit.read.search(query, {
          ...(input.mode !== undefined ? { mode: input.mode } : {}),
          ...(input.limit !== undefined ? { limit: input.limit } : {}),
          ...(input.cursor !== undefined ? { cursor: input.cursor } : {})
        });
      case "content":
        return kit.content.read(savedItem, {
          ...(input.outlineOnly !== undefined ? { outlineOnly: input.outlineOnly } : {}),
          ...(input.section !== undefined ? { section: input.section } : {}),
          ...(input.chunk !== undefined ? { chunk: input.chunk } : {}),
          ...(input.chunkChars !== undefined ? { chunkChars: input.chunkChars } : {})
        });
    }
  });
  console.log(JSON.stringify(result));
} catch {
  fail(1, "read failed");
}
