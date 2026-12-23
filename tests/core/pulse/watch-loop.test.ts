/**
 * The watch loop of the pulse board (design D10, D2.2; spec `pulse-watch`
 * "A watch command keeps the page current with no session", "The loop
 * checks at an interval and at every boundary", "A partial sync keeps the
 * last complete page", "The four times of a change are recorded";
 * scenarios A11, A13, A4).
 *
 * The service runs in this process with no agent session, on a clock the
 * test moves, so a minute of the loop passes in a moment; the web page is
 * off here (`watch-web.test.ts` serves it). Another machine is a store of
 * its own whose shard folder the simulated syncer copies in. Everything
 * is read from what the service leaves: the page file, the snapshot, the
 * records of the store and the service's log.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { WINDOWS_RENAME_RETRY_BUDGET_MS } from "../../../src/core/fs-atomic.ts";
import { PULSE_RENUMBER_KIND, PULSE_STREAM } from "../../../src/core/pulse/constants.ts";
import type { PulseCaller } from "../../../src/core/pulse/handler.ts";
import { PULSE_STRINGS } from "../../../src/core/pulse/i18n.ts";
import { readPulseSnapshot, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import {
  pulseWatchFiles,
  pulseWatchStatus,
  runWatchTick,
  startPulseWatch,
  WATCH_RESUME_BOUND_MS,
  type PulseWatchService,
} from "../../../src/core/pages/pulse/watch.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { VIEW_PULSE_PAGE } from "../../../src/core/view/constants.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import {
  deliver,
  machines,
  raiseOn,
  recordsOn,
  writeOn,
  type Machine,
} from "./fixtures/machines.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { repoProject } from "./fixtures/project.ts";
import {
  enterMachine,
  rememberFreePort,
  TestClock,
  until,
  watchedMachine,
  type Watched,
} from "./fixtures/watch.ts";
import { readStream, revisionsOf } from "./fixtures/web-http.ts";
import {
  OUTDATED_MARK_FORMAT,
  outdatedServersDir,
  writeOutdatedServerMark,
} from "../../../src/core/pulse/outdated-marks.ts";
import type { PulseWebBoard } from "../../../src/core/pages/pulse/web-page.ts";
import { processStartIdentity } from "../../../src/core/runtime/process-identity.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const services: PulseWatchService[] = [];
const leave: Array<() => void> = [];
afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- each service stops before its store goes
  for (const s of services.splice(0)) await s.stop();
  for (const restore of leave.splice(0).toReversed()) restore();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const caller: PulseCaller = {
  project: repoProject("sample-notes-box"),
  agent: "agent-one",
  session: "watch-loop-session",
  authority: "agent",
};

/** A writer machine with the web page off and the machine config's further `keys`. */
function writerMachine(
  device = "dev-a",
  keys: Readonly<Record<string, string>> = {},
  writer = true,
): Watched {
  return watchedMachine(stores, mkTemp, device, {
    writer,
    keys: { pulse_web: "off", ...keys },
  });
}

/**
 * Start the service on `w` with `clock`, `w` being this process's machine
 * from now on; fails the test unless it started. Every store of the test
 * is made before.
 */
async function start(w: Watched, clock: TestClock): Promise<PulseWatchService> {
  leave.push(enterMachine(w));
  const started = await startPulseWatch(w.store, {
    view: PULSE_VIEW_OPERATIONS,
    configPath: w.config,
    clock,
  });
  if (started.kind !== "started") throw new Error(`not started: ${JSON.stringify(started)}`);
  services.push(started.service);
  return started.service;
}

/** A test clock whose sleeps wait until {@link HeldClock.release} is called. */
class HeldClock extends TestClock {
  #release: () => void = () => undefined;
  readonly #held = new Promise<void>((resolve) => {
    this.#release = resolve;
  });

  release(): void {
    this.#release();
  }

  override async sleep(ms: number, signal: AbortSignal): Promise<void> {
    await Promise.race([
      this.#held,
      new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      ),
    ]);
    return super.sleep(ms, signal);
  }
}

/** Another machine of the same board. */
const other = (device = "dev-b"): Machine => machines(stores, device)[0]!;

/** The lines of the log that report a change the loop wrote. */
const changeLines = (w: Watched): string[] => w.log().filter((l) => / change: /.test(l));

describe("the loop keeps the page current with no session (A11)", () => {
  test("a record that arrives by sync is on the page within one interval, and its four times are logged", async () => {
    const a = writerMachine();
    const b = other();
    const clock = new TestClock();
    await start(a, clock);
    expect(a.page()).toContain(PULSE_STRINGS.title);

    raiseOn(b, caller, "Written on the other machine");
    deliver(b, a.machine);
    const arrivedAt = clock.now();
    expect(await until(() => (a.page() ?? "").includes("Written on the other machine"))).toBe(true);
    expect(readPulseSnapshot(a.store)!.groups[0]!.items[0]!.summary).toBe(
      "Written on the other machine",
    );
    // One line with the record time, the arrival time, the page rewrite
    // time and the snapshot time, in that order.
    const iso = "\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z";
    const line = changeLines(a).at(-1)!;
    expect(line).toMatch(
      new RegExp(`^${iso} change: record ${iso}, arrived ${iso}, page ${iso}, snapshot ${iso}$`),
    );
    // The check that wrote it came within one interval of the arrival.
    const checkedAt = Date.parse(line.slice(line.lastIndexOf(" ") + 1));
    expect(checkedAt - arrivedAt).toBeLessThanOrEqual(60_000);
    // No conflict copy of the page appears.
    expect(readdirSync(a.view)).toEqual([VIEW_PULSE_PAGE]);
  });

  test("a pulse.language an earlier release stored changes nothing on the page", async () => {
    const a = writerMachine();
    raiseOn(a.machine, caller, "One item");
    await start(a, new TestClock());
    expect(a.page()).toContain(PULSE_STRINGS.title);
    appendRecord(a.store, {
      partition: "shared",
      stream: "settings",
      kind: "setting-set",
      agent: "owner",
      body: { key: "pulse.language", value: "fr-CA", authority: "human" },
    });
    const before = a.page();
    // The next check reads the settings shard and finds nothing to show.
    await until(() => false, 1500);
    expect(a.page()).toBe(before);
    expect(a.page()).not.toContain("Language");
  });

  test("a deleted page is written again at the next check", async () => {
    const a = writerMachine();
    raiseOn(a.machine, caller, "Kept on the page");
    await start(a, new TestClock());
    expect(a.page()).toContain("Kept on the page");
    rmSync(join(a.view, VIEW_PULSE_PAGE));
    expect(await until(() => (a.page() ?? "").includes("Kept on the page"))).toBe(true);
  });

  test("a machine that does not write the page keeps the snapshot current and writes no page", async () => {
    const a = writerMachine("dev-a", {}, false);
    const b = other();
    await start(a, new TestClock());
    raiseOn(b, caller, "Seen here");
    deliver(b, a.machine);
    expect(
      await until(() => readPulseSnapshot(a.store)?.groups[0]?.items[0]?.summary === "Seen here"),
    ).toBe(true);
    expect(a.page()).toBeNull();
  });
});

describe("the loop checks at the interval and at every boundary", () => {
  test("it waits the interval of pulse_watch_interval_s, one timer per wait", async () => {
    const a = writerMachine("dev-a", { pulse_watch_interval_s: "7" });
    const clock = new TestClock();
    await start(a, clock);
    expect(await until(() => clock.sleeps.length >= 4)).toBe(true);
    expect(clock.sleeps.slice(0, 4)).toEqual([7000, 7000, 7000, 7000]);
  });

  test("a value outside 5 to 3600 is replaced by 60 and named in the log", async () => {
    const a = writerMachine("dev-a", { pulse_watch_interval_s: "3" });
    const clock = new TestClock();
    const service = await start(a, clock);
    expect(service.intervalS).toBe(60);
    expect(a.log().some((l) => l.includes('ignored pulse_watch_interval_s "3"'))).toBe(true);
    expect(await until(() => clock.sleeps.length >= 3)).toBe(true);
    // Whole minutes: no wait of 3 seconds.
    expect(clock.sleeps.slice(0, 3).every((ms) => ms === 60_000)).toBe(true);
  });

  test("a stale boundary before the interval ends the wait, and the page shows the mark", async () => {
    const a = writerMachine();
    // A question: a notice waits for no agent and is never stale (change pulse-notices).
    const raised = writeOn(
      a.machine,
      caller,
      withChangeText({
        changes: [
          { action: "raise", kind: "question", summary: "Waits for days", waiting: "blocked" },
        ],
      }),
    );
    expect(raised.status).toBe("ok");
    const boundary = Date.parse(
      refreshPulse(a.store, { view: PULSE_VIEW_OPERATIONS, now: Date.now, configPath: a.config })
        .snapshot.next_change_at!,
    );
    const clock = new TestClock(boundary - 32_500);
    await start(a, clock);
    expect(a.page()).not.toContain(PULSE_STRINGS.stale);
    expect(
      await until(() =>
        (a.page() ?? "")
          .split("\n")
          .some((l) => l.includes("Waits for days") && l.includes(PULSE_STRINGS.stale)),
      ),
    ).toBe(true);
    // The first wait ended at the boundary, 32.5 seconds on, not at the minute.
    expect(clock.sleeps[0]).toBe(32_500);
  });

  test("the end of a closed item's retention takes it off the page at the boundary, with no record", async () => {
    const a = writerMachine();
    const token = raiseOn(a.machine, caller, "Closed a while ago");
    writeOn(
      a.machine,
      { project: null, session: null, authority: "human" },
      {
        changes: [{ action: "close", number: token }],
      },
    );
    const boundary = Date.parse(
      refreshPulse(a.store, { view: PULSE_VIEW_OPERATIONS, now: Date.now, configPath: a.config })
        .snapshot.next_change_at!,
    );
    const kinds = recordsOn(a.machine).map((r) => r.kind);
    const clock = new TestClock(boundary - 32_500);
    await start(a, clock);
    expect(a.page()).toContain("Closed a while ago");
    expect(await until(() => !(a.page() ?? "").includes("Closed a while ago"))).toBe(true);
    expect(clock.sleeps[0]).toBe(32_500);
    // The check appends nothing: the archive record waits for the next board write.
    expect(recordsOn(a.machine).map((r) => r.kind)).toEqual(kinds);
  });

  test("an archive is the board's housekeeping: the page and the stream follow it, no change is logged or counted (change pulse-causal-scope)", async () => {
    const a = writerMachine("dev-a", { pulse_web: "on" });
    rememberFreePort(a.store);
    const token = raiseOn(a.machine, caller, "Closed and kept");
    writeOn(
      a.machine,
      { project: null, session: null, authority: "human" },
      { changes: [{ action: "close", number: token }] },
    );
    const before = refreshPulse(a.store, {
      view: PULSE_VIEW_OPERATIONS,
      now: Date.now,
      configPath: a.config,
    }).snapshot;
    const boundary = Date.parse(before.next_change_at!);
    // The clock holds until the stream has its first revision, so the
    // boundary cannot pass before the stream subscribes.
    const clock = new HeldClock(boundary - 32_500);
    const service = await start(a, clock);
    expect(a.page()).toContain("Closed and kept");
    const lines = changeLines(a).length;
    const events = await fetch(`${service.web.address}events`);
    const stream = readStream(events, (text) => {
      if (revisionsOf(text).includes(0)) clock.release();
      return revisionsOf(text).includes(1);
    });
    // The page and the web document lose the item at the boundary: the
    // Markdown page is written again and the stream announces a revision.
    expect(await until(() => !(a.page() ?? "").includes("Closed and kept"))).toBe(true);
    expect(revisionsOf(await stream)).toEqual([0, 1]);
    const board = (await (await fetch(`${service.web.address}board.json`)).json()) as PulseWebBoard;
    expect(JSON.stringify(board)).not.toContain("Closed and kept");
    // No change: the newest-change clock logs none, and the board's last
    // change stays the close's, so the next batch counts from it.
    expect(changeLines(a).length).toBe(lines);
    const after = readPulseSnapshot(a.store)!;
    expect(after.groups.flatMap((g) => g.items)).toEqual([]);
    expect(after.last_change_at).toBe(before.last_change_at);
  });

  test("a session's work lines leave the page when the session went silent, at the boundary", async () => {
    const a = writerMachine();
    writeOn(a.machine, caller, withChangeText({ lines: { now: "Working on the parser" } }));
    const boundary = Date.parse(
      refreshPulse(a.store, { view: PULSE_VIEW_OPERATIONS, now: Date.now, configPath: a.config })
        .snapshot.next_change_at!,
    );
    const clock = new TestClock(boundary - 32_500);
    await start(a, clock);
    expect(a.page()).toContain("Working on the parser");
    expect(await until(() => !(a.page() ?? "").includes("Working on the parser"))).toBe(true);
    expect(clock.sleeps[0]).toBe(32_500);
  });

  test("after the machine slept, it checks at once and says so", async () => {
    const a = writerMachine("dev-a", { pulse_watch_interval_s: "3600" });
    const b = other();
    const clock = new TestClock();
    await start(a, clock);
    raiseOn(b, caller, "Written while asleep");
    deliver(b, a.machine);
    const resumed = clock.now() + 3 * 60 * 60 * 1000;
    clock.suspend(3 * 60 * 60 * 1000);
    expect(await until(() => (a.page() ?? "").includes("Written while asleep"))).toBe(true);
    const line = a.log().find((l) => / wake: the wall clock ran \d+ s ahead/.test(l));
    expect(line).toBeDefined();
    // Long before the hour of its interval: within the resume bound of the
    // wake (the wait in flight at the suspend included), by the log's clock.
    expect(Date.parse(line!.slice(0, line!.indexOf(" "))) - resumed).toBeLessThanOrEqual(
      WATCH_RESUME_BOUND_MS,
    );
  });

  test.skipIf(process.platform === "win32")(
    "a board write on this machine wakes it at once, long before its interval",
    async () => {
      const a = writerMachine("dev-a", { pulse_watch_interval_s: "3600" });
      const clock = new TestClock();
      await start(a, clock);
      const checks = (): number => a.log().length + clock.sleeps.length;
      const lastCheck = () =>
        pulseWatchStatus(a.store, a.config, PULSE_VIEW_OPERATIONS).last_check_at;
      const first = lastCheck();
      expect(first).not.toBeNull();
      // The loop is in its hour's wait; the write cuts it short.
      expect(await until(() => checks() >= 2)).toBe(true);
      raiseOn(a.machine, caller, "Written here");
      expect(await until(() => lastCheck() !== first, 1000)).toBe(true);
      expect(clock.mono).toBeLessThan(3_600_000);
    },
  );
});

describe("a partial sync keeps the last complete page (A11)", () => {
  test("a shard that cannot be read whole writes nothing; the next complete check writes the page", async () => {
    const a = writerMachine();
    const b = other();
    const onB: PulseCaller = { ...caller, project: repoProject("golden-fish") };
    raiseOn(a.machine, caller, "Item one");
    await start(a, new TestClock());
    raiseOn(b, onB, "Item two");
    deliver(b, a.machine);
    expect(await until(() => (a.page() ?? "").includes("Item two"))).toBe(true);
    const kept = a.page();

    // Midway through the next delivery the other device's shard is not
    // there whole: the board cannot be read whole.
    raiseOn(b, onB, "Item three");
    const shard = listShards(partitionDir(a.machine.root, "shared"), {
      stream: PULSE_STREAM,
    }).find((s) => s.device === b.device);
    rmSync(shard!.path);
    mkdirSync(shard!.path);
    expect(await until(() => a.log().some((l) => / incomplete: /.test(l)))).toBe(true);
    expect(a.page()).toBe(kept);
    expect(pulseWatchStatus(a.store, a.config, PULSE_VIEW_OPERATIONS).snapshot).toBe("incomplete");

    // Whole again: the next check writes the page.
    rmSync(shard!.path, { recursive: true });
    deliver(b, a.machine);
    expect(await until(() => (a.page() ?? "").includes("Item three"))).toBe(true);
    expect(pulseWatchStatus(a.store, a.config, PULSE_VIEW_OPERATIONS).snapshot).toBe("complete");
    expect(readdirSync(a.view)).toEqual([VIEW_PULSE_PAGE]);
  });
});

describe("a collision that arrives by sync (D2.2, A4)", () => {
  test("the check appends one renumber for the displaced item, and no other record", async () => {
    const a = writerMachine();
    const b = other();
    expect(raiseOn(a.machine, caller, "Raised on a")).toBe("snb1");
    expect(raiseOn(b, caller, "Raised on b")).toBe("snb1");
    deliver(b, a.machine);
    const before = new Set(recordsOn(a.machine).map((r) => r.id));
    await start(a, new TestClock());
    expect(await until(() => (a.page() ?? "").includes("=snb2"))).toBe(true);
    const added = recordsOn(a.machine).filter((r) => !before.has(r.id));
    expect(added.map((r) => [r.kind, r.device])).toEqual([[PULSE_RENUMBER_KIND, a.machine.device]]);
    expect(added[0]!.body).toMatchObject({ claim: { n: 2 }, authority: "agent" });
    const line = (a.page() ?? "").split("\n").find((l) => l.includes("Raised on b"))!;
    expect(line).toContain("=snb2");
    expect(line).toContain(PULSE_STRINGS.was("snb1"));
    expect(a.log().some((l) => l.includes("renumbered 1 item(s)"))).toBe(true);
  });
});

describe("a check of a frozen brain that keeps its pages", () => {
  test("keeps the page current and leaves the displaced item its number until the freeze ends", () => {
    const a = writerMachine();
    const b = other();
    expect(raiseOn(a.machine, caller, "Raised on a")).toBe("snb1");
    expect(raiseOn(b, caller, "Raised on b")).toBe("snb1");
    deliver(b, a.machine);
    leave.push(enterMachine(a));
    const vault = mkTemp("o2b-pulse-watch-frozen-");
    const marker = join(vault, "Brain", ".state", "frozen.json");
    mkdirSync(join(vault, "Brain", ".state"), { recursive: true });
    writeFileSync(
      marker,
      JSON.stringify({ schema: 1, frozen_at: "2026-06-19T10:00:00Z", by: "a" }),
    );
    appendFileSync(a.config, `\nvault: ${vault}\n`);
    const options = { view: PULSE_VIEW_OPERATIONS, now: Date.now, configPath: a.config };
    const before = recordsOn(a.machine).length;
    const frozen = runWatchTick(a.store, options);
    expect([frozen.renumbered, frozen.incomplete, recordsOn(a.machine).length]).toEqual([
      0,
      [],
      before,
    ]);
    expect(a.page()).toContain("Raised on b");
    rmSync(marker);
    expect(runWatchTick(a.store, options).renumbered).toBe(1);
  });
});

describe("a check that cannot read the board whole after its renumber (D2.2)", () => {
  test("the refresh after the renumber decides the check: incomplete, with its list", () => {
    const a = writerMachine();
    const b = other();
    expect(raiseOn(a.machine, caller, "Raised on a")).toBe("snb1");
    expect(raiseOn(b, caller, "Raised on b")).toBe("snb1");
    deliver(b, a.machine);
    leave.push(enterMachine(a));
    const shard = listShards(partitionDir(a.machine.root, "shared"), {
      stream: PULSE_STREAM,
    }).find((s) => s.device === b.device)!;
    // Once the renumber is on disk, the other device's shard stops being whole.
    let broken = false;
    const now = (): number => {
      if (!broken && recordsOn(a.machine).some((r) => r.kind === PULSE_RENUMBER_KIND)) {
        appendFileSync(shard.path, 'not a record\n{"x":1}\n');
        broken = true;
      }
      return Date.now();
    };
    const tick = runWatchTick(a.store, { view: PULSE_VIEW_OPERATIONS, now, configPath: a.config });
    expect(broken).toBe(true);
    expect(tick.renumbered).toBe(1);
    expect(tick.incomplete).toHaveLength(1);
    expect(tick.incomplete[0]).toContain(b.device);
    expect(tick.change).toBeNull();
  });
});

describe("a state file that cannot be written", () => {
  test("starts no service and says why, so no two services run unseen", async () => {
    const a = writerMachine();
    mkdirSync(pulseWatchFiles(a.store).state, { recursive: true });
    leave.push(enterMachine(a));
    const outcomes: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one start after the other
      const outcome = await startPulseWatch(a.store, {
        view: PULSE_VIEW_OPERATIONS,
        configPath: a.config,
        clock: new TestClock(),
      }).then(
        (started) => {
          if (started.kind === "started") services.push(started.service);
          return started.kind;
        },
        (err: unknown) => (err instanceof Error ? err.message : String(err)),
      );
      outcomes.push(outcome);
    }
    for (const outcome of outcomes) expect(outcome).toContain("state file cannot be written");
    expect(pulseWatchStatus(a.store, a.config, PULSE_VIEW_OPERATIONS).running).toBe(false);
  });
});

describe("a state file that stops being writable while the service runs", () => {
  /*
   * A folder in the state file's place makes every write of it fail, on
   * Windows only after the rename's retry budget for a sharing violation,
   * as the same refusal code is spent there first. Each check that fails
   * may take that long, so the waits count checks (one wait each) and are
   * bounded by that budget per check.
   */
  const CHECKS_AFTER = 3;
  const CHECK_BOUND_MS = 5000 + (CHECKS_AFTER + 1) * WINDOWS_RENAME_RETRY_BUDGET_MS;

  test(
    "the service goes on and its log names the failure once",
    async () => {
      const a = writerMachine();
      const b = other();
      const clock = new TestClock();
      await start(a, clock);
      const state = pulseWatchFiles(a.store).state;
      rmSync(state);
      mkdirSync(state);
      raiseOn(b, caller, "Still followed");
      deliver(b, a.machine);
      const named = (): string[] =>
        a.log().filter((l) => l.includes("the state file cannot be written"));
      expect(
        await until(
          () => (a.page() ?? "").includes("Still followed") && named().length > 0,
          CHECK_BOUND_MS,
        ),
      ).toBe(true);
      // Further checks that each fail the write again name nothing more.
      const seen = clock.sleeps.length;
      expect(await until(() => clock.sleeps.length >= seen + CHECKS_AFTER, CHECK_BOUND_MS)).toBe(
        true,
      );
      expect(named()).toHaveLength(1);
    },
    2 * CHECK_BOUND_MS,
  );
});

/*
 * The count of the outdated servers (change stale-session-after-update,
 * design D7.5): each check of the service counts the marks of the servers
 * whose guard refuses; a changed count rewrites the Markdown page and
 * raises the web page's revision, so both show it within one check.
 */
describe("the count of the outdated servers", () => {
  const LINE =
    "1 outdated Open Second Brain server on the machine that writes this page cannot write " +
    "the board: restart its session.";

  test("a changed count rewrites the page and raises the revision", async () => {
    const a = writerMachine("dev-a", { pulse_web: "on" });
    rememberFreePort(a.store);
    raiseOn(a.machine, caller, "One item");
    const service = await start(a, new TestClock());
    expect(a.page()).toContain("One item");
    expect(a.page()).not.toContain("outdated Open Second Brain");
    const events = await fetch(`${service.web.address}events`);
    const stream = readStream(events, (text) => revisionsOf(text).includes(1));
    expect(
      writeOutdatedServerMark(a.store, {
        format: OUTDATED_MARK_FORMAT,
        pid: process.pid,
        started: processStartIdentity(process.pid),
        running: "2.3.1",
        installed: "2.3.2",
        at: new Date().toISOString(),
        client: "claude-code",
        project: "alpha",
        folder: "alpha-wt",
        server_started: "2026-12-01T09:30:00.000Z",
      }),
    ).toBe(true);
    expect(await until(() => (a.page() ?? "").includes(LINE))).toBe(true);
    expect(revisionsOf(await stream)).toEqual([0, 1]);
    const board = (await (await fetch(`${service.web.address}board.json`)).json()) as PulseWebBoard;
    expect(board.outdated_servers).toBe(1);
    // The page names the server, so the owner can tell which session to restart.
    expect(board.outdated_server_list).toMatchObject([
      {
        pid: process.pid,
        host: "Claude Code",
        project: "alpha",
        folder: "alpha-wt",
        running: "2.3.1",
      },
    ]);
    // The server's mark goes: the line leaves the page at the next check.
    rmSync(join(outdatedServersDir(a.store), `${process.pid}.json`));
    expect(await until(() => !(a.page() ?? "").includes("outdated Open Second Brain"))).toBe(true);
  });
});
