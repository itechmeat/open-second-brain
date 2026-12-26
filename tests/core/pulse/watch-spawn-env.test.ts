/**
 * The environment a detached start of the pulse watch service gets
 * (`pulseWatchSpawnEnv`, `src/core/pages/pulse/watch.ts`): the machine config it
 * read, and, when the service is to run as the shared MCP process, the
 * switch, the runtime's heap timer off and the stand-in mark, whatever the
 * starting shell says. `o2b update` restarts a watch a shared process ran
 * this way, so a shell without the switch never starts a service of its
 * own beside the installer's unit.
 */

import { describe, expect, test } from "bun:test";

import { pulseWatchSpawnEnv } from "../../../src/core/pages/pulse/watch.ts";

describe("the environment of a detached start of the watch service", () => {
  test("a start for the shared process carries the switch, the heap timer and the stand-in mark", () => {
    const env = pulseWatchSpawnEnv(
      { PATH: "/bin", VAULT_AGENT_NAME: "agent-a", CLAUDE_CODE_SESSION_ID: "s-a" },
      { configPath: "/c.yaml", shared: true },
    );
    expect(env).toEqual({
      PATH: "/bin",
      OPEN_SECOND_BRAIN_CONFIG: "/c.yaml",
      OPEN_SECOND_BRAIN_SHARED_SERVER: "on",
      BUN_GC_TIMER_DISABLE: "1",
      O2B_PULSE_WATCH_STAND_IN: "1",
    });
  });

  test("the caller's answer decides, whatever the variable holds, and is written as the word on", () => {
    for (const said of [undefined, "1", "ono"]) {
      const env = pulseWatchSpawnEnv({ OPEN_SECOND_BRAIN_SHARED_SERVER: said }, { shared: true });
      expect(env).toEqual({
        OPEN_SECOND_BRAIN_SHARED_SERVER: "on",
        BUN_GC_TIMER_DISABLE: "1",
        O2B_PULSE_WATCH_STAND_IN: "1",
      });
    }
    expect(
      pulseWatchSpawnEnv({ OPEN_SECOND_BRAIN_SHARED_SERVER: "on" }, { shared: false }),
    ).toBeNull();
  });

  test("a start of the service of its own changes nothing but the config it read", () => {
    expect(pulseWatchSpawnEnv({ PATH: "/bin" }, { shared: false })).toBeNull();
    expect(pulseWatchSpawnEnv({ PATH: "/bin" }, { configPath: "/c.yaml", shared: false })).toEqual({
      PATH: "/bin",
      OPEN_SECOND_BRAIN_CONFIG: "/c.yaml",
    });
  });
});
