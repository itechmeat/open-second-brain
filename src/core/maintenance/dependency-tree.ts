/**
 * Whether this checkout's dependency tree is present, by the launcher's
 * own rule, and its installation when it is not. A marketplace replacement
 * can bring the checkout without `node_modules`; `scripts/_bun-precheck.sh`
 * stats one probe file there and starts the bootstrap entry when it is
 * missing. The probe is read out of that script, so the launcher, a direct
 * self-spawn (`o2b-command.ts`) and a hook ({@link waitForDependencyTree})
 * decide alike; `O2B_SKIP_DEP_BOOTSTRAP`
 * opts out, as there. A package manager's own install, a root inside a
 * `node_modules` folder, is never missing its tree: the packages lie beside
 * it, not in it.
 *
 * Several starts can meet the missing tree at once: the hooks of a session
 * start, the host's tool servers, a command. All of them install through
 * here: one does, under a claim file, and the others wait for it. It
 * installs what the product runs with and no development package, in a
 * folder of its own beside the tree, and moves the finished tree in with
 * one rename, so nobody ever loads half of one.
 *
 * An install that fails, or that a hook waited for in vain, leaves a dated
 * mark. While the mark is fresh a hook does not wait again, so a machine
 * that cannot reach the registry pays for it once in a while and not at
 * every prompt. A command does not look at the mark: it cannot run without
 * the packages.
 *
 * No import here needs the tree: the bootstrap entry loads this module
 * before the tree exists.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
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
import { dirname, join } from "node:path";

import { bunStartFlags } from "../paths/index.ts";

/** The launcher's precheck, relative to the checkout. */
export const PRECHECK_SCRIPT = join("scripts", "_bun-precheck.sh");

/** What a person runs in the checkout when the tree cannot be installed from here, after `bun`. */
export const DEPENDENCY_INSTALL_ARGS = Object.freeze(["install", "--frozen-lockfile"]);

/** What an install here runs after `bun`: the same, without the development packages. */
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

/** The install as a process of its own, in the environment `env`. */
export const installIn =
  (env: NodeJS.ProcessEnv): InstallRunner =>
  (argv, cwd) =>
    spawnSync(argv[0]!, argv.slice(1), {
      cwd,
      // It ends with the process that started it, also when that one is killed
      // while the registry gives no answer. A Bun before 1.3.14 does not know the name.
      env: { ...env, BUN_FEATURE_FLAG_NO_ORPHANS: "1" },
      // Never stdout: an MCP child serves JSON-RPC there.
      stdio: ["ignore", 2, 2],
      windowsHide: true,
    }).status ?? 1;

/** The claim of the one process that installs, in the checkout: its process number. */
export const INSTALL_CLAIM = ".deps-install.lock";

/** The folder that process installs in, before its process number. */
export const INSTALL_FOLDER = ".deps-install-";

/** The mark an install that did not come to its end leaves, in the checkout. */
export const INSTALL_FAILED = ".deps-install.failed";

/** How long after such a mark a hook does not wait for the packages. */
export const FAILED_PAUSE_MS = 5 * 60_000;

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

/**
 * Remove the folders of installs whose process is gone. Under an older Bun
 * the `bun install` of a killed one may still write there; what it wrote
 * meanwhile goes with the next install.
 */
function removeLeftFolders(root: string): void {
  for (const name of readdirSync(root)) {
    if (!name.startsWith(INSTALL_FOLDER)) continue;
    const pid = Number.parseInt(name.slice(INSTALL_FOLDER.length), 10);
    if (pid > 0 && processAlive(pid)) continue;
    try {
      rmSync(join(root, name), { recursive: true, force: true });
    } catch {
      // Still written to. Nobody loads anything from there.
    }
  }
}

/** Leave the mark that the packages could not be installed; without it a hook only waits again. */
function markFailed(root: string): void {
  try {
    writeFileSync(join(root, INSTALL_FAILED), `${new Date().toISOString()}\n`);
  } catch {
    // A checkout nobody may write to is told apart before any wait.
  }
}

/**
 * Move the packages of `from` into `tree`, a tree that an install left
 * unfinished and that may hold packages of another one. The package of the
 * probe goes last, so the tree counts as there only when all of it is.
 * What stood in a package's place goes into `aside`.
 */
function fillTree(from: string, tree: string, aside: string, probe: string): void {
  const scoped = (name: string) => readdirSync(join(from, name)).map((inner) => join(name, inner));
  const names = readdirSync(from).flatMap((name) => (name.startsWith("@") ? scoped(name) : [name]));
  mkdirSync(aside);
  for (const name of [...names.filter((one) => one !== probe), probe]) {
    const place = join(tree, name);
    if (existsSync(place)) {
      // The commands of the packages that stay.
      if (name === ".bin") continue;
      renameSync(place, join(aside, String(names.indexOf(name))));
    }
    mkdirSync(dirname(place), { recursive: true });
    renameSync(join(from, name), place);
  }
}

/**
 * Install the missing tree of `root` once, or answer `"held"` while
 * another process does. Otherwise the exit code of the install; 0 means
 * the tree is there. `args` is what the install runs after `bun`.
 */
export function installDependencyTree(
  root: string,
  run: InstallRunner,
  args: ReadonlyArray<string> = PRODUCT_INSTALL_ARGS,
): "held" | number {
  const claim = join(root, INSTALL_CLAIM);
  if (!takeClaim(claim)) return "held";
  const folder = join(root, `${INSTALL_FOLDER}${process.pid}`);
  const tree = join(root, "node_modules");
  const missing = () => dependencyTreeMissing(root, {});
  let done = false;
  try {
    removeLeftFolders(root);
    // A tree without the probe: an install by hand is under way, or one was stopped there.
    while (missing() && ageOf(tree) < UNFINISHED_TREE_MS) sleep(POLL_MS);
    done = !missing();
    if (done) return 0;
    mkdirSync(folder);
    for (const name of INSTALL_INPUTS) {
      if (existsSync(join(root, name))) {
        cpSync(join(root, name), join(folder, name), { recursive: true });
      }
    }
    const code = run([process.execPath, ...args], folder);
    if (code !== 0) return code;
    const installed = join(folder, "node_modules");
    if (!missing()) {
      // Installed by hand meanwhile.
    } else if (existsSync(tree)) {
      fillTree(installed, tree, join(folder, "aside"), probeFor(root)!.split("/")[1]!);
    } else renameSync(installed, tree);
    done = true;
    return 0;
  } finally {
    if (done) rmSync(join(root, INSTALL_FAILED), { force: true });
    else markFailed(root);
    rmSync(folder, { recursive: true, force: true });
    rmSync(claim, { force: true });
  }
}

/** Whether this account may write in the checkout, which every install needs. */
function mayWrite(root: string): boolean {
  try {
    accessSync(root, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Why nothing is installed in a checkout of another account, and the two ways that work there. */
function notWritable(root: string): string {
  return (
    `the Open Second Brain checkout at ${root} has no dependency tree, and this account may ` +
    `not write there; let its owner run 'bun ${DEPENDENCY_INSTALL_ARGS.join(" ")}' in it once, ` +
    "or install the package for this account with 'bun add -g open-second-brain'"
  );
}

/**
 * Install the dependency tree of `root` when it is missing, with the
 * runtime of this process (never Bun from PATH), or wait for the process
 * that does. Throws when the install fails, naming what the user can run.
 */
export function ensureDependencyTree(
  root: string,
  env: NodeJS.ProcessEnv,
  run: InstallRunner = installIn(env),
  args: ReadonlyArray<string> = PRODUCT_INSTALL_ARGS,
): void {
  if (!dependencyTreeMissing(root, env)) return;
  const byHand = `bun ${DEPENDENCY_INSTALL_ARGS.join(" ")}`;
  if (!mayWrite(root)) throw new Error(notWritable(root));
  const command = `bun ${args.join(" ")}`;
  process.stderr.write(`o2b: dependency tree missing in this checkout; running '${command}'...\n`);
  let reason: string;
  try {
    let code = installDependencyTree(root, run, args);
    while (code === "held") {
      sleep(POLL_MS);
      if (!dependencyTreeMissing(root, env)) return;
      code = installDependencyTree(root, run, args);
    }
    if (code === 0) return;
    reason = `exit ${code}`;
  } catch (err) {
    reason = (err as Error).message;
  }
  throw new Error(
    `the Open Second Brain checkout at ${root} has no dependency tree and the automatic ` +
      `'${command}' failed (${reason}); run '${byHand}' inside the checkout yourself, then retry`,
  );
}

/** The word after which the bootstrap entry waits for the tree for the hook it names. */
export const WAIT_FOR_HOOK = "--wait-for-hook";

/** The word with which the bootstrap entry installs the tree and does nothing else. */
export const INSTALL_ONLY = "--install-only";

/**
 * The word with which a launcher has the tree there before it goes on;
 * {@link WITH_DEVELOPMENT} after it asks for the development packages too.
 */
export const ENSURE_TREE = "--ensure-tree";
export const WITH_DEVELOPMENT = "--with-development";

/** The hooks that load no package. Nothing waits before one, also where the tree is missing. */
export const PACKAGE_FREE_HOOKS: ReadonlySet<string> = new Set([
  "post-write-reminder",
  "pretool-host-backup",
  "pulse-gate",
]);

/** The wait of a hook, under the 10 seconds a host gives one. */
export const HOOK_WAIT_MS = 7_000;

/** The wait of a hook that also runs at a session's end, where Codex gives 3 seconds. */
export const SESSION_END_WAIT_MS = 2_000;

/**
 * The hooks a host runs at a session's end: the one of `hooks/hooks.json`,
 * and the two beside it that a hooks file of an earlier version still names.
 */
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
 * is there. A fresh mark of a failed install ends the wait before it begins.
 */
export async function waitForDependencyTree(
  root: string,
  entry: string,
  hook: string,
  env: NodeJS.ProcessEnv,
): Promise<boolean> {
  if (PACKAGE_FREE_HOOKS.has(hook) || !dependencyTreeMissing(root, env)) return true;
  if (!mayWrite(root)) {
    process.stderr.write(`o2b-hook: ${notWritable(root)}\n`);
    return false;
  }
  // A mark dated further ahead than that, after the clock was set back, counts as old too.
  if (Math.abs(ageOf(join(root, INSTALL_FAILED))) < FAILED_PAUSE_MS) return false;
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
    if (Date.now() >= deadline) {
      markFailed(root);
      return false;
    }
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  return true;
}
