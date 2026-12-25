/**
 * Two machines of one vault that both began to migrate and were stopped,
 * for the tables of `stopped-pairs*.test.ts`: for every pair of points a run
 * can be stopped at, whichever run began first and whatever lies behind them
 * (a rollback, a retired machine), one goes on and the other follows it once
 * sync has run. They never wait for each other for ever, and a machine that
 * had imported nothing yet imports nothing the other did.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";

import { retireDevice } from "../../../../src/core/store/device-roster.ts";
import { initStore } from "../../../../src/core/store/store-init.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { MIGRATION_HOST } from "../../../helpers/store-migration-operations.ts";
import { migrateStore, rollback } from "./outcome.ts";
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

/** Run the migration on `m` up to `point`; `meanwhile` runs once its snapshot is in the log. */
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
  const go = () => migrateStore(m.vault, { settleMs: 0, host, hooks });
  if (point === null) expect(go().ok).toBe(true);
  else expect(go).toThrow();
  // A run stopped before its snapshot met nobody.
  between();
}

/** One resumed run on `m`: whether it ended, or that it waits. */
function resume(m: VaultMachine): boolean {
  moveOn();
  m.use();
  const outcome = migrateStore(m.vault, { settleMs: 0, resume: true });
  if (outcome.mode !== "waiting") expect(outcome.ok).toBe(true);
  return outcome.ok;
}

const sync = (from: string, to: string) => fleet!.syncVault(from, to);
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
  for (const { body } of m.records()) {
    const mark = body["migrated"] as
      | { key: string; sum: string; part?: number; vault?: { vault_id: string } }
      | undefined;
    if (mark === undefined || body["event_type"] === "snapshot") continue;
    if (mark.vault !== undefined) ids.add(mark.vault.vault_id);
    const item = `${mark.key} ${mark.sum} ${mark.part ?? 0}`;
    times.set(item, (times.get(item) ?? 0) + 1);
  }
  return { twice: [...times].filter(([, n]) => n > 1).map(([item]) => item), ids: ids.size };
}

/** Stop dev-a and dev-b at `at`, let sync run, and resume both until they end; what is wrong then. */
function settle(history: History, crossed: boolean, at: readonly [Point, Point]): string | null {
  fleet = makeVaultFleet(["dev-a", "dev-b", "dev-c"]);
  try {
    const trio = ["dev-a", "dev-b", "dev-c"].map((name) => fleet!.machine(name));
    const [a, b] = trio as unknown as Trio;
    a.use();
    initStore({ root: a.root() });
    both();
    HISTORIES[history](trio as unknown as Trio);
    if (crossed) runTo(a, at[0], () => runTo(b, at[1]));
    else {
      runTo(a, at[0]);
      runTo(b, at[1]);
    }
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
    const [aHad, bHad] = at.map((point) => POINTS.indexOf(point) >= POINTS.indexOf(BEFORE_VERIFY));
    if (twice.length > 0 && !(aHad && bHad)) return `${twice.length} item(s) twice`;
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
    const wrong: Record<string, string> = {};
    for (const first of POINTS) {
      for (const second of POINTS) {
        const answer = settle(history, crossed, [first, second]);
        if (answer !== null) wrong[`dev-a at ${first}, dev-b at ${second}`] = answer;
      }
    }
    expect(wrong).toEqual({});
  });
}
