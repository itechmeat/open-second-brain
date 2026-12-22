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

import { scopedRuleKey } from "../../../src/core/rules/scoped-rule-key.ts";
import * as text from "../../../src/core/text/index.ts";
import type { PulseCaller } from "../../../src/core/pulse/handler.ts";
import type { PulseSnapshot } from "../../../src/core/pulse/types.ts";
import { boardForBrowser } from "../../../src/core/pages/pulse/web-board.ts";
import type { PulseWebBoardBody } from "../../../src/core/pages/pulse/web-page.ts";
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
import { withChangeText } from "./fixtures/change-text.ts";
import { repoProject } from "./fixtures/project.ts";
import { snapshotOfRecords } from "./fixtures/board-store.ts";
import { namedBoardRecords } from "./fixtures/named-board.ts";
import { at as namedAt, projectRec, raiseRec, ref, transitionRec } from "./fixtures/records.ts";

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

const SNB = repoProject("sample-notes-box");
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
  const snb = agent(SNB, "agent-one");
  const blocked = raise(m, snb, "Pick the schema", { waiting: "blocked", meanwhile: undefined });
  raise(m, snb, "Review the wording");
  const answered = raise(m, snb, "Choose a name");
  write(m, owner, { action: "answer", number: answered, text: "Use the short one." });
  for (const summary of ["Closed one", "Closed two", "Closed three", "Closed four"]) {
    const token = raise(m, snb, summary);
    write(m, snb, { action: "close", number: token, answer: `Done with ${summary}.` });
  }
  writeOn(m, snb, withChangeText({ lines: { now: "Writing the parser", next: ["Tests"] } }));
  tick();
  writeOn(
    m,
    agent(SNB, "agent-two", SESSION_B),
    withChangeText({ lines: { now: "Reading the spec" } }),
  );
  tick();
  raise(m, agent(GF, "agent-one"), "Golden question");
  raiseOn(m, agent("outside", "agent-one"), "Outside notice");
  tick();
  expect(blocked).toBe("snb1");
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

test("the key rule the board takes from the text kernel is the one the rules forward", () => {
  expect(text.scopedRuleKey).toBe(scopedRuleKey);
});

describe("the board document and the Markdown page of one snapshot (A16)", () => {
  test("the same groups, in the same order, with the same tokens and counts", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    richBoard(m);
    const snapshot = snapshotOf(m);
    const doc = boardForBrowser(snapshot, { markdownPage: null });
    const page = renderPulsePage(snapshot);

    expect(docGroups(doc)).toEqual(pageGroups(page));
    expect(doc.groups.map((g) => g.kind)).toEqual(["project", "project", "outside"]);
    expect(doc.groups.map((g) => g.letters)).toEqual(["snb", "gf", "q"]);
    // News is counted apart from what waits for the owner (change pulse-notices):
    // the one open notice of the board is outside projects.
    expect(doc.counts).toEqual({
      waiting_for_owner: 3,
      news: 1,
      blocking_work: 1,
      closed_recently: 4,
    });
    // The Markdown page's header holds the same counts. Until its header
    // counts news apart (lane C of change pulse-notices), its first count
    // holds the notices too.
    const counts =
      /(\d+) waiting for the owner, (?:(\d+) news, )?(\d+) blocking work, (\d+) closed recently/.exec(
        page,
      );
    const pageNews = counts![2] === undefined ? null : Number(counts![2]);
    expect(Number(counts![1])).toBe(
      doc.counts.waiting_for_owner + (pageNews === null ? doc.counts.news : 0),
    );
    if (pageNews !== null) expect(pageNews).toBe(doc.counts.news);
    expect([Number(counts![3]), Number(counts![4])]).toEqual([
      doc.counts.blocking_work,
      doc.counts.closed_recently,
    ]);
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
    const snb = doc.groups[0]!;
    expect(
      snb.items.map((i) => [i.summary, i.section, i.needs_owner, i.blocked, i.withdrawn]),
    ).toEqual([
      ["Pick the schema", "open", true, true, false],
      ["Review the wording", "open", true, false, false],
      ["Choose a name", "answered", false, false, false],
      ["Closed four", "closed", false, false, false],
      ["Closed three", "closed", false, false, false],
      ["Closed two", "closed", false, false, false],
    ]);
    expect(snb.items[2]!.answer).toBe("Use the short one.");
    expect(snb.items[3]).toMatchObject({
      state: "done",
      answer: "Done with Closed four.",
      archived: false,
    });
    expect(snb.items[3]!.closed_at).not.toBeNull();
    expect(snb.items[0]).toMatchObject({
      token: "snb1",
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

  test("asks and notices in the document: news is a section and a count of its own (change pulse-notices)", () => {
    // Two open questions, three open notices (one recorded with a deadline by
    // an earlier release) and one notice the owner answered.
    const projectId = ref(namedAt(0));
    const ids = Array.from({ length: 6 }, (_, i) => ref(namedAt(i + 1)));
    const raised = (i: number, kind: string, extra: Record<string, unknown> = {}) =>
      raiseRec({
        at: namedAt(i + 1),
        item: ids[i]!,
        project_id: projectId,
        n: i + 1,
        kind,
        summary: `${kind} ${i + 1}`,
        ...extra,
      });
    const records = [
      projectRec({ at: namedAt(0), key: "alpha", id: projectId, letters: "al" }),
      raised(0, "notice", { deadline: "2026-12-20" }),
      raised(1, "question", { deadline: "2026-12-21" }),
      raised(2, "notice"),
      raised(3, "notice"),
      raised(4, "question", { waiting: "continuing", meanwhile: "Going on." }),
      raised(5, "notice"),
      transitionRec({
        at: namedAt(10),
        item: ids[3]!,
        op: "answered",
        answer: "noted",
        authority: "human",
      }),
    ];
    // The agent has been silent for four days.
    const snapshot = snapshotOfRecords(records, namedAt(0) + 4 * 24 * 60 * MINUTE);
    const doc = boardForBrowser(snapshot, { markdownPage: null });
    expect(doc.counts).toEqual({
      waiting_for_owner: 2,
      news: 3,
      blocking_work: 1,
      closed_recently: 0,
    });
    expect(
      doc.groups[0]!.items.map((i) => [
        i.token,
        i.kind,
        i.section,
        i.needs_owner,
        i.deadline,
        i.stale,
      ]),
    ).toEqual([
      ["al2", "question", "open", true, "2026-12-21", true],
      ["al5", "question", "open", true, null, true],
      ["al4", "notice", "answered", false, null, false],
      ["al6", "notice", "news", false, null, false],
      ["al3", "notice", "news", false, null, false],
      ["al1", "notice", "news", false, null, false],
    ]);
    expect(doc.groups[0]!.items[2]!.answer).toBe("noted");
    // The same document over a snapshot an earlier release built: the items
    // in one number order, every item of the silent agent marked stale.
    const group = snapshot.groups[0]!;
    const earlier = {
      ...snapshot,
      groups: [
        {
          ...group,
          items: group.items
            .toSorted((a, b) => a.number.localeCompare(b.number))
            .map((i) => ({ ...i, stale: true })),
        },
      ],
    };
    const again = boardForBrowser(earlier, { markdownPage: null });
    expect(again.counts).toEqual(doc.counts);
    expect(again.groups[0]!.items.map((i) => [i.token, i.section, i.stale])).toEqual([
      ["al2", "open", true],
      ["al5", "open", true],
      ["al4", "answered", false],
      ["al6", "news", false],
      ["al3", "news", false],
      ["al1", "news", false],
    ]);
  });

  test("an answered notice stands in answered whoever recorded the answer", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    const snb = agent(SNB, "agent-one");
    const byOwner = raiseOn(m, snb, "Answered from a terminal");
    tick();
    raiseOn(m, snb, "Answered through an agent");
    tick();
    const open = raiseOn(m, snb, "Still news");
    tick();
    write(m, owner, { action: "answer", number: byOwner, text: "Noted." });
    const relayed = boardForBrowser(snapshotOf(m), { markdownPage: null }).groups[0]!.items.find(
      (i) => i.summary === "Answered through an agent",
    )!;
    write(m, agent(GF, "agent-two"), { action: "answer", item: relayed.id, text: "Revert it." });
    const doc = boardForBrowser(snapshotOf(m), { markdownPage: null });
    expect(
      doc.groups[0]!.items.map((i) => [i.summary, i.section, i.needs_owner, i.answer]),
    ).toEqual([
      ["Answered from a terminal", "answered", false, "Noted."],
      ["Answered through an agent", "answered", false, "Revert it."],
      ["Still news", "news", false, null],
    ]);
    expect(doc.groups[0]!.items[2]!.token).toBe(open);
    expect(doc.counts).toMatchObject({ waiting_for_owner: 0, news: 1 });
  });

  test("the work lines of each session, labelled, with no session stamp", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    richBoard(m);
    const snb = boardForBrowser(snapshotOf(m), { markdownPage: null }).groups[0]!;
    expect(snb.sessions).toEqual([
      { label: "agent-two", tag: null, lines: { now: "Reading the spec", recent: [], next: [] } },
      {
        label: "agent-one",
        tag: null,
        lines: { now: "Writing the parser", recent: [], next: ["Tests"] },
      },
    ]);
    expect(snb.more_sessions).toBe(0);
  });

  test("the document passes the markdown page it is given", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raiseOn(m, agent(SNB, "agent-one"), "One");
    const doc = boardForBrowser(snapshotOf(m), { markdownPage: "o2b-memory/pulse.md" });
    expect(doc.markdown_page).toBe("o2b-memory/pulse.md");
  });

  test("outside projects is last and present while it holds nothing, as on the page", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raiseOn(m, agent(SNB, "agent-one"), "One");
    const snapshot = snapshotOf(m);
    const doc = boardForBrowser(snapshot, { markdownPage: null });
    expect(docGroups(doc)).toEqual(pageGroups(renderPulsePage(snapshot)));
    expect(doc.groups.at(-1)).toMatchObject({ kind: "outside", letters: "q", items: [] });
  });

  test("the notice of a writer still on the earlier version is the page's", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raiseOn(m, agent(SNB, "agent-one"), "One");
    const snapshot = snapshotOf(m);
    expect(boardForBrowser(snapshot, { markdownPage: null }).notice).toBe(false);
    expect(boardForBrowser({ ...snapshot, notice: true }, { markdownPage: null }).notice).toBe(
      true,
    );
  });

  test("the count of the outdated servers is a number of the document, zero by default", () => {
    // Change stale-session-after-update, design D7.5: the page words the line itself.
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raiseOn(m, agent(SNB, "agent-one"), "One");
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

  test("the outdated servers named for the owner carry their eight fields only, none by default", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raiseOn(m, agent(SNB, "agent-one"), "One");
    const snapshot = snapshotOf(m);
    expect(boardForBrowser(snapshot, { markdownPage: null }).outdated_server_list).toEqual([]);
    const row = {
      pid: 4242,
      host: "Claude Code",
      project: "open-second-brain",
      folder: "osb-wt-banner",
      running: "2.6.1",
      installed: "2.6.2",
      started: "2026-12-01T09:30:00.000Z",
      refused_at: "2026-12-01T11:00:00.000Z",
    };
    // Whatever else a caller hands over stays out of the document.
    const smuggled = { ...row, cwd: "/home/someone/projects/x", identity: "linux:boot:1" };
    const board = boardForBrowser(snapshot, {
      markdownPage: null,
      outdatedServers: 1,
      outdatedServerList: [smuggled],
    });
    expect(board.outdated_server_list).toEqual([row]);
    expect(JSON.stringify(board)).not.toContain("/home/someone");
  });

  test("a server's project is named as the board names it: the display name the owner gave", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raiseOn(m, agent(SNB, "agent-one"), "One");
    const plain = snapshotOf(m);
    const group = plain.groups.find((g) => g.kind === "project")!;
    const repository = group.name ?? group.project;
    expect(scopedRuleKey(repository)).toBe(group.project);
    const named = {
      ...plain,
      groups: plain.groups.map((g) => (g === group ? { ...g, display_name: "Work" } : g)),
    };
    const row = (project: string | null) => ({
      pid: 4242,
      host: "Claude Code",
      project,
      folder: repository,
      running: "2.6.1",
      installed: "2.6.2",
      started: null,
      refused_at: "2026-12-01T11:00:00.000Z",
    });
    const list = [row(repository), row("another-repository"), row(null)];
    const options = { markdownPage: null, outdatedServers: 3, outdatedServerList: list };
    expect(boardForBrowser(named, options).outdated_server_list.map((s) => s.project)).toEqual([
      "Work",
      "another-repository",
      null,
    ]);
    expect(boardForBrowser(plain, options).outdated_server_list.map((s) => s.project)).toEqual([
      repository,
      "another-repository",
      null,
    ]);
  });

  test("a summary in another language is kept exactly as stored; the document's language is the constant en", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    raiseOn(m, agent(SNB, "agent-one"), "Choix du schéma : A ou B ?");
    // A snapshot an earlier release wrote may name another language: nothing reads it.
    const snapshot = { ...snapshotOf(m), language: "fr" };
    const doc = boardForBrowser(snapshot, { markdownPage: null });
    expect(doc.language).toBe("en");
    expect(doc.groups[0]!.items[0]!.summary).toBe("Choix du schéma : A ou B ?");
  });
});

describe("the marks of a collision (D2)", () => {
  test("a displaced item is number_changing; after its renumber the former token and its end", () => {
    const [a, b] = machines(stores, "device-walk-a", "device-walk-b") as [Machine, Machine];
    const snb = agent(SNB, "agent-one");
    raiseOn(a, snb, "On a");
    tick();
    raiseOn(b, snb, "On b");
    tick();
    deliver(a, b);
    deliver(b, a);
    const before = boardForBrowser(snapshotOf(a), { markdownPage: null }).groups[0]!.items;
    // Both are open notices, listed from the newest to the oldest (change pulse-notices).
    expect(before.map((i) => [i.summary, i.token, i.number_changing])).toEqual([
      ["On b", "snb1", true],
      ["On a", "snb1", false],
    ]);
    // The next board write folds the collision and appends the renumber.
    writeOn(a, snb, withChangeText({ lines: { now: "Folding" } }));
    tick();
    const after = boardForBrowser(snapshotOf(a), { markdownPage: null }).groups[0]!.items;
    const moved = after.find((i) => i.summary === "On b")!;
    expect(moved).toMatchObject({ token: "snb2", former_token: "snb1", number_changing: false });
    expect(moved.was_until).not.toBeNull();
    expect(moved.last_change).toMatchObject({ op: "renumbered" });
  });
});

describe("the newest change of each item (A22, D15)", () => {
  test("last_change is the newest entry alone, with its id, time, op and text; no key diff", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    const snb = agent(SNB, "agent-one");
    const token = raise(m, snb, "Edited often");
    for (let i = 1; i <= 12; i += 1) {
      write(m, snb, {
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
    raise(m, agent(SNB, "agent-one"), "Fresh");
    const shown = boardForBrowser(snapshotOf(m), { markdownPage: null }).groups[0]!.items[0]!;
    expect(shown.last_change).toMatchObject({ op: "raised", text: "The raise of this test." });
  });

  test("a spoken text beside the sentence is not in the document: the body stays the change text (change pulse-spoken-ear)", () => {
    const projectId = ref(namedAt(0));
    const id = ref(namedAt(1));
    const snapshot = snapshotOfRecords(
      [
        projectRec({ at: namedAt(0), key: "alpha", id: projectId, letters: "al" }),
        raiseRec({
          at: namedAt(1),
          item: id,
          project_id: projectId,
          n: 1,
          summary: "Fresh",
          text: "Le build est vert",
          spoken_text: "Le build est vert, toutes les vérifications sont passées",
        }),
      ],
      namedAt(2),
    );
    // The record does carry the spoken text, so the proof below is not empty.
    const entry = snapshot.groups[0]!.items[0]!.diff.at(-1)!;
    expect(entry).toMatchObject({
      spoken_text: "Le build est vert, toutes les vérifications sont passées",
    });
    const shown = boardForBrowser(snapshot, { markdownPage: null }).groups[0]!.items[0]!;
    expect(shown.last_change).toMatchObject({ op: "raised", text: "Le build est vert" });
    expect(JSON.stringify(shown)).not.toContain("spoken_text");
    expect(JSON.stringify(shown)).not.toContain("vérifications sont passées");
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

describe("replaced notices and newest-change order (change pulse-notices, design D9.2)", () => {
  test("an edited old notice moves to the top of news while asks keep number order", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    const snb = agent(SNB, "agent-one");
    const n1 = raiseOn(m, snb, "Merged: first fix");
    tick();
    const q1 = raise(m, snb, "First question");
    const n2 = raiseOn(m, snb, "Merged: second fix");
    tick();
    const q2 = raise(m, snb, "Second question");
    write(m, snb, { action: "edit", number: n1, summary: "Merged: first fix with tests" });
    write(m, snb, { action: "edit", number: q2, summary: "Second question, clarified" });
    const doc = boardForBrowser(snapshotOf(m), { markdownPage: null });
    expect(doc.groups[0]!.items.map((i) => [i.token, i.section])).toEqual([
      [q1, "open"],
      [q2, "open"],
      [n1, "news"],
      [n2, "news"],
    ]);
  });

  test("the board document gives a successor its direct predecessors as they stood, and replaced_by on each predecessor", () => {
    const [m] = machines(stores, "device-walk-a") as [Machine];
    const snb = agent(SNB, "agent-one");
    const a = write(m, snb, {
      action: "raise",
      kind: "notice",
      summary: "Merged: importer",
      details: "Line one of details.",
    }).results[0]!.token!;
    const b = write(m, snb, {
      action: "raise",
      kind: "notice",
      summary: "Merged: exporter",
    }).results[0]!.token!;
    write(m, snb, {
      action: "edit",
      number: a,
      summary: "Merged: importer (rebased)",
    });
    const next = write(m, snb, {
      action: "raise",
      kind: "notice",
      summary: "Merged: importer and exporter",
      replaces: [a, b],
    }).results[0]!.token!;
    const doc = boardForBrowser(snapshotOf(m), { markdownPage: null });
    const items = doc.groups[0]!.items;
    const successor = items.find((i) => i.token === next)!;
    expect(successor.replaced_by).toBeNull();
    expect(successor.replaces).toEqual([
      {
        token: a,
        summary: "Merged: importer (rebased)",
        details: "Line one of details.",
        replaced_at: items.find((i) => i.token === a)!.closed_at!,
      },
      {
        token: b,
        summary: "Merged: exporter",
        details: null,
        replaced_at: items.find((i) => i.token === b)!.closed_at!,
      },
    ]);
    expect(items.find((i) => i.token === a)!.replaced_by).toBe(next);
    expect(items.find((i) => i.token === b)!.replaced_by).toBe(next);
  });
});
