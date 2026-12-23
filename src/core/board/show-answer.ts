/**
 * The answer `show` gives for a board level and slice (change task-board,
 * WP5's `showAnswer`, moved here by WP17 so that the HTML page's publisher
 * computes the same answer the action does, from one read of the board and
 * one projection; design D9.3, D9.10, D20.2, D20.7, D22).
 *
 * Everything here runs for a caller at local reach that has passed the two
 * refusals (L2, L3): `runBoardAction` and `publishBoardHtml` refuse first.
 */

import { listPledges } from "../commitments/pledges.ts";
import { SETTING_BOARD_QUIET_DAYS } from "../store/constants.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { laneVaultRoot } from "../store/lane-pages.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { readLocal, type LocalRead } from "./action-writes.ts";
import { BOARD_SETTINGS } from "../paths/index.ts";
import type { BoardFold } from "./fold-types.ts";
import { boardProjectKey } from "./project.ts";
import {
  buildBoard,
  type BoardAnswer,
  type BoardCaptureProject,
  type BoardCurrentProject,
  type BoardLevel,
} from "./projection.ts";
import { boardHeader, selectSlice, type SliceAnswer } from "./slices.ts";
import {
  boardConfigPath,
  boardTopicFoldOf,
  configPathOption,
  type BoardConfiguration,
} from "./read.ts";
import type { BoardSlice } from "./constants.ts";

/** Who reads, and when: what a projection needs of its caller. */
export type BoardReadContext = BoardConfiguration & {
  /** The caller's predicate over vault-relative paths (its owner scope). */
  readonly readable: (rel: string) => boolean;
  readonly now: Date;
  /** The read's current project (D27), as the caller resolved it. */
  readonly project: BoardCurrentProject | null;
  /** The project a capture would get (D27.6), as the caller resolved it. */
  readonly captureProject: BoardCaptureProject | null;
};

/** The level and slice a `show` asks for. */
export interface BoardShowRequest {
  readonly level: BoardLevel;
  readonly slice: BoardSlice;
  /** The level came from the server's start directory (D27.6): the header says so. */
  readonly fromServerStart?: boolean;
}

/** A `show`'s answer object, with the projection and the read it came from. */
export interface BoardShown {
  readonly answer: Readonly<Record<string, unknown>>;
  readonly board: BoardAnswer;
  readonly local: LocalRead;
}

/**
 * The level a board selector names (design D22): `common`, `project:<name>`,
 * `no-project`, `topic:<id>`; none means the current project's board, else
 * the common one. `{ invalid }` for a selector that names no board.
 */
export function parseBoardLevel(
  board: string | undefined,
  project: BoardCurrentProject | null,
): BoardLevel | { readonly invalid: string } {
  const selector = board?.trim();
  if (selector === undefined || selector === "") {
    return project === null ? { kind: "common" } : { kind: "project", key: project.key };
  }
  if (selector === "common") return { kind: "common" };
  if (selector === "no-project") return { kind: "no-project" };
  if (selector.startsWith("project:")) {
    const key = boardProjectKey(selector.slice("project:".length));
    return key === null ? { invalid: selector } : { kind: "project", key };
  }
  if (selector.startsWith("topic:") && selector.length > "topic:".length) {
    return { kind: "topic", id: selector.slice("topic:".length) };
  }
  return { invalid: selector };
}

/** The selector of `level`, as {@link parseBoardLevel} reads it back (the page's stamp holds it). */
export function levelSelector(level: BoardLevel): string {
  switch (level.kind) {
    case "common":
      return "common";
    case "no-project":
      return "no-project";
    case "project":
      return `project:${level.key}`;
    case "topic":
      return `topic:${level.id}`;
  }
}

function quietDaysOf(store: StoreHandle): number {
  const fallback = BOARD_SETTINGS.find((s) => s.key === SETTING_BOARD_QUIET_DAYS)?.default;
  if (!store.partitions.has("shared")) return typeof fallback === "number" ? fallback : 30;
  const value = settingValue(
    foldSettings(readStreamRecords(store.root, "shared", { stream: "settings" }).records),
    SETTING_BOARD_QUIET_DAYS,
  );
  return typeof value === "number" ? value : typeof fallback === "number" ? fallback : 30;
}

/** The counterparties of every open pledge, by identity. */
function counterpartiesOf(
  vault: string | null,
  context: BoardReadContext,
): Map<string, ReadonlyArray<string>> {
  try {
    return new Map(
      listPledges(laneVaultRoot(vault), {
        now: context.now,
        readable: context.readable,
        ...configPathOption(boardConfigPath(context)),
      }).map((p) => [`pledge:${p.slug}`, p.counterparties]),
    );
  } catch {
    return new Map();
  }
}

/** The latest note of each card on the board, by identity (a handoff reads it, L1). */
function latestNotes(fold: BoardFold): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const card of fold.cards.values()) {
    const note = card.notes.at(-1);
    if (note !== undefined) out[card.identity] = note;
  }
  return out;
}

/**
 * The board of `level`, at local reach. Capture health only for the answer
 * `show` and `open` show (`withHealth`); every other read passes `health:
 * false` (lead ruling 10 on the review of WP10). `read`, when given, is the
 * caller's one read of the board, which the projection folds no second time.
 */
export function boardProjection(
  vault: string | null,
  store: StoreHandle,
  level: BoardLevel,
  context: BoardReadContext,
  options: { readonly withHealth?: boolean; readonly read?: LocalRead } = {},
): BoardAnswer {
  const answer = buildBoard(vault, {
    store,
    configPath: boardConfigPath(context),
    foldTopics: boardTopicFoldOf(context),
    audience: "local",
    readable: context.readable,
    now: context.now,
    level,
    project: context.project,
    captureProject: context.captureProject,
    ...(options.withHealth === true ? {} : { health: false as const }),
    ...(options.read !== undefined ? { read: options.read } : {}),
  });
  if ("refused" in answer) throw new Error(`the board projection refused: ${answer.refused}`);
  return answer;
}

/**
 * The answer `show` gives for `request` on `store`: one read of the board
 * and one projection, uncapped, every item with its card's latest note, or
 * the slice of them; the text, the JSON and the HTML page render from it.
 */
export function showBoardAnswer(
  vault: string | null,
  store: StoreHandle,
  request: BoardShowRequest,
  context: BoardReadContext,
): BoardShown {
  const local = readLocal(store, boardTopicFoldOf(context));
  const board = boardProjection(vault, store, request.level, context, {
    withHealth: true,
    read: local,
  });
  const notes = latestNotes(local.fold);
  const items = board.items.map((item) => ({ ...item, note: notes[item.identity] ?? null }));
  const sliced: SliceAnswer | null =
    request.slice === "board"
      ? null
      : selectSlice(
          {
            board,
            fold: local.fold,
            now: context.now,
            quietDays: quietDaysOf(store),
            counterparties: request.slice === "owed" ? counterpartiesOf(vault, context) : new Map(),
          },
          request.slice,
        );
  const header = boardHeader(board, request.fromServerStart === true);
  const answer: Record<string, unknown> =
    sliced === null
      ? { ...board, header, items }
      : { ...sliced, header, captureDefaults: board.captureDefaults, partial: board.partial };
  return { answer, board, local };
}
