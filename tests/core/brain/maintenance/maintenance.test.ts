import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * Quiet-window, lease-guarded maintenance lane (t_166d1226): a heavy
 * pass runs only inside the configured local-time window, only when
 * recent interactive query-rate is low, and only under an expiring
 * SQLite lease no second worker can grab; every attempt - including
 * gate refusals - lands in a bounded journal.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  existsSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  acquireLease,
  currentLease,
  releaseLease,
} from "../../../../src/core/upkeep/maintenance/lease.ts";
import {
  dailyWindowContains,
  evaluateGates,
  LANE_TASK,
  runMaintenance,
  type MaintenanceTask,
} from "../../../../src/core/upkeep/maintenance/lane.ts";
import { MAINTENANCE_JOURNAL_CAP } from "../../../../src/core/paths/index.ts";
import {
  appendJournal,
  consecutiveTaskFailures,
  listJournal,
  MAINTENANCE_VERDICT,
  sweepJournal,
} from "../../../../src/core/upkeep/maintenance/journal.ts";
import {
  HOST_PRESSURE,
  HOST_PRESSURE_UNMEASURABLE_REASON,
  type HostPressureReading,
} from "../../../../src/core/upkeep/maintenance/host-pressure.ts";
import { MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT } from "../../../../src/core/brain/policy/blocks/maintenance.ts";
import { brainConfigPath } from "../../../../src/core/brain/paths.ts";
import { SafeguardTimeoutError } from "../../../../src/core/brain/policy/safeguard.ts";
import { emitRecallTelemetry } from "../../../../src/core/search/recall-telemetry.ts";
import { RECALL_CHANNEL } from "../../../../src/core/audit/gate-telemetry.ts";
import { bootstrapBrain } from "../../../../src/core/install/init.ts";
import { atomicWriteFileSync } from "../../../../src/core/fs-atomic.ts";
import { withDeviceId } from "../../../helpers/device-id.ts";
import { machinePlaces, laneRunPlaces } from "../../../helpers/upkeep-ports.ts";

const NOW = new Date("2026-06-05T03:30:00Z");

let vault: string;
let configHome: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-maint-"));
  // A legacy Brain/ tree: an unswitched machine (a vault without one is store-only).
  mkdirSync(join(vault, "Brain"), { recursive: true });
  configHome = mkdtempSync(join(tmpdir(), "o2b-maint-cfg-"));
  const configPath = join(configHome, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\n`);
  mkdirSync(join(vault, "Brain"), { recursive: true });
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configHome, { recursive: true, force: true });
});

describe("lease", () => {
  test("a live lease blocks a second worker; expiry frees it", () => {
    expect(acquireLease(vault, { holder: "worker-a", ttlMs: 60_000, now: NOW })).toBe(true);
    expect(acquireLease(vault, { holder: "worker-b", ttlMs: 60_000, now: NOW })).toBe(false);
    expect(currentLease(vault, { now: NOW })?.holder).toBe("worker-a");

    const afterExpiry = new Date(NOW.getTime() + 61_000);
    expect(acquireLease(vault, { holder: "worker-b", ttlMs: 60_000, now: afterExpiry })).toBe(true);
    expect(currentLease(vault, { now: afterExpiry })?.holder).toBe("worker-b");
  });

  test("release only honors the holder", () => {
    acquireLease(vault, { holder: "worker-a", ttlMs: 60_000, now: NOW });
    expect(releaseLease(vault, { holder: "worker-b" })).toBe(false);
    expect(releaseLease(vault, { holder: "worker-a" })).toBe(true);
    expect(currentLease(vault, { now: NOW })).toBeNull();
  });
});

describe("dailyWindowContains", () => {
  test("plain window and midnight wrap, timezone-aware", () => {
    // 03:30 UTC.
    expect(dailyWindowContains(NOW, { startHour: 2, endHour: 6, tz: "UTC" })).toBe(true);
    expect(dailyWindowContains(NOW, { startHour: 4, endHour: 6, tz: "UTC" })).toBe(false);
    // Wrap: 22-04 contains 03:30.
    expect(dailyWindowContains(NOW, { startHour: 22, endHour: 4, tz: "UTC" })).toBe(true);
    // 03:30 UTC = 06:30 in UTC+3.
    expect(dailyWindowContains(NOW, { startHour: 6, endHour: 8, tz: "Europe/Moscow" })).toBe(true);
  });
});

describe("evaluateGates", () => {
  test("no window configured and a quiet vault runs", () => {
    expect(evaluateGates(vault, { ...machinePlaces(), now: NOW }).verdict).toBe(
      MAINTENANCE_VERDICT.run,
    );
  });

  test("outside the window skips", () => {
    expect(
      evaluateGates(vault, {
        ...machinePlaces(),
        now: NOW,
        window: { startHour: 10, endHour: 12, tz: "UTC" },
      }).verdict,
    ).toBe(MAINTENANCE_VERDICT.skippedWindow);
  });

  test("recent interactive queries above the threshold skip as busy", () => {
    for (let i = 0; i < 5; i++) {
      emitRecallTelemetry(vault, {
        host: "claude-code",
        channel: RECALL_CHANNEL.cli,
        mode: "search",
        status: "ok",
        durationMs: 12,
        resultCount: 3,
        createdAt: new Date(NOW.getTime() - 60_000).toISOString(),
      });
    }
    expect(
      evaluateGates(vault, { ...machinePlaces(), now: NOW, busy: { minutes: 10, threshold: 5 } })
        .verdict,
    ).toBe(MAINTENANCE_VERDICT.skippedBusy);
    expect(
      evaluateGates(vault, { ...machinePlaces(), now: NOW, busy: { minutes: 10, threshold: 6 } })
        .verdict,
    ).toBe(MAINTENANCE_VERDICT.run);
  });
});

describe("the host-pressure gate", () => {
  const measured = (percent: number): HostPressureReading => ({
    state: HOST_PRESSURE.measured,
    percent,
    load_average_1m: percent / 25,
    cpu_count: 4,
  });
  const unmeasurable: HostPressureReading = {
    state: HOST_PRESSURE.unmeasurable,
    reason: HOST_PRESSURE_UNMEASURABLE_REASON.platformBlind,
  };

  test("an unconfigured gate never fires and never measures", () => {
    let measurements = 0;
    const decision = evaluateGates(vault, {
      ...machinePlaces(),
      now: NOW,
      readPressure: () => {
        measurements += 1;
        return measured(999);
      },
    });
    expect(decision.verdict).toBe(MAINTENANCE_VERDICT.run);
    expect(decision.pressure).toBeUndefined();
    expect(measurements).toBe(0);
  });

  test("pressure at or above the configured percentage skips", () => {
    const decision = evaluateGates(vault, {
      ...machinePlaces(),
      now: NOW,
      pressure: { percent: 70 },
      readPressure: () => measured(70),
    });
    expect(decision.verdict).toBe(MAINTENANCE_VERDICT.skippedPressure);
    expect(decision.pressure).toEqual(measured(70));
  });

  test("pressure below the configured percentage leaves the gate open", () => {
    const decision = evaluateGates(vault, {
      ...machinePlaces(),
      now: NOW,
      pressure: { percent: 70 },
      readPressure: () => measured(69),
    });
    expect(decision.verdict).toBe(MAINTENANCE_VERDICT.run);
  });

  test("an unmeasurable host leaves the gate open and says so", () => {
    const decision = evaluateGates(vault, {
      ...machinePlaces(),
      now: NOW,
      pressure: { percent: 1 },
      readPressure: () => unmeasurable,
    });
    // A threshold of 1% would skip on any real reading; the gate is open
    // because nothing was read, which is a different fact from "quiet".
    expect(decision.verdict).toBe(MAINTENANCE_VERDICT.run);
    expect(decision.pressure).toEqual(unmeasurable);
  });

  test("an earlier closed gate wins and the host is never probed", () => {
    let measurements = 0;
    const decision = evaluateGates(vault, {
      ...machinePlaces(),
      now: NOW,
      window: { startHour: 10, endHour: 12, tz: "UTC" },
      pressure: { percent: 70 },
      readPressure: () => {
        measurements += 1;
        return measured(99);
      },
    });
    expect(decision.verdict).toBe(MAINTENANCE_VERDICT.skippedWindow);
    expect(measurements).toBe(0);
  });
});

describe("runMaintenance", () => {
  test("runs registered tasks stale-first under the lease and journals everything", async () => {
    const order: string[] = [];
    const result = await runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        tasks: [
          { name: "dream", run: async () => void order.push("dream") },
          { name: "reindex", run: async () => void order.push("reindex") },
        ],
      },
      defaultConfigPath(),
    );
    expect(result.verdict).toBe("run");
    expect(result.tasks.map((t) => t.name)).toEqual(["dream", "reindex"]);
    expect(result.tasks.every((t) => t.ok)).toBe(true);
    expect(order).toEqual(["dream", "reindex"]);
    expect(currentLease(vault, { now: NOW })).toBeNull(); // released

    const journal = listJournal(vault);
    expect(journal.some((e) => e.verdict === "run" && e.task === "dream")).toBe(true);

    // Second run: dream succeeded later than nothing - both ran, so
    // stale-first keeps prior order; make reindex stale by failing it.
    const failing = await runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: new Date(NOW.getTime() + 120_000),
        holder: "worker-a",
        tasks: [
          {
            name: "reindex",
            run: async () => {
              throw new Error("disk full");
            },
          },
        ],
      },
      defaultConfigPath(),
    );
    expect(failing.tasks[0]!.ok).toBe(false);
    expect(listJournal(vault).some((e) => e.task === "reindex" && e.ok === false)).toBe(true);
  });

  test("a safeguard deadline marks the row timed_out; the lane still runs the rest", async () => {
    const result = await runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        tasks: [
          {
            name: LANE_TASK.dream,
            run: async () => {
              throw new SafeguardTimeoutError(LANE_TASK.dream, 120_000);
            },
          },
          { name: LANE_TASK.clusters, run: async () => {} },
        ],
      },
      defaultConfigPath(),
    );
    const dream = result.tasks.find((t) => t.name === LANE_TASK.dream);
    expect(dream?.ok).toBe(false);
    expect(dream?.timed_out).toBe(true);
    expect(dream?.error).toContain("safeguard timeout");
    // The lane deliberately runs every task regardless of prior failures:
    // the unmeasured pass must not stop the measured ones.
    expect(result.tasks.find((t) => t.name === LANE_TASK.clusters)?.ok).toBe(true);
  });

  test("a task that returns a spend receipt has it carried on the row and the journal line", async () => {
    const receipt = {
      model: "text-embedding-3-small",
      tokens: 38_110,
      estimatedUsd: 0.0076,
      forced: false,
    };
    const result = await runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        tasks: [{ name: LANE_TASK.reindex, run: async () => receipt }],
      },
      defaultConfigPath(),
    );
    expect(result.tasks[0]?.ok).toBe(true);
    expect(result.tasks[0]?.receipt).toEqual(receipt);

    const row = listJournal(vault).find((e) => e.task === LANE_TASK.reindex);
    expect(row?.ok).toBe(true);
    expect(row?.receipt).toEqual(receipt);
  });

  test("a task that returns nothing records no receipt", async () => {
    const result = await runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        tasks: [{ name: LANE_TASK.dream, run: async () => {} }],
      },
      defaultConfigPath(),
    );
    expect(result.tasks[0]?.receipt).toBeUndefined();
    const rows = listJournal(vault).filter((e) => e.task === LANE_TASK.dream);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.receipt).toBeUndefined();
  });

  test("gate refusals are journaled; --force bypasses window but never the lease", async () => {
    const window = { startHour: 10, endHour: 12, tz: "UTC" as const };
    const skipped = await runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        window,
        tasks: [{ name: "dream", run: async () => {} }],
      },
      defaultConfigPath(),
    );
    expect(skipped.verdict).toBe("skipped:window");
    expect(listJournal(vault).some((e) => e.verdict === "skipped:window")).toBe(true);

    acquireLease(vault, { holder: "other-worker", ttlMs: 600_000, now: NOW });
    const forced = await runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        window,
        force: true,
        tasks: [{ name: "dream", run: async () => {} }],
      },
      defaultConfigPath(),
    );
    expect(forced.verdict).toBe("skipped:lease");
  });

  test("the journal is bounded", () => {
    expect(MAINTENANCE_JOURNAL_CAP).toBeGreaterThanOrEqual(100);
  });
});

describe("the host-pressure gate through the lane", () => {
  /** Configure the fourth gate in the vault the lane reads. */
  function configurePressureGate(percent: number): void {
    appendFileSync(brainConfigPath(vault), `\nmaintenance:\n  host_pressure_percent: ${percent}\n`);
  }

  test("a loaded host skips with its own verdict and journals the reading", async () => {
    configurePressureGate(70);
    const result = await runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        readPressure: () => ({
          state: HOST_PRESSURE.measured,
          percent: 180,
          load_average_1m: 7.2,
          cpu_count: 4,
        }),
        tasks: [
          {
            name: "dream",
            run: async () => {
              throw new Error("the gate should have refused before this ran");
            },
          },
        ],
      },
      defaultConfigPath(),
    );
    expect(result.verdict).toBe(MAINTENANCE_VERDICT.skippedPressure);
    expect(result.tasks).toEqual([]);
    const row = listJournal(vault).find((e) => e.verdict === MAINTENANCE_VERDICT.skippedPressure);
    expect(row?.pressure_percent).toBe(180);
  });

  test("an unmeasurable host journals a SECOND kind of line and still runs", async () => {
    configurePressureGate(1);
    const ran: string[] = [];
    const result = await runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        readPressure: () => ({
          state: HOST_PRESSURE.unmeasurable,
          reason: HOST_PRESSURE_UNMEASURABLE_REASON.platformBlind,
        }),
        tasks: [{ name: "dream", run: async () => void ran.push("dream") }],
      },
      defaultConfigPath(),
    );
    expect(result.verdict).toBe(MAINTENANCE_VERDICT.run);
    expect(ran).toEqual(["dream"]);

    const journal = listJournal(vault);
    const notice = journal.find((e) => e.verdict === MAINTENANCE_VERDICT.pressureUnmeasurable);
    expect(notice?.pressure_reason).toBe(HOST_PRESSURE_UNMEASURABLE_REASON.platformBlind);
    // Two different lines, never one: the notice that the gate could not
    // evaluate is not the same row as the work that then went ahead, and
    // neither is a `skipped:pressure`.
    expect(journal.some((e) => e.verdict === MAINTENANCE_VERDICT.skippedPressure)).toBe(false);
    expect(journal.some((e) => e.verdict === MAINTENANCE_VERDICT.run && e.task === "dream")).toBe(
      true,
    );
    expect(notice?.task).toBeUndefined();
  });
});

describe("the consecutive-failure streak", () => {
  const TASK = "reindex";

  /** Run the lane once with the streak-tracked task failing or succeeding. */
  function laneRun(succeeds: boolean, force = false) {
    return runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        ...(force ? { force: true } : {}),
        tasks: [
          {
            name: TASK,
            run: async () => {
              if (!succeeds) throw new Error("disk full");
            },
          },
        ],
      },
      defaultConfigPath(),
    );
  }

  test("the streak counts journaled failures back to the newest success", async () => {
    expect(consecutiveTaskFailures(vault, TASK)).toBe(0);
    await laneRun(false);
    expect(consecutiveTaskFailures(vault, TASK)).toBe(1);
    await laneRun(false);
    expect(consecutiveTaskFailures(vault, TASK)).toBe(2);
    // A different task's failures are not this task's streak.
    await runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        tasks: [
          {
            name: "dream",
            run: async () => {
              throw new Error("unrelated");
            },
          },
        ],
      },
      defaultConfigPath(),
    );
    expect(consecutiveTaskFailures(vault, TASK)).toBe(2);
  });

  test("the limit refuses the task by name and states the streak", async () => {
    for (let i = 0; i < MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT; i++) {
      // eslint-disable-next-line no-await-in-loop
      await laneRun(false);
    }
    const refused = await laneRun(false);
    expect(refused.verdict).toBe(MAINTENANCE_VERDICT.run);
    const task = refused.tasks[0]!;
    expect(task.refused).toBe(true);
    expect(task.ok).toBe(false);
    expect(task.failure_streak).toBe(MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT);
    expect(task.error).toContain(String(MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT));
    expect(task.error).toContain("--force");

    const row = listJournal(vault).find((e) => e.verdict === MAINTENANCE_VERDICT.refusedStreak);
    expect(row?.task).toBe(TASK);
    expect(row?.streak).toBe(MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT);
    // A refusal is not an attempt: it must not deepen the streak it reports.
    expect(consecutiveTaskFailures(vault, TASK)).toBe(MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT);
  });

  test("journaled timeouts are reported but never refuse the task", async () => {
    let ran = 0;
    const timingOut = () =>
      runMaintenance(
        vault,
        {
          ...laneRunPlaces(),
          now: NOW,
          holder: "worker-a",
          tasks: [
            {
              name: TASK,
              run: async () => {
                ran += 1;
                throw new SafeguardTimeoutError(TASK, 600_000);
              },
            },
          ],
        },
        defaultConfigPath(),
      );
    for (let i = 0; i < MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT; i++) {
      // eslint-disable-next-line no-await-in-loop
      const run = await timingOut();
      expect(run.tasks[0]!.timed_out).toBe(true);
    }
    const timeouts = listJournal(vault).filter((e) => e.task === TASK);
    expect(timeouts.length).toBe(MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT);
    expect(timeouts.every((e) => e.ok === false && e.timed_out === true)).toBe(true);
    expect(consecutiveTaskFailures(vault, TASK)).toBe(0);

    const next = await timingOut();
    expect(next.tasks[0]!.refused).toBeUndefined();
    expect(ran).toBe(MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT + 1);
  });

  test("a timeout between failures neither counts nor resets the streak", async () => {
    await laneRun(false);
    await runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        tasks: [
          {
            name: TASK,
            run: async () => {
              throw new SafeguardTimeoutError(TASK, 600_000);
            },
          },
        ],
      },
      defaultConfigPath(),
    );
    await laneRun(false);
    expect(consecutiveTaskFailures(vault, TASK)).toBe(2);
  });

  test("a single success resets the streak", async () => {
    for (let i = 0; i < MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT; i++) {
      // eslint-disable-next-line no-await-in-loop
      await laneRun(false);
    }
    expect((await laneRun(false)).tasks[0]!.refused).toBe(true);

    // --force is the way past a refusal, and the success it produces is
    // what clears the streak for the next unforced run.
    const forced = await laneRun(true, true);
    expect(forced.tasks[0]!.ok).toBe(true);
    expect(consecutiveTaskFailures(vault, TASK)).toBe(0);

    const after = await laneRun(false);
    expect(after.tasks[0]!.refused).toBeUndefined();
    expect(after.tasks[0]!.ok).toBe(false);
    expect(consecutiveTaskFailures(vault, TASK)).toBe(1);
  });

  test("--force runs a task the streak would have refused", async () => {
    for (let i = 0; i < MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT; i++) {
      // eslint-disable-next-line no-await-in-loop
      await laneRun(false);
    }
    const forced = await laneRun(false, true);
    expect(forced.tasks[0]!.refused).toBeUndefined();
    expect(forced.tasks[0]!.ok).toBe(false);
  });

  test("retrying one task runs it while every other gate still applies", async () => {
    for (let i = 0; i < MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT; i++) {
      // eslint-disable-next-line no-await-in-loop
      await laneRun(false);
    }
    // Named: the refused task runs, and only that one - the second task's
    // own refusal is untouched by a retry that does not name it.
    const tasks: ReadonlyArray<MaintenanceTask> = [
      { name: TASK, run: async () => void 0 },
      {
        name: LANE_TASK.dream,
        run: async () => {
          throw new Error("should not have been reached");
        },
      },
    ];
    appendJournal(vault, {
      ts: NOW.toISOString(),
      holder: "worker-a",
      verdict: MAINTENANCE_VERDICT.refusedStreak,
      task: "dream",
      streak: MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT,
    });

    const retried = await runMaintenance(
      vault,
      { ...laneRunPlaces(), now: NOW, holder: "worker-a", retryTasks: [TASK], tasks },
      defaultConfigPath(),
    );
    expect(retried.tasks.find((t) => t.name === TASK)?.ok).toBe(true);
    expect(retried.tasks.find((t) => t.name === "dream")?.refused).toBe(true);

    // A retry is not a force: the window gate still closes on the same run.
    const gated = await runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        retryTasks: [TASK],
        window: { startHour: 10, endHour: 12, tz: "UTC" },
        tasks: [
          {
            name: TASK,
            run: async () => {
              throw new Error("the window gate should have refused before this ran");
            },
          },
        ],
      },
      defaultConfigPath(),
    );
    expect(gated.verdict).toBe(MAINTENANCE_VERDICT.skippedWindow);
    expect(gated.tasks).toEqual([]);
  });

  test("the streak survives the journal cap, because the refusal row carries it", async () => {
    for (let i = 0; i < MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT; i++) {
      // eslint-disable-next-line no-await-in-loop
      await laneRun(false);
    }
    expect((await laneRun(false)).tasks[0]!.refused).toBe(true);

    // The journal is a ring buffer. Trim it to the newest line - the same
    // rewrite `sweepJournal` performs under the lease, only sooner - so
    // every `run/ok:false` row that produced the streak is gone.
    sweepJournal(vault, 1);
    const kept = listJournal(vault);
    expect(kept.length).toBe(1);
    expect(kept[0]?.verdict).toBe(MAINTENANCE_VERDICT.refusedStreak);
    expect(kept.some((e) => e.verdict === MAINTENANCE_VERDICT.run)).toBe(false);

    // The refusal row records the count it refused on, so the streak does
    // not silently reset itself as its evidence rolls off the cap.
    expect(consecutiveTaskFailures(vault, TASK)).toBe(MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT);
    expect((await laneRun(false)).tasks[0]!.refused).toBe(true);

    // And a success still clears it: the walk stops at the newest row that
    // is not a failure, which is newer than any carried refusal.
    const forced = await laneRun(true, true);
    expect(forced.tasks[0]!.ok).toBe(true);
    expect(consecutiveTaskFailures(vault, TASK)).toBe(0);
  });
});

async function failingCustom(): Promise<void> {
  throw new Error("exit 3: broken");
}

describe("custom task identities and the custom timeout streak rule", () => {
  const CUSTOM = "custom:x" as const;

  function customRun(
    run: () => Promise<void>,
    extra: { retryTasks?: ReadonlyArray<typeof CUSTOM>; dreamFirst?: boolean } = {},
  ) {
    const custom = { name: CUSTOM, run };
    const dreamTask = { name: LANE_TASK.dream, run: async () => void 0 };
    return runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: NOW,
        holder: "worker-a",
        ...(extra.retryTasks !== undefined ? { retryTasks: extra.retryTasks } : {}),
        tasks: extra.dreamFirst === true ? [dreamTask, custom] : [custom, dreamTask],
      },
      defaultConfigPath(),
    );
  }

  test("a failing custom task is refused by name at the limit while the built-ins still run", async () => {
    for (let i = 0; i < MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT; i++) {
      // eslint-disable-next-line no-await-in-loop
      await customRun(failingCustom);
    }
    const refused = await customRun(failingCustom);
    const custom = refused.tasks.find((t) => t.name === CUSTOM)!;
    expect(custom.refused).toBe(true);
    expect(custom.error).toContain(`--retry ${CUSTOM}`);
    expect(refused.tasks.find((t) => t.name === LANE_TASK.dream)?.ok).toBe(true);
  });

  test("a custom task that keeps timing out is refused: its timeouts count", async () => {
    const timingOut = async () => {
      throw new SafeguardTimeoutError(CUSTOM, 1000);
    };
    for (let i = 0; i < MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT; i++) {
      // eslint-disable-next-line no-await-in-loop
      const run = await customRun(timingOut);
      expect(run.tasks.find((t) => t.name === CUSTOM)?.timed_out).toBe(true);
    }
    expect(consecutiveTaskFailures(vault, CUSTOM)).toBe(MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT);
    const refused = await customRun(timingOut);
    expect(refused.tasks.find((t) => t.name === CUSTOM)?.refused).toBe(true);
  });

  test("a built-in task timing out as often is still not refused", async () => {
    for (let i = 0; i <= MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT; i++) {
      // eslint-disable-next-line no-await-in-loop
      const run = await runMaintenance(
        vault,
        {
          ...laneRunPlaces(),
          now: NOW,
          holder: "worker-a",
          tasks: [
            {
              name: LANE_TASK.reindex,
              run: async () => {
                throw new SafeguardTimeoutError(LANE_TASK.reindex, 1000);
              },
            },
          ],
        },
        defaultConfigPath(),
      );
      expect(run.tasks[0]!.refused).toBeUndefined();
    }
    expect(consecutiveTaskFailures(vault, LANE_TASK.reindex)).toBe(0);
  });

  test("retryTasks names a custom identity past its refusal, and stale-first orders it", async () => {
    for (let i = 0; i < MAINTENANCE_FAILURE_STREAK_LIMIT_DEFAULT; i++) {
      // eslint-disable-next-line no-await-in-loop
      await customRun(failingCustom);
    }
    // dream has succeeded on every pass, the custom task never: it runs
    // first, although it is registered after dream.
    const retried = await customRun(async () => void 0, {
      retryTasks: [CUSTOM],
      dreamFirst: true,
    });
    expect(retried.tasks.map((t) => t.name)).toEqual([CUSTOM, LANE_TASK.dream]);
    expect(retried.tasks[0]!.ok).toBe(true);
    expect(consecutiveTaskFailures(vault, CUSTOM)).toBe(0);
  });
});

describe("maintenance journal per-device shards (t_774dea61)", () => {
  test("two devices write their own shards; lists merge and the sweep trims only the local shard", () => {
    appendAs("a", "2026-06-01T10:00:00Z", false);
    appendAs("b", "2026-06-01T10:01:00Z", true);
    const derived = join(vault, ".open-second-brain");
    expect(existsSync(join(derived, "maintenance-runs.a.jsonl"))).toBe(true);
    expect(existsSync(join(derived, "maintenance-runs.b.jsonl"))).toBe(true);
    expect(existsSync(join(derived, "maintenance-runs.jsonl"))).toBe(false);

    expect(listJournal(vault)).toHaveLength(2);

    // The cap sweep rewrites only the local device's shard: host b's
    // shard is trimmed to the cap, host a's rows stay on disk.
    withDeviceId("b", () => sweepJournal(vault, 1));
    expect(listJournal(vault)).toHaveLength(2);
    const bShard = readFileSync(join(derived, "maintenance-runs.b.jsonl"), "utf8")
      .trim()
      .split("\n");
    expect(bShard).toHaveLength(1);
    expect(readFileSync(join(derived, "maintenance-runs.a.jsonl"), "utf8").trim()).toContain(
      "host-a",
    );
  });
});

test("the trim of the journal writes through no file that waits beside it", () => {
  withDeviceId("b", () => {
    appendAs("b", "2026-06-01T10:00:00Z", true);
    appendAs("b", "2026-06-01T11:00:00Z", true);
    const key = join(vault, ".ssh", "key");
    mkdirSync(join(vault, ".ssh"));
    writeFileSync(key, "key\n");
    const journal = join(vault, ".open-second-brain", "maintenance-runs.b.jsonl");
    expect(existsSync(journal)).toBe(true);
    symlinkSync(key, `${journal}.tmp`);
    sweepJournal(vault, 1);
    expect(listJournal(vault)).toHaveLength(1);
    expect(readFileSync(key, "utf8")).toBe("key\n");
  });
});

function appendAs(device: string, ts: string, ok: boolean): void {
  withDeviceId(device, () =>
    appendJournal(vault, {
      ts,
      holder: `host-${device}`,
      verdict: MAINTENANCE_VERDICT.run,
      task: LANE_TASK.dream,
      ok,
    }),
  );
}

describe("maintenance journal merged order across devices (t_774dea61)", () => {
  test("the merged list is newest-first by timestamp, and the streak walks that order", () => {
    // Device a's newest failure is newer than device b's success, but a's
    // shard sorts first by name: a name-order merge put b's success on top
    // and read the live streak as zero.
    appendAs("a", "2026-06-01T10:00:00.000Z", false);
    appendAs("a", "2026-06-01T10:04:00.000Z", false);
    appendAs("b", "2026-06-01T10:02:00.000Z", true);

    expect(listJournal(vault).map((entry) => entry.ts)).toEqual([
      "2026-06-01T10:04:00.000Z",
      "2026-06-01T10:02:00.000Z",
      "2026-06-01T10:00:00.000Z",
    ]);
    expect(consecutiveTaskFailures(vault, LANE_TASK.dream)).toBe(1);
  });

  test("one shard keeps its own file order even when its timestamps are not monotonic", () => {
    appendAs("a", "2026-06-01T10:05:00.000Z", true);
    // A clock stepped back: the row appended later carries the older stamp.
    appendAs("a", "2026-06-01T10:01:00.000Z", false);

    expect(listJournal(vault).map((entry) => entry.ts)).toEqual([
      "2026-06-01T10:01:00.000Z",
      "2026-06-01T10:05:00.000Z",
    ]);
    expect(consecutiveTaskFailures(vault, LANE_TASK.dream)).toBe(1);
  });
});
