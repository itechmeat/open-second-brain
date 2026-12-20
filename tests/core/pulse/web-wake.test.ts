import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The wake channel of the watch service (design D13, "Revision and live
 * update"; spec `pulse-watch` "A local board write wakes the service";
 * scenario A17): a board write and the end of a session on this machine
 * write one byte to the channel in the device-local pulse state, without
 * waiting and failing nothing when no service listens; the service hears
 * each byte at once. The service's check on a byte, and the board
 * document that follows, are pinned with the service in
 * `watch-web.test.ts`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { PULSE_STATE_DIR } from "../../../src/core/pulse/constants.ts";
import { pulseSessionEnd, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import {
  listenPulseWake,
  pokePulseWake,
  type PulseWakeChannel,
} from "../../../src/core/pages/pulse/web-wake.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { machines, raiseOn, writeOn, type Machine } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { on } from "./fixtures/store-on.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const channels: PulseWakeChannel[] = [];
afterEach(() => {
  for (const c of channels.splice(0)) c.close();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const caller: PulseCaller = {
  project: repoProject("sample-notes-box"),
  agent: "agent-one",
  session: "wake-session-1",
  authority: "agent",
};

/** A channel that counts the bytes it hears. */
function listen(stateDir: string): { channel: PulseWakeChannel; heard: () => number } {
  let heard = 0;
  const channel = listenPulseWake(stateDir, () => {
    heard += 1;
  });
  if (channel === null) throw new Error("no wake channel could be made");
  channels.push(channel);
  return { channel, heard: () => heard };
}

/** Wait until `done` holds, up to `ms`. */
async function until(done: () => boolean, ms = 1000): Promise<boolean> {
  const end = Date.now() + ms;
  // oxlint-disable-next-line no-await-in-loop -- a poll
  while (!done() && Date.now() < end) await Bun.sleep(10);
  return done();
}

const stateDirOf = (m: Machine): string =>
  openStore({ root: m.root, device: m.device }).deviceStateDir;

describe("no service listens", () => {
  test("a poke writes nothing, makes no file, waits for nothing and fails nothing", () => {
    const dir = mkTemp("o2b-pulse-wake-none-");
    const started = performance.now();
    for (let i = 0; i < 100; i += 1) pokePulseWake(dir);
    expect(performance.now() - started).toBeLessThan(250);
    expect(readdirSync(dir)).toEqual([]);
  });

  test("a channel left by a service that ended takes no byte", () => {
    const dir = mkTemp("o2b-pulse-wake-ended-");
    const { channel } = listen(dir);
    channel.close();
    expect(() => pokePulseWake(dir)).not.toThrow();
  });

  // The channel is a file of the state folder on POSIX only; on Windows it is a system pipe.
  test.skipIf(process.platform === "win32")(
    "a regular file where the channel lives is never written",
    () => {
      const dir = mkTemp("o2b-pulse-wake-file-");
      const { channel } = listen(dir);
      channel.close();
      const states = join(dir, PULSE_STATE_DIR);
      const path = join(states, readdirSync(states)[0] ?? "wake");
      writeFileSync(path, "");
      pokePulseWake(dir);
      expect(Bun.file(path).size).toBe(0);
    },
  );

  test("a board write answers as before", () => {
    const [m] = machines(stores, "dev-a") as [Machine];
    expect(raiseOn(m, caller, "No service")).toBe("snb1");
  });
});

describe("a service listens", () => {
  test.skipIf(process.platform === "win32")(
    "every poke is heard at once, and a closed channel leaves no file behind",
    async () => {
      const dir = mkTemp("o2b-pulse-wake-heard-");
      const { channel, heard } = listen(dir);
      pokePulseWake(dir);
      expect(await until(() => heard() >= 1)).toBe(true);
      pokePulseWake(dir);
      expect(await until(() => heard() >= 2)).toBe(true);
      channel.close();
      expect(existsSync(join(dir, PULSE_STATE_DIR, "wake"))).toBe(false);
    },
  );

  test("a board write on this machine pokes the channel", async () => {
    const [m] = machines(stores, "dev-a") as [Machine];
    const { heard } = listen(stateDirOf(m));
    raiseOn(m, caller, "Heard");
    expect(await until(() => heard() >= 1)).toBe(true);
  });

  test("the end of a session pokes the channel after its record", async () => {
    const [m] = machines(stores, "dev-a") as [Machine];
    writeOn(m, caller, withChangeText({ lines: { now: "Working" } }));
    const { heard } = listen(stateDirOf(m));
    const outcome = on(m.root, m.device, () =>
      pulseSessionEnd({ view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() }),
    );
    expect(outcome).toBe("recorded");
    expect(await until(() => heard() >= 1)).toBe(true);
  });

  test("a refused write pokes nothing", async () => {
    const [m] = machines(stores, "dev-a") as [Machine];
    const { heard } = listen(stateDirOf(m));
    const answer = writeOn(m, caller, {
      changes: [{ action: "raise", kind: "notice", summary: "No sentence" }],
    });
    expect(answer.status).toBe("refused");
    await Bun.sleep(100);
    expect(heard()).toBe(0);
  });
});
