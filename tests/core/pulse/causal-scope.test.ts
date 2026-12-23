/**
 * One record, one cause, one change at the cause's own scope (change
 * pulse-causal-scope; spec `pulse-trigger` "A change is made at the scope
 * of its cause").
 *
 * On a board of one hundred items in several projects, open, answered,
 * closed, withdrawn and archived (`fixtures/burst-board.ts`), every record
 * the board folds is appended alone, and the rebuild after it is read: no
 * record of any kind makes more than one change. The kinds come from the
 * product's own lists, so a kind added later fails here until it is
 * classified. A project-level record makes its one project change, taken
 * from the project state of the two snapshots, and none per item; an item
 * that is over makes none from it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  PULSE_OUTSIDE_ID,
  PULSE_RECORD_KINDS,
  PULSE_STALE_MS,
  PULSE_V2_RECORD_KINDS,
} from "../../../src/core/pulse/constants.ts";
import { readPulseSnapshot, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import type { PulseChanges, PulseSnapshot } from "../../../src/core/pulse/types.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import {
  AFTER_AT,
  BASELINE_AT,
  BOARD_T0,
  NEXT_AT,
  adoptNotes,
  archive2Rec,
  burstBoard,
  checkpointDeclaredRec,
  itemsIn,
  moveRec,
  renameAlpha,
  richBoard,
  type BurstBoard,
  type RichBoard,
} from "./fixtures/burst-board.ts";
import { putRecords, type Machine } from "./fixtures/machines.ts";
import {
  adoptRec,
  answerRec,
  archiveRec,
  checkpointRec,
  claimAndItem,
  closeRec,
  editRec,
  linesRec,
  numberRec,
  projectRec,
  raiseRec,
  ref,
  renameRec,
  renumberRec,
  reopenRec,
  sessionEndRec,
  sessionLinesRec,
  slotRec,
  transitionRec,
} from "./fixtures/records.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const DEVICE = "dev-a";
const stores: TestStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

/** A machine holding `records`, its baseline snapshot taken at `at`. */
function boardOn(records: ReadonlyArray<StoreRecord>, at: number = BASELINE_AT) {
  const store = makeTestStore("o2b-causal-");
  stores.push(store);
  const m: Machine = { root: store.root, device: DEVICE };
  const handle = openStore({ root: store.root, device: DEVICE });
  // A machine config that names no command: nothing is queued, nothing runs.
  const config = join(dirname(store.root), "config.yaml");
  writeFileSync(config, "agent_name: owner-agent\n");
  const refresh = (now: number): PulseChanges =>
    refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: () => now, configPath: config })
      .changes;
  putRecords(m, records);
  refresh(at);
  return { m, handle, refresh };
}

/** Every change of a rebuild, of the three lists, as `[list, op]`. */
const events = (changes: PulseChanges): Array<[string, string]> => [
  ...changes.changes.map((c): [string, string] => ["item", c.op]),
  ...changes.line_changes.map((): [string, string] => ["lines", "lines"]),
  ...(changes.project_changes ?? []).map((c): [string, string] => ["project", c.op]),
];

/** One case of the property: records appended and rebuilt first, then the one record measured. */
interface Case {
  readonly label: string;
  readonly before?: (board: RichBoard) => ReadonlyArray<StoreRecord>;
  readonly record: (board: RichBoard, handle: StoreHandle) => StoreRecord | "setting";
  /**
   * What the case claims of a stale item, asserted so the case cannot pass
   * vacuously: the item of id `id` is stale before the record (`before`)
   * and after it (`after`), as the snapshots on disk show.
   */
  readonly stale?: {
    readonly id: (board: RichBoard) => string;
    readonly before?: boolean;
    readonly after?: boolean;
  };
  /**
   * What the record did to the board, asserted after the measured
   * rebuild so a record the fold refuses cannot pass the case vacuously.
   */
  readonly shows?: (board: RichBoard, snapshot: PulseSnapshot) => void;
}

const SETTINGS_NAMES = "pulse.project_names";
const SETTINGS_ORDER = "pulse.project_order";

const one = (board: BurstBoard, project: string, state: Parameters<typeof itemsIn>[2]) =>
  itemsIn(board, project, state)[0]!;

/**
 * Every record kind the board folds, by the product's lists, and the
 * shared settings the board applies: each with the cases that append one
 * record of it. A kind missing here fails the test that checks the list.
 */
const CASES: Readonly<Record<string, ReadonlyArray<Case>>> = {
  "pulse-project": [
    {
      label: "a new project",
      record: () => projectRec({ at: NEXT_AT, key: "delta", id: ref(NEXT_AT), letters: "de" }),
    },
  ],
  "pulse-adopt": [
    { label: "the owner adopts a 2.2.0 group", record: (b) => adoptNotes(b) },
    {
      label: "the owner adopts a 2.2.0 group whose three agents went silent",
      record: (b) =>
        adoptRec({ at: NEXT_AT, old_key: "attic", project_id: b.ids.alpha, authority: "human" }),
      stale: { id: (b) => b.attic[0]!.id, before: true, after: true },
    },
    {
      label: "the owner adopts a 2.2.0 group of stale items into outside projects",
      record: () => adoptRec({ at: NEXT_AT, old_key: "attic", outside: true, authority: "human" }),
      stale: { id: (b) => b.attic[0]!.id, before: true, after: true },
    },
  ],
  "pulse-move": [
    {
      label: "the owner moves an open item",
      record: (b) => moveRec(one(b, "alpha", "open").id, b.ids.beta, 41, NEXT_AT),
    },
    {
      label: "the owner moves a closed item",
      record: (b) => moveRec(one(b, "alpha", "done").id, PULSE_OUTSIDE_ID, 7, NEXT_AT),
    },
    {
      label: "the owner moves a stale item",
      record: (b) => moveRec(b.staleItems[0]!.id, b.ids.beta, 42, NEXT_AT),
      stale: { id: (b) => b.staleItems[0]!.id, before: true },
    },
    {
      label: "the owner moves a stale item to a project its agent has no item in",
      record: (b) => moveRec(b.staleItems[2]!.id, b.ids.gamma, 1, NEXT_AT),
      stale: { id: (b) => b.staleItems[2]!.id, before: true, after: true },
    },
    {
      label: "the owner moves an open item into a project where its agent went silent",
      // A fresh item of agent-4, which is silent in delta: stale there at once.
      record: (b) => moveRec(b.fresh.id, b.delta, 9, NEXT_AT),
      stale: { id: (b) => b.fresh.id, before: false, after: true },
    },
  ],
  "pulse-rename": [
    { label: "the owner renames letters", record: (b) => renameAlpha(b, "human") },
    { label: "the agent's tool renames letters", record: (b) => renameAlpha(b, "agent") },
    {
      label: "the owner renames a project whose items are stale",
      stale: { id: (b) => b.staleItems[0]!.id, before: true, after: true },
      record: (b) =>
        renameRec({
          at: NEXT_AT,
          project_id: b.delta,
          letters: "dx",
          was: "de",
          authority: "human",
        }),
    },
    {
      label: "the owner renames a project with no item",
      record: (b) =>
        renameRec({
          at: NEXT_AT,
          project_id: b.ids.gamma,
          letters: "gx",
          was: "ga",
          authority: "human",
        }),
    },
  ],
  "pulse-raise": [
    {
      label: "an agent raises a question",
      record: (b) => raiseRec({ at: NEXT_AT, item: ref(NEXT_AT), project_id: b.ids.alpha, n: 60 }),
    },
    {
      label: "a raise another machine wrote four days ago arrives by sync, already stale",
      record: (b) =>
        raiseRec({
          at: OLD_RAISE_AT,
          item: OLD_RAISE_ID,
          project_id: b.delta,
          n: 62,
          device: "dev-b",
          agent: "agent-7",
        }),
      stale: { id: () => OLD_RAISE_ID, after: true },
    },
    {
      label: "an agent raises a notice that replaces three",
      record: (b) =>
        raiseRec({
          at: NEXT_AT,
          item: ref(NEXT_AT),
          project_id: b.ids.alpha,
          n: 61,
          kind: "notice",
          replaces: itemsIn(b, "alpha", "open")
            .filter((i) => i.kind === "notice")
            .map((i) => i.id),
        }),
    },
  ],
  "pulse-transition": [
    {
      label: "an agent closes an open item",
      record: (b) => transitionRec({ at: NEXT_AT, item: one(b, "alpha", "open").id, op: "closed" }),
    },
    {
      label: "a silent agent edits one of its stale items",
      // Stale before; the edit is the agent's news, so not after.
      stale: { id: (b) => b.staleItems[0]!.id, before: true, after: false },
      record: (b) =>
        transitionRec({
          at: NEXT_AT,
          item: b.staleItems[0]!.id,
          op: "edited",
          fields: { summary: "delta item 1, news at last" },
          agent: "agent-4",
        }),
    },
    {
      label: "the owner reopens a closed item of an agent silent in its project",
      // Both items of agent-5 in delta closed: no item of it is stale before the reopen.
      before: (b) => [
        transitionRec({ at: NEXT_AT - 40_000, item: b.staleItems[2]!.id, op: "closed" }),
        transitionRec({
          at: NEXT_AT - 30_000,
          item: b.staleItems[3]!.id,
          op: "closed",
          ref: STALE_CLOSE_REF,
        }),
      ],
      record: (b) =>
        transitionRec({
          at: NEXT_AT,
          item: b.staleItems[3]!.id,
          op: "reopened",
          closes: STALE_CLOSE_REF,
          authority: "human",
          agent: "owner",
        }),
      stale: { id: (b) => b.staleItems[3]!.id, before: false, after: true },
    },
    {
      label: "an edit of a notice that replaces the two others",
      record: (b) => {
        const [first, ...rest] = itemsIn(b, "alpha", "open").filter((i) => i.kind === "notice");
        return transitionRec({
          at: NEXT_AT,
          item: first!.id,
          op: "edited",
          fields: { summary: "the merged notice" },
          replaces: rest.map((i) => i.id),
        });
      },
    },
  ],
  "pulse-renumber": [
    {
      label: "a renumber of a displaced open item",
      record: (b) =>
        renumberRec({ at: NEXT_AT, item: itemsIn(b, "alpha", "open", true)[0]!.id, n: 70 }),
    },
    {
      label: "a renumber of a displaced closed item",
      record: (b) =>
        renumberRec({ at: NEXT_AT, item: itemsIn(b, "alpha", "done", true)[0]!.id, n: 71 }),
    },
  ],
  "pulse-checkpoint-declared": [
    {
      label: "a checkpoint that archives five closes",
      record: (b) => checkpointDeclaredRec(b.ids.alpha, "v1", NEXT_AT),
    },
  ],
  "pulse-archive-2": [
    {
      label: "an archive record of a closed item",
      record: (b) => {
        const done = one(b, "alpha", "done");
        return archive2Rec(done.id, NEXT_AT, "retention", done.closeRef);
      },
    },
  ],
  "pulse-lines-session": [
    {
      label: "a session writes its lines",
      record: (b) =>
        sessionLinesRec({
          at: NEXT_AT,
          project_id: b.ids.alpha,
          session: b.session,
          now: "Measuring the index",
        }),
    },
  ],
  "pulse-session-end": [
    {
      label: "a session ends",
      record: (b) => sessionEndRec({ at: NEXT_AT, project_id: b.ids.alpha, session: b.session }),
    },
  ],
  // The kinds 2.2.0 wrote, which a machine still on it may sync in.
  "pulse-slot": [
    { label: "a 2.2.0 claim", record: () => slotRec({ at: NEXT_AT, ref: ref(NEXT_AT), slot: 2 }) },
  ],
  "pulse-item": [
    {
      label: "a 2.2.0 item under a claim the baseline holds",
      before: () => [LEGACY_ITEM.records[0]!],
      record: () => LEGACY_ITEM.records[1]!,
      shows: (_b, snapshot) =>
        expect(snapshot.groups.flatMap((g) => g.items).map((i) => i.id)).toContain(
          LEGACY_ITEM.item,
        ),
    },
  ],
  "pulse-number": [
    {
      label: "a 2.2.0 number under a claim the baseline holds",
      before: () => [slotRec({ at: NEXT_AT - 60_000, ref: LEGACY_NUMBER_CLAIM, slot: 3 })],
      record: (b) =>
        numberRec({
          at: NEXT_AT,
          item: one(b, "notes", "open").id,
          claim: LEGACY_NUMBER_CLAIM,
          n: 9,
        }),
      shows: (b, snapshot) =>
        expect(
          snapshot.groups.flatMap((g) => g.items).find((i) => i.id === one(b, "notes", "open").id)
            ?.number,
        ).toBe("3.9"),
    },
  ],
  "pulse-edit": [
    {
      label: "a 2.2.0 edit",
      record: (b) =>
        editRec({ at: NEXT_AT, item: one(b, "notes", "open").id, fields: { summary: "edited" } }),
    },
  ],
  "pulse-state": [
    {
      label: "a 2.2.0 close",
      record: (b) => closeRec({ at: NEXT_AT, item: one(b, "notes", "open").id, ref: ref(NEXT_AT) }),
    },
  ],
  "pulse-answer": [
    {
      label: "a 2.2.0 answer",
      record: (b) => answerRec({ at: NEXT_AT, item: one(b, "notes", "open").id, text: "Yes" }),
    },
  ],
  "pulse-reopen": [
    {
      label: "a 2.2.0 reopen",
      before: (b) => [
        closeRec({ at: NEXT_AT - 30_000, item: one(b, "notes", "open").id, ref: CLOSE_REF }),
      ],
      record: (b) =>
        reopenRec({ at: NEXT_AT, item: one(b, "notes", "open").id, closes: CLOSE_REF }),
    },
  ],
  "pulse-lines": [
    {
      label: "2.2.0 work lines",
      record: () => linesRec({ at: NEXT_AT, project: "notes", now: "old lines" }),
    },
  ],
  "pulse-checkpoint": [
    {
      label: "a 2.2.0 checkpoint that archives five closes",
      record: () => checkpointRec({ at: NEXT_AT, project: "alpha", label: "v1" }),
    },
  ],
  "pulse-archive": [
    {
      label: "a 2.2.0 archive record of a closed item",
      record: (b) => archiveRec({ at: NEXT_AT, item: one(b, "beta", "done").id }),
    },
  ],
  [SETTINGS_NAMES]: [{ label: "the owner names a project", record: () => "setting" }],
  [SETTINGS_ORDER]: [{ label: "the owner orders the projects", record: () => "setting" }],
};

const CLOSE_REF = ref(NEXT_AT - 30_000);
/** A 2.2.0 claim and the item under it: the claim lands in the baseline, the item is measured. */
const LEGACY_ITEM = claimAndItem({ at: NEXT_AT, project: "notes", n: 9 });
/** A 2.2.0 claim the baseline holds, which the measured number record names. */
const LEGACY_NUMBER_CLAIM = ref(NEXT_AT - 60_000);
const STALE_CLOSE_REF = ref(NEXT_AT - 30_000);
/** A raise four days before the board's first record, an hour after project `delta` began. */
const OLD_RAISE_AT = BOARD_T0 - 4 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000;
const OLD_RAISE_ID = ref(OLD_RAISE_AT);

/** The settings record of `key` the owner's verb appends. */
function appendSetting(handle: StoreHandle, key: string, board: BurstBoard): void {
  appendRecord(handle, {
    partition: "shared",
    stream: "settings",
    kind: key === SETTINGS_NAMES ? "setting-entry" : "setting-set",
    agent: "owner",
    body:
      key === SETTINGS_NAMES
        ? { key, entry: "alpha Alpha Site", present: true, authority: "human" }
        : { key, value: [board.ids.beta, board.ids.alpha], authority: "human" },
  });
}

/** The changes of the rebuild after the one record `record` makes on the board. */
function after(record: (b: BurstBoard, h: StoreHandle) => StoreRecord | "setting", key = "") {
  const board = burstBoard();
  const { m, handle, refresh } = boardOn(board.records);
  const made = record(board, handle);
  if (made === "setting") appendSetting(handle, key, board);
  else putRecords(m, [made]);
  return { board, made, changes: refresh(AFTER_AT) };
}

/** A board of project `solo` (letters `so`) with `count` items in every state, and its id. */
function soloProject(count: number): { readonly records: StoreRecord[]; readonly id: string } {
  const id = ref(BOARD_T0);
  const records: StoreRecord[] = [projectRec({ at: BOARD_T0, key: "solo", id, letters: "so" })];
  const states = ["open", "done", "withdrawn", "archived"] as const;
  for (let n = 1; n <= count; n++) {
    const at = BOARD_T0 + n * 1000;
    const item = ref(at);
    records.push(raiseRec({ at, item, project_id: id, n }));
    const state = states[n % states.length]!;
    if (state === "open") continue;
    const close = ref(at + 100);
    records.push(
      transitionRec({
        at: at + 100,
        item,
        op: state === "withdrawn" ? "withdrawn" : "closed",
        ref: close,
      }),
    );
    if (state === "archived") records.push(archive2Rec(item, at + 200, "retention", close));
  }
  return { records, id };
}

describe("no single record makes more than one change (change pulse-causal-scope)", () => {
  test("every record kind the board folds and every shared setting it applies has its cases here", () => {
    const kinds = [...PULSE_V2_RECORD_KINDS, ...PULSE_RECORD_KINDS, SETTINGS_NAMES, SETTINGS_ORDER];
    expect(Object.keys(CASES).toSorted()).toEqual([...kinds].toSorted());
  });

  const all = Object.entries(CASES).flatMap(([kind, cases]) =>
    cases.map((c) => [kind, c.label, c] as const),
  );
  // The board measured is one with a past: stale items, an adopted group,
  // displaced tokens and ended items before the record lands.
  test.each(all)("%s: %s makes at most one change", (kind, _label, c) => {
    const board = richBoard();
    const { m, handle, refresh } = boardOn(board.records);
    if (c.before !== undefined) {
      putRecords(m, c.before(board));
      refresh(NEXT_AT - 10_000);
    }
    const staleOf = (): boolean | undefined => {
      if (c.stale === undefined) return undefined;
      const id = c.stale.id(board);
      return readPulseSnapshot(handle)!
        .groups.flatMap((g) => g.items)
        .find((i) => i.id === id)?.stale;
    };
    if (c.stale?.before !== undefined) expect(staleOf()).toBe(c.stale.before);
    const record = c.record(board, handle);
    if (record === "setting") appendSetting(handle, kind, board);
    else putRecords(m, [record]);
    const changes = refresh(AFTER_AT);
    if (c.stale?.after !== undefined) expect(staleOf()).toBe(c.stale.after);
    c.shows?.(board, readPulseSnapshot(handle)!);
    expect(events(changes).length).toBeLessThanOrEqual(1);
  });

  // The same records on a board where the agents' silence boundaries fall
  // after the previous snapshot was built and before the rebuild measured
  // (`built_at < boundary <= now`): time makes its own changes in the step,
  // the same on a twin machine that gets no record, and the record adds at
  // most one change to them.
  test.each(all)(
    "%s: %s adds at most one change to those time makes in the same step",
    (kind, _label, c) => {
      const late = BOARD_T0 + PULSE_STALE_MS + 2 * 60 * 60 * 1000;
      const run = (withRecord: boolean): string[] => {
        const board = richBoard();
        const { m, handle, refresh } = boardOn(board.records);
        if (c.before !== undefined) {
          putRecords(m, c.before(board));
          refresh(NEXT_AT - 10_000);
        }
        if (withRecord) {
          const record = c.record(board, handle);
          if (record === "setting") appendSetting(handle, kind, board);
          else putRecords(m, [record]);
        }
        const made = keyed(refresh(late));
        if (withRecord) c.shows?.(board, readPulseSnapshot(handle)!);
        return made;
      };
      const time = run(false);
      // Time alone tells the silences whose boundary passed in the step.
      expect(time.filter((k) => k.startsWith("project agent_stale")).length).toBeGreaterThan(0);
      const added = [...run(true)];
      for (const k of time) {
        const at = added.indexOf(k);
        if (at >= 0) added.splice(at, 1);
      }
      expect(added.length, added.join(" | ")).toBeLessThanOrEqual(1);
    },
  );
});

/** Every change of a rebuild as a key: its list, op, and the item or the project and agent. */
const keyed = (changes: PulseChanges): string[] => [
  ...changes.changes.map((c) => `item ${c.op} ${c.item}`),
  ...changes.line_changes.map((c) => `lines ${c.project} ${c.session ?? ""}`),
  ...changes.project_changes.map((c) => `project ${c.op} ${c.project} ${c.agent ?? ""}`),
];

describe("the project-level records make their one project change and none per item", () => {
  test("an adoption is one group_adopted change, silent, and no adopted item change", () => {
    const { made, changes } = after((b) => adoptNotes(b));
    expect(changes.changes).toEqual([]);
    expect(changes.line_changes).toEqual([]);
    expect(changes.project_changes).toEqual([
      {
        op: "group_adopted",
        project: "alpha",
        project_name: null,
        project_spoken_name: "alpha",
        letters: "al",
        previous_letters: null,
        group: "notes",
        agent: null,
        actor: "owner",
        origin: "local",
        at: new Date(NEXT_AT).toISOString(),
        id: (made as StoreRecord).id,
        text: "The 2.2.0 group notes joined the project.",
        spoken_text: null,
        spoken: null,
        sentence_key: "project.group_adopted",
        sentence_values: { group: "notes" },
        language: null,
      },
    ]);
  });

  test("a display name and an order of the projects make no change at all", () => {
    for (const key of [SETTINGS_NAMES, SETTINGS_ORDER]) {
      const { changes } = after(() => "setting", key);
      expect(events(changes)).toEqual([]);
    }
  });

  test("a new project and a declared checkpoint make no change, the checkpoint's archives included", () => {
    expect(
      events(
        after(() => projectRec({ at: NEXT_AT, key: "delta", id: ref(NEXT_AT), letters: "de" }))
          .changes,
      ),
    ).toEqual([]);
    expect(events(after((b) => checkpointDeclaredRec(b.ids.alpha, "v1", NEXT_AT)).changes)).toEqual(
      [],
    );
  });

  test("a renumber is a change of its own item only while the item is live, and never spoken", () => {
    const live = after((b) =>
      renumberRec({ at: NEXT_AT, item: itemsIn(b, "alpha", "open", true)[0]!.id, n: 70 }),
    );
    expect(live.changes.changes).toEqual([
      expect.objectContaining({
        op: "renumbered",
        token: "al70",
        previous_token: "al1",
        id: (live.made as StoreRecord).id,
        spoken: null,
      }),
    ]);
    expect(live.changes.project_changes).toEqual([]);
    const ended = after((b) =>
      renumberRec({ at: NEXT_AT, item: itemsIn(b, "alpha", "done", true)[0]!.id, n: 71 }),
    );
    expect(events(ended.changes)).toEqual([]);
  });

  test("a raise that replaces notices is the raise's change alone: the notices it ends make none", () => {
    const { made, changes } = after((b) =>
      raiseRec({
        at: NEXT_AT,
        item: ref(NEXT_AT),
        project_id: b.ids.alpha,
        n: 61,
        kind: "notice",
        replaces: itemsIn(b, "alpha", "open")
          .filter((i) => i.kind === "notice")
          .map((i) => i.id),
      }),
    );
    expect(changes.changes.map((c) => [c.op, c.id])).toEqual([
      ["raised", (made as StoreRecord).id],
    ]);
  });

  test("a stale tick is one agent_stale change per agent and project, in board order, and no stale item change", () => {
    const board = burstBoard();
    const { refresh } = boardOn(board.records);
    // Three days after the newest record of each agent, and an hour more:
    // no retention end falls before it (a close is kept seven days).
    const changes = refresh(BOARD_T0 + PULSE_STALE_MS + 2 * 60 * 60 * 1000);
    expect(changes.changes).toEqual([]);
    expect(
      changes.project_changes.map((c) => [c.op, c.project, c.agent, c.actor, c.origin, c.id]),
    ).toEqual([
      ["agent_stale", "alpha", "agent-1", "product", "time", null],
      ["agent_stale", "beta", "agent-2", "product", "time", null],
      ["agent_stale", "notes", "agent-1", "product", "time", null],
      ["agent_stale", "outside projects", "agent-3", "product", "time", null],
    ]);
    // The English fixed sentence is the text; no voice says it (change
    // pulse-writing-language): a consumer says its own for the key.
    expect(changes.project_changes.map((c) => [c.text, c.spoken])).toEqual([
      ["agent-1 has given no news for three days on its open items in alpha.", null],
      ["agent-2 has given no news for three days on its open items in beta.", null],
      ["agent-1 has given no news for three days on its open items in notes.", null],
      ["agent-3 has given no news for three days on its open items in Outside projects.", null],
    ]);
    // Each names its sentence by key, with the agent and the group's spoken name (change pulse-sentence-key).
    expect(changes.project_changes.map((c) => [c.sentence_key, c.sentence_values])).toEqual([
      ["project.agent_stale", { agent: "agent-1", project_spoken_name: "alpha" }],
      ["project.agent_stale", { agent: "agent-2", project_spoken_name: "beta" }],
      ["project.agent_stale", { agent: "agent-1", project_spoken_name: "notes" }],
      ["project.agent_stale", { agent: "agent-3", project_spoken_name: "Outside projects" }],
    ]);
  });
});

/** The changes of the rebuild after `record` lands on the board with a past, and the item states after it. */
function onRich(record: (b: RichBoard) => StoreRecord, now: number = AFTER_AT) {
  const board = richBoard();
  const { m, handle, refresh } = boardOn(board.records);
  const before = staleOn(handle);
  const made = record(board);
  putRecords(m, [made]);
  const changes = refresh(now);
  return { board, made, changes, before, after: staleOn(handle) };
}

/** Whether each item of the snapshot on disk is stale, and the group it is in, by id. */
function staleOn(handle: StoreHandle): ReadonlyMap<string, { stale: boolean; group: string }> {
  return new Map(
    readPulseSnapshot(handle)!.groups.flatMap((g) =>
      g.items.map((i) => [i.id, { stale: i.stale, group: g.project }] as const),
    ),
  );
}

describe("a silence already told is no new boundary (change pulse-causal-scope)", () => {
  test("the board with a past holds stale items in a project, a 2.2.0 group and an adopted group", () => {
    const board = richBoard();
    const { handle } = boardOn(board.records);
    const snapshot = readPulseSnapshot(handle)!;
    const staleBy = (project: string) =>
      snapshot.groups
        .find((g) => g.project === project)!
        .items.filter((i) => i.stale)
        .map((i) => i.agent)
        .toSorted();
    expect(staleBy("delta")).toEqual(["agent-4", "agent-4", "agent-5", "agent-5"]);
    expect(staleBy("attic")).toEqual(["agent-4", "agent-5", "agent-6"]);
    expect(staleBy("beta")).toEqual(["agent-6", "agent-6"]);
    expect(snapshot.projects).toContainEqual(
      expect.objectContaining({ project: "beta", adopted: ["kept"] }),
    );
    // The fresh item of agent-4 in beta is not stale, though its agent is silent in delta.
    expect(staleOn(handle).get(board.fresh.id)).toEqual({ stale: false, group: "beta" });
  });

  test("an adoption of a group whose three agents went silent is its one group_adopted, and no agent_stale", () => {
    const {
      made,
      changes,
      board,
      before,
      after: afterStep,
    } = onRich((b) =>
      adoptRec({ at: NEXT_AT, old_key: "attic", project_id: b.ids.alpha, authority: "human" }),
    );
    for (const item of board.attic) {
      expect(before.get(item.id)).toEqual({ stale: true, group: "attic" });
      expect(afterStep.get(item.id)).toEqual({ stale: true, group: "alpha" });
    }
    expect(events(changes)).toEqual([["project", "group_adopted"]]);
    expect(changes.project_changes[0]).toMatchObject({ group: "attic", id: made.id });
  });

  test("a move of a stale item is its moved change alone", () => {
    const {
      board,
      changes,
      before,
      after: afterStep,
    } = onRich((b) => moveRec(b.staleItems[0]!.id, b.ids.gamma, 2, NEXT_AT));
    // Stale before, and stale after in a project where its agent never wrote.
    expect(before.get(board.staleItems[0]!.id)).toEqual({ stale: true, group: "delta" });
    expect(afterStep.get(board.staleItems[0]!.id)).toEqual({ stale: true, group: "gamma" });
    expect(events(changes)).toEqual([["item", "moved"]]);
    expect(changes.changes[0]!.item).toBe(board.staleItems[0]!.id);
  });

  test("a move of a fresh item into a project where its agent went silent is its moved change alone", () => {
    const {
      board,
      changes,
      before,
      after: afterStep,
    } = onRich((b) => moveRec(b.fresh.id, b.delta, 9, NEXT_AT));
    expect(before.get(board.fresh.id)).toEqual({ stale: false, group: "beta" });
    expect(afterStep.get(board.fresh.id)).toEqual({ stale: true, group: "delta" });
    expect(events(changes)).toEqual([["item", "moved"]]);
  });

  test("a stale tick tells only the silences that began in the step", () => {
    const board = richBoard();
    const { refresh } = boardOn(board.records);
    const changes = refresh(BOARD_T0 + PULSE_STALE_MS + 2 * 60 * 60 * 1000);
    expect(changes.changes).toEqual([]);
    expect(changes.project_changes.map((c) => [c.op, c.project, c.agent])).toEqual([
      ["agent_stale", "alpha", "agent-1"],
      ["agent_stale", "beta", "agent-2"],
      ["agent_stale", "beta", "agent-4"],
      ["agent_stale", "notes", "agent-1"],
      ["agent_stale", "outside projects", "agent-3"],
    ]);
  });

  test("an item a sync brings already stale is told by its raise alone", () => {
    const {
      made,
      changes,
      after: afterStep,
    } = onRich((b) =>
      raiseRec({
        at: OLD_RAISE_AT,
        item: OLD_RAISE_ID,
        project_id: b.delta,
        n: 62,
        device: "dev-b",
        agent: "agent-7",
      }),
    );
    expect(afterStep.get(OLD_RAISE_ID)).toEqual({ stale: true, group: "delta" });
    expect(events(changes)).toEqual([["item", "raised"]]);
    expect(changes.changes[0]).toMatchObject({ id: made.id, origin: "sync" });
  });

  test("an item a record made stale is told by that record's change, not by a silence", () => {
    // The owner reopens an item whose agent went silent in its project
    // while it was closed: the item is stale at once, and the reopen is the
    // one change of the step. The agent's other item there is closed too,
    // so no item of the agent was stale in the project before the reopen.
    const board = richBoard();
    const { m, handle, refresh } = boardOn(board.records);
    const item = board.staleItems[3]!;
    const close = ref(NEXT_AT - 30_000);
    putRecords(m, [
      transitionRec({ at: NEXT_AT - 40_000, item: board.staleItems[2]!.id, op: "closed" }),
      transitionRec({ at: NEXT_AT - 30_000, item: item.id, op: "closed", ref: close }),
    ]);
    refresh(NEXT_AT - 10_000);
    expect(staleOn(handle).get(item.id)).toEqual({ stale: false, group: "delta" });
    putRecords(m, [
      transitionRec({
        at: NEXT_AT,
        item: item.id,
        op: "reopened",
        closes: close,
        authority: "human",
        agent: "owner",
      }),
    ]);
    expect(events(refresh(AFTER_AT))).toEqual([["item", "reopened"]]);
    expect(staleOn(handle).get(item.id)).toEqual({ stale: true, group: "delta" });
  });
});

describe("a letters rename is one silent project change whoever made it (change pulse-causal-scope)", () => {
  test.each([
    [0, "human", "owner"],
    [1, "human", "owner"],
    [100, "human", "owner"],
    [0, "agent", "agent"],
    [1, "agent", "agent"],
    [100, "agent", "agent"],
  ] as const)(
    "a project of %i items renamed with the %s authority: one letters_changed, no item change",
    (count, authority, actor) => {
      const board = soloProject(count);
      const { m, refresh } = boardOn(board.records);
      const rename = renameRec({
        at: NEXT_AT,
        project_id: board.id,
        letters: "sx",
        was: "so",
        authority,
        ...(authority === "agent" ? { quote: "rename it to sx" } : {}),
      });
      putRecords(m, [rename]);
      const changes = refresh(AFTER_AT);
      expect(changes.changes).toEqual([]);
      expect(changes.line_changes).toEqual([]);
      expect(changes.project_changes).toEqual([
        {
          op: "letters_changed",
          project: "solo",
          project_name: null,
          project_spoken_name: "solo",
          letters: "sx",
          previous_letters: "so",
          group: null,
          agent: null,
          actor,
          origin: "local",
          at: new Date(NEXT_AT).toISOString(),
          id: rename.id,
          text: "The project's letters changed from so to sx.",
          spoken_text: null,
          spoken: null,
          sentence_key: "project.letters_changed",
          sentence_values: { previous_letters: "so", letters: "sx" },
          language: null,
        },
      ]);
    },
  );

  test("a rename over a board of only closed, withdrawn and archived items makes no item change", () => {
    const board = burstBoard();
    const ended = board.records.filter((r) => {
      const item = r.body["item"];
      if (typeof item !== "string") return true;
      const found = board.items.find((i) => i.id === item);
      return found === undefined || !["open", "answered"].includes(found.state);
    });
    const { m, refresh } = boardOn(ended);
    putRecords(m, [
      renameAlpha(board, "human"),
      checkpointDeclaredRec(board.ids.alpha, "v1", NEXT_AT + 1),
    ]);
    const changes = refresh(AFTER_AT);
    expect(changes.changes).toEqual([]);
    expect(changes.project_changes.map((c) => c.op)).toEqual(["letters_changed"]);
  });
});
