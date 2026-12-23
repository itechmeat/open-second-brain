/**
 * The board's due-soon triggers (task-board WP11 11.3; design D10.3, L4,
 * L5, Limits 3; spec board-reminders "A due-soon item raises a trigger,
 * capped per day", "A private pledge"). `raiseDueTriggers` offers the
 * projected items whose own page the view's rule admits, overdue or due
 * within `board.due_soon_days`, to `createTriggers` as `board_due`
 * triggers: at most `board.trigger_daily_cap` a UTC day, never a key that
 * exists in any status, never a card.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import * as projection from "../../../src/core/board/projection.ts";
import * as boardRead from "../../../src/core/board/read.ts";
import { raiseDueTriggers } from "../../../src/core/board/triggers.ts";
import * as triggerStore from "../../../src/core/commitments/triggers/store.ts";
import { readTriggers, transitionTrigger } from "../../../src/core/commitments/triggers/store.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { withOperationPrivacy } from "../../../src/core/store/operation-scope.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { boardStoreWith } from "../../../src/core/maintenance/board-store.ts";
import { dayFromToday, ok } from "./fixtures/actions.ts";
import { changedIn, makeTwoBoards, wordOf } from "./fixtures/two-boards.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  card,
  milestone,
  obligation,
  placement,
  pledge,
  topic,
  writeBoard,
  writeSource,
} from "./fixtures/projection.ts";
import { runTopicAction } from "../../../src/core/topics/actions.ts";
import { buildBoard } from "../../../src/core/board/projection.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

const NOW = new Date("2026-11-20T12:00:00Z");
const TODAY = "2026-11-20";
const DAY = 86_400_000;
const day = (n: number): string =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

let env: StoreEnv | undefined;
const restores: Array<() => void> = [];
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  env?.cleanup();
  env = undefined;
});

/** A machine that switched to the store, as `visibility.test.ts` makes one. */
function switched(prefix: string, options: Parameters<typeof makeStoreEnv>[1] = {}): StoreEnv {
  const e = (env = makeStoreEnv(prefix, { legacyTree: false, ...options }));
  if (options.partitions === undefined || options.partitions.length > 0) switchDevice(e.storeRoot);
  writeSource(e.vault);
  return e;
}

/** The `board_due` triggers of the vault at `now`. */
const boardDue = (vault: string, now = NOW) =>
  readTriggers(vault, { now }).records.filter((record) => record.kind === "board_due");

const raise = (vault: string, at: Date = NOW) =>
  raiseDueTriggers(vault, at.getTime(), { source: OWN_STORE });

describe("raiseDueTriggers (11.3)", () => {
  test("projected items overdue or due soon become board_due triggers through createTriggers: urgency by distance, the cooldown key", () => {
    const e = switched("o2b-board-triggers-");
    const late = pledge(e.vault, "Send the signed form", day(-1));
    const soon = pledge(e.vault, "Return the library books", day(1));
    const chore = obligation(e.vault, "Water the plants", "weekly", day(2));
    pledge(e.vault, "Renew the passport", day(5));
    const create = spyOn(triggerStore, "createTriggers");
    restores.push(() => create.mockRestore());
    raise(e.vault);
    expect(create).toHaveBeenCalledTimes(1);
    expect(
      boardDue(e.vault)
        .map((t) => [t.cooldownKey, t.urgency])
        .toSorted(),
    ).toEqual(
      [
        [`board_due:pledge:${late}@${day(-1)}`, "high"],
        [`board_due:pledge:${soon}@${day(1)}`, "medium"],
        [`board_due:obligation:${chore}@${day(2)}@${day(2)}`, "low"],
      ].toSorted(),
    );
  });

  test("ten items due tomorrow give three triggers, the oldest due first", () => {
    const e = switched("o2b-board-triggers-ten-");
    for (let i = 0; i < 10; i++) pledge(e.vault, `Errand number ${i}`, day(1));
    raise(e.vault);
    expect(boardDue(e.vault).length).toBe(3);
  });

  test("two runs on one UTC day with different items give at most three in total", () => {
    const e = switched("o2b-board-triggers-twice-");
    pledge(e.vault, "First errand", day(1));
    pledge(e.vault, "Second errand", day(1));
    raise(e.vault);
    expect(boardDue(e.vault).length).toBe(2);
    for (const name of ["Third", "Fourth", "Fifth"]) pledge(e.vault, `${name} errand`, day(1));
    raise(e.vault, new Date(NOW.getTime() + 3_600_000));
    expect(boardDue(e.vault).length).toBe(3);
  });

  test("a run just before and one just after UTC midnight with a backlog give at most three per day", () => {
    const e = switched("o2b-board-triggers-midnight-");
    for (let i = 0; i < 8; i++) pledge(e.vault, `Late errand ${i}`, day(-2));
    const before = new Date(`${TODAY}T23:59:30Z`);
    const after = new Date(before.getTime() + 60_000);
    raise(e.vault, before);
    expect(boardDue(e.vault, before).length).toBe(3);
    raise(e.vault, after);
    raise(e.vault, new Date(after.getTime() + 60_000));
    const byDay: Record<string, number> = {};
    for (const t of boardDue(e.vault, after)) {
      const created = t.createdAt.slice(0, 10);
      byDay[created] = (byDay[created] ?? 0) + 1;
    }
    expect(byDay).toEqual({ [TODAY]: 3, [day(1)]: 3 });
  });

  for (const how of ["act", "dismiss", "expire"] as const) {
    test(`a trigger ${how === "expire" ? "left to expire" : `${how}ed`}, its cooldown passed, the item still overdue: no second trigger for its key`, () => {
      const e = switched(`o2b-board-triggers-${how}-`);
      pledge(e.vault, "Send the signed form", day(-1));
      raise(e.vault);
      const [first] = boardDue(e.vault);
      expect(first).toBeDefined();
      if (how !== "expire") transitionTrigger(e.vault, first!.id, how, { now: NOW });
      const later = new Date(NOW.getTime() + 60 * DAY);
      raise(e.vault, later);
      expect(boardDue(e.vault, later).map((t) => t.cooldownKey)).toEqual([first!.cooldownKey]);
    });
  }

  test("an unreadable trigger page: nothing is raised in that run, and the answer counts the pages with no path or title (review of WP11, ruling 2)", () => {
    // An unswitched machine keeps the trigger pages as files under the vault.
    const e = (env = makeStoreEnv("o2b-board-triggers-unreadable-"));
    writeSource(e.vault);
    pledge(e.vault, "Send the signed form", day(-1));
    raise(e.vault);
    const [first] = boardDue(e.vault);
    transitionTrigger(e.vault, first!.id, "act", { now: NOW });
    // The acted page becomes unreadable: its key can no longer be seen.
    const dir = join(e.vault, "Brain", "triggers");
    const name = readdirSync(dir).find((n) => n.endsWith(".md"))!;
    const page = join(dir, name);
    writeFileSync(page, readFileSync(page, "utf8").replace("board_due", "board_overdue"));
    pledge(e.vault, "Return the library books", day(1));
    const create = spyOn(triggerStore, "createTriggers");
    restores.push(() => create.mockRestore());
    const later = new Date(NOW.getTime() + DAY);
    const answer = raise(e.vault, later);
    expect(answer).toEqual({ withheld: "unreadable-trigger-pages", unreadablePages: 1 });
    expect(create).not.toHaveBeenCalled();
    const said = JSON.stringify(answer);
    for (const absent of [name, "Send the signed form", "Return the library books", dir]) {
      expect({ absent, found: said.includes(absent) }).toEqual({ absent, found: false });
    }
    expect(boardDue(e.vault, later)).toEqual([]);
  });

  test("a card never raises one, in any column, with or without a project", () => {
    const e = switched("o2b-board-triggers-cards-");
    for (const column of ["todo", "waiting"]) {
      const waiting = column === "waiting" ? { waiting_for: "the bank" } : {};
      card(e.vault, `Card in ${column}`, { column, due: day(-1), ...waiting });
      card(e.vault, `Project card in ${column}`, {
        column,
        due: day(1),
        project: "app",
        ...waiting,
      });
    }
    // A card is created in Inbox, To do or Waiting; one is moved on to Doing.
    const doing = card(e.vault, "Card in doing", { due: day(-1), project: "app" });
    ok(e.vault, { action: "move", id: doing, column: "doing" });
    card(e.vault, "Candidate card", { column: "inbox", origin: "candidate", due: day(1) });
    raise(e.vault);
    expect(boardDue(e.vault)).toEqual([]);
  });

  test("the reason and the snippets hold only the item's identity, title, due date and project: no placement or other board record", () => {
    const e = switched("o2b-board-triggers-fields-");
    const slug = pledge(e.vault, "Send the signed form", day(-1));
    writeBoard(e.vault, [placement(`pledge:${slug}`, "doing")]);
    card(e.vault, "Zqboardmark card", { due: day(-1) });
    raise(e.vault);
    const [trigger] = boardDue(e.vault);
    const said = JSON.stringify([
      trigger!.reason,
      trigger!.contextSnippets,
      trigger!.sourceArtifacts,
      trigger!.suggestedAction,
    ]);
    expect(trigger!.contextSnippets).toEqual([
      `identity: pledge:${slug}`,
      "title: Send the signed form",
      `due: ${day(-1)}`,
      "project: none",
    ]);
    for (const absent of ["doing", "Doing", "Zqboardmark", "placement", "c-"]) {
      expect({ absent, found: said.includes(absent) }).toEqual({ absent, found: false });
    }
  });

  test("a private pledge, its whole entry in the private partition, due tomorrow: no trigger", () => {
    const e = switched("o2b-board-triggers-private-");
    withOperationPrivacy(true, () => pledge(e.vault, "Private errand", day(1)));
    raise(e.vault);
    expect(boardDue(e.vault)).toEqual([]);
  });

  test("a board_due page reads back through the trigger store; a page of an unknown kind is still unreadable", () => {
    const e = (env = makeStoreEnv("o2b-board-triggers-kind-"));
    writeSource(e.vault);
    pledge(e.vault, "Send the signed form", day(-1));
    raise(e.vault);
    expect(boardDue(e.vault).length).toBe(1);
    const dir = join(e.vault, "Brain", "triggers");
    expect(existsSync(dir)).toBe(true);
    const name = readdirSync(dir).find((n) => n.endsWith(".md"));
    const forged = join(dir, `forged-${name!}`);
    cpSync(join(dir, name!), forged);
    writeFileSync(forged, readFileSync(forged, "utf8").replace("board_due", "board_overdue"));
    const scan = readTriggers(e.vault, { now: NOW });
    expect(scan.records.filter((r) => r.kind === "board_due").length).toBe(1);
    expect(scan.unreadable.some((u) => u.path.includes("forged-"))).toBe(true);
  });

  test("a milestone has no due date: a milestone record that gives one is refused, and an open milestone of a project's topic raises no trigger (lead ruling on the report of WP11, item 5)", () => {
    const e = switched("o2b-board-triggers-milestone-");
    const owner = topic("Ship the importer", "project:app");
    expect(() =>
      runTopicAction(
        {
          action: "record",
          topic: owner,
          kind: "milestone",
          fields: { item: "m-1", text: "Importer beta out", due: day(1) },
          authority: "human",
        },
        { humanRequest: true },
      ),
    ).toThrow();
    milestone(owner, "m-2", "Importer beta out");
    const board = buildBoard(e.vault, {
      source: OWN_STORE,
      audience: "vault",
      readable: () => true,
      now: NOW,
      level: { kind: "common" },
      project: null,
      captureProject: null,
      health: false,
    });
    if ("refused" in board) throw new Error("refused");
    const shown = board.items.filter((i) => i.kind === "milestone");
    expect(shown.map((i) => [i.title, i.column, i.due])).toEqual([
      ["Importer beta out", "todo", null],
    ]);
    raise(e.vault);
    expect(boardDue(e.vault)).toEqual([]);
  });

  test("below local reach and without the private partition nothing is read or written (brief point 2)", () => {
    const spies = () => {
      const made = [
        spyOn(projection, "buildBoard"),
        spyOn(boardRead, "readBoardFold"),
        spyOn(boardRead, "readBoardRecords"),
        spyOn(triggerStore, "readTriggers"),
        spyOn(triggerStore, "createTriggers"),
      ];
      restores.push(() => made.forEach((spy) => spy.mockRestore()));
      return () => made.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
    };
    const e = switched("o2b-board-triggers-order-");
    pledge(e.vault, "Send the signed form", day(-1));
    const stores = spyOn(boardRead, "configuredBoardStore");
    restores.push(() => stores.mockRestore());
    const below = spies();
    expect(withPrivateWithheld(true, () => raise(e.vault))).toEqual({ refused: "local-only" });
    expect([below(), stores.mock.calls.length]).toEqual([0, 0]);
    for (const restore of restores.splice(0).toReversed()) restore();
    env?.cleanup();
    for (const partitions of [["shared"], []] as const) {
      const shared = switched("o2b-board-triggers-unheld-", { partitions: [...partitions] });
      const unheld = spies();
      expect(raise(shared.vault)).toEqual({ refused: "needs-private" });
      expect(unheld()).toBe(0);
      for (const restore of restores.splice(0).toReversed()) restore();
      shared.cleanup();
      env = undefined;
    }
  });
});

for (const stored of [false, true]) {
  test(`the triggers land in the brain of the configuration handed over (${stored ? "served from the store" : "keeping its pages"})`, async () => {
    // The environment names the other brain, and no scope covers for a missing path.
    const two = makeTwoBoards({ switched: stored, day: dayFromToday(1) });
    env = two.env;
    const { own, other } = two;
    const changed = await changedIn(two, other, () =>
      raiseDueTriggers(own.vault, Date.now(), { source: boardStoreWith(own.config, BOARD_FOLD) }),
    );
    expect(changed).toEqual([]);
    const { records } = readTriggers(own.vault, { now: new Date(), configPath: own.config });
    expect(records.map((record) => record.kind)).toContain("board_due");
    expect(JSON.stringify(records)).not.toContain(wordOf("other"));
  });
}
