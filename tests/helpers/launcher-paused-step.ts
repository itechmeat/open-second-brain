/**
 * Child process of the launcher's interleaving tests: one step of the
 * launcher (`keepLauncher`, `installCli` or `uninstallCli`) that stops at a
 * point the test names and goes on only when the test says so, so a race is
 * reproduced as an exact interleaving, never by timing.
 *
 * The one argument is a JSON {@link StepSpec}. The pause wraps one file
 * call of `node:fs` (through `mock.module`, before the product's modules are
 * loaded): at the `nth` call whose path starts with `prefix` (or is exactly
 * `prefix`, with `exact`), the child writes `paused` as a line to standard
 * error and blocks on reading the FIFO `resume` until the test writes to
 * it; `when` says whether the real call runs before or after the pause, and
 * `fail` replaces the real call after the pause by an error with that code
 * (a Windows sharing violation, say). With `pauseAfterLock`, the child
 * stops instead right after `proper-lockfile` gave it the lock, before the
 * step does anything with it. A child that is blocked there runs no timer,
 * so the lock's heartbeat stops as it would for a stopped process. With
 * `exitAfterResume`, the resumed child exits at once, holding what it held,
 * so only the clean-up at the process's exit releases it.
 *
 * With `signalLock`, the child writes `lock` as a line to standard error
 * each time it asks `proper-lockfile` for the lock, and `refused` when that
 * attempt finds the lock held, so the test knows the step met another's
 * lock before the test lets the other go on. The step's result is printed
 * as JSON on standard output.
 */
import { mock } from "bun:test";
import * as realFs from "node:fs";

import type { PlatformDirsEnv } from "../../src/core/runtime/platform-dirs.ts";

export interface StepPause {
  /** The `node:fs` function to stop at. */
  readonly call: "writeFileSync" | "symlinkSync" | "rmSync" | "renameSync";
  /** The path the call names starts with this. */
  readonly prefix: string;
  /** The path the call names is exactly `prefix`. */
  readonly exact?: boolean;
  /** Which matching call stops (1 for the first). */
  readonly nth?: number;
  /** Whether the real call runs before the pause ("after") or after it ("before"). */
  readonly when: "before" | "after";
  /** With `when: "before"`: after the pause the call throws an error of this code instead. */
  readonly fail?: string;
}

export interface StepSpec {
  readonly action: "keep" | "install" | "uninstall";
  readonly root?: string;
  readonly running?: string;
  readonly trigger?: "session-start" | "install-cli" | "update";
  readonly home: string;
  readonly data: string;
  readonly bin: string;
  readonly platform?: string;
  readonly pause?: StepPause;
  /** Stop right after `proper-lockfile` gave the step the lock, instead of at a file call. */
  readonly pauseAfterLock?: boolean;
  /** The FIFO the paused child reads until the test writes to it. */
  readonly resume?: string;
  /** Exit at once when resumed, without finishing the step or releasing its lock. */
  readonly exitAfterResume?: boolean;
  readonly signalLock?: boolean;
}

const spec = JSON.parse(process.argv[2] ?? "{}") as StepSpec;

/** Which argument of the call names the path it acts on (a rename: its target). */
const PATH_ARGUMENT: Record<StepPause["call"], number> = {
  writeFileSync: 0,
  symlinkSync: 1,
  rmSync: 0,
  renameSync: 1,
};

/** Says `paused` and waits until the test writes to the FIFO `resume`. */
function pauseHere(): void {
  realFs.writeSync(2, "paused\n");
  realFs.readFileSync(spec.resume!);
  if (spec.exitAfterResume === true) process.exit(0);
}

/** An error such as `node:fs` throws, with `code`. */
function errnoError(code: string, path: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: injected by the test, '${path}'`), { code, path });
}

/** Whether `error` is the answer of a lock another holder has. */
function isHeld(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ELOCKED";
}

if (spec.pause !== undefined) {
  const pause = spec.pause;
  const real = realFs[pause.call] as (...args: unknown[]) => unknown;
  let seen = 0;
  const wrapped = (...args: unknown[]): unknown => {
    const path = String(args[PATH_ARGUMENT[pause.call]]);
    const matches = pause.exact === true ? path === pause.prefix : path.startsWith(pause.prefix);
    if (!matches) return real(...args);
    seen += 1;
    if (seen !== (pause.nth ?? 1)) return real(...args);
    if (pause.when === "before") {
      pauseHere();
      if (pause.fail !== undefined) throw errnoError(pause.fail, path);
      return real(...args);
    }
    const result = real(...args);
    pauseHere();
    return result;
  };
  const replaced = { ...realFs, [pause.call]: wrapped };
  mock.module("node:fs", () => ({ ...replaced, default: replaced }));
}

if (spec.signalLock === true || spec.pauseAfterLock === true) {
  const lockfile = (await import("proper-lockfile")).default;
  const say = (line: string): void => {
    if (spec.signalLock === true) realFs.writeSync(2, `${line}\n`);
  };
  let pausedOnce = false;
  /** Stops once, the first time the lock is this child's. */
  const afterTaken = (): void => {
    if (spec.pauseAfterLock !== true || pausedOnce) return;
    pausedOnce = true;
    pauseHere();
  };
  const lock = async (...args: Parameters<typeof lockfile.lock>) => {
    say("lock");
    let release: Awaited<ReturnType<typeof lockfile.lock>>;
    try {
      release = await lockfile.lock(...args);
    } catch (error) {
      if (isHeld(error)) say("refused");
      throw error;
    }
    afterTaken();
    return release;
  };
  const lockSync = (...args: Parameters<typeof lockfile.lockSync>) => {
    say("lock");
    let release: ReturnType<typeof lockfile.lockSync>;
    try {
      release = lockfile.lockSync(...args);
    } catch (error) {
      if (isHeld(error)) say("refused");
      throw error;
    }
    afterTaken();
    return release;
  };
  const signalled = { ...lockfile, lock, lockSync };
  mock.module("proper-lockfile", () => ({ ...signalled, default: signalled }));
}

const dirs: PlatformDirsEnv = {
  platform: spec.platform ?? process.platform,
  home: spec.home,
  env: { HOME: spec.home, XDG_DATA_HOME: spec.data, LOCALAPPDATA: spec.data },
};

let result: unknown;
if (spec.action === "keep") {
  const { keepLauncher } = await import("../../src/cli/launcher.ts");
  result = await keepLauncher({
    root: spec.root!,
    running: spec.running!,
    trigger: spec.trigger ?? "session-start",
    dirs,
    bindir: spec.bin,
  });
} else if (spec.action === "install") {
  const { installCli } = await import("../../src/cli/install-cli.ts");
  result = await installCli({
    bindir: spec.bin,
    dirs,
    root: spec.root!,
    running: spec.running!,
    cwd: null,
  });
} else {
  const { uninstallCli } = await import("../../src/cli/install-cli.ts");
  result = await uninstallCli({ bindir: spec.bin, dirs });
}
process.stdout.write(JSON.stringify(result) + "\n");
