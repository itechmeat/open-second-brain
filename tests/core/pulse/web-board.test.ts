/**
 * The board document of the web page (design D13.8, D15; spec
 * `pulse-web` "The board JSON comes from the snapshot and leaves out the
 * machine", "The board JSON carries the newest change of an item only";
 * scenarios A16, A22): built from the same snapshot as the Markdown page,
 * it shows the same groups in the same order with the same tokens and
 * counts, names each item's section and whether it needs the owner,
 * carries the newest change of each item alone, and names no device, no
 * session, no shard, no store and no path of the machine.
 */
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { tmpdir } from "node:os";

import type { PulseCaller } from "../../../src/core/pulse/handler.ts";
import type { PulseSnapshot } from "../../../src/core/pulse/types.ts";
import { boardForBrowser } from "../../../src/core/pulse/web-board.ts";
import type { PulseWebBoardBody } from "../../../src/core/pulse/web-page.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { renderPulsePage } from "../../../src/core/view/pulse-page.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import {
  deliver,
  machines,
  raiseOn,
  snapshotOn,
  writeOn,
  type Machine,
} from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { snapshotOfRecords } from "./fixtures/board-store.ts";
import { namedBoardRecords } from "./fixtures/named-board.ts";
import { at as namedAt } from "./fixtures/records.ts";

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);

let clock = T0;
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

const OSB = repoProject("open-second-brain");
const GF = repoProject("golden-fish");
/** Session stamps long enough that no other value of the board can hold one by chance. */
const SESSION_A = "walk-session-a-6f1d2c9e8b7a";
const SESSION_B = "walk-session-b-0e3c5d7f9a1b";

const agent = (
  project: PulseCaller["project"],
  name: string,
  session: string | null = SESSION_A,
): PulseCaller => ({ project, agent: name, session, authority: "agent" });
const owner: PulseCaller = { project: null, session: null, authority: "human" };

/** A change of an item with its sentence. */
const write = (m: Machine, caller: PulseCaller, change: Record<string, unknown>) => {
  const answer = writeOn(m, caller, {
    changes: [{ change_text: `The ${String(change["action"])} of this test.`, ...change }],
  } as never);
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  tick();
  return answer;
};

/** A question that goes on meanwhile, unless `more` says otherwise. */
const raise = (m: Machine, caller: PulseCaller, summary: string, more: object = {}): string => {
  const answer = write(m, caller, {
    action: "raise",
    kind: "question",
    summary,
    waiting: "continuing",
    meanwhile: "Going on with the rest.",
    ...more,
  });
  return answer.results[0]!.token!;
};

/**
 * A board of two projects, outside projects and an earlier version's
 * nothing: open, blocked, answered and closed items (four closed, so one
 * is beyond the three shown), and two sessions' work lines.
 */
function richBoard(m: Machine): void {
  const osb = agent(OSB, "agent-one");
  const blocked = raise(m, osb, "Pick the schema", { waiting: "blocked", meanwhile: undefined });
  raise(m, osb, "Review the wording");
  const answered = raise(m, osb, "Choose a name");
  write(m, owner, { action: "answer", number: answered, text: "Use the short one." });
  for (const summary of ["Closed one", "Closed two", "Closed three", "Closed four"]) {
    const token = raise(m, osb, summary);
    write(m, osb, { action: "close", number: token, answer: `Done with ${summary}.` });
  }
  writeOn(m, osb, { lines: { now: "Writing the parser", next: ["Tests"] } });
  tick();
  writeOn(m, agent(OSB, "agent-two", SESSION_B), { lines: { now: "Reading the spec" } });
  tick();
  raise(m, agent(GF, "agent-one"), "Golden question");
  raiseOn(m, agent("outside", "agent-one"), "Outside notice");
  tick();
  expect(blocked).toBe("osb1");
}

/** The page's groups: each heading with the tokens of its item lines, in order. */
function pageGroups(page: string): Array<{ heading: string; tokens: string[] }> {
  const out: Array<{ heading: string; tokens: string[] }> = [];
  for (const line of page.split("\n")) {
    if (line.startsWith("## ")) out.push({ heading: line.slice(3), tokens: [] });
    const token = /^=([a-z0-9.@]+) /.exec(line)?.[1];
    if (token !== undefined) out.at(-1)!.tokens.push(token);
  }
  return out;
}

/** The document's groups: each group's name as the page heads it, with its tokens. */
function docGroups(doc: PulseWebBoardBody): Array<{ heading: string; tokens: string[] }> {
  return doc.groups.map((g) => ({
    heading: g.kind === "outside" ? "Outside projects" : g.name,
    tokens: g.items.map((i) => i.token),
  }));
}

/** Every key and every string value of a document, at any depth. */
function walk(value: unknown, keys: string[] = [], strings: string[] = []) {
  if (typeof value === "string") strings.push(value);
  else if (Array.isArray(value)) for (const v of value) walk(v, keys, strings);
  else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      keys.push(k);
      walk(v, keys, strings);
    }
  }
  return { keys, strings };
}

const snapshotOf = (m: Machine): PulseSnapshot => snapshotOn(m, clock);

describe("the board document and the Markdown page of one snapshot (A16)", () => {
  test("the same groups, in the same order, with the same tokens and counts", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    richBoard(m);
    const snapshot = snapshotOf(m);
    const doc = boardForBrowser(snapshot, { markdownPage: null });
    const page = renderPulsePage(snapshot);

    expect(docGroups(doc)).toEqual(pageGroups(page));
    expect(doc.groups.map((g) => g.kind)).toEqual(["project", "project", "outside"]);
    expect(doc.groups.map((g) => g.letters)).toEqual(["osb", "gf", "q"]);
    const counts = /(\d+) waiting for the owner, (\d+) blocking work, (\d+) closed recently/.exec(
      page,
    );
    expect(doc.counts).toEqual({
      waiting_for_owner: Number(counts![1]),
      blocking_work: Number(counts![2]),
      closed_recently: Number(counts![3]),
    });
    expect(doc.counts).toEqual({ waiting_for_owner: 4, blocking_work: 1, closed_recently: 4 });
    expect(doc.groups[0]!.closed_count).toBe(1);
    expect(doc).toMatchObject({
      schema: 1,
      language: "en",
      generated_at: snapshot.built_at,
      last_change_at: snapshot.last_change_at,
      markdown_page: null,
      notice: false,
      outdated_servers: 0,
      outdated_servers_at_least: false,
    });
    expect("revision" in doc).toBe(false);
  });

  test("every item names the section it is shown in and whether it needs the owner", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    richBoard(m);
    const doc = boardForBrowser(snapshotOf(m), { markdownPage: null });
    const osb = doc.groups[0]!;
    expect(
      osb.items.map((i) => [i.summary, i.section, i.needs_owner, i.blocked, i.withdrawn]),
    ).toEqual([
      ["Pick the schema", "open", true, true, false],
      ["Review the wording", "open", true, false, false],
      ["Choose a name", "answered", false, false, false],
      ["Closed four", "closed", false, false, false],
      ["Closed three", "closed", false, false, false],
      ["Closed two", "closed", false, false, false],
    ]);
    expect(osb.items[2]!.answer).toBe("Use the short one.");
    expect(osb.items[3]).toMatchObject({
      state: "done",
      answer: "Done with Closed four.",
      archived: false,
    });
    expect(osb.items[3]!.closed_at).not.toBeNull();
    expect(osb.items[0]).toMatchObject({
      token: "osb1",
      former_token: null,
      was_until: null,
      number_changing: false,
      kind: "question",
      state: "open",
      waiting: "blocked",
      stale: false,
      agent: "agent-one",
      deadline: null,
      details: null,
      meanwhile: null,
      closed_at: null,
    });
  });

  test("the work lines of each session, labelled, with no session stamp", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    richBoard(m);
    const osb = boardForBrowser(snapshotOf(m), { markdownPage: null }).groups[0]!;
    expect(osb.sessions).toEqual([
      { label: "agent-two", tag: null, lines: { now: "Reading the spec", recent: [], next: [] } },
      {
        label: "agent-one",
        tag: null,
        lines: { now: "Writing the parser", recent: [], next: ["Tests"] },
      },
    ]);
    expect(osb.more_sessions).toBe(0);
  });

  test("the document passes the markdown page it is given", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raiseOn(m, agent(OSB, "agent-one"), "One");
    const doc = boardForBrowser(snapshotOf(m), { markdownPage: "o2b-memory/pulse.md" });
    expect(doc.markdown_page).toBe("o2b-memory/pulse.md");
  });

  test("outside projects is last and present while it holds nothing, as on the page", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raiseOn(m, agent(OSB, "agent-one"), "One");
    const snapshot = snapshotOf(m);
    const doc = boardForBrowser(snapshot, { markdownPage: null });
    expect(docGroups(doc)).toEqual(pageGroups(renderPulsePage(snapshot)));
    expect(doc.groups.at(-1)).toMatchObject({ kind: "outside", letters: "q", items: [] });
  });

  test("the notice of a writer still on the earlier version is the page's", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raiseOn(m, agent(OSB, "agent-one"), "One");
    const snapshot = snapshotOf(m);
    expect(boardForBrowser(snapshot, { markdownPage: null }).notice).toBe(false);
    expect(boardForBrowser({ ...snapshot, notice: true }, { markdownPage: null }).notice).toBe(
      true,
    );
  });

  test("the count of the outdated servers is a number of the document, zero by default", () => {
    // Change stale-session-after-update, design D7.5: the page words the line itself.
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raiseOn(m, agent(OSB, "agent-one"), "One");
    const snapshot = snapshotOf(m);
    expect(boardForBrowser(snapshot, { markdownPage: null }).outdated_servers).toBe(0);
    expect(
      boardForBrowser(snapshot, { markdownPage: null, outdatedServers: 2 }).outdated_servers,
    ).toBe(2);
    // Whether the check stopped at its bounds: then the page says "at least".
    expect(boardForBrowser(snapshot, { markdownPage: null }).outdated_servers_at_least).toBe(false);
    const past = boardForBrowser(snapshot, {
      markdownPage: null,
      outdatedServers: 16,
      outdatedServersAtLeast: true,
    });
    expect([past.outdated_servers, past.outdated_servers_at_least]).toEqual([16, true]);
  });

  test("a board in Russian keeps every summary exactly as stored", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raiseOn(m, agent(OSB, "agent-one"), "Выбрать схему: A или B?");
    const snapshot = { ...snapshotOf(m), language: "ru" };
    const doc = boardForBrowser(snapshot, { markdownPage: null });
    expect(doc.language).toBe("ru");
    expect(doc.groups[0]!.items[0]!.summary).toBe("Выбрать схему: A или B?");
  });
});

describe("the marks of a collision (D2)", () => {
  test("a displaced item is number_changing; after its renumber the former token and its end", () => {
    const [a, b] = machines(stores, "device-walk-a", "device-walk-b") as [Machine, Machine];
    const osb = agent(OSB, "agent-one");
    raiseOn(a, osb, "On a");
    tick();
    raiseOn(b, osb, "On b");
    tick();
    deliver(a, b);
    deliver(b, a);
    const before = boardForBrowser(snapshotOf(a), { markdownPage: null }).groups[0]!.items;
    expect(before.map((i) => [i.summary, i.token, i.number_changing])).toEqual([
      ["On a", "osb1", false],
      ["On b", "osb1", true],
    ]);
    // The next board write folds the collision and appends the renumber.
    writeOn(a, osb, { lines: { now: "Folding" } });
    tick();
    const after = boardForBrowser(snapshotOf(a), { markdownPage: null }).groups[0]!.items;
    const moved = after.find((i) => i.summary === "On b")!;
    expect(moved).toMatchObject({ token: "osb2", former_token: "osb1", number_changing: false });
    expect(moved.was_until).not.toBeNull();
    expect(moved.last_change).toMatchObject({ op: "renumbered" });
  });
});

describe("the newest change of each item (A22, D15)", () => {
  test("last_change is the newest entry alone, with its id, time, op and text; no key diff", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    const osb = agent(OSB, "agent-one");
    const token = raise(m, osb, "Edited often");
    for (let i = 1; i <= 12; i += 1) {
      write(m, osb, {
        action: "edit",
        number: token,
        summary: `Edited often ${i}`,
        change_text: `Edit number ${i} moved the deadline.`,
      });
    }
    const snapshot = snapshotOf(m);
    const item = snapshot.groups[0]!.items[0]!;
    const newest = item.diff.at(-1)!;
    const doc = boardForBrowser(snapshot, { markdownPage: null });
    const shown = doc.groups[0]!.items[0]!;
    expect(shown.last_change).toEqual({
      id: newest.id,
      at: newest.at,
      op: "edited",
      text: "Edit number 12 moved the deadline.",
    });
    expect(walk(doc).keys).not.toContain("diff");
    // No older entry anywhere in the document.
    expect(walk(doc).strings.filter((s) => s.startsWith("Edit number"))).toEqual([
      "Edit number 12 moved the deadline.",
    ]);
  });

  test("a raise carries its own sentence as its newest change", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raise(m, agent(OSB, "agent-one"), "Fresh");
    const shown = boardForBrowser(snapshotOf(m), { markdownPage: null }).groups[0]!.items[0]!;
    expect(shown.last_change).toMatchObject({ op: "raised", text: "The raise of this test." });
  });
});

describe("nothing of the machine (D13.8)", () => {
  test("no key or value holds a device id, a session stamp, a shard path, the store id or a machine path", () => {
    const [a, b] = machines(stores, "device-walk-a", "device-walk-b") as [Machine, Machine];
    richBoard(a);
    raiseOn(b, agent(GF, "agent-three", SESSION_B), "From the other machine");
    tick();
    deliver(b, a);
    const store = openStore({ root: a.root, device: a.device });
    const snapshot = snapshotOf(a);
    // The snapshot holds every one of them, so the walk is no empty proof.
    const held = JSON.stringify(snapshot);
    for (const secret of [a.device, b.device, SESSION_A, store.storeId, "shared/pulse/"]) {
      expect(held).toContain(secret);
    }
    const { keys, strings } = walk(boardForBrowser(snapshot, { markdownPage: null }));
    for (const key of [
      "source",
      "device",
      "updated_device",
      "lines_device",
      "session",
      "store_id",
      "generation",
      "open_by_agent",
      "spellings",
      "diff",
    ]) {
      expect(keys).not.toContain(key);
    }
    const forbidden = [
      a.device,
      b.device,
      SESSION_A,
      SESSION_B,
      store.storeId,
      "shared/pulse/",
      a.root,
      store.deviceStateDir,
      tmpdir(),
    ];
    expect(strings.filter((s) => forbidden.some((f) => s.includes(f)))).toEqual([]);
  });
});

describe("the display name of a project (change pulse-project-names, D6)", () => {
  test("a group keeps the name of its folder and gains display_name; the others carry null", () => {
    const board = boardForBrowser(
      snapshotOfRecords(namedBoardRecords(), namedAt(60), "en", { "my-app": "Shop" }),
      { markdownPage: null },
    );
    expect(board.groups.map((g) => [g.name, g.display_name])).toEqual([
      ["My-App", "Shop"],
      ["site", null],
      ["zz", null],
      ["Outside projects", null],
    ]);
    const unnamed = boardForBrowser(snapshotOfRecords(namedBoardRecords(), namedAt(60)), {
      markdownPage: null,
    });
    expect(unnamed.groups.map((g) => g.name)).toEqual(board.groups.map((g) => g.name));
  });
});
