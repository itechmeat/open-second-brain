/**
 * `o2b brain pulse open` (design D10.2, D13; spec `pulse-web` "The watch
 * service serves the live web page", "The page opens by command";
 * scenarios A16, A17): it starts the watch service detached when none
 * answers for this store, waits until it serves, prints the address and
 * opens it with the opener the board's pages open with
 * (`board_open_command`, here a fake opener that writes down what it was
 * given, so no browser ever starts); it opens nothing when the page is off
 * or its listener failed. Every service a run starts is stopped by its
 * own pid.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { processAlive } from "../../src/core/store-migration/holder-liveness.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import type { TestStore } from "../helpers/test-store.ts";
import { setMachineKeys } from "../core/pulse/fixtures/watch.ts";
import {
  cliMachine,
  openedTargets,
  servicePid,
  spawnWatch,
  stopPid,
  type CliMachine,
} from "./fixtures/pulse-watch.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const started: number[] = [];
afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- each service stops before its store goes
  for (const pid of started.splice(0)) await stopPid(pid);
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

/** A fake opener that writes each target it is given into a file; its command line and that file. */
function fakeOpener(): { readonly command: string; readonly file: string } {
  const dir = mkTemp("osb-pulse-open-opener-");
  const file = join(dir, "opened.txt");
  const script = join(dir, "open.sh");
  writeFileSync(script, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${file}'\n`);
  chmodSync(script, 0o755);
  return { command: JSON.stringify([script, "{target}"]), file };
}

/** `o2b brain pulse open` on `m`, in a process of its own, with the fake opener. */
async function open(m: CliMachine, opener: { readonly command: string }) {
  const result = await runCli(["brain", "pulse", "open"], {
    env: { ...m.env, OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND: opener.command },
    subprocess: true,
  });
  const pid = servicePid(m);
  if (pid !== null && pid !== process.pid && !started.includes(pid)) started.push(pid);
  return result;
}

describe.skipIf(process.platform === "win32")("o2b brain pulse open", () => {
  test("starts the service detached, prints the address and opens it", async () => {
    const m = cliMachine(stores, mkTemp, { writer: true });
    const opener = fakeOpener();
    const result = await open(m, opener);
    const address = `http://127.0.0.1:${m.port}/`;
    expect({ code: result.returncode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
    expect(result.stdout).toContain(address);
    expect(openedTargets(opener.file)).toEqual([address]);
    // The service runs on after the command ended, and serves the page.
    const pid = servicePid(m);
    expect(pid).not.toBeNull();
    expect(processAlive(pid!)).toBe(true);
    expect((await fetch(`${address}board.json`)).status).toBe(200);

    // A second open finds it and starts no other.
    const again = await open(m, opener);
    expect(again.returncode).toBe(0);
    expect(servicePid(m)).toBe(pid);
    expect(openedTargets(opener.file)).toEqual([address, address]);
  });

  test("opens nothing and starts nothing when the page is off", async () => {
    const m = cliMachine(stores, mkTemp, { keys: { pulse_web: "off" } });
    const opener = fakeOpener();
    const result = await open(m, opener);
    expect(result.returncode).toBe(0);
    expect(result.stdout).toContain("pulse_web");
    expect(openedTargets(opener.file)).toEqual([]);
    expect(servicePid(m)).toBeNull();
  });

  test("a service that has not taken pulse_web: on yet says when it will, and nothing is opened", async () => {
    const m = cliMachine(stores, mkTemp, {
      keys: { pulse_web: "off", pulse_watch_interval_s: "3600" },
    });
    const watch = await spawnWatch(m);
    started.push(watch.proc.pid);
    setMachineKeys(m, { pulse_watch_interval_s: "3600" });
    const opener = fakeOpener();
    const result = await open(m, opener);
    expect(result.returncode).toBe(0);
    expect(result.stdout).toContain("it takes the change within 3600 s");
    expect(openedTargets(opener.file)).toEqual([]);
  });

  test("exits 0 and opens no tab when the listener failed", async () => {
    const m = cliMachine(stores, mkTemp, { keys: { pulse_web_bind: "192.0.2.10" } });
    const opener = fakeOpener();
    const result = await open(m, opener);
    expect(result.returncode).toBe(0);
    expect(result.stdout).toContain("could not listen");
    expect(result.stdout).toContain("pulse_web_token");
    expect(openedTargets(opener.file)).toEqual([]);
    // The service runs all the same: the Markdown page keeps following the board.
    expect(servicePid(m)).not.toBeNull();
  });
});
