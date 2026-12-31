/**
 * A scratch machine for the tests of the session capture hook: its home, its
 * configuration, its store or vault, its state and its temporary folder lie
 * under one parent, and the real hook runs there as a process of its own.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  captureOutboxDir,
  captureWorkerWanted,
} from "../../../src/core/delivery/anticipatory-queue.ts";
import { processStartIdentity } from "../../../src/core/runtime/index.ts";
import { STORE_DUAL_WRITE_ENV, STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { makeStoreEnv, type StoreEnv } from "../../core/store/fixtures/store-env.ts";
import { markedProcessesEnded, noteMarked, PROCESS_MARK_ENV } from "../../helpers/process-mark.ts";
import { parkedIn, waitingIn } from "../../core/delivery/fixtures/outbox.ts";

/** Who holds a lock, as its record says. */
const THE_TEST = "the-test";

export const CAPTURE_HOOK = join(import.meta.dir, "..", "..", "..", "hooks", "session-capture.ts");

export interface CaptureMachine extends StoreEnv {
  readonly outbox: string;
  readonly temp: string;
  /** The variables every process of this machine starts with, and no other. */
  readonly env: Record<string, string>;
}

/**
 * A machine whose brain is the store, or one with a vault. It also sets the
 * variables of this process that say where a brain lies, so a test can read
 * what the hook left; `cleanup` restores them.
 */
export function makeCaptureMachine(
  brain: "store" | "vault",
  partitions: ReadonlyArray<"shared" | "private"> = ["shared", "private"],
): CaptureMachine {
  const env = makeStoreEnv(
    `o2b-capture-${brain}-`,
    brain === "store" ? { legacyTree: false, partitions } : { dualWrite: false, partitions },
  );
  const home = join(env.parent, "home");
  const temp = join(env.parent, "temp");
  const work = join(env.parent, "work");
  for (const dir of [home, temp, work]) mkdirSync(dir, { recursive: true });
  const dual = process.env[STORE_DUAL_WRITE_ENV];
  return {
    ...env,
    outbox: captureOutboxDir(),
    temp,
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: home,
      USERPROFILE: home,
      APPDATA: join(env.parent, "roaming"),
      LOCALAPPDATA: join(env.parent, "state"),
      XDG_CONFIG_HOME: join(env.parent, "xdg-config"),
      XDG_DATA_HOME: join(env.parent, "xdg-data"),
      XDG_STATE_HOME: join(env.parent, "state"),
      XDG_CACHE_HOME: join(env.parent, "xdg-cache"),
      TMPDIR: temp,
      TEMP: temp,
      TMP: temp,
      OPEN_SECOND_BRAIN_CONFIG: env.configPath,
      [STORE_ROOT_ENV]: env.storeRoot,
      O2B_DEVICE_ID: "dev-a",
      VAULT_AGENT_NAME: "tester",
      [PROCESS_MARK_ENV]: env.parent,
      ...(dual === undefined ? {} : { [STORE_DUAL_WRITE_ENV]: dual }),
    },
  };
}

export interface HookRun {
  readonly stdout: string;
  readonly stderr: string;
  readonly exit: number;
  readonly ms: number;
}

export interface HookOptions {
  readonly env?: Readonly<Record<string, string>>;
  readonly args?: ReadonlyArray<string>;
  readonly preloads?: ReadonlyArray<string>;
  readonly cwd?: string;
  /** Another hook file than the session capture. */
  readonly hook?: string;
  /** What stands on standard input when it is no JSON document. */
  readonly raw?: string;
}

/** Start the hook and hand it `payload`, without waiting for it. */
export function startHook(
  machine: CaptureMachine,
  payload: unknown,
  options: HookOptions = {},
): Bun.Subprocess<"pipe", "pipe", "pipe"> {
  const preloads = (options.preloads ?? []).flatMap((path) => ["--preload", path]);
  const hook = options.hook ?? CAPTURE_HOOK;
  const proc = Bun.spawn([process.execPath, "run", ...preloads, hook, ...(options.args ?? [])], {
    cwd: options.cwd ?? join(machine.parent, "work"),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...machine.env, ...options.env },
  });
  noteMarked(machine.parent, proc.pid);
  proc.stdin.write(options.raw ?? JSON.stringify(payload));
  void proc.stdin.end();
  return proc;
}

/** Run the hook to its end, as a host that waits for it. */
export async function runHook(
  machine: CaptureMachine,
  payload: unknown,
  options: HookOptions = {},
): Promise<HookRun> {
  const started = performance.now();
  const proc = startHook(machine, payload, options);
  const [stdout, stderr, exit] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, exit, ms: performance.now() - started };
}

/** What a host sees of the hook, whatever became of the event. */
export const SILENT = { stdout: "", stderr: "", exit: 0 };

export const seenByHost = ({ stdout, stderr, exit }: HookRun): Omit<HookRun, "ms"> => ({
  stdout,
  stderr,
  exit,
});

/** How long a test waits for a worker to finish. */
const SETTLE_MS = 20_000;

export async function waitFor(check: () => boolean, timeoutMs = SETTLE_MS): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return true;
    // oxlint-disable-next-line no-await-in-loop -- polling, sequential by design
    await Bun.sleep(25);
  }
  return check();
}

/** Whether every entry left the outbox and its worker is gone. */
export function settled({ outbox }: CaptureMachine): boolean {
  return waitingIn(outbox).length === 0 && workerGone(outbox);
}

/**
 * Resolve once every process started with the environment `env` has ended,
 * the worker a hook left behind included: one that still runs would write
 * into a folder the test removes. `env` carries its mark
 * (`tests/helpers/process-mark.ts`); where the system shows neither marks nor
 * who started a process, the worker's lock tells.
 */
export async function processesEnded(
  env: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  const mark = env[PROCESS_MARK_ENV];
  const home = env["HOME"] ?? env["USERPROFILE"];
  if (mark === undefined || home === undefined) throw new Error("no mark, or no home folder");
  await markedProcessesEnded(mark, SETTLE_MS);
  const outbox = captureOutboxDir({ platform: process.platform, home, env });
  await waitFor(() => workerGone(outbox));
}

/** End the machines of one test, the last one first: each puts back the variables the one before it set. */
export async function cleanUpMachines(machines: CaptureMachine[]): Promise<void> {
  for (const made of machines.splice(0).toReversed()) {
    // oxlint-disable-next-line no-await-in-loop -- one machine at a time
    await processesEnded(made.env);
    made.cleanup();
  }
}

/**
 * Whether no worker holds the outbox `outbox`. One that has not taken its
 * lock yet is not seen: a test that needs its end waits for
 * {@link processesEnded}.
 */
function workerGone(outbox: string): boolean {
  return captureWorkerWanted(outbox);
}

/** Record this process, which runs, as the outbox's worker: hooks start none. Returns its end. */
export function holdWorkerLock({ outbox }: CaptureMachine): () => void {
  const locks = join(outbox, "locks");
  mkdirSync(locks, { recursive: true, mode: 0o700 });
  const holder = join(locks, "worker.holder");
  writeFileSync(
    holder,
    JSON.stringify({
      pid: process.pid,
      started: processStartIdentity(process.pid),
      at: Date.now(),
      token: THE_TEST,
    }),
  );
  return () => unlinkSync(holder);
}

/** The text of every file of the outbox, its parked entries and notes included. */
export function outboxText({ outbox }: CaptureMachine): string {
  const files = [
    ...(existsSync(outbox) ? readdirSync(outbox) : []).map((name) => join(outbox, name)),
    ...parkedIn(outbox).map((name) => join(outbox, "parked", name)),
  ];
  return files
    .filter((path) => /\.(json|tmp|note)$/.test(path))
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
}
