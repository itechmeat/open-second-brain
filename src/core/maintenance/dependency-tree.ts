/**
 * Whether this checkout's dependency tree is present, by the launcher's
 * own rule, and its installation when it is not. A marketplace replacement
 * can bring the checkout without `node_modules`; `scripts/_bun-precheck.sh`
 * stats one probe file there and runs `bun install --frozen-lockfile` when
 * it is missing. The probe is read out of that script, so the launcher, a
 * direct self-spawn (`o2b-command.ts`) and a hook
 * ({@link waitForDependencyTree}) decide alike; `O2B_SKIP_DEP_BOOTSTRAP`
 * opts out, as there. A package manager's own install, a root inside a
 * `node_modules` folder, is never missing its tree: the packages lie beside
 * it, not in it.
 *
 * Several starts can meet the missing tree at once: the hooks of a session
 * start and the host's tool servers. One of them installs, under a claim
 * file, and the others wait for it. It installs what the product runs with
 * and no development package, in a folder of its own beside the tree, and
 * moves the finished tree in with one rename, so nobody ever loads half of
 * one, a launcher that installs in place at that moment included.
 *
 * No import here needs the tree: the bootstrap entry loads this module
 * before the tree exists.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { bunStartFlags } from "../paths/index.ts";

/** The launcher's precheck, relative to the checkout. */
export const PRECHECK_SCRIPT = join("scripts", "_bun-precheck.sh");

/** What the precheck runs in the checkout when the tree is missing, after `bun`. */
export const DEPENDENCY_INSTALL_ARGS = Object.freeze(["install", "--frozen-lockfile"]);

/** What an install here runs after `bun`: the precheck's, without the development packages. */
export const PRODUCT_INSTALL_ARGS = Object.freeze([...DEPENDENCY_INSTALL_ARGS, "--production"]);

/** The probe file the precheck stats, relative to the checkout (`/`-separated), or null. */
export function dependencyProbeOf(precheck: string): string | null {
  const match = /\}\/(node_modules\/[^"\s]+\/package\.json)"/.exec(precheck);
  return match === null ? null : match[1]!;
}

const probes = new Map<string, string | null>();

function probeFor(root: string): string | null {
  if (!probes.has(root)) {
    let text: string;
    try {
      text = readFileSync(join(root, PRECHECK_SCRIPT), "utf8");
    } catch {
      text = "";
    }
    probes.set(root, dependencyProbeOf(text));
  }
  return probes.get(root)!;
}

/**
 * Whether the checkout at `root` lacks its dependency tree: the precheck's
 * probe file is absent and the opt-out is not set. A checkout whose
 * precheck names no probe is taken as present, and so is a root a package
 * manager installed.
 */
export function dependencyTreeMissing(root: string, env: NodeJS.ProcessEnv): boolean {
  if ((env["O2B_SKIP_DEP_BOOTSTRAP"] ?? "") !== "") return false;
  if (/[\\/]node_modules[\\/]/.test(root)) return false;
  const probe = probeFor(root);
  return probe !== null && !existsSync(join(root, ...probe.split("/")));
}

/** Runs `argv` in `cwd` and answers its exit code. */
export type InstallRunner = (argv: string[], cwd: string) => number;

const runInstall: InstallRunner = (argv, cwd) =>
  spawnSync(argv[0]!, argv.slice(1), {
    cwd,
    // Never stdout: an MCP child serves JSON-RPC there.
    stdio: ["ignore", 2, 2],
    windowsHide: true,
  }).status ?? 1;

/** The claim of the one process that installs, in the checkout: its process number. */
export const INSTALL_CLAIM = ".deps-install.lock";

/** The folder that process installs in, before its process number. */
export const INSTALL_FOLDER = ".deps-install-";

/** What the install needs of the checkout. */
const INSTALL_INPUTS = ["package.json", "bun.lock", "patches", ".npmrc"];

/** A claim older than this is nobody's, whoever has its process number now. */
const CLAIM_MAX_AGE_MS = 10 * 60_000;

/** How long a claim that names no process yet is taken as just being written. */
const CLAIM_WRITE_MS = 5_000;

/** How long an unfinished tree must stand still before it counts as left behind. */
const UNFINISHED_TREE_MS = 15_000;

const POLL_MS = 50;

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Milliseconds since `path` last changed; infinite when it cannot be looked at. */
function ageOf(path: string): number {
  try {
    return Date.now() - statSync(path).mtimeMs;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // Another account's process answers EPERM, and is alive.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Whether the holder of `claim` still works on it; a killed one does not. */
function claimHeld(claim: string): boolean {
  let pid: number;
  try {
    pid = Number.parseInt(readFileSync(claim, "utf8"), 10);
  } catch {
    return false;
  }
  if (!(pid > 0)) return ageOf(claim) < CLAIM_WRITE_MS;
  return ageOf(claim) < CLAIM_MAX_AGE_MS && processAlive(pid);
}

/**
 * Take the claim, or answer false while a live process holds it. Two
 * takers of a dead claim can both win; each then installs in a folder of
 * its own and the second rename finds the tree there, so the claim saves
 * work and guards nothing else.
 */
function takeClaim(claim: string): boolean {
  for (;;) {
    try {
      writeFileSync(claim, `${process.pid}\n`, { flag: "wx" });
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    if (claimHeld(claim)) return false;
    rmSync(claim, { force: true });
  }
}

/** Remove the folders of installs whose process is gone. */
function removeLeftFolders(root: string): void {
  for (const name of readdirSync(root)) {
    if (!name.startsWith(INSTALL_FOLDER)) continue;
    const pid = Number.parseInt(name.slice(INSTALL_FOLDER.length), 10);
    if (pid > 0 && processAlive(pid)) continue;
    rmSync(join(root, name), { recursive: true, force: true });
  }
}

/**
 * Install the missing tree of `root` once, or answer `"held"` while
 * another process does. Otherwise the exit code of the install; 0 means
 * the tree is there.
 */
export function installDependencyTree(
  root: string,
  run: InstallRunner = runInstall,
): "held" | number {
  const claim = join(root, INSTALL_CLAIM);
  if (!takeClaim(claim)) return "held";
  const folder = join(root, `${INSTALL_FOLDER}${process.pid}`);
  const tree = join(root, "node_modules");
  const argv = [process.execPath, ...PRODUCT_INSTALL_ARGS];
  const missing = () => dependencyTreeMissing(root, {});
  try {
    removeLeftFolders(root);
    if (!missing()) return 0;
    if (!existsSync(tree)) {
      mkdirSync(folder);
      for (const name of INSTALL_INPUTS) {
        if (existsSync(join(root, name))) {
          cpSync(join(root, name), join(folder, name), { recursive: true });
        }
      }
      const code = run(argv, folder);
      if (code !== 0) return code;
      try {
        renameSync(join(folder, "node_modules"), tree);
      } catch (err) {
        // A launcher began its own install meanwhile: that tree is looked at below.
        if (!existsSync(tree)) throw err;
      }
    }
    // A tree without the probe: a launcher is installing in place, or one was stopped there.
    while (missing() && ageOf(tree) < UNFINISHED_TREE_MS) sleep(POLL_MS);
    return missing() ? run(argv, root) : 0;
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(claim, { force: true });
  }
}

/**
 * Install the dependency tree of `root` when it is missing, with the
 * runtime of this process (never Bun from PATH), or wait for the process
 * that does. Throws, naming the manual command, when the install fails.
 */
export function ensureDependencyTree(
  root: string,
  env: NodeJS.ProcessEnv,
  run: InstallRunner = runInstall,
): void {
  if (!dependencyTreeMissing(root, env)) return;
  process.stderr.write(
    `o2b: dependency tree missing in this checkout; running 'bun ${PRODUCT_INSTALL_ARGS.join(" ")}'...\n`,
  );
  let reason: string;
  try {
    let code = installDependencyTree(root, run);
    while (code === "held") {
      sleep(POLL_MS);
      if (!dependencyTreeMissing(root, env)) return;
      code = installDependencyTree(root, run);
    }
    if (code === 0) return;
    reason = `exit ${code}`;
  } catch (err) {
    reason = (err as Error).message;
  }
  throw new Error(
    `the Open Second Brain checkout at ${root} has no dependency tree and the automatic ` +
      `'bun ${PRODUCT_INSTALL_ARGS.join(" ")}' failed (${reason}); run ` +
      `'bun ${DEPENDENCY_INSTALL_ARGS.join(" ")}' inside the checkout yourself, then retry`,
  );
}

/** The word after which the bootstrap entry waits for the tree for the hook it names. */
export const WAIT_FOR_HOOK = "--wait-for-hook";

/** The word with which the bootstrap entry installs the tree and does nothing else. */
export const INSTALL_ONLY = "--install-only";

/** The wait of a hook, under the 10 seconds a host gives one. */
export const HOOK_WAIT_MS = 7_000;

/** The wait of a hook that also runs at a session's end, where Codex gives 3 seconds. */
export const SESSION_END_WAIT_MS = 2_000;

/** The hooks of `hooks/hooks.json` that run at a session's end. */
export const SESSION_END_HOOKS: ReadonlySet<string> = new Set([
  "gap-promote",
  "pulse-session-end",
  "session-capture",
]);

/**
 * Wait for the missing tree of `root` as long as the hook named `hook` can
 * spare, while a process of its own installs it through `entry`
 * ({@link INSTALL_ONLY}). A host that ends the hook at its limit does not
 * end the install, so a later hook finds the tree. Answers whether the tree
 * is there; the launcher runs the hook either way, for some need no package.
 */
export async function waitForDependencyTree(
  root: string,
  entry: string,
  hook: string,
  env: NodeJS.ProcessEnv,
): Promise<boolean> {
  if (!dependencyTreeMissing(root, env)) return true;
  const wait = SESSION_END_HOOKS.has(hook) ? SESSION_END_WAIT_MS : HOOK_WAIT_MS;
  const deadline = Date.now() + wait;
  const argv = ["run", ...bunStartFlags(root, process.platform), entry, INSTALL_ONLY];
  let failed = false;
  spawn(process.execPath, argv, { cwd: root, detached: true, stdio: "ignore", windowsHide: true })
    .on("error", () => (failed = true))
    .on("exit", (code) => (failed = code !== 0))
    .unref();
  while (dependencyTreeMissing(root, env)) {
    if (failed) {
      process.stderr.write(
        "o2b-hook: the packages of this checkout could not be installed; " +
          `run 'bun ${DEPENDENCY_INSTALL_ARGS.join(" ")}' in ${root}\n`,
      );
      return false;
    }
    if (Date.now() >= deadline) return false;
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  return true;
}
