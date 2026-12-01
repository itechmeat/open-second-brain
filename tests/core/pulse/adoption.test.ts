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
import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { readPulseSnapshot, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { VIEW_PULSE_PAGE } from "../../../src/core/view/constants.ts";
import { refreshPulsePage, renderPulsePage } from "../../../src/core/view/pulse-page.ts";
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
import { adoptRec, at, itemRec, ref, slotRec } from "./fixtures/records.ts";
import { on } from "./fixtures/store-on.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import type { PulseWriteInput } from "../../../src/core/pulse/handler.ts";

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
    putRecords(
      m,
      oldItems("dev-b", [
        ["notes", "Plain folder note"],
        ["beta-tools", "Repository question"],
        ["notes", "Second folder note"],
      ]),
    );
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
      pulseRead({ caller: inFolder("notes") }, { tokens: ["3"] }),
    );
    if (read.status !== "ok" || !("items" in read)) throw new Error(JSON.stringify(read));
    expect(read.items.map((i) => [i.token, i.summary, i.project])).toEqual([
      ["3", "Second folder note", "outside projects"],
    ]);
  });

  test("the adopting write may change an adopted item: its group is the caller's at once", () => {
    const answer = ok(
      writeOn(m, inFolder("notes"), { changes: [{ action: "close", number: "1" }] }),
    );
    expect(answer.results.map((r) => [r.token, r.outcome])).toEqual([["1", "recorded"]]);
    expect(groupOfLine(page(), "Plain folder note")).toBe("Outside projects");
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
    on(m.root, m.device, () => pulseRead({ caller: inFolder("notes") }, {}));
    expect(recordsOfKind(m, PULSE_ADOPT_KIND)).toEqual([]);
  });

  test("an adoption with no other board change moves the items on the view writer's page", () => {
    const view = mkTemp("osb-pulse-adoption-view-");
    const store = openStore({ root: m.root, device: m.device });
    refreshPulse(store, { now: () => clock });
    refreshPulsePage(store, {
      viewWriter: true,
      current: () => readPulseSnapshot(store),
      viewTarget: view,
    });
    const viewPage = (): string => {
      refreshPulse(store, { now: () => clock, viewWriter: true, viewTarget: view });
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

/** Two machines that hold the 2.2.0 group `notes`, each adopting it before they sync. */
function adoptTwice(second: PulseCaller): [Machine, Machine] {
  const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
  const old = oldItems("dev-c", [["notes", "Old note"]]);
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
