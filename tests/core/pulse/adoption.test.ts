import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Adoption of the groups 2.2.0 wrote (design D4.3, D5, D7.2; spec
 * `pulse-board` "A 2.2.0 group is adopted by the first write from its
 * folder", "Items raised under 2.2.0 keep their numbers"; scenarios A15,
 * A7).
 *
 * A 2.2.0 group carries only a key made from a folder name. The first
 * write after the update from a working folder whose 2.2.0 key equals the
 * group's key binds the group to what that folder resolves to now: a
 * plain folder's group joins "Outside projects", a repository's group its
 * project, each item with its 2.2.0 number. A group nobody wrote from
 * since stays under its old label, after the projects and before "Outside
 * projects". Of two adoptions of one key into different targets, the
 * first in record order holds on every machine, whatever arrives first.
 */
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PULSE_ADOPT_KIND } from "../../../src/core/pulse/constants.ts";
import {
  pulseRead,
  type PulseCaller,
  type PulseWriteAnswer,
} from "../../../src/core/pulse/handler.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { readPulseSnapshot, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { VIEW_PULSE_PAGE } from "../../../src/core/paths/index.ts";
import { refreshPulsePage } from "../../../src/core/view/pulse-page.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import {
  deliver,
  foldOn,
  itemOf,
  machines,
  putRecords,
  recordsOfKind,
  snapshotOn,
  writeOn as writeOnRaw,
  type Machine,
} from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import {
  adoptRec,
  answerRec,
  at,
  closeRec,
  itemRec,
  projectRec,
  ref,
  slotRec,
} from "./fixtures/records.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { on } from "./fixtures/store-on.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import type { PulseWriteInput } from "../../../src/core/pulse/handler.ts";
import { PULSE_PAGE_PORTS } from "../../helpers/view-ports.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";
import { renderPulsePage } from "../../helpers/pulse-page.ts";

/** A write on `m` whose changes of an item carry the fixture's change text (design D15). */
const writeOn = (m: Machine, caller: PulseCaller, input: PulseWriteInput): PulseWriteAnswer =>
  writeOnRaw(m, caller, withChangeText(input));

/** A caller in a plain folder whose 2.2.0 key was `folderKey`: outside projects now. */
const inFolder = (folderKey: string): PulseCaller => ({
  project: "outside",
  folderKey,
  agent: "agent-1",
  session: null,
  authority: "agent",
});

/** A caller in the repository `name`, whose 2.2.0 key is the project's key. */
const inRepository = (name: string): PulseCaller => ({
  project: repoProject(name),
  agent: "agent-1",
  session: null,
  authority: "agent",
});

/** 2.2.0 notices under one slot claim of `device`, numbered from 1, each `[group, summary]`. */
function oldItems(device: string, items: ReadonlyArray<readonly [string, string]>): StoreRecord[] {
  const claim = ref(at(0));
  return [
    slotRec({ ref: claim, at: at(0), device }),
    ...items.map(([project, summary], i) =>
      itemRec({
        ref: ref(at(1 + i)),
        claim,
        n: i + 1,
        at: at(1 + i),
        device,
        project,
        summary,
        kind: "notice",
      }),
    ),
  ];
}

const raiseNotice = (summary: string) => ({ action: "raise", kind: "notice", summary });

/** The owner's 2.2.0 close of the 2.2.0 item record `item`. */
const closedOld = (item: StoreRecord): StoreRecord[] => [
  closeRec({
    item: item.body["ref"] as string,
    ref: ref(at(20) + Number(item.body["n"])),
    at: at(20),
    device: "dev-b",
  }),
];

function ok(answer: PulseWriteAnswer): Extract<PulseWriteAnswer, { status: "ok" }> {
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer;
}

/** The headings of the page, in order. */
const headings = (page: string): string[] =>
  page
    .split("\n")
    .filter((l) => l.startsWith("## "))
    .map((l) => l.slice(3));

/** The heading the item line of `page` with `summary` sits under. */
function groupOfLine(page: string, summary: string): string {
  let heading = "";
  for (const line of page.split("\n")) {
    if (line.startsWith("## ")) heading = line.slice(3);
    if (line.endsWith(`: ${summary}`)) return heading;
  }
  throw new Error(`no line for ${summary} in\n${page}`);
}

/** The token the item line of `page` with `summary` starts with. */
function tokenOfLine(page: string, summary: string): string {
  const line = page.split("\n").find((l) => l.endsWith(`: ${summary}`));
  if (line === undefined) throw new Error(`no line for ${summary} in\n${page}`);
  return line.slice(1, line.indexOf(" "));
}

const mkTemp = tempDirs();
const stores: TestStore[] = [];
let clock = at(60);
/** Move the clock on, so every step orders after the one before it. */
function tick(): number {
  clock += 60_000;
  setSystemTime(new Date(clock));
  return clock;
}
beforeEach(() => {
  clock = at(60);
  setSystemTime(new Date(clock));
});
afterEach(() => {
  setSystemTime();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

describe("adoption on one machine (A15, A7)", () => {
  let m: Machine;
  beforeEach(() => {
    [m] = machines(stores, "dev-a") as [Machine];
    const old = oldItems("dev-b", [
      ["notes", "Plain folder note"],
      ["beta-tools", "Repository question"],
      ["notes", "Second folder note"],
    ]);
    // The plain folder's items are closed: a first write from it moves only
    // such a group into Outside projects by itself (change
    // pulse-project-names, D9; a live one waits for the owner's adopt).
    putRecords(m, [...old, ...closedOld(old[1]!), ...closedOld(old[3]!)]);
  });

  const raise = (caller: PulseCaller, summary: string) => {
    ok(writeOn(m, caller, { changes: [raiseNotice(summary)] }));
    tick();
  };
  const page = (): string => renderPulsePage(snapshotOn(m, clock));

  test("before any write both groups stand under their old labels, before Outside projects", () => {
    const shown = page();
    expect(headings(shown)).toEqual(["notes", "beta-tools", "Outside projects"]);
    expect(groupOfLine(shown, "Plain folder note")).toBe("notes");
    expect(groupOfLine(shown, "Repository question")).toBe("beta-tools");
  });

  test("the first write from each folder moves its group, with the 2.2.0 numbers", () => {
    raise(inFolder("notes"), "New outside note");
    raise(inRepository("beta-tools"), "New repository note");
    const shown = page();
    expect(headings(shown)).toEqual(["beta-tools", "Outside projects"]);
    expect(groupOfLine(shown, "Plain folder note")).toBe("Outside projects");
    expect(groupOfLine(shown, "Second folder note")).toBe("Outside projects");
    expect(groupOfLine(shown, "New outside note")).toBe("Outside projects");
    expect(groupOfLine(shown, "Repository question")).toBe("beta-tools");
    expect(groupOfLine(shown, "New repository note")).toBe("beta-tools");
    // Each item keeps its 2.2.0 number; the new ones get tokens of the new form.
    expect(tokenOfLine(shown, "Plain folder note")).toBe("1");
    expect(tokenOfLine(shown, "Repository question")).toBe("2");
    expect(tokenOfLine(shown, "Second folder note")).toBe("3");
    expect(tokenOfLine(shown, "New outside note")).toBe("q1");
    expect(tokenOfLine(shown, "New repository note")).toBe("bt1");
  });

  test("an adopted item answers to its 2.2.0 number in its new group", () => {
    raise(inFolder("notes"), "New outside note");
    const read = on(m.root, m.device, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: inFolder("notes"), configPath: defaultConfigPath() },
        { tokens: ["3"] },
      ),
    );
    if (read.status !== "ok" || !("items" in read)) throw new Error(JSON.stringify(read));
    expect(read.items.map((i) => [i.token, i.summary, i.project])).toEqual([
      ["3", "Second folder note", "outside projects"],
    ]);
  });

  test("the adopting write may change an adopted item: its group is the caller's at once", () => {
    // The item is a notice, which only the owner ends (change pulse-notices): the agent edits it.
    const answer = ok(
      writeOn(m, inRepository("beta-tools"), {
        changes: [{ action: "edit", number: "2", summary: "Repository question, corrected" }],
      }),
    );
    expect(answer.results.map((r) => [r.token, r.outcome])).toEqual([["2", "recorded"]]);
    expect(groupOfLine(page(), "Repository question, corrected")).toBe("beta-tools");
  });

  test("an item of another old group stays another project's", () => {
    raise(inFolder("notes"), "New outside note");
    const answer = writeOn(m, inFolder("notes"), { changes: [{ action: "close", number: "2" }] });
    expect(answer.status === "refused" ? answer.reason : answer.status).toBe("other-project");
  });

  test("one adoption per key: a second write from the folder appends none", () => {
    raise(inFolder("notes"), "First");
    raise(inFolder("notes"), "Second");
    const adoptions = recordsOfKind(m, PULSE_ADOPT_KIND);
    expect(adoptions.map((r) => [r.body["old_key"], r.body["outside"]])).toEqual([["notes", true]]);
  });

  test("a read appends no adoption", () => {
    on(m.root, m.device, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: inFolder("notes"), configPath: defaultConfigPath() },
        {},
      ),
    );
    expect(recordsOfKind(m, PULSE_ADOPT_KIND)).toEqual([]);
  });

  test("an adoption with no other board change moves the items on the view writer's page", () => {
    const view = mkTemp("o2b-pulse-adoption-view-");
    const store = openStore({ root: m.root, device: m.device });
    refreshPulse(store, { view: PULSE_VIEW_OPERATIONS, now: () => clock });
    refreshPulsePage(
      store,
      {
        viewWriter: true,
        current: () => readPulseSnapshot(store),
        viewTarget: view,
      },
      PULSE_PAGE_PORTS,
    );
    const viewPage = (): string => {
      refreshPulse(store, {
        view: PULSE_VIEW_OPERATIONS,
        now: () => clock,
        viewWriter: true,
        viewTarget: view,
      });
      return readFileSync(join(view, VIEW_PULSE_PAGE), "utf8");
    };
    expect(groupOfLine(viewPage(), "Plain folder note")).toBe("notes");
    // Another machine's first write from the folder arrives: its adoption alone.
    putRecords(m, [adoptRec({ at: tick(), device: "dev-c", old_key: "notes", outside: true })]);
    const shown = viewPage();
    expect(headings(shown)).toEqual(["beta-tools", "Outside projects"]);
    expect(groupOfLine(shown, "Plain folder note")).toBe("Outside projects");
    expect(groupOfLine(shown, "Second folder note")).toBe("Outside projects");
  });

  test("a group nobody wrote from stands after the projects and before Outside projects", () => {
    raise(inRepository("Golden Fish"), "A project item");
    raise(inFolder("scratch"), "An outside item");
    const shown = page();
    expect(headings(shown)).toEqual(["golden-fish", "notes", "beta-tools", "Outside projects"]);
    expect(groupOfLine(shown, "Plain folder note")).toBe("notes");
    expect(groupOfLine(shown, "An outside item")).toBe("Outside projects");
  });
});

/**
 * Two machines that hold the 2.2.0 group `notes`, its one item closed (a
 * live one waits for the owner's adopt, change pulse-project-names, D9),
 * each adopting it before they sync.
 */
function adoptTwice(second: PulseCaller): [Machine, Machine] {
  const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
  const items = oldItems("dev-c", [["notes", "Old note"]]);
  const old = [...items, ...closedOld(items[1]!)];
  putRecords(a, old);
  putRecords(b, old);
  ok(writeOn(a, inFolder("notes"), { changes: [raiseNotice("From a plain folder")] }));
  tick();
  ok(writeOn(b, second, { changes: [raiseNotice("From a repository")] }));
  tick();
  return [a, b];
}

describe("two adoptions of one key (D4.3)", () => {
  test.each(["a first", "b first"])(
    "into two targets the first in record order holds, the other is rejected (%s)",
    (order) => {
      const [a, b] = adoptTwice(inRepository("notes"));
      const [first, second] = order === "a first" ? [a, b] : [b, a];
      deliver(first, second);
      deliver(second, first);
      for (const m of [a, b]) {
        const fold = foldOn(m, clock);
        expect(itemOf(fold, "Old note").project).toBe("outside projects");
        expect(fold.rejected.filter((r) => r.kind === PULSE_ADOPT_KIND)).toHaveLength(1);
        const page = renderPulsePage(snapshotOn(m, clock));
        expect(groupOfLine(page, "Old note")).toBe("Outside projects");
        expect(groupOfLine(page, "From a repository")).toBe("notes");
      }
    },
  );

  test("into one target both hold and none is rejected", () => {
    const [a, b] = adoptTwice(inFolder("notes"));
    deliver(a, b);
    deliver(b, a);
    for (const m of [a, b]) {
      const fold = foldOn(m, clock);
      expect(fold.rejected).toEqual([]);
      expect(itemOf(fold, "Old note").project).toBe("outside projects");
    }
  });
});

describe("no silent move of live 2.2.0 items into Outside projects (change pulse-project-names, D9)", () => {
  let m: Machine;
  beforeEach(() => {
    [m] = machines(stores, "dev-a") as [Machine];
  });

  /** The group `zz` of 2.2.0: two open items and one the owner answered. */
  function liveGroup(): void {
    const records = oldItems("dev-b", [
      ["zz", "First mistaken item"],
      ["zz", "Second mistaken item"],
      ["zz", "Third mistaken item"],
    ]);
    const third = records[3]!;
    putRecords(m, [
      ...records,
      answerRec({ item: third.body["ref"] as string, text: "Yes", at: at(10), device: "dev-c" }),
    ]);
  }

  /** Every record of the store, of every stream. */
  const everything = (): number =>
    (["pulse", "settings"] as const).reduce(
      (n, stream) => n + readStreamRecords(m.root, "shared", { stream }).records.length,
      0,
    );

  const calls: ReadonlyArray<readonly [string, PulseWriteInput]> = [
    [
      "a raise, lines and a close",
      {
        lines: { now: "working on it" },
        changes: [raiseNotice("A new note"), { action: "close", number: "1" }],
        owner_language: "en",
      },
    ],
    ["lines only", { lines: { now: "working on it" }, owner_language: "en" }],
    ["a close only", { changes: [{ action: "close", number: "1" }] }],
  ];
  for (const [name, input] of calls) {
    test(`${name} from a folder with no project whose key is zz is refused naming adoption`, () => {
      liveGroup();
      const before = everything();
      const answer = writeOn(m, { ...inFolder("zz"), session: "s-zz" }, input);
      expect(answer).toMatchObject({
        status: "refused",
        reason: "invalid",
        refusals: [{ field: "adoption", reason: "invalid" }],
      });
      const message = answer.status === "refused" ? answer.message : "";
      for (const words of [
        "zz",
        "(2 open, 1 answered)",
        "into Outside projects for good",
        "Nothing was written",
        "o2b brain pulse adopt zz <project> --as-owner",
        "adopt zz q",
      ])
        expect(message, words).toContain(words);
      expect(everything()).toBe(before);
      expect(recordsOfKind(m, PULSE_ADOPT_KIND)).toEqual([]);
      expect(headings(renderPulsePage(snapshotOn(m, clock)))).toEqual(["zz", "Outside projects"]);
    });
  }

  test("2.2.0 items shown under the project of their key are refused the same, and stay there", () => {
    const project = ref(at(0) + 1);
    putRecords(m, [
      projectRec({ at: at(0), key: "my-app", id: project, letters: "ma" }),
      ...oldItems("dev-b", [["my-app", "An old item of my app"]]),
    ]);
    const answer = writeOn(m, inFolder("my-app"), { changes: [raiseNotice("From the outside")] });
    expect(answer).toMatchObject({ status: "refused", refusals: [{ field: "adoption" }] });
    expect(groupOfLine(renderPulsePage(snapshotOn(m, clock)), "An old item of my app")).toBe(
      "my-app",
    );
  });

  test("a read in the same session answers, and the session block is as before", () => {
    liveGroup();
    const read = on(m.root, m.device, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: inFolder("zz"), configPath: defaultConfigPath() },
        {},
      ),
    );
    expect(read).toMatchObject({ status: "ok" });
    const groups = read.status === "ok" && "groups" in read ? read.groups : [];
    expect(groups.map((g) => g.project)).toEqual(["zz"]);
  });

  test("a group with closed items only is adopted into Outside projects as before", () => {
    const records = oldItems("dev-b", [["zz", "A closed old item"]]);
    putRecords(m, [
      ...records,
      closeRec({
        item: records[1]!.body["ref"] as string,
        ref: ref(at(20)),
        at: at(20),
        device: "dev-b",
      }),
    ]);
    ok(writeOn(m, inFolder("zz"), { changes: [raiseNotice("Now outside")] }));
    expect(recordsOfKind(m, PULSE_ADOPT_KIND).map((r) => r.body)).toEqual([
      expect.objectContaining({ old_key: "zz", outside: true }),
    ]);
  });

  test("after the owner allowed the move, the write goes through with no adoption record of its own", () => {
    liveGroup();
    putRecords(m, [adoptRec({ old_key: "zz", outside: true, at: at(30), device: "dev-c" })]);
    const before = recordsOfKind(m, PULSE_ADOPT_KIND).length;
    ok(writeOn(m, inFolder("zz"), { changes: [raiseNotice("Now outside")] }));
    expect(recordsOfKind(m, PULSE_ADOPT_KIND)).toHaveLength(before);
  });

  test("a folder that resolves to a project adopts its live group silently", () => {
    liveGroup();
    ok(writeOn(m, { ...inRepository("zz") }, { changes: [raiseNotice("Into my project")] }));
    expect(recordsOfKind(m, PULSE_ADOPT_KIND).map((r) => r.body["old_key"])).toEqual(["zz"]);
  });

  test("the verb's writes never meet the refusal", () => {
    liveGroup();
    const owner: PulseCaller = { project: null, session: null, authority: "human" };
    ok(writeOn(m, owner, { changes: [{ action: "close", number: "1" }] }));
    expect(recordsOfKind(m, PULSE_ADOPT_KIND)).toEqual([]);
  });
});
