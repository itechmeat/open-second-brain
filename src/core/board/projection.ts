/**
 * The board projection (change task-board, WP3; design D4, D22, L1 to L5,
 * D26 `buildBoard`).
 *
 * The board is computed on every read from the records; nothing about it
 * is stored. Two audiences:
 *
 *  - **`local`**: this device's board for a caller at local reach (L3).
 *    Inside a caller's scope below local reach it answers
 *    `{ refused: "local-only" }`, and on a store without the private
 *    partition or on a machine with no store `{ refused: "needs-private" }`
 *    (L2), each before anything is read. It reads the store once
 *    (`readBoardRecords`: this device's `board` shards and the topic
 *    records of every partition held), pledges and obligations through
 *    their own readers, and applies this device's placements.
 *  - **`vault`**: the shared projected items the human view's lane rule
 *    admits on the handle in use, and no `board` record (L5; see
 *    `projection-sources.ts`).
 *
 * Every derived value (the level, collisions, "N more elsewhere", ready)
 * is computed from the items of the one projection. A source not read
 * whole makes the answer `partial`, naming it.
 */

import { TRANSPORT_REACH } from "../graph/transport-reach.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { foldTopics, type TopicFold } from "../topics/fold.ts";
import { isTopicRecordKind } from "../topics/records.ts";
import { captureHealth, type CaptureHealth } from "./capture-health.ts";
import {
  BOARD_COLUMNS,
  COLUMN_DOING,
  COLUMN_DONE,
  COLUMN_TODO,
  COLUMN_WAITING,
  REFUSAL_LOCAL_ONLY,
  REFUSAL_NEEDS_PRIVATE,
  type BoardColumn,
  type ProjectVia,
  type WaitingOn,
} from "./constants.ts";
import { foldBoard } from "./fold.ts";
import type { BoardClaim, BoardFold } from "./fold-types.ts";
import { boardProjectKey, sameProject } from "./project.ts";
import {
  cardRows,
  milestoneRows,
  obligationRows,
  pledgeRows,
  type BoardItemKind,
  type BoardRow,
  type ProjectionWindows,
} from "./projection-rows.ts";
import {
  localProjectedSources,
  projectionWindows,
  sharedTopics,
  vaultProjectedSources,
  type ProjectedSources,
} from "./projection-sources.ts";
import {
  boardConfigPath,
  boardHeld,
  boardStoreOf,
  readBoardRecords,
  requireBoardStoreTarget,
  type BoardStoreTarget,
} from "./read.ts";
import { isReady, readyOrder } from "./ready.ts";

export type { BoardItemKind } from "./projection-rows.ts";

/** The board a read selects (design D22). */
export type BoardLevel =
  | { readonly kind: "common" }
  | { readonly kind: "project"; readonly key: string }
  | { readonly kind: "no-project" }
  | { readonly kind: "topic"; readonly id: string };

/** The read's current project (design D27): it picks the default level and `next`. */
export interface BoardCurrentProject {
  readonly key: string;
  readonly via: "linked" | "repository";
  readonly fromServerStart: boolean;
}

/** The project a capture would get (design D27.6), never one from a server's start directory. */
export interface BoardCaptureProject {
  readonly key: string;
  readonly via: "linked" | "repository";
}

export type BoardAudience = "local" | "vault";

export type BuildBoardOptions = BoardStoreTarget & {
  readonly audience: BoardAudience;
  /** The caller's predicate over vault-relative paths (its owner scope). */
  readonly readable: (rel: string) => boolean;
  readonly now: Date;
  readonly level: BoardLevel;
  readonly project: BoardCurrentProject | null;
  readonly captureProject: BoardCaptureProject | null;
  /** `false`: no capture health (a capture's own read of the projected items); computed otherwise. */
  readonly health?: false;
  /**
   * This device's board as the caller read it from `store` (`readLocal`):
   * the projection folds no second read (a `show` reads the board once,
   * WP17); read here when absent.
   */
  readonly read?: {
    readonly fold: BoardFold;
    readonly topics: TopicFold;
    readonly unreadable: ReadonlyArray<string>;
  };
};

/** "Also due that day": the other accepted items of the same debtor due the same date. */
export interface BoardConflictNote {
  readonly note: string;
  readonly with: ReadonlyArray<string>;
}

export interface BoardItem {
  readonly identity: string;
  readonly kind: BoardItemKind;
  readonly title: string;
  readonly column: BoardColumn;
  readonly project: string | null;
  readonly projectVia: ProjectVia | null;
  readonly topic: string | null;
  readonly due: string | null;
  readonly overdue: boolean;
  readonly waitingFor: string | null;
  readonly waitingOn: WaitingOn | null;
  readonly debtor: string;
  readonly ready: boolean;
  /** Marks shown with the item: `looks-done`, `open-children`, `conflict`, and the card's open proposals. */
  readonly marks: ReadonlyArray<string>;
  readonly claims: ReadonlyArray<BoardClaim>;
  readonly conflict: BoardConflictNote | null;
}

/** Where a capture would go, and that every card stays on this machine (design D9.3, L1). */
export interface BoardCaptureDefaults {
  readonly project: BoardCaptureProject | null;
  readonly line: string;
}

/**
 * What the vault family shows of a shared projected item beyond its row
 * (WP15, WP16; design D18): its own evidence quotes and completions as its
 * own record gives them, and the date it was done, for "Done newest".
 */
export interface BoardItemDetail {
  readonly quotes: ReadonlyArray<string>;
  readonly completions: ReadonlyArray<string>;
  readonly doneOn: string | null;
}

export interface BoardAnswer {
  readonly computedAt: string;
  readonly level: BoardLevel;
  /** The items of the level, by column, each column in the ready order. */
  readonly items: ReadonlyArray<BoardItem>;
  /** The sources not read whole, or `null` when every source was. */
  readonly partial: { readonly sources: ReadonlyArray<string> } | null;
  /** Open items of the common board not on this level ("N more elsewhere"); 0 on the common board. */
  readonly elsewhere: number;
  /** Capture health (WP10, design D6.9), at local reach; `null` on the vault audience or when not asked for. */
  readonly health: CaptureHealth | null;
  readonly captureDefaults: BoardCaptureDefaults;
  /** The vault audience only: each item's {@link BoardItemDetail}, by identity. */
  readonly details?: ReadonlyMap<string, BoardItemDetail>;
}

export type BuildBoardAnswer =
  | BoardAnswer
  | { readonly refused: typeof REFUSAL_LOCAL_ONLY | typeof REFUSAL_NEEDS_PRIVATE };

/** The note a deadline collision carries (design D4). */
export const ALSO_DUE_THAT_DAY = "also due that day";

/** The source named when this device's `board` shards were not read whole. */
const BOARD_SOURCE = "board";
/** The source named when the topic records were not read whole. */
const TOPICS_SOURCE = "topics";

const ACCEPTED_OPEN: ReadonlySet<BoardColumn> = new Set([
  COLUMN_TODO,
  COLUMN_DOING,
  COLUMN_WAITING,
]);

/** A column's place in the board's column order. */
function columnOrder(column: BoardColumn): number {
  return BOARD_COLUMNS.indexOf(column);
}

/** The capture-defaults line (design D9.3): the project carried from the resolver unchanged. */
export function captureDefaultsOf(project: BoardCaptureProject | null): BoardCaptureDefaults {
  const where =
    project === null
      ? "captures get no project: pass workspace or project"
      : `captures go to project ${project.key} (${project.via === "linked" ? "linked folder" : "repository"})`;
  return { project, line: `${where}; every card is kept private on this machine` };
}

/** A projected row placed by this device's `board-placement`, when it is still open. */
function placed(row: BoardRow, fold: BoardFold): BoardRow {
  if (row.kind === "card" || row.column === COLUMN_DONE) return row;
  const placement = fold.placements.get(row.identity);
  if (placement === undefined) return row;
  return {
    ...row,
    column: placement.column,
    waitingFor: placement.column === COLUMN_WAITING ? placement.waitingFor : row.waitingFor,
    waitingOn: placement.column === COLUMN_WAITING ? placement.waitingOn : null,
    claims: placement.claims,
  };
}

function onLevel(row: BoardRow, level: BoardLevel, topics: TopicFold): boolean {
  switch (level.kind) {
    case "common":
      return true;
    case "project":
      return (
        row.project !== null && sameProject(row.project, boardProjectKey(level.key) ?? level.key)
      );
    case "no-project":
      return row.project === null;
    case "topic":
      return row.topic !== null && row.topic === (topics.canonical(level.id) ?? level.id);
  }
}

/** The deadline collisions of the accepted open rows: identity to the others due that day. */
function collisions(rows: ReadonlyArray<BoardRow>): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const row of rows) {
    if (row.due === null || !ACCEPTED_OPEN.has(row.column)) continue;
    const key = `${row.debtor}\u0000${row.due}`;
    groups.set(key, [...(groups.get(key) ?? []), row.identity]);
  }
  const out = new Map<string, string[]>();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    for (const identity of members)
      out.set(
        identity,
        members.filter((m) => m !== identity),
      );
  }
  return out;
}

/** The answer of one projection: the level's items with the derived values. */
function answerOf(
  rows: ReadonlyArray<BoardRow>,
  topics: TopicFold,
  options: BuildBoardOptions,
  today: string,
  partial: ReadonlyArray<string>,
): BoardAnswer {
  const colliding = collisions(rows);
  const shown = rows
    .filter((row) => onLevel(row, options.level, topics))
    .map((row) => ({
      row,
      overdue: row.due !== null && row.due < today && row.column !== COLUMN_DONE,
    }))
    .toSorted(
      (a, b) =>
        columnOrder(a.row.column) - columnOrder(b.row.column) ||
        readyOrder({ ...a.row, overdue: a.overdue }, { ...b.row, overdue: b.overdue }),
    );
  const items: BoardItem[] = shown.map(({ row, overdue }) => {
    const others = colliding.get(row.identity);
    return {
      identity: row.identity,
      kind: row.kind,
      title: row.title,
      column: row.column,
      project: row.project,
      projectVia: row.projectVia,
      topic: row.topic,
      due: row.due,
      overdue,
      waitingFor: row.waitingFor,
      waitingOn: row.waitingOn,
      debtor: row.debtor,
      ready: false,
      marks: row.marks,
      claims: row.claims,
      conflict: others === undefined ? null : { note: ALSO_DUE_THAT_DAY, with: others },
    };
  });
  const listed = { items };
  const shownIds = new Set(items.map((item) => item.identity));
  return {
    computedAt: options.now.toISOString(),
    level: options.level,
    items: items.map((item) => ({ ...item, ready: isReady(item, listed) })),
    partial: partial.length > 0 ? { sources: [...new Set(partial)] } : null,
    elsewhere:
      options.level.kind === "common"
        ? 0
        : rows.filter((row) => row.column !== COLUMN_DONE && !shownIds.has(row.identity)).length,
    health: null,
    captureDefaults: captureDefaultsOf(options.captureProject),
  };
}

function projectedRows(
  sources: ProjectedSources,
  topics: TopicFold,
  today: string,
  windows: ProjectionWindows,
  sharedOnly: boolean,
): BoardRow[] {
  return [
    ...pledgeRows(sources.pledges, today, windows),
    ...obligationRows(sources.obligations, today, windows),
    ...milestoneRows(topics, today, windows, sharedOnly),
  ];
}

/** This device's board and topics folded from one read of `store`. */
function foldedRead(store: StoreHandle): NonNullable<BuildBoardOptions["read"]> {
  const read = readBoardRecords(store);
  const topicRecords = read.placed.filter((p) => isTopicRecordKind(p.record.kind));
  return {
    fold: foldBoard(read.placed, { inboxExpiryDays: read.inboxExpiryDays, device: store.device }),
    topics: foldTopics(
      topicRecords.map((p) => p.record),
      {
        privateIds: new Set(
          topicRecords.filter((p) => p.partition === "private").map((p) => p.record.id),
        ),
      },
    ),
    unreadable: read.unreadable,
  };
}

/** This device's board for a caller at local reach (the caller has passed the two refusals). */
function localBoard(
  vault: string | null,
  store: StoreHandle,
  options: BuildBoardOptions,
): BoardAnswer {
  const today = options.now.toISOString().slice(0, 10);
  const read = options.read ?? foldedRead(store);
  const { fold, topics } = read;
  const windows = projectionWindows(store);
  const sources = localProjectedSources(
    vault,
    options.now,
    options.readable,
    boardConfigPath(options),
  );
  const partial = [...sources.partial];
  for (const rel of read.unreadable) {
    partial.push(rel.split("/")[1] === "board" ? BOARD_SOURCE : TOPICS_SOURCE);
  }
  const rows = [
    ...cardRows(fold.cards.values(), topics, today, windows),
    ...projectedRows(sources, topics, today, windows, false).map((row) => placed(row, fold)),
  ];
  const answer = answerOf(rows, topics, options, today, partial);
  if (options.health === false) return answer;
  return {
    ...answer,
    // The board read above, so a call makes one store read (WP3).
    health: captureHealth(vault, {
      reach: TRANSPORT_REACH.local,
      now: options.now,
      store,
      configPath: boardConfigPath(options),
      board: { fold, unreadable: read.unreadable },
    }),
  };
}

/** The shared projected items the view's lane rule admits on the handle in use (L5). */
function vaultBoard(vault: string | null, options: BuildBoardOptions): BoardAnswer {
  const today = options.now.toISOString().slice(0, 10);
  const store = boardStoreOf(options);
  const windows = projectionWindows(store);
  const sources = vaultProjectedSources(vault, store, options.readable, boardConfigPath(options));
  const topics = sharedTopics(store);
  const rows = projectedRows(sources, topics.fold, today, windows, true);
  const answer = answerOf(rows, topics.fold, options, today, [
    ...sources.partial,
    ...topics.partial,
  ]);
  return { ...answer, details: vaultDetails(sources, topics.fold) };
}

/** The {@link BoardItemDetail} of every shared projected item of the vault audience (D18). */
function vaultDetails(
  sources: ProjectedSources,
  topics: TopicFold,
): ReadonlyMap<string, BoardItemDetail> {
  const details = new Map<string, BoardItemDetail>();
  for (const pledge of sources.pledges) {
    details.set(`pledge:${pledge.slug}`, {
      quotes: pledge.evidence ?? [],
      completions: pledge.fulfilled === null ? [] : [pledge.fulfilled],
      doneOn: pledge.fulfilled,
    });
  }
  for (const obligation of sources.obligations) {
    if (obligation.lastDone === null) continue;
    details.set(`obligation:${obligation.slug}@${obligation.lastDue ?? obligation.lastDone}`, {
      quotes: [],
      completions: [obligation.lastDone],
      doneOn: obligation.lastDone,
    });
  }
  for (const topic of topics.topics.values()) {
    for (const item of topic.items) {
      if (item.kind !== "milestone") continue;
      const day =
        item.done === undefined ? null : new Date(item.done.at).toISOString().slice(0, 10);
      const evidence = item.done?.evidence ?? null;
      details.set(`milestone:${item.owner}/${item.id}`, {
        quotes: [],
        completions: day === null ? [] : [evidence === null ? day : `${day}: ${evidence}`],
        doneOn: day,
      });
    }
  }
  return details;
}

/**
 * The board of `options.level` (see the module docblock). `vault` may be
 * `null`: the board lives in the store, and a vault-less machine's lane
 * pages are store records.
 */
export function buildBoard(vault: string | null, options: BuildBoardOptions): BuildBoardAnswer {
  requireBoardStoreTarget(options, "buildBoard");
  if (options.audience === "vault") return vaultBoard(vault, options);
  if (privateWithheld()) return { refused: REFUSAL_LOCAL_ONLY };
  const store = boardStoreOf(options);
  if (store === null || !boardHeld(store)) return { refused: REFUSAL_NEEDS_PRIVATE };
  return localBoard(vault, store, options);
}
