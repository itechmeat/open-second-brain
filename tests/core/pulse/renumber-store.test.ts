/**
 * Every record of the pulse board goes to the store the board was read
 * from, in the partition the board reads, and a store that takes no write
 * still shows its board (change pulse-renumber-store).
 *
 *  - The watch service's renumbers go to the store the service holds, also
 *    once the machine config names another one.
 *  - A renumber a frozen store refuses waits: the check goes on, the page
 *    file and the web page follow the board, the log names the reason once
 *    for each freeze, and the first check after the freeze appends it.
 *  - A board write inside a private operation is refused by name: nothing
 *    is written to either partition, since the board reads `shared` only
 *    and a private operation writes nothing there.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";

import { openPolicy } from "../../../src/core/brain/policy/index.ts";
import { resetFreezeMarkerCache } from "../../../src/core/brain/freeze-marker.ts";
import {
  holdMigrationGate,
  recordMigrationGateProgress,
  releaseMigrationGate,
} from "../../../src/core/migration-gate.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";
import {
  runWatchTick,
  startPulseWatch,
  type PulseWatchService,
} from "../../../src/core/pages/pulse/watch.ts";
import type { PulseWebBoard } from "../../../src/core/pages/pulse/web-page.ts";
import { adoptPulseGroup } from "../../../src/core/pulse/adopt.ts";
import {
  PULSE_RENUMBER_KIND,
  PULSE_STATE_DIR,
  PULSE_STREAM,
  PULSE_WATCH_LOG_FILE,
} from "../../../src/core/pulse/constants.ts";
import { pulseSessionEnd, pulseWrite, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import { movePulseItem } from "../../../src/core/pulse/move.ts";
import { writePulseProjectName } from "../../../src/core/pulse/project-names.ts";
import { writePulseProjectOrder } from "../../../src/core/pulse/project-order.ts";
import { STORE_LOCKS_DIR, STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { withLocalLock, withLockWaitCap } from "../../../src/core/store/local-lock.ts";
import { withOperationPrivacy } from "../../../src/core/store/operation-scope.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { openStore, type StoreHandle } from "../../../src/core/store/store-open.ts";
import { recordSwitchMarker } from "../../../src/core/store/store-only.ts";
import { StoreWriteError } from "../../../src/core/store/store-write.ts";
import { VIEW_PULSE_PAGE } from "../../../src/core/view/constants.ts";
import { claimViewWriter } from "../../../src/core/view/writer.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import {
  deliver,
  foldOn,
  machines,
  putRecords,
  raiseOn,
  recordsOfKind,
  recordsOn,
  writeOn,
  type Machine,
} from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { claimAndItem } from "./fixtures/records.ts";
import {
  enterMachine,
  rememberFreePort,
  TestClock,
  until,
  untilAsync,
  watchedMachine,
} from "./fixtures/watch.ts";

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const services: PulseWatchService[] = [];
const leave: Array<() => void> = [];
afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- each service stops before its store goes
  for (const s of services.splice(0)) await s.stop();
  for (const restore of leave.splice(0).toReversed()) restore();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
  resetFreezeMarkerCache();
  forgetMachineStateCache();
});

const caller: PulseCaller = {
  project: repoProject("sample-notes-box"),
  agent: "agent-one",
  session: "renumber-store-session",
  authority: "agent",
};

describe("the renumbers of the watch service", () => {
  test("go to the store the service holds once the machine config names another one", () => {
    const a = watchedMachine(stores, mkTemp, "dev-a", { keys: { pulse_web: "off" } });
    const [b, c] = machines(stores, "dev-b", "dev-a") as [Machine, Machine];
    raiseOn(a.machine, caller, "Raised on a");
    raiseOn(b, caller, "Raised on b");
    deliver(b, a.machine);
    leave.push(enterMachine(a));
    // The config file names the other store, as after an owner's edit of it.
    delete process.env[STORE_ROOT_ENV];
    writeFileSync(a.config, `${readFileSync(a.config, "utf8")}store_root: '${c.root}'\n`);
    const check = () =>
      runWatchTick(a.store, {
        view: PULSE_VIEW_OPERATIONS,
        now: Date.now,
        configPath: a.config,
      }).renumbered;
    expect([check(), check(), check()]).toEqual([1, 0, 0]);
    expect(recordsOfKind(a.machine, PULSE_RENUMBER_KIND)).toHaveLength(1);
    expect([...foldOn(a.machine).items.values()].some((item) => item.displaced)).toBe(false);
    expect(recordsOn(c)).toEqual([]);
  });

  test("are not held back by a freeze of the other brain the machine config names now", () => {
    const { a, check } = displacedKeepingPages();
    const [c] = machines(stores, "dev-a") as [Machine];
    const vault = mkTemp("o2b-pulse-other-vault-");
    freezeVaultFile(vault);
    delete process.env[STORE_ROOT_ENV];
    const keys = readFileSync(a.config, "utf8").replace(/^vault: .*$/m, `vault: '${vault}'`);
    writeFileSync(a.config, `${keys}store_root: '${c.root}'\n`);
    expect(check()).toMatchObject({ renumbered: 1, renumberProblem: null });
  });

  for (const [stop, name, hold, release] of [
    ["a freeze", "vault-frozen", freezeVaultFile, unfreezeVaultFile],
    [
      "a migration",
      "migration",
      (vault: string) => holdMigrationGate(vault, "migrate-named"),
      (vault: string) => releaseMigrationGate(vault, "migrate-named"),
    ],
  ] as const) {
    test(`are held back by ${stop} of the store's own vault once the config names another store`, () => {
      const { a, vault, check } = displacedKeepingPages();
      const [c] = machines(stores, "dev-a") as [Machine];
      delete process.env[STORE_ROOT_ENV];
      appendFileSync(a.config, `store_root: '${c.root}'\n`);
      // This machine switched to the other store: its own state says nothing of this vault.
      recordSwitchMarker(c.root, "dev-a");
      hold(vault);
      const held = check();
      expect(held.renumbered).toBe(0);
      expect(held.renumberProblem).toContain(name);
      release(vault);
      expect(check()).toMatchObject({ renumbered: 1, renumberProblem: null });
    });
  }

  test("a running service keeps to the vault its store was opened with", async () => {
    const { a, vault } = displacedKeepingPages();
    const [c] = machines(stores, "dev-a") as [Machine];
    freezeVaultFile(vault);
    delete process.env[STORE_ROOT_ENV];
    appendFileSync(a.config, `store_root: '${a.machine.root}'\n`);
    const started = await startPulseWatch(a.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: a.config,
      clock: new TestClock(),
    });
    if (started.kind !== "started") throw new Error("the service did not start");
    services.push(started.service);
    const config = readFileSync(a.config, "utf8").replace(a.machine.root, c.root);
    writeFileSync(a.config, config);
    const summary = "Arrived after the edit";
    const item = claimAndItem({ at: Date.now(), device: "dev-b", project: "zy", summary });
    putRecords(a.machine, item.records);
    expect(await until(() => (a.page() ?? "").includes(summary))).toBe(true);
    expect(recordsOfKind(a.machine, PULSE_RENUMBER_KIND)).toEqual([]);
    unfreezeVaultFile(vault);
    expect(await until(() => a.log().some((line) => line.includes("renumbered ")))).toBe(true);
  });

  test("wait for the next check while another process holds the lock of the shard", () => {
    const { a, check } = displacedKeepingPages();
    const shard = listShards(partitionDir(a.machine.root, "shared"), {
      stream: PULSE_STREAM,
    }).find((s) => s.device === a.machine.device)!;
    const target = join(
      a.store.deviceStateDir,
      STORE_LOCKS_DIR,
      "shared",
      relative(partitionDir(a.machine.root, "shared"), shard.path),
    );
    const busy = withLocalLock(target, () => withLockWaitCap(check, 0));
    expect(busy).toMatchObject({ renumbered: 0, renumberProblem: null });
    expect(JSON.stringify(busy.snapshot)).toContain("Raised on b");
    expect(check().renumbered).toBe(1);
  });

  test("log one line for one migration, whatever its progress says meanwhile", async () => {
    const { a, vault } = displacedKeepingPages();
    const run = "migrate-progress";
    holdMigrationGate(vault, run);
    const progress = (step: string) => recordMigrationGateProgress(run, step);
    progress("step one");
    const started = await startPulseWatch(a.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: a.config,
      clock: new TestClock(),
    });
    if (started.kind !== "started") throw new Error("the service did not start");
    services.push(started.service);
    const said = () => a.log().filter((line) => line.includes("keeps its number"));
    expect(said()).toHaveLength(1);
    expect(said()[0]).toContain("step one");
    for (const [step, project] of [
      ["step two", "zy"],
      ["step three", "zz"],
    ] as const) {
      progress(step);
      const summary = `Arrived at ${step}`;
      const item = claimAndItem({ at: Date.now(), device: "dev-b", project, summary });
      putRecords(a.machine, item.records);
      // oxlint-disable-next-line no-await-in-loop -- one step after the other
      expect(await until(() => (a.page() ?? "").includes(`Arrived at ${step}`))).toBe(true);
    }
    expect(said()).toHaveLength(1);
    releaseMigrationGate(vault, run);
    expect(await until(() => a.log().some((line) => line.includes("renumbered ")))).toBe(true);
  });
});

const markerOf = (vault: string): string => join(vault, "Brain", ".state", "frozen.json");

/** Freeze a vault that keeps its pages, as a sync brings the marker in. */
function freezeVaultFile(vault: string): void {
  mkdirSync(dirname(markerOf(vault)), { recursive: true });
  writeFileSync(
    markerOf(vault),
    JSON.stringify({ schema: 1, frozen_at: "2026-12-01T00:00:00Z", by: "a" }),
  );
}

const unfreezeVaultFile = (vault: string): void => rmSync(markerOf(vault));

/** A machine that keeps its pages, writes the board's page and holds a displaced item. */
function displacedKeepingPages() {
  const a = watchedMachine(stores, mkTemp, "dev-a", { writer: true, keys: { pulse_web: "off" } });
  const [b] = machines(stores, "dev-b") as [Machine];
  raiseOn(a.machine, caller, "Raised on a");
  raiseOn(b, caller, "Raised on b");
  deliver(b, a.machine);
  leave.push(enterMachine(a));
  const vault = mkTemp("o2b-pulse-renumber-vault-");
  mkdirSync(join(vault, "Brain"));
  appendFileSync(a.config, `vault: '${vault}'\n`);
  const check = () =>
    runWatchTick(a.store, {
      view: PULSE_VIEW_OPERATIONS,
      now: Date.now,
      configPath: a.config,
      vault,
    });
  return { a, vault, check };
}

/** A store-only machine that writes the page and holds a displaced item. */
interface Displaced {
  readonly env: StoreEnv;
  readonly store: StoreHandle;
  readonly machine: Machine;
  readonly other: Machine;
  page(): string;
  log(): string;
}

function displacedMachine(): Displaced {
  const [other] = machines(stores, "dev-b") as [Machine];
  raiseOn(other, caller, "Raised on b");
  const env = makeStoreEnv("o2b-pulse-renumber-frozen-", { dualWrite: false });
  leave.push(() => env.cleanup());
  const view = join(env.parent, "view");
  mkdirSync(view);
  appendFileSync(env.configPath, `agent_name: watch-agent\nview_target: '${view}'\n`);
  switchDevice(env.storeRoot);
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  const machine = { root: env.storeRoot, device: "dev-a" };
  const store = openStore(machine);
  claimViewWriter(store, { agent: "t", now: Date.now });
  raiseOn(machine, caller, "Raised on a");
  deliver(other, machine);
  const text = (path: string): string => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return "";
    }
  };
  return {
    env,
    store,
    machine,
    other,
    page: () => text(join(view, VIEW_PULSE_PAGE)),
    log: () => text(join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_WATCH_LOG_FILE)),
  };
}

const freezeOf = (d: Displaced) =>
  openPolicy({
    vault: d.env.vault,
    configPath: d.env.configPath,
    deviceProvider: () => "dev-a",
  }).freeze();

const freeze = async (d: Displaced, reason: string): Promise<void> => {
  (await freezeOf(d)).freezeVault({ agent: "@operator", reason });
};

describe("a displaced item on a frozen store", () => {
  test("a check answers why the renumber waits, and shows the board as it is", async () => {
    const d = displacedMachine();
    await freeze(d, "hold");
    const before = recordsOn(d.machine).length;
    const tick = runWatchTick(d.store, {
      view: PULSE_VIEW_OPERATIONS,
      now: Date.now,
      configPath: d.env.configPath,
    });
    expect(tick.renumbered).toBe(0);
    expect(tick.renumberProblem).toContain("vault-frozen");
    expect(JSON.stringify(tick.snapshot)).toContain("Raised on b");
    expect(d.page()).toContain("Raised on b");
    expect(recordsOn(d.machine)).toHaveLength(before);
  });

  test("the page file and the web page keep following the board, and the renumber lands after the freeze", async () => {
    const d = displacedMachine();
    rememberFreePort(d.store);
    await freeze(d, "hold one");
    const started = await startPulseWatch(d.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: d.env.configPath,
      clock: new TestClock(),
    });
    if (started.kind !== "started") throw new Error("the service did not start");
    services.push(started.service);
    const served = async (): Promise<string[]> => {
      const res = await fetch(`${started.service.web.address}board.json`);
      const board = (await res.json()) as PulseWebBoard;
      return board.groups.flatMap((g) => g.items.map((i) => i.summary));
    };
    expect((await served()).toSorted()).toEqual(["Raised on a", "Raised on b"]);

    // A record another machine wrote arrives while the store is frozen.
    raiseOn(d.other, caller, "Arrived while frozen");
    deliver(d.other, d.machine);
    expect(await untilAsync(async () => (await served()).includes("Arrived while frozen"))).toBe(
      true,
    );
    expect(d.page()).toContain("Arrived while frozen");
    expect(recordsOfKind(d.machine, PULSE_RENUMBER_KIND)).toEqual([]);
    expect(d.log()).not.toContain("check failed");
    expect(d.log().split("hold one")).toHaveLength(2);

    (await freezeOf(d)).unfreezeVault({ agent: "@operator" });
    expect(await until(() => recordsOfKind(d.machine, PULSE_RENUMBER_KIND).length > 0)).toBe(true);
    expect(await until(() => d.log().includes("renumbered "))).toBe(true);
  });
});

// `chmod` denies nothing to root or on Windows.
test.skipIf(CHMOD_CANNOT_DENY)("a renumber the store has no access for fails the check", () => {
  const d = displacedMachine();
  const folder = join(d.machine.root, "shared", "pulse");
  for (const name of readdirSync(folder, { recursive: true })) {
    const path = join(folder, `${name}`);
    if (statSync(path).isFile()) chmodSync(path, 0o400);
  }
  const before = recordsOn(d.machine).length;
  expect(() =>
    runWatchTick(d.store, {
      view: PULSE_VIEW_OPERATIONS,
      now: Date.now,
      configPath: d.env.configPath,
    }),
  ).toThrow(StoreWriteError);
  expect(recordsOn(d.machine)).toHaveLength(before);
});

describe("a board write inside a private operation", () => {
  /** The board and settings records of `root`, by partition. */
  const written = (root: string): string[] =>
    (["shared", "private"] as const).flatMap((partition) =>
      (["pulse", "settings"] as const).flatMap((stream) =>
        readStreamRecords(root, partition, { stream }).records.map(
          (r) => `${partition} ${r.kind} ${r.id}`,
        ),
      ),
    );

  /** A machine whose board holds a block of work lines, an item and a 2.2.0 group. */
  function board() {
    const a = watchedMachine(stores, mkTemp, "dev-a", { keys: { pulse_web: "off" } });
    const token = raiseOn(a.machine, caller, "On the board");
    writeOn(a.machine, caller, withChangeText({ lines: { now: "working" } }));
    putRecords(
      a.machine,
      claimAndItem({
        at: Date.now() - 60_000,
        device: "dev-b",
        project: "zz",
        summary: "Of an earlier version",
      }).records,
    );
    leave.push(enterMachine(a));
    return { ...a, token };
  }

  const refusalOf = (run: () => unknown): string => {
    try {
      withOperationPrivacy(true, run);
    } catch (err) {
      expect(err).toBeInstanceOf(StoreWriteError);
      return (err as StoreWriteError).reason;
    }
    return "none";
  };

  test("a write is refused as invalid, and names why", () => {
    const a = board();
    const before = written(a.machine.root);
    const answer = withOperationPrivacy(true, () =>
      pulseWrite(
        { view: PULSE_VIEW_OPERATIONS, caller, configPath: a.config },
        withChangeText({ changes: [{ action: "raise", kind: "notice", summary: "Lost" }] }),
      ),
    );
    expect(answer).toMatchObject({ status: "refused", reason: "invalid" });
    expect(answer.status === "refused" && answer.message).toContain("private operation");
    expect(written(a.machine.root)).toEqual(before);
  });

  test("the end of a session and the owner's four writes are refused by name", () => {
    const a = board();
    const before = written(a.machine.root);
    const owner = {
      vault: null,
      configPath: a.config,
      agent: "owner",
      forgetDreamOwnerCheck: () => undefined,
    };
    const ctx = { configPath: a.config, agent: "owner", view: PULSE_VIEW_OPERATIONS };
    expect({
      end: refusalOf(() =>
        pulseSessionEnd({ view: PULSE_VIEW_OPERATIONS, caller, configPath: a.config }),
      ),
      move: refusalOf(() => movePulseItem(a.store, a.token, "outside", ctx)),
      adopt: refusalOf(() => adoptPulseGroup(a.store, "zz", "outside", ctx)),
      name: refusalOf(() => writePulseProjectName(a.store, "sample-notes-box", "My Notes", owner)),
      order: refusalOf(() => writePulseProjectOrder(a.store, ["outside"], owner)),
    }).toEqual({
      end: "shared-only",
      move: "shared-only",
      adopt: "shared-only",
      name: "shared-only",
      order: "shared-only",
    });
    expect(written(a.machine.root)).toEqual(before);
  });

  test("a renumber waits, and the check goes on", () => {
    const a = board();
    const [b] = machines(stores, "dev-b") as [Machine];
    raiseOn(b, caller, "Raised on b");
    deliver(b, a.machine);
    leave.push(enterMachine(a));
    const before = written(a.machine.root);
    const tick = withOperationPrivacy(true, () =>
      runWatchTick(a.store, {
        view: PULSE_VIEW_OPERATIONS,
        now: Date.now,
        configPath: a.config,
      }),
    );
    expect(tick.renumbered).toBe(0);
    expect(tick.renumberProblem).toContain("private operation");
    expect(written(a.machine.root)).toEqual(before);
  });
});
