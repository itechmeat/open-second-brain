import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Two and three machines that raise in one project at the same time
 * (design D2; spec `pulse-board` "Items raised at the same time in one
 * project converge by record order", "A renumbered item is marked for
 * seven days", "Only a board write appends records"; scenario A4).
 *
 * Each machine is a store of its own; the simulated syncer copies a
 * device's shard folder from one store into another. The earlier claim
 * in record order keeps the number, the later item is displaced and shown
 * with the number it claimed and the mark "number is changing" until the
 * first machine that folds the collision appends a renumber at a board
 * write, whichever machine raised the item. The renumber claims the next
 * number by the counter rule; of two renumbers for one displacement the
 * first in record order holds. After a renumber the item is marked "was"
 * its old token for seven days after the renumber's clock. No token and
 * no line of the page holds a device id.
 *
 * The watch service's half of D2 (a check that appends the renumber and
 * nothing else) belongs to the watch loop and is tested with it.
 */
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PULSE_RENUMBER_KIND, PULSE_V2_RECORD_KINDS } from "../../../src/core/pulse/constants.ts";
import { pulseRead, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { runWatchTick } from "../../../src/core/pages/pulse/watch.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { VIEW_PULSE_PAGE } from "../../../src/core/view/constants.ts";
import { renderPulsePage } from "../../../src/core/view/pulse-page.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import {
  deliver,
  foldOn,
  itemOf,
  machines,
  putRecords,
  raiseOn,
  recordsOfKind,
  recordsOn,
  snapshotOn,
  writeOn,
  type Machine,
} from "./fixtures/machines.ts";
import { LINES_CHANGE_TEXT } from "./fixtures/change-text.ts";
import { repoProject } from "./fixtures/project.ts";
import { claimAndItem, itemRec, numberRec, ref, slotRec } from "./fixtures/records.ts";
import { foldPulse as fold220 } from "./fixtures/fold-220/fold.ts";
import { on } from "./fixtures/store-on.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);
const mkTemp = tempDirs();

let clock = T0;
/** Move the clock on, so every step orders after the one before it. */
function tick(ms: number = MINUTE): number {
  clock += ms;
  setSystemTime(new Date(clock));
  return clock;
}

const stores: TestStore[] = [];
beforeEach(() => {
  clock = T0;
  setSystemTime(new Date(T0));
});
afterEach(() => {
  setSystemTime();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const SNB = repoProject("sample-notes-box");
const GF = repoProject("Golden Fish");
const agentIn = (project: PulseCaller["project"]): PulseCaller => ({
  project,
  agent: "agent-1",
  // A session of its own: its work lines are kept per session (design D11).
  session: "collision-session",
  authority: "agent",
});
const caller = agentIn(SNB);
const owner: PulseCaller = { project: null, session: null, authority: "human" };

/** A write that adds no item: the work lines of the project, with the fixture's sentence. */
const lines = (now: string) => ({ lines: { now, change_text: LINES_CHANGE_TEXT } });

/** Three items raised on `first` and delivered to the others: the project's counter stands at 3. */
function history(first: Machine, others: ReadonlyArray<Machine>): void {
  for (const summary of ["one", "two", "three"]) {
    raiseOn(first, caller, summary);
    tick();
  }
  for (const m of others) deliver(first, m);
}

/** Every machine's own shard folder delivered to every other machine, senders in the order given. */
function syncAll(order: ReadonlyArray<Machine>): void {
  for (const from of order) for (const to of order) if (to !== from) deliver(from, to);
}

/** The line of `page` that holds `summary`. */
function lineOf(page: string, summary: string): string {
  const line = page.split("\n").find((l) => l.includes(`: ${summary}`));
  if (line === undefined) throw new Error(`no line for ${summary} in\n${page}`);
  return line;
}

const pageOn = (m: Machine, now: number = clock): string => renderPulsePage(snapshotOn(m, now));

/** What two machines show of the board: every item's token and marks, by summary. */
const shown = (m: Machine, now: number = clock) =>
  [...foldOn(m, now).items.values()]
    .map((i) => [i.fields.summary, i.number, i.displaced, i.was])
    .toSorted((x, y) => String(x[0]).localeCompare(String(y[0])));

describe("two machines raise the same number (A4)", () => {
  test.each([
    ["a first", "a"],
    ["a first", "b"],
    ["b first", "a"],
    ["b first", "b"],
  ])("arrival %s, the next board write on %s", (order, writer) => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    history(a, [b]);
    expect(raiseOn(a, caller, "on a")).toBe("snb4");
    tick();
    expect(raiseOn(b, caller, "on b")).toBe("snb4");
    tick();
    if (order === "a first") {
      deliver(a, b);
      deliver(b, a);
    } else {
      deliver(b, a);
      deliver(a, b);
    }

    // Before any write: the earlier claim holds, the later one is displaced
    // and shown with the token it claimed and the mark.
    for (const m of [a, b]) {
      const fold = foldOn(m);
      expect(itemOf(fold, "on a")).toMatchObject({ number: "snb4", displaced: false, was: null });
      expect(itemOf(fold, "on b")).toMatchObject({ number: "snb4", displaced: true, was: null });
      const page = pageOn(m);
      expect(lineOf(page, "on b")).toContain("=snb4 ");
      expect(lineOf(page, "on b")).toContain("number is changing");
      expect(lineOf(page, "on a")).not.toContain("number is changing");
      expect(page).not.toMatch(/dev-[ab]/);
    }
    // A read and a refresh append nothing: the renumber waits for a board write.
    for (const m of [a, b]) {
      const before = recordsOn(m).length;
      expect(
        on(m.root, m.device, () =>
          pulseRead(
            { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
            { scope: "all" },
          ),
        ).status,
      ).toBe("ok");
      snapshotOn(m);
      expect(recordsOn(m).length).toBe(before);
    }

    const w = writer === "a" ? a : b;
    const other = w === a ? b : a;
    expect(writeOn(w, caller, lines("board work")).status).toBe("ok");
    tick();
    // One renumber, on the writing machine, for the item of machine b,
    // claiming the next number of the project.
    const renumbers = recordsOfKind(w, PULSE_RENUMBER_KIND);
    expect(renumbers.map((r) => [r.device, r.body["item"], r.body["claim"]])).toEqual([
      [w.device, itemOf(foldOn(w), "on b").id, { n: 5 }],
    ]);
    deliver(w, other);
    for (const m of [a, b]) {
      const fold = foldOn(m);
      expect(itemOf(fold, "on a")).toMatchObject({ number: "snb4", displaced: false, was: null });
      expect(itemOf(fold, "on b")).toMatchObject({ number: "snb5", displaced: false, was: "snb4" });
      expect(fold.tokenMax.get(itemOf(fold, "on b").projectId!)).toBe(5);
      const page = pageOn(m);
      expect(lineOf(page, "on b")).toContain("=snb5 ");
      expect(lineOf(page, "on b")).toContain("was snb4");
      expect(lineOf(page, "on b")).not.toContain("number is changing");
      expect(page).not.toMatch(/dev-[ab]/);
    }
    expect(shown(a)).toEqual(shown(b));
  });

  test("a raise in the write that renumbers takes its number before the renumber", () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    history(a, [b]);
    raiseOn(a, caller, "on a");
    tick();
    raiseOn(b, caller, "on b");
    tick();
    deliver(a, b);
    deliver(b, a);
    expect(raiseOn(b, caller, "after")).toBe("snb5");
    tick();
    const fold = foldOn(b);
    expect(itemOf(fold, "on b")).toMatchObject({ number: "snb6", was: "snb4" });
    expect(itemOf(fold, "after")).toMatchObject({ number: "snb5", displaced: false });
  });

  test("the owner's answer by the token names the holder, and the write renumbers the other", () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    history(a, [b]);
    raiseOn(a, caller, "on a");
    tick();
    raiseOn(b, caller, "on b");
    tick();
    deliver(a, b);
    deliver(b, a);
    const answer = writeOn(b, owner, {
      changes: [{ action: "answer", number: "snb4", text: "use the first" }],
    });
    expect(answer).toMatchObject({ status: "ok", results: [{ token: "snb4" }] });
    tick();
    const fold = foldOn(b);
    expect(itemOf(fold, "on a").state).toBe("answered");
    expect(itemOf(fold, "on b")).toMatchObject({ number: "snb5", state: "open", was: "snb4" });
  });

  test("a write in another project renumbers nothing of this one", () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    history(a, [b]);
    raiseOn(a, caller, "on a");
    tick();
    raiseOn(b, caller, "on b");
    tick();
    deliver(a, b);
    deliver(b, a);
    expect(raiseOn(b, agentIn(GF), "fish")).toBe("gf1");
    tick();
    expect(recordsOfKind(b, PULSE_RENUMBER_KIND)).toEqual([]);
    expect(itemOf(foldOn(b), "on b")).toMatchObject({ number: "snb4", displaced: true });
  });

  test.each(["a first", "b first"])(
    "two renumbers for one displacement: the first in record order holds (%s)",
    (order) => {
      const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
      history(a, [b]);
      raiseOn(a, caller, "on a");
      tick();
      raiseOn(b, caller, "on b");
      tick();
      deliver(a, b);
      deliver(b, a);
      // Both machines write before either sees the other's renumber.
      writeOn(a, caller, lines("work on a"));
      tick();
      writeOn(b, caller, lines("work on b"));
      tick();
      const first = recordsOfKind(a, PULSE_RENUMBER_KIND);
      const second = recordsOfKind(b, PULSE_RENUMBER_KIND);
      expect([first.length, second.length]).toEqual([1, 1]);
      if (order === "a first") {
        deliver(a, b);
        deliver(b, a);
      } else {
        deliver(b, a);
        deliver(a, b);
      }
      for (const m of [a, b]) {
        const fold = foldOn(m);
        expect(itemOf(fold, "on b")).toMatchObject({ number: "snb5", was: "snb4" });
        // The later one is listed as rejected: the second renumber of one displacement.
        expect(fold.rejected.filter((r) => r.kind === PULSE_RENUMBER_KIND)).toEqual([
          expect.objectContaining({ id: second[0]!.id }),
        ]);
      }
      expect(shown(a)).toEqual(shown(b));
    },
  );
});

describe("three machines raise the same number", () => {
  test.each([
    ["a, b, c", [0, 1, 2]],
    ["c, b, a", [2, 1, 0]],
  ])("every machine ends with three tokens, arrival %s", (_label, indexes) => {
    const all = machines(stores, "dev-a", "dev-b", "dev-c") as [Machine, Machine, Machine];
    const [a, b, c] = all;
    history(a, [b, c]);
    expect(raiseOn(a, caller, "x")).toBe("snb4");
    tick();
    expect(raiseOn(b, caller, "y")).toBe("snb4");
    tick();
    expect(raiseOn(c, caller, "z")).toBe("snb4");
    tick();
    // B holds X and Y, C holds X and Z: each renumbers its own displaced item to 5.
    deliver(a, b);
    deliver(a, c);
    writeOn(b, caller, lines("work on b"));
    tick();
    writeOn(c, caller, lines("work on c"));
    tick();
    const order = indexes.map((i) => all[i]!);
    syncAll(order);
    // Y's renumber is first in record order and holds 5; Z's is ignored, Z displaced again.
    for (const m of all) {
      const fold = foldOn(m);
      expect(itemOf(fold, "x")).toMatchObject({ number: "snb4", displaced: false });
      expect(itemOf(fold, "y")).toMatchObject({ number: "snb5", displaced: false, was: "snb4" });
      expect(itemOf(fold, "z")).toMatchObject({ number: "snb4", displaced: true, was: null });
      expect(lineOf(pageOn(m), "z")).toContain("number is changing");
    }
    // The next write on a machine that holds both renumbers ends it.
    writeOn(a, caller, lines("work on a"));
    tick();
    syncAll(order);
    for (const m of all) {
      const fold = foldOn(m);
      expect(itemOf(fold, "x")).toMatchObject({ number: "snb4", displaced: false });
      expect(itemOf(fold, "y")).toMatchObject({ number: "snb5", displaced: false });
      expect(itemOf(fold, "z")).toMatchObject({ number: "snb6", displaced: false, was: "snb4" });
      const claims = recordsOfKind(m, PULSE_RENUMBER_KIND).map(
        (r) => (r.body["claim"] as { n: number }).n,
      );
      expect(claims.toSorted()).toEqual([5, 5, 6]);
      expect(pageOn(m)).not.toMatch(/dev-[abc]/);
    }
    expect(shown(b)).toEqual(shown(a));
    expect(shown(c)).toEqual(shown(a));
  });
});

describe("the seven-day mark of a renumber", () => {
  test("stands for seven days after the renumber's clock, and its end is a time-driven change", () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    history(a, [b]);
    raiseOn(a, caller, "on a");
    tick();
    raiseOn(b, caller, "on b");
    tick();
    deliver(a, b);
    deliver(b, a);
    const at = tick();
    writeOn(b, caller, lines("board work"));
    const renumbered = itemOf(foldOn(b, at), "on b");
    expect(renumbered).toMatchObject({ number: "snb5", was: "snb4", wasUntil: at + 7 * DAY });

    // Past the stale marks, the mark's end is the next time-driven change.
    expect(foldOn(b, at + 4 * DAY).nextChangeAt).toBe(at + 7 * DAY);
    const before = at + 7 * DAY - MINUTE;
    expect(itemOf(foldOn(b, before), "on b").was).toBe("snb4");
    expect(lineOf(pageOn(b, before), "on b")).toContain("was snb4");

    const after = at + 7 * DAY + MINUTE;
    expect(itemOf(foldOn(b, after), "on b")).toMatchObject({
      number: "snb5",
      was: null,
      wasUntil: null,
    });
    expect(lineOf(pageOn(b, after), "on b")).not.toContain("was snb4");
  });

  test("the view writer's page drops the mark when it ends, with no record written", () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    history(a, [b]);
    raiseOn(a, caller, "on a");
    tick();
    raiseOn(b, caller, "on b");
    tick();
    deliver(a, b);
    deliver(b, a);
    const at = tick();
    writeOn(b, caller, lines("board work"));
    const view = mkTemp("o2b-pulse-collision-view-");
    const store = openStore({ root: b.root, device: b.device });
    const page = (now: number): string => {
      refreshPulse(store, {
        view: PULSE_VIEW_OPERATIONS,
        now: () => now,
        viewWriter: true,
        viewTarget: view,
      });
      return readFileSync(join(view, VIEW_PULSE_PAGE), "utf8");
    };
    // A change the page shows (here, the stale marks three days on) writes it with the mark.
    expect(lineOf(page(at + 4 * DAY), "on b")).toContain("was snb4");
    const before = recordsOn(b).length;
    expect(lineOf(page(at + 7 * DAY + MINUTE), "on b")).not.toContain("was snb4");
    expect(recordsOn(b).length).toBe(before);
  });
});

/** `n` minutes after the start of every scenario. */
const minute = (n: number): number => T0 + n * MINUTE;

/**
 * dev-b's 2.2.0 notice numbered 1 in group `group`, and dev-c's notice of
 * the same group displaced from 1 by its later claim of slot 1: a
 * collision 2.2.0 left, with the claims a minute before each item.
 */
function legacyCollision(group: string) {
  const held = claimAndItem({
    at: minute(1),
    device: "dev-b",
    project: group,
    kind: "notice",
    summary: "Held one",
  });
  const lost = ref(minute(3));
  const item = ref(minute(4));
  return {
    held: held.item,
    lost,
    item,
    records: [
      ...held.records,
      slotRec({ ref: lost, at: minute(3), device: "dev-c" }),
      itemRec({
        ref: item,
        claim: lost,
        n: 1,
        at: minute(4),
        device: "dev-c",
        project: group,
        kind: "notice",
        summary: "Lost one",
      }),
    ],
  };
}

/** The items a read of `tokens` names on `m`, by summary. */
const namedBy = (m: Machine, tokens: string[]): unknown[] => {
  const answer = on(m.root, m.device, () =>
    pulseRead(
      { view: PULSE_VIEW_OPERATIONS, caller: owner, configPath: defaultConfigPath() },
      { tokens },
    ),
  ) as unknown as {
    readonly items: ReadonlyArray<{ readonly summary: string }>;
  };
  return answer.items.map((i) => i.summary);
};

describe("a 2.2.0 item that lost its number (design D2, D5)", () => {
  test("a board write of its adopted project gives it the project's next token by one pulse-renumber, and no 2.2.0 record", () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    const c = legacyCollision("sample-notes-box");
    putRecords(a, c.records);
    tick(10 * MINUTE);
    expect(itemOf(foldOn(a, clock), "Lost one")).toMatchObject({ number: "1", displaced: true });
    writeOn(a, caller, lines("first write after the update"));
    const renumbers = recordsOfKind(a, PULSE_RENUMBER_KIND);
    const project = foldOn(a, clock).projects.get("sample-notes-box")!;
    expect(renumbers.map((r) => r.body)).toEqual([
      expect.objectContaining({
        item: c.item,
        claim: { n: 1 },
        project_id: project.id,
        authority: "agent",
      }),
    ]);
    expect(itemOf(foldOn(a, clock), "Lost one")).toMatchObject({
      number: "snb1",
      displaced: false,
      was: "1",
    });
    expect(itemOf(foldOn(a, clock), "Held one")).toMatchObject({ number: "1", displaced: false });
    // Every record the updated machine wrote is of a kind 2.2.0 skips unread.
    const own = recordsOn(a).filter((r) => r.device === a.device);
    expect(
      own.every((r) => (PULSE_V2_RECORD_KINDS as ReadonlyArray<string>).includes(r.kind)),
    ).toBe(true);
    // A machine still on 2.2.0 rejects nothing of it and shows the board it showed.
    const old = fold220(recordsOn(a), { now: clock });
    expect(old.rejected).toEqual([]);
    expect([...old.items.values()].map((i) => i.number).toSorted()).toEqual(["1", "1@dev-c"]);
  });

  test("the watch service's check gives it a token too, with no board write", () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    const c = legacyCollision("notes");
    putRecords(a, c.records);
    tick(10 * MINUTE);
    const store = openStore({ root: a.root, device: a.device });
    const result = on(a.root, a.device, () =>
      runWatchTick(store, {
        view: PULSE_VIEW_OPERATIONS,
        now: () => clock,
        configPath: defaultConfigPath(),
      }),
    );
    expect(result.renumbered).toBe(1);
    expect(recordsOfKind(a, PULSE_RENUMBER_KIND).map((r) => r.body)).toEqual([
      expect.objectContaining({ item: c.item, project_id: "outside" }),
    ]);
    expect(itemOf(foldOn(a, clock), "Lost one")).toMatchObject({ displaced: false, was: "1" });
  });

  test("an item of a 2.2.0 group no write adopted gets a q token at any board write", () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    const c = legacyCollision("notes");
    putRecords(a, c.records);
    tick(10 * MINUTE);
    writeOn(a, caller, lines("a write of another project"));
    expect(recordsOfKind(a, PULSE_RENUMBER_KIND).map((r) => r.body)).toEqual([
      expect.objectContaining({ item: c.item, claim: { n: 1 }, project_id: "outside" }),
    ]);
    expect(itemOf(foldOn(a, clock), "Lost one")).toMatchObject({
      number: "q1",
      displaced: false,
      project: "notes",
    });
    // The next write owes nothing more.
    tick();
    writeOn(a, caller, lines("a second write"));
    expect(recordsOfKind(a, PULSE_RENUMBER_KIND)).toHaveLength(1);
  });

  test("a collision 2.2.0 settled names both items by the plain number for seven days after the settling record, then its holder alone", () => {
    const [a] = machines(stores, "dev-a") as [Machine];
    const c = legacyCollision("notes");
    const claim2 = ref(minute(10));
    // dev-c, still on 2.2.0, renumbers its own displaced item under a new slot.
    putRecords(a, [
      ...c.records,
      slotRec({ ref: claim2, slot: 2, replaces: c.lost, at: minute(10), device: "dev-c" }),
      numberRec({ item: c.item, claim: claim2, n: 1, at: minute(11), device: "dev-c" }),
    ]);
    tick(DAY);
    // Both are open notices, listed from the newest number to the oldest (change pulse-notices).
    expect(namedBy(a, ["1"])).toEqual(["Lost one", "Held one"]);
    tick(7 * DAY);
    expect(namedBy(a, ["1"])).toEqual(["Held one"]);
    expect(namedBy(a, ["1@dev-c"])).toEqual(["Lost one"]);
    expect(namedBy(a, ["2.1"])).toEqual(["Lost one"]);
  });
});
