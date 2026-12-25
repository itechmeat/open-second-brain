/**
 * How the watch service's agent is loaded on macOS (change
 * host-connection-checks, design D7): no load while launchd still knows
 * the label, a failed load tried again a bounded number of times, and a
 * line that names the exact command when the agent stays unloaded. launchd
 * is a fake and its clock moves only when a wait sleeps, so nothing here
 * takes real time and nothing reaches a real launchd.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { keepPulseWatchUnit } from "../../../src/cli/install/pulse-watch-unit.ts";
import type { PlatformDirsEnv } from "../../../src/core/paths/index.ts";
import { shellWord } from "../../../src/core/shell-quote.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  FakeLaunchd,
  machineDirs,
  RecordingRunner,
  SteppedClock,
  unitInput,
  type LaunchdScript,
} from "./fixtures/pulse-watch-unit.ts";

const mkTemp = tempDirs();
const LABEL = "open-second-brain.pulse-watch";
const SERVICE = `gui/501/${LABEL}`;

/** The step for a machine whose agent file differs from the one this version writes. */
function rewrite(script: LaunchdScript, dirs: PlatformDirsEnv = machineDirs(mkTemp, "darwin")) {
  const path = join(dirs.home, "Library", "LaunchAgents", `${LABEL}.plist`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "an agent of an earlier version\n");
  const clock = new SteppedClock();
  const launchd = new FakeLaunchd(clock, script);
  const result = keepPulseWatchUnit(unitInput(dirs, launchd, { clock }));
  return { result, launchd, clock, load: `launchctl bootstrap gui/501 ${shellWord(path)}` };
}

describe("an agent that is loaded again", () => {
  const cases: ReadonlyArray<{
    readonly what: string;
    readonly script: LaunchdScript;
    /** When each load came, in milliseconds after the start. */
    readonly loads: ReadonlyArray<number>;
  }> = [
    { what: "a label that goes at once", script: { runs: 7 }, loads: [0] },
    { what: "a label that stays 300 ms", script: { runs: 7, lingersMs: 300 }, loads: [300] },
    {
      what: "a stop that answers that it is in progress",
      script: { runs: 7, lingersMs: 300, bootoutExit: 36 },
      loads: [300],
    },
    { what: "a label launchd does not know", script: {}, loads: [0] },
    {
      what: "an answer of print that proves nothing",
      script: { runs: 7, printSilentUntil: 500 },
      loads: [500],
    },
    { what: "one failed load", script: { runs: 7, failedLoads: 1 }, loads: [0, 1000] },
    {
      what: "a failed load that leaves the label for a while",
      script: { runs: 7, failedLoads: 1, failedLoadLingersMs: 1500 },
      loads: [0, 1500],
    },
    {
      what: "four failed loads",
      script: { runs: 7, failedLoads: 4 },
      loads: [0, 1000, 2000, 3000, 4000],
    },
    {
      what: "a load that answers an error and starts the agent",
      script: { runs: 7, failedLoads: 1, failedLoadRuns: true },
      loads: [0],
    },
  ];
  for (const { what, script, loads } of cases) {
    test(`${what}: loaded, and never while launchd knows the label`, () => {
      const { result, launchd, clock } = rewrite(script);
      expect(launchd.loadsWhileKnown).toEqual([]);
      expect(launchd.loads).toEqual([...loads]);
      expect(result.action).toBe("updated");
      // No wait goes on once launchd gave the answer it is for.
      expect(clock.now()).toBeLessThan(6000);
    });
  }
});

describe("an agent that stays unloaded", () => {
  test("every load fails: five attempts, and the line names the exact load command", () => {
    const { result, launchd, load } = rewrite({ runs: 7, failedLoads: 99 });
    expect(launchd.loads).toHaveLength(5);
    expect(result.action).toBe("failed");
    expect(result.detail).toContain("Bootstrap failed: 5: Input/output error");
    expect(result.detail).toEndWith(`start it with \`${load}\``);
    expect(result.detail).not.toContain("kickstart");
  });

  test("a home folder with a space: the path in the command is one word of a shell", () => {
    const dirs = {
      ...machineDirs(mkTemp, "darwin"),
      home: join(mkTemp("o2b-launchd-"), "my home"),
    };
    const { result, load } = rewrite({ failedLoads: 99 }, dirs);
    expect(load).toContain("'");
    expect(result.detail).toEndWith(`start it with \`${load}\``);
  });

  test("the label never goes: no load, and the line names the service and what to wait for", () => {
    const { result, launchd, clock, load } = rewrite({ runs: 7, lingersMs: Infinity });
    expect(launchd.loads).toEqual([]);
    expect(clock.now()).toBe(30_000);
    expect(result.action).toBe("failed");
    expect(result.detail).toEndWith(
      `once \`launchctl print ${SERVICE}\` no longer finds it, start it with \`${load}\``,
    );
  });

  test("a refused stop fails at once, with the stop before the load in the line", () => {
    const { result, launchd, clock, load } = rewrite({ runs: 7, bootoutRefused: true });
    expect(launchd.loads).toEqual([]);
    expect(clock.sleeps).toEqual([]);
    expect(result.action).toBe("failed");
    expect(result.detail).toContain("Operation not permitted");
    expect(result.detail).toEndWith(
      `stop it with \`launchctl bootout ${SERVICE}\`, then start it with \`${load}\``,
    );
  });
});

test("a current agent launchd does not know is loaded without a stop, again after a failure", () => {
  const dirs = machineDirs(mkTemp, "darwin");
  keepPulseWatchUnit(unitInput(dirs, new FakeLaunchd(new SteppedClock())));
  const clock = new SteppedClock();
  const launchd = new FakeLaunchd(clock, { failedLoads: 1 });
  expect(keepPulseWatchUnit(unitInput(dirs, launchd, { clock })).action).toBe("kept");
  expect(launchd.loads).toEqual([0, 1000]);
  expect(launchd.calls.map((argv) => argv[1])).not.toContain("bootout");
});

test("a current agent that runs is kept when the first answer about it proves nothing", () => {
  const dirs = machineDirs(mkTemp, "darwin");
  keepPulseWatchUnit(unitInput(dirs, new FakeLaunchd(new SteppedClock())));
  const clock = new SteppedClock();
  const launchd = new FakeLaunchd(clock, { runs: 7, printSilentUntil: 400 });
  expect(keepPulseWatchUnit(unitInput(dirs, launchd, { clock })).action).toBe("kept");
  expect(clock.now()).toBe(400);
  expect([...new Set(launchd.calls.map((argv) => argv[1]))]).toEqual(["print"]);
});

test("a command of systemd that fails without a word is named with its exit code", () => {
  const runner = new RecordingRunner((argv) => ({
    exitCode: argv.includes("daemon-reload") ? 1 : 0,
    stdout: "",
    stderr: "",
  }));
  const result = keepPulseWatchUnit(unitInput(machineDirs(mkTemp, "linux"), runner));
  expect(result.detail).toEndWith("`systemctl --user daemon-reload` failed: exit 1");
});
