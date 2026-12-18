// Sandbox-safe caption scratch directory helper for streams-passages.
// Uses bounded Node fs.rm (never ~/.Trash and never a shell rm call).
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { constants as osConstants, homedir, tmpdir } from "node:os";
import { basename, dirname, join, parse, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CAPTION_SCRATCH_PREFIX = "streams-captions-";
export const CAPTION_SCRATCH_MARKER = ".streams-caption-scratch";
export const CAPTION_SCRATCH_ENV = "STREAMS_KIT_SCRATCH_DIR";
export const CAPTION_SCRATCH_DIR_ENV = "STREAMS_CAPTION_SCRATCH_DIR";

const FALLBACK_ERROR_CODES = new Set(["EACCES", "EPERM", "EROFS", "ENOENT", "ENOTDIR"]);

const expandHome = (rawPath) => {
  if (rawPath === "~") return resolve(homedir());
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return resolve(homedir(), rawPath.slice(2));
  }
  return resolve(rawPath);
};

const errorCodeOf = (error) => {
  if (error === null || typeof error !== "object") return undefined;
  return typeof error.code === "string" ? error.code : undefined;
};

const refused = (message) => Object.assign(new Error(message), { code: "refused" });

const resolvePathInput = (raw, label) => {
  if (typeof raw !== "string" || raw.includes("\0") || raw.trim() === "") {
    throw refused(`${label} must be a non-empty path without NUL bytes`);
  }
  return expandHome(raw.trim());
};

async function createInRoot(candidateRoot) {
  await mkdir(candidateRoot, { recursive: true, mode: 0o700 });
  const realRoot = await realpath(candidateRoot);
  const dir = await mkdtemp(join(realRoot, CAPTION_SCRATCH_PREFIX));
  try {
    await chmod(dir, 0o700).catch(() => undefined);
    await writeFile(join(dir, CAPTION_SCRATCH_MARKER), "streams-caption-scratch\n", {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx"
    });
    return { dir, realRoot };
  } catch (error) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

async function removeManagedDir(target, { root, requireMarker }) {
  const resolved = resolvePathInput(target, "caption scratch directory");
  const base = basename(resolved);
  if (!base.startsWith(CAPTION_SCRATCH_PREFIX) || base.length <= CAPTION_SCRATCH_PREFIX.length) {
    throw refused(`refusing to remove ${resolved}: directory name must start with ${CAPTION_SCRATCH_PREFIX}`);
  }

  let stat;
  try {
    stat = await lstat(resolved);
  } catch (error) {
    if (errorCodeOf(error) === "ENOENT") return { removed: false, alreadyMissing: true };
    throw error;
  }

  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw refused(`refusing to remove ${resolved}: path is not a managed directory`);
  }

  const realTarget = await realpath(resolved);
  if (realTarget === parse(realTarget).root) {
    throw refused("refusing to remove a filesystem root");
  }

  if (root !== undefined) {
    const resolvedRoot = resolvePathInput(root, "caption scratch root");
    let realRoot;
    try {
      realRoot = await realpath(resolvedRoot);
    } catch {
      throw refused(`refusing to remove ${resolved}: caption scratch root does not exist`);
    }
    if (realTarget === realRoot || dirname(realTarget) !== realRoot) {
      throw refused(`refusing to remove ${resolved}: directory is outside caption scratch root ${realRoot}`);
    }
  }

  if (requireMarker) {
    const markerPath = join(realTarget, CAPTION_SCRATCH_MARKER);
    let markerStat;
    try {
      markerStat = await lstat(markerPath);
    } catch (error) {
      if (errorCodeOf(error) === "ENOENT") {
        throw refused(`refusing to remove ${resolved}: missing managed caption scratch marker`);
      }
      throw error;
    }
    if (markerStat.isSymbolicLink() || !markerStat.isFile()) {
      throw refused(`refusing to remove ${resolved}: invalid managed caption scratch marker`);
    }
  }

  await rm(realTarget, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 });
  return { removed: true, alreadyMissing: false };
}

export async function createCaptionScratchDir(options = {}) {
  const env = options.env ?? process.env;
  const makeHandle = (dir, realRoot) => ({
    path: dir,
    root: realRoot,
    cleanup: () => removeManagedDir(dir, { root: realRoot, requireMarker: false })
  });

  if (options.root !== undefined) {
    const resolved = resolvePathInput(options.root, "caption scratch root");
    try {
      const { dir, realRoot } = await createInRoot(resolved);
      return makeHandle(dir, realRoot);
    } catch (error) {
      const code = errorCodeOf(error);
      throw refused(
        `cannot create caption scratch directory in ${resolved} (${code ?? (error instanceof Error ? error.message : String(error))}); choose a writable --root or set ${CAPTION_SCRATCH_ENV}`
      );
    }
  }

  const envRoot = env[CAPTION_SCRATCH_ENV]?.trim();
  if (envRoot !== undefined && envRoot !== "") {
    const resolved = resolvePathInput(envRoot, CAPTION_SCRATCH_ENV);
    try {
      const { dir, realRoot } = await createInRoot(resolved);
      return makeHandle(dir, realRoot);
    } catch (error) {
      const code = errorCodeOf(error);
      throw refused(
        `cannot create caption scratch directory in ${CAPTION_SCRATCH_ENV} (${resolved}, ${code ?? (error instanceof Error ? error.message : String(error))})`
      );
    }
  }

  const tempRaw = env.TMPDIR?.trim() || env.TEMP?.trim() || env.TMP?.trim() || tmpdir();
  const tempRoot = expandHome(tempRaw);
  const cwdRoot = resolve(options.cwd ?? process.cwd());
  const candidates = tempRoot === cwdRoot ? [tempRoot] : [tempRoot, cwdRoot];

  let lastCode = "unknown";
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    try {
      const { dir, realRoot } = await createInRoot(candidate);
      return makeHandle(dir, realRoot);
    } catch (error) {
      const code = errorCodeOf(error);
      lastCode = code ?? (error instanceof Error ? error.message : String(error));
      const isLast = i === candidates.length - 1;
      if (isLast || code === undefined || !FALLBACK_ERROR_CODES.has(code)) {
        throw refused(
          `cannot create caption scratch directory in ${candidate} (${lastCode}); set ${CAPTION_SCRATCH_ENV} or pass a writable root`
        );
      }
    }
  }

  throw refused(`cannot create caption scratch directory (${lastCode})`);
}

export async function removeCaptionScratchDir(dir, options = {}) {
  return removeManagedDir(dir, {
    ...(options.root !== undefined ? { root: options.root } : {}),
    requireMarker: true
  });
}

export async function withCaptionScratchDir(fn, options = {}) {
  const scratch = await createCaptionScratchDir(options);
  let failed = false;
  try {
    return await fn(scratch.path);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    try {
      await scratch.cleanup();
    } catch (cleanupError) {
      if (!failed) throw cleanupError;
      const msg = cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
      process.stderr.write(`warning: failed to clean up caption scratch directory: ${msg}\n`);
    }
  }
}

export async function runWithCaptionScratch(command, args = [], options = {}) {
  if (typeof command !== "string" || command.trim() === "") {
    throw refused("run requires a command after --");
  }
  const scratch = await createCaptionScratchDir(options);
  let exitCode = 1;
  let signal = null;
  let failed = false;
  try {
    const result = await new Promise((resolveRun, rejectRun) => {
      const child = spawn(command, args, {
        stdio: options.stdio ?? "inherit",
        cwd: options.cwd ?? process.cwd(),
        env: { ...(options.env ?? process.env), [CAPTION_SCRATCH_DIR_ENV]: scratch.path }
      });
      const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
      let sigtermSent = false;
      const forward = (sig) => {
        if (sig === "SIGTERM" && (sigtermSent || child.killed)) {
          try {
            child.kill("SIGKILL");
          } catch {
            // Child already exited.
          }
          return;
        }
        if (sig === "SIGTERM") sigtermSent = true;
        if (!child.killed) {
          try {
            child.kill(sig);
          } catch {
            // Child already exited.
          }
        }
      };
      for (const sig of signals) process.on(sig, forward);
      const detach = () => {
        for (const sig of signals) process.off(sig, forward);
      };
      child.once("error", (error) => {
        detach();
        rejectRun(error);
      });
      child.once("close", (code, sig) => {
        detach();
        resolveRun({ code, signal: sig });
      });
    });
    signal = result.signal;
    if (result.code !== null) {
      exitCode = result.code;
    } else if (signal !== null) {
      const num = osConstants.signals[signal];
      exitCode = typeof num === "number" ? 128 + num : 1;
    }
    if (exitCode !== 0) failed = true;
    return { exitCode, signal };
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    try {
      await scratch.cleanup();
    } catch (cleanupError) {
      if (!failed) throw cleanupError;
      const msg = cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
      process.stderr.write(`warning: failed to clean up caption scratch directory: ${msg}\n`);
    }
  }
}

function parseRootFlag(args) {
  let root;
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--") {
      rest.push(...args.slice(i));
      break;
    }
    if (arg === "--root") {
      const value = args[i + 1];
      if (value === undefined) throw refused("--root requires a directory path");
      root = value;
      i += 1;
    } else if (arg.startsWith("--root=")) {
      root = arg.slice("--root=".length);
    } else {
      rest.push(arg);
    }
  }
  return { root, rest };
}

async function main(argv) {
  const [subcommand, ...rawArgs] = argv;
  const { root, rest } = parseRootFlag(rawArgs);
  const options = root !== undefined ? { root } : {};

  if (subcommand === "run") {
    const sep = rest.indexOf("--");
    if (sep !== 0 || rest.length < 2) {
      throw refused("usage: node scratch.mjs run [--root <dir>] -- <command> [args...]");
    }
    const [command, ...cmdArgs] = rest.slice(1);
    const { exitCode } = await runWithCaptionScratch(command, cmdArgs, options);
    return exitCode;
  }

  if (subcommand === "create") {
    if (rest.length !== 0) throw refused("usage: node scratch.mjs create [--root <dir>]");
    const scratch = await createCaptionScratchDir(options);
    process.stdout.write(`${scratch.path}\n`);
    return 0;
  }

  if (subcommand === "cleanup") {
    if (rest.length !== 1) throw refused("usage: node scratch.mjs cleanup [--root <dir>] <dir>");
    await removeCaptionScratchDir(rest[0], options);
    return 0;
  }

  throw refused("usage: node scratch.mjs <run|create|cleanup> [--root <dir>] ...");
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return (
      pathToFileURL(realpathSync(process.argv[1])).href ===
      pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href
    );
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      const code = errorCodeOf(error);
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`${message}\n`);
      process.exitCode = code === "refused" ? 2 : 1;
    }
  );
}
