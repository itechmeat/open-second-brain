/**
 * Test helper of the command-line tests of the pulse board's watch
 * service: a machine (a test store, a device, a machine config naming a
 * view folder, the view writer role when asked, the page's port remembered
 * as a free loopback port), the environment its processes run with, the
 * service run as `o2b brain pulse watch` in a process of its own, and a
 * stop of a process by its own pid. Every folder comes from the caller's
 * temp helper and every store goes onto the caller's list.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { pulseWatchFiles, readPulseWatchState } from "../../../src/core/pulse/watch.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { processAlive } from "../../../src/core/store-migration/holder-liveness.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import {
  rememberFreePort,
  until,
  watchedMachine,
  type Watched,
} from "../../core/pulse/fixtures/watch.ts";

/** The command line's entry point. */
const CLI_ENTRY = resolve(import.meta.dir, "..", "..", "..", "src", "cli", "main.ts");

/** A machine the command line runs on. */
export interface CliMachine extends Watched {
  /** The environment of every process of the machine. */
  readonly env: Record<string, string>;
  /** The page's remembered port. */
  readonly port: number;
}

/** A machine with the machine config's further `keys`; `writer` makes it the view writer. */
export function cliMachine(
  stores: TestStore[],
  mkTemp: (prefix: string) => string,
  options: { readonly writer?: boolean; readonly keys?: Readonly<Record<string, string>> } = {},
): CliMachine {
  const w = watchedMachine(stores, mkTemp, "dev-a", options);
  const port = rememberFreePort(w.store);
  const env: Record<string, string> = {
    [STORE_ROOT_ENV]: w.machine.root,
    O2B_DEVICE_ID: w.machine.device,
    OPEN_SECOND_BRAIN_CONFIG: w.config,
    HOME: mkTemp("o2b-pulse-watch-home-"),
  };
  return { ...w, env, port };
}

/** The whole environment of a process of `m`: this process's sandbox and `m`'s variables. */
export function processEnv(m: CliMachine, extra: Record<string, string> = {}) {
  return { ...process.env, ...m.env, ...extra } as Record<string, string>;
}

/** A watch service run as its own process. */
export interface WatchProcess {
  readonly proc: ReturnType<typeof Bun.spawn>;
  /** Everything it wrote on standard output so far. */
  stdout(): string;
}

/** Run `o2b brain pulse watch` on `m` until the service names its listener's state. */
export async function spawnWatch(
  m: CliMachine,
  extra: Record<string, string> = {},
): Promise<WatchProcess> {
  const proc = Bun.spawn([process.execPath, "run", CLI_ENTRY, "brain", "pulse", "watch"], {
    env: processEnv(m, extra),
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  let exited = false;
  void proc.exited.then(() => {
    exited = true;
  });
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stdout as ReadableStream<Uint8Array>) {
      out += decoder.decode(chunk, { stream: true });
    }
  })();
  const ready = (): boolean => {
    const state = readPulseWatchState(pulseWatchFiles(m.store).state);
    return state !== null && state.pid === proc.pid && state.web !== "starting";
  };
  await until(() => exited || ready(), 30_000);
  if (!ready()) {
    proc.kill("SIGKILL");
    throw new Error(`the watch service did not start: ${await new Response(proc.stderr).text()}`);
  }
  return { proc, stdout: () => out };
}

/** Stop process `pid` by its own pid and wait until it is gone. */
export async function stopPid(pid: number): Promise<void> {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return;
  }
  if (!(await until(() => !processAlive(pid), 10_000))) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // gone meanwhile
    }
    await until(() => !processAlive(pid), 5000);
  }
}

/** The pid the state file of `m`'s service names, `null` when none. */
export function servicePid(m: CliMachine): number | null {
  return readPulseWatchState(pulseWatchFiles(m.store).state)?.pid ?? null;
}

/** The lines a fake opener wrote, `[]` when it never ran. */
export function openedTargets(file: string): string[] {
  try {
    return readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line !== "");
  } catch {
    return [];
  }
}
