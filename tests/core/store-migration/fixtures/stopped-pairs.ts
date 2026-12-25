/**
 * Two machines of one vault that both began to migrate and were stopped,
 * for the tables of `stopped-pairs*.test.ts`: for every pair of points a run
 * can be stopped at, whichever run began first and whatever lies behind them
 * (a rollback, a retired machine), one goes on and the other follows it once
 * sync has run. They never wait for each other for ever, and a machine that
 * had imported nothing yet imports nothing the other did, also where sync
 * brings the files of the other one piece by piece or while it works.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { retireDevice } from "../../../../src/core/store/device-roster.ts";
import { initStore } from "../../../../src/core/store/store-init.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { MIGRATION_HOST } from "../../../helpers/store-migration-operations.ts";
import { migrateStore, rollback } from "./outcome.ts";
import { isOwnLine } from "./own-lines.ts";
import { makeVaultFleet, type VaultFleet, type VaultMachine } from "./vault-fleet.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 8);

const BACKUP_FAILS = "backup fails";
const BEFORE_VERIFY = "before verification";
/** Where a run is stopped, in run order. */
const POINTS = [
  "gate-closed",
  BACKUP_FAILS,
  "snapshot-taken",
  "backed-up",
  BEFORE_VERIFY,
  "migration-done",
  "device-switched",
] as const;
type Point = (typeof POINTS)[number];
/** The points that leave a run in states of their own, for the tables of what lies behind. */
const DISTINCT_POINTS: ReadonlyArray<Point> = [
  "gate-closed",
  BACKUP_FAILS,
  "backed-up",
  BEFORE_VERIFY,
  "migration-done",
];
const HOUR_MS = 3_600_000;

let fleet: VaultFleet | null = null;
const RealDate = Date;
let ahead = 0;
/** The log tells whole seconds, so runs that began seconds apart need a clock that moves on. */
class MovedDate extends RealDate {
  constructor(...given: [] | [number | string]) {
    super(...((given.length === 0 ? [RealDate.now() + ahead] : given) as [number]));
  }
  static override now(): number {
    return RealDate.now() + ahead;
  }
}
const moveOn = (): void => {
  globalThis.Date = MovedDate as DateConstructor;
  ahead += 3000;
};
afterEach(() => {
  fleet?.cleanup();
  fleet = null;
  globalThis.Date = RealDate;
  ahead = 0;
});

class Stopped extends Error {}

/**
 * Run the migration on `m` up to `point`, a stopped run of it from where it
 * was; `meanwhile` runs once its snapshot is in the log.
 */
function runTo(m: VaultMachine, point: Point | null, meanwhile?: () => void): void {
  moveOn();
  m.use();
  let waiting = meanwhile;
  const between = (): void => {
    const run = waiting;
    waiting = undefined;
    if (run === undefined) return;
    run();
    moveOn();
    m.use();
  };
  const host = {
    ...MIGRATION_HOST,
    copyOwnerOnly: (...args: Parameters<typeof MIGRATION_HOST.copyOwnerOnly>) => {
      between();
      if (point === BACKUP_FAILS) throw new Stopped("no space left");
      return MIGRATION_HOST.copyOwnerOnly(...args);
    },
  };
  const hooks = {
    atStep: (step: string): void => {
      if (step === "snapshot-taken") between();
      if (step === point) throw new Stopped();
    },
    beforeVerify: (): void => {
      if (point === BEFORE_VERIFY) throw new Stopped();
    },
  };
  const go = () => migrateStore(m.vault, { settleMs: 0, resume: true, host, hooks });
  if (point === null) expect(go().ok).toBe(true);
  else expect(go).toThrow(point === BACKUP_FAILS ? "no space left" : Stopped);
  // A run stopped before its snapshot met nobody.
  between();
}

/** One resumed run on `m`: whether it ended, or that it waits. `during` runs once it reaches `step`. */
function resume(m: VaultMachine, step?: Point, during?: () => void): boolean {
  return resumed(m, step, during).ok;
}

function resumed(
  m: VaultMachine,
  step?: Point,
  during?: () => void,
): ReturnType<typeof migrateStore> {
  moveOn();
  m.use();
  const reached = (at: string): void => {
    if (during === undefined || at !== step) return;
    during();
    moveOn();
    m.use();
  };
  const hooks = { atStep: reached, beforeVerify: () => reached(BEFORE_VERIFY) };
  const outcome = migrateStore(m.vault, { settleMs: 0, resume: true, hooks });
  if (outcome.mode !== "waiting") expect(outcome.ok).toBe(true);
  return outcome;
}

const STORE = ".open-second-brain-store/";
/** What sync has not brought yet of the files of another machine. */
const LATE = {
  "nothing late": () => false,
  "the store late": (rel: string) => rel.startsWith(STORE),
  "the settings late": (rel: string) => rel.startsWith(STORE) && rel.includes("/settings/"),
  "all but the settings late": (rel: string) =>
    rel.startsWith(STORE) && !rel.includes("/settings/"),
} satisfies Record<string, (rel: string) => boolean>;
type Late = keyof typeof LATE;

const sync = (from: string, to: string, late: Late = "nothing late") =>
  fleet!.syncVault(from, to, { skip: LATE[late] });
const both = (): void => {
  sync("dev-a", "dev-b");
  sync("dev-b", "dev-a");
};

type Trio = readonly [VaultMachine, VaultMachine, VaultMachine];
const migratedAndBack = (m: VaultMachine): void => {
  runTo(m, null);
  moveOn();
  rollback(m.vault);
  both();
};
const HISTORIES = {
  "no earlier migration": () => {},
  "dev-a rolled back": ([a]) => migratedAndBack(a),
  "dev-b rolled back": ([, b]) => migratedAndBack(b),
  "both rolled back": ([a, b]) => {
    migratedAndBack(a);
    migratedAndBack(b);
  },
  "a third machine stopped and was retired": ([a, , c]) => {
    sync("dev-a", "dev-c");
    runTo(c, BEFORE_VERIFY);
    sync("dev-c", "dev-a");
    a.use();
    const store = openStore({ root: a.root(), device: "dev-a" });
    retireDevice(store, { device: "dev-c", agent: "tester", vault: null });
    both();
  },
} satisfies Record<string, (machines: Trio) => void>;
type History = keyof typeof HISTORIES;

/** The items the store of `m` holds more than once, and the vault ids it holds them under. */
function imported(m: VaultMachine): { readonly twice: string[]; readonly ids: number } {
  m.use();
  const times = new Map<string, number>();
  const ids = new Set<string>();
  for (const record of m.records()) {
    const mark = record.body["migrated"] as
      | { key: string; sum: string; part?: number; vault?: { vault_id: string } }
      | undefined;
    if (mark === undefined || isOwnLine(record)) continue;
    if (mark.vault !== undefined) ids.add(mark.vault.vault_id);
    const item = `${mark.key} ${mark.sum} ${mark.part ?? 0}`;
    times.set(item, (times.get(item) ?? 0) + 1);
  }
  return { twice: [...times].filter(([, n]) => n > 1).map(([item]) => item), ids: ids.size };
}

/** Whether a run stopped at `point`, or one that ended (null), had imported. */
const hadImported = (point: Point | null): boolean =>
  point === null || POINTS.indexOf(point) >= POINTS.indexOf(BEFORE_VERIFY);

/**
 * Run `story` on dev-a and dev-b, let sync run, and resume both until they
 * end; what is wrong then. `at` is where each stood before they met.
 */
function settle(
  history: History,
  at: readonly [Point | null, Point | null],
  story: (a: VaultMachine, b: VaultMachine) => void,
): string | null {
  fleet = makeVaultFleet(["dev-a", "dev-b", "dev-c"]);
  try {
    const trio = ["dev-a", "dev-b", "dev-c"].map((name) => fleet!.machine(name));
    const [a, b] = trio as unknown as Trio;
    a.use();
    initStore({ root: a.root() });
    both();
    HISTORIES[history](trio as unknown as Trio);
    story(a, b);
    both();
    let ended = false;
    for (let round = 0; round < 3 && !ended; round++) {
      const first = resume(a);
      both();
      const second = resume(b);
      both();
      ended = first && second;
    }
    if (!ended) return "both wait";
    const { twice, ids } = imported(b);
    // Two machines that had both imported before they met did so on their own.
    if (twice.length > 0 && !at.every(hadImported)) return `${twice.length} item(s) twice`;
    return ids === 1 ? null : `${ids} vault ids`;
  } finally {
    fleet.cleanup();
    fleet = null;
  }
}

/** The table of one history: every pair of stop points, in both orders of the two runs. */
export function everyPairEnds(history: History): void {
  test.each([
    ["one run began within the other", true],
    ["one run after the other", false],
  ])(`${history}, %s: every pair of stop points ends`, (_label, crossed) => {
    const points = history === "no earlier migration" ? POINTS : DISTINCT_POINTS;
    const wrong: Record<string, string> = {};
    for (const first of points) {
      for (const second of points) {
        const outcome = settle(history, [first, second], (a, b) => {
          if (crossed) runTo(a, first, () => runTo(b, second));
          else {
            runTo(a, first);
            runTo(b, second);
          }
        });
        if (outcome !== null) wrong[`dev-a at ${first}, dev-b at ${second}`] = outcome;
      }
    }
    expect(wrong).toEqual({});
  });
}

/** The table of a sync that brings dev-b the files of dev-a in pieces, dev-b being resumed between. */
export function everyLateArrivalEnds(): void {
  const lates = ["the store late", "the settings late", "all but the settings late"] as const;
  const ends = [BACKUP_FAILS, "backed-up", BEFORE_VERIFY, "migration-done", null] as const;
  const stops = ["gate-closed", BACKUP_FAILS, "snapshot-taken", "backed-up"] as const;
  test.each(lates)("%s: a machine that had imported nothing imports nothing twice", (late) => {
    const wrong: Record<string, string> = {};
    for (const first of ends) {
      for (const second of stops) {
        for (const older of ["dev-a", "dev-b"]) {
          const outcome = settle("no earlier migration", [first, second], (a, b) => {
            if (older === "dev-b") runTo(b, second);
            runTo(a, first);
            if (older === "dev-a") runTo(b, second);
            sync("dev-a", "dev-b", late);
            resume(b);
          });
          const where = `dev-a at ${first ?? "its end"}, dev-b at ${second}, ${older} first`;
          if (outcome !== null) wrong[where] = outcome;
        }
      }
    }
    expect(wrong).toEqual({});
  });
}

/** The table of a sync, and a try of dev-b, while the resumed run of dev-a is under way. */
export function everySyncDuringARunEnds(): void {
  const steps = ["snapshot-taken", "backed-up", BEFORE_VERIFY] as const;
  test.each(Object.keys(LATE) as Late[])(
    "a try while the other one works, %s: it waits",
    (late) => {
      const wrong: Record<string, string> = {};
      for (const first of [BACKUP_FAILS, "snapshot-taken", "backed-up"] as const) {
        for (const second of [BACKUP_FAILS, "backed-up"] as const) {
          for (const step of steps) {
            // A run that resumes behind its backup takes no snapshot again.
            if (first === "backed-up" && step === "snapshot-taken") continue;
            const tries: boolean[] = [];
            const outcome = settle("no earlier migration", [first, second], (a, b) => {
              runTo(a, first);
              runTo(b, second);
              both();
              resume(a, step, () => {
                sync("dev-a", "dev-b", late);
                tries.push(resume(b));
              });
            });
            const where = `dev-a at ${first}, dev-b at ${second}, sync while dev-a is at ${step}`;
            if (tries.join() !== "false") wrong[where] = `it did not wait once: ${tries.join()}`;
            else if (outcome !== null) wrong[where] = outcome;
          }
        }
      }
      expect(wrong).toEqual({});
    },
  );
}

/** The table of a clock that was wrong at the first try of dev-a and right at its second. */
export function everyCorrectedClockEnds(): void {
  test.each([
    ["fast", 3 * HOUR_MS],
    ["slow", -3 * HOUR_MS],
  ])("a clock that was %s at the first try: every pair ends", (_label, off) => {
    const wrong: Record<string, string> = {};
    for (const early of ["gate-closed", BACKUP_FAILS, "backed-up"] as const) {
      for (const first of ["snapshot-taken", BEFORE_VERIFY] as const) {
        // A run that resumes behind its backup takes no snapshot again.
        if (early === "backed-up" && first === "snapshot-taken") continue;
        for (const second of [BACKUP_FAILS, BEFORE_VERIFY] as const) {
          const outcome = settle("no earlier migration", [first, second], (a, b) => {
            ahead += off;
            runTo(a, early);
            ahead -= off;
            runTo(a, first);
            runTo(b, second);
          });
          const where = `dev-a at ${early}, then at ${first}, dev-b at ${second}`;
          if (outcome !== null) wrong[where] = outcome;
        }
      }
    }
    expect(wrong).toEqual({});
  });
}

/** The newest log shard of `device` in the vault of `m`. */
function logOf(m: VaultMachine, device: string): string {
  const dir = join(m.vault, "Brain", "log");
  const shards = readdirSync(dir).filter((name) => name.endsWith(`.${device}.jsonl`));
  return join(dir, shards.toSorted().at(-1)!);
}

/** Places inside the snapshot line of a migration: its first byte, the time, the kind, the run id, its last byte. */
const SNAPSHOT_CUTS = {
  "after its first byte": () => 1,
  "in its time": () => 15,
  "in its kind": (line: string) => line.indexOf("snapshot") + 4,
  "in its run id": (line: string) => line.indexOf("store-migration") + 20,
  "before its last byte": (line: string) => line.length - 1,
} satisfies Record<string, (line: string) => number>;

/** `text` cut at `where` inside the snapshot line of the migration in it. */
function cutInSnapshot(text: string, where: keyof typeof SNAPSHOT_CUTS): string {
  const lines = text.split("\n");
  const at = lines.findLastIndex((line) => line.includes('"reason":"store-migration"'));
  expect(at).toBeGreaterThanOrEqual(0);
  const cut = lines[at]!.slice(0, SNAPSHOT_CUTS[where](lines[at]!));
  return [...lines.slice(0, at), cut].join("\n");
}

/** Runs whose log ends inside the line that would name them: nothing else in it tells of a migration. */
export function everyCutSnapshotLineEnds(): void {
  test.each([
    ["dev-a", ["dev-a"]],
    ["dev-b", ["dev-b"]],
    ["both machines", ["dev-a", "dev-b"]],
  ])("a crash of %s cut its snapshot line: every pair of stop points ends", (_label, crashed) => {
    const wrong: Record<string, string> = {};
    for (const first of ["snapshot-taken", "backed-up"] as const) {
      for (const second of ["snapshot-taken", "backed-up"] as const) {
        for (const where of ["after its first byte", "before its last byte"] as const) {
          const outcome = settle("no earlier migration", [first, second], (a, b) => {
            runTo(a, first);
            runTo(b, second);
            for (const m of [a, b]) {
              if (!crashed.includes(m.name)) continue;
              const log = logOf(m, m.name);
              writeFileSync(log, cutInSnapshot(readFileSync(log, "utf8"), where));
            }
          });
          if (outcome !== null) wrong[`dev-a at ${first}, dev-b at ${second}, ${where}`] = outcome;
        }
      }
    }
    expect(wrong).toEqual({});
  });
}

/** A sync that has brought dev-b the log of dev-a up to a place inside its snapshot line. */
export function everyArrivingSnapshotLineIsWaitedFor(): void {
  const cuts = Object.keys(SNAPSHOT_CUTS) as Array<keyof typeof SNAPSHOT_CUTS>;
  test.each(cuts)(
    "an import whose snapshot line sync has brought cut %s is waited for",
    (where) => {
      const wrong: Record<string, string> = {};
      for (const second of ["gate-closed", BACKUP_FAILS, "snapshot-taken", "backed-up"] as const) {
        let said = "";
        const outcome = settle("no earlier migration", [BEFORE_VERIFY, second], (a, b) => {
          runTo(b, second);
          runTo(a, BEFORE_VERIFY);
          sync("dev-a", "dev-b", "the store late");
          const arrived = logOf(b, "dev-a");
          const whole = readFileSync(arrived, "utf8");
          writeFileSync(arrived, cutInSnapshot(whole, where));
          const met = resumed(b);
          said = met.mode === "waiting" ? `${met.reason} ${met.advice}` : met.mode;
          writeFileSync(arrived, whole);
        });
        if (!said.startsWith("waiting for the rest of the log of dev-a: ")) wrong[second] = said;
        else if (!said.includes("`o2b store device retire <device-id> --force`"))
          wrong[second] = said;
        else if (outcome !== null) wrong[second] = outcome;
      }
      expect(wrong).toEqual({});
    },
  );

  // The device is no machine of the migration: it only writes to the same log.
  test.each([
    ["may begin a migration's snapshot", '{"ts":"2026-11-17T10:00:00Z","', [false, true]],
    ["shows another kind", '{"ts":"2026-11-17T10:00:00Z","kind":"note","payl', [true, true]],
    ["is not there: the log is empty", "", [true, true]],
  ])(
    "the cut line of a third device %s: before and after it is retired",
    (_label, cut, expected) => {
      const tries = [false, true].map((retired) => {
        let went = false;
        const outcome = settle("no earlier migration", ["backed-up", null], (a) => {
          runTo(a, "backed-up");
          writeFileSync(join(a.vault, "Brain", "log", "2026-11-17.dev-c.jsonl"), cut);
          const store = openStore({ root: a.root(), device: "dev-a" });
          if (retired) retireDevice(store, { device: "dev-c", agent: "tester", vault: null });
          const met = resumed(a);
          went = met.mode !== "waiting";
          if (met.mode === "waiting") expect(met.reason).toContain("the log of dev-c: ");
        });
        // The machines end their migration exactly where the first one was not held up.
        expect(outcome).toBe(went ? null : "both wait");
        return went;
      });
      expect(tries).toEqual(expected);
    },
  );
}

/** Runs whose last log line a crash, or a sync that has not finished, left cut. */
export function everyCutLogLineEnds(): void {
  const CUT = '{"ts":"2026-11-17T10:00:00Z","kind":"store-migr';
  test.each([
    ["dev-a", ["dev-a"]],
    ["dev-b", ["dev-b"]],
    ["both machines", ["dev-a", "dev-b"]],
  ])("a crash of %s cut its last log line: every pair of stop points ends", (_label, crashed) => {
    const wrong: Record<string, string> = {};
    for (const first of ["snapshot-taken", "backed-up"] as const) {
      for (const second of ["snapshot-taken", "backed-up"] as const) {
        const outcome = settle("no earlier migration", [first, second], (a, b) => {
          runTo(a, first);
          runTo(b, second);
          for (const m of [a, b]) {
            if (crashed.includes(m.name)) appendFileSync(logOf(m, m.name), CUT);
          }
        });
        if (outcome !== null) wrong[`dev-a at ${first}, dev-b at ${second}`] = outcome;
      }
    }
    expect(wrong).toEqual({});
  });

  test("an import whose line sync has brought half is waited for", () => {
    const tries: boolean[] = [];
    const outcome = settle("no earlier migration", [BEFORE_VERIFY, "backed-up"], (a, b) => {
      runTo(b, "backed-up");
      runTo(a, BEFORE_VERIFY);
      sync("dev-a", "dev-b", "the store late");
      const arrived = logOf(b, "dev-a");
      const whole = readFileSync(arrived, "utf8");
      writeFileSync(arrived, whole.slice(0, whole.lastIndexOf("store-migration-import")));
      tries.push(resume(b));
      writeFileSync(arrived, whole);
    });
    expect([tries, outcome]).toEqual([[false], null]);
  });
}
