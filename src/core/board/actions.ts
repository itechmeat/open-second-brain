/**
 * The board's actions: the one function behind the tool and the CLI verb
 * (change task-board, WP5; design L1 to L4, D3.2, D9, D22, D26
 * `runBoardAction`).
 *
 * Every action but `open` and `capture` is served here; `open` is served
 * by `showBoard` (`show.ts`, WP18) and `capture` by `captureAction`
 * (`capture-action.ts`, over `captureItems` of `capture.ts`, WP9). In this
 * order, before anything is read:
 *
 *  1. **Local reach** (L3). Inside a caller's scope below local reach every
 *     action answers the refusal `local-only` and reads nothing: the hook
 *     surfaces reach this function without the tool's own refusal.
 *  2. **The private partition** (L2). On a store that does not hold
 *     `private`, and on a machine with no store, every action answers
 *     `needs-private` with the line `BOARD_NEEDS_PRIVATE`. A configured
 *     store that exists and cannot be inspected throws its own error.
 *
 * Reads (`show`, `open`, `why`, `export`, `check`) compute the one
 * projection of this device's board (`buildBoard`), uncapped, and the text
 * is rendered from that answer. Writes (D9.5) resolve the item from the
 * fold (a short identity that matches several cards is refused, listing
 * them), write through `writeBoardRecords` with the channel's authority,
 * and answer the exact identities changed with each one's state before and
 * after; a write that would change nothing answers `unchanged` and writes
 * nothing. A completion as done goes through `completeItem` (D5), for a
 * card and a projected item alike. A projected identity is resolved
 * against the caller's own board: one the projection leaves out under the
 * caller's predicate answers `unknown-target` for `why` and every write,
 * before anything is completed or written. Every card is private (L1).
 */

import { fenceUntrustedContent } from "../text/index.ts";
import {
  requireBoardHost,
  requireViewTargetHost,
  type BoardHost,
  type ViewTargetHost,
  requirePolicyOperations,
} from "../paths/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { purgeLostBoardHtml } from "../store/partition-leave.ts";
import type { StoreHandle } from "../store/store-open.ts";
import {
  BOARD_FENCE_ORIGIN,
  BOARD_NEEDS_PRIVATE,
  type BoardColumn,
  type BoardSlice,
  type CloseReason,
  COLUMN_DONE,
  COLUMN_TODO,
  COLUMN_WAITING,
  REFUSAL_INVALID_PROJECT,
  REFUSAL_LOCAL_ONLY,
  REFUSAL_NEEDS_PRIVATE,
  REFUSAL_UNKNOWN_TARGET,
  type WaitingOn,
  type BoardAction,
} from "./constants.ts";
import {
  cardWrites,
  missingTarget,
  type MoveColumn,
  noUndoLine,
  readLocal,
  REFUSAL_AMBIGUOUS_ID,
  REFUSAL_NO_UNDO,
  resolveTarget,
  stateOf,
  text,
} from "./action-writes.ts";
import type { BoardPages } from "./board-pages.ts";
import { showBoard } from "./show.ts";
import type { BoardAnswer, BoardCaptureProject, BoardCurrentProject } from "./projection.ts";
import { projectionWindows } from "./projection-sources.ts";
import {
  boardHeld,
  configPathOption,
  configuredBoardStore,
  requireBoardStoreSource,
  type BoardStoreSource,
} from "./read.ts";
import { renderBoardText, renderWhyText } from "./render-text.ts";
import { captureAction } from "./capture-action.ts";
import { exportSlice } from "./export.ts";
import { checkTask } from "./check.ts";
import {
  BOARD_TOPIC_COMPLETION,
  completeItem,
  type BoardTopicCompletion,
} from "./route-completion.ts";
import {
  boardProjection,
  parseBoardLevel,
  showBoardAnswer,
  type BoardReadContext,
} from "./show-answer.ts";
import { portfolioView, projectView } from "./slices.ts";
import { explainItem } from "./why.ts";
import { writeBoardRecords, type BoardWriteChannel } from "./write.ts";

/** The tool input of design D9.1, in camel case. */
export interface BoardActionRequest {
  readonly action: BoardAction;
  readonly id?: string;
  readonly into?: string;
  readonly board?: string;
  readonly slice?: BoardSlice;
  readonly view?: "board" | "project" | "portfolio";
  readonly layout?: "lists" | "table";
  readonly surface?: "auto" | "vault" | "html" | "text";
  readonly new?: boolean;
  readonly format?: "text" | "json" | "csv";
  readonly items?: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly project?: string;
  readonly workspace?: string;
  readonly session?: string;
  readonly column?: MoveColumn;
  readonly reason?: CloseReason;
  readonly relay?: string;
  readonly evidence?: string;
  readonly until?: string;
  readonly condition?: string;
  readonly waitingFor?: string;
  readonly waitingOn?: WaitingOn;
  readonly title?: string;
  readonly due?: string;
  readonly topic?: string;
  readonly parent?: string;
  readonly progress?: string;
  readonly remainder?: string;
  readonly agent?: string;
}

/** Who calls, and what the caller resolved; every caller is at local reach (WP7 refuses below it). */
export interface BoardActionContext {
  /** The caller's predicate over vault-relative paths (its owner scope). */
  readonly readable: (rel: string) => boolean;
  readonly authority: "human" | "agent";
  readonly agent: string;
  readonly channel: BoardWriteChannel;
  readonly now: Date;
  /** The read's current project (D27), as the caller resolved it. */
  readonly project: BoardCurrentProject | null;
  /** The project a capture would get (D27.6), as the caller resolved it. */
  readonly captureProject: BoardCaptureProject | null;
  /** The configured store, and the machine config every read and write of the action uses. */
  readonly source: BoardStoreSource;
  /** The store handle to read and write instead of the configured store (design D26). */
  readonly store?: StoreHandle;
  /** The caller's session id, when it has one: a claim and a note record it (D2, D9.8). */
  readonly session?: string;
  /** The verified directory a capture resolves its project from (D27.5); `null` for none. */
  readonly directory?: string | null;
  /** The user's home folder for the resolver; the environment's when absent. */
  readonly homeDir?: string;
  /** The session facts and view target resolution the caller supplies. */
  readonly boardHost: BoardHost;
  /** What the completion of a milestone reads and writes of the topics. */
  readonly topics: BoardTopicCompletion;
  /** The page operations the actions call, built by the caller. */
  readonly pages: BoardPages;
}

/** One identity a write changed, with its state before and after. */
export interface BoardChange {
  readonly identity: string;
  readonly before: string | null;
  readonly after: string | null;
}

export interface BoardActionRefusal {
  readonly code: string;
  readonly message: string;
  /** What the refusal names: the matches of an ambiguous identity, the open children of a close. */
  readonly names: ReadonlyArray<string>;
}

export interface BoardActionAnswer {
  readonly action: BoardAction;
  readonly changed: ReadonlyArray<BoardChange>;
  /** The answer object the text is rendered from; `null` on a refusal. */
  readonly answer: Readonly<Record<string, unknown>> | null;
  readonly text: string;
  readonly refusal: BoardActionRefusal | null;
}

/** The line of every action below local reach (design D9.9, L3). */
const LOCAL_ONLY_LINE = "brain_board: the board is served at local reach only";
export { REFUSAL_AMBIGUOUS_ID, REFUSAL_NO_UNDO };

/** The sources a projection could not read in full: an item there may be missing from it. */
const partialOf = (board: BoardAnswer): ReadonlyArray<string> => board.partial?.sources ?? [];

/**
 * The refusal of a projected identity the caller's board does not show, or
 * `null` when it shows it: the projection applied the caller's predicate,
 * so an item it left out is not acted on or explained (review of WP3 and
 * WP5, findings 1 and 2).
 */
function hiddenTarget(
  board: BoardAnswer,
  identity: string,
): readonly [string, string, ReadonlyArray<string>?] | null {
  return board.items.some((item) => item.identity === identity)
    ? null
    : missingTarget(identity, partialOf(board));
}

function refused(
  action: BoardAction,
  code: string,
  message: string,
  names: ReadonlyArray<string> = [],
): BoardActionAnswer {
  // `open` says what it did even when refused: nothing (design D11 row 1).
  if (action === "open" && (code === REFUSAL_LOCAL_ONLY || code === REFUSAL_NEEDS_PRIVATE)) {
    return {
      action,
      changed: [],
      answer: {
        surface: "none",
        actionTaken: code === REFUSAL_LOCAL_ONLY ? "remote-caller" : "no-store",
      },
      text: message,
      refusal: { code, message, names },
    };
  }
  return { action, changed: [], answer: null, text: message, refusal: { code, message, names } };
}

/** The configured store when it holds the board, else `null` (L2); its own error when it cannot be inspected. */
function configuredHeldStore(source: BoardStoreSource): StoreHandle | null {
  const store = configuredBoardStore(source);
  return store !== null && boardHeld(store) ? store : null;
}

/** The store of the read, or `null` when the board is not held here (L2). */
function boardStore(context: BoardActionContext): StoreHandle | null {
  if (context.store !== undefined) return boardHeld(context.store) ? context.store : null;
  return configuredHeldStore(context.source);
}

/**
 * Whether the configured store holds the board (L2). A surface asks it
 * before it resolves its workspace (git runs, pointer files), so on a
 * machine without the private partition nothing else is read (review of
 * WP6 and WP7, finding 1); a store that cannot be inspected throws its own
 * error, as `runBoardAction` does. Below local reach the answer is that the
 * board is not held, before anything is read (L3).
 */
export function boardHeldHere(source: BoardStoreSource, view: ViewTargetHost): boolean {
  const host = requireViewTargetHost(view, "boardHeldHere", ["configuredViewTargetDir"]);
  requireBoardStoreSource(source, "boardHeldHere", ["look", "root"]);
  if (privateWithheld()) return false;
  purgeLostHtml(null, { source, view: host });
  return configuredHeldStore(source) !== null;
}

/** The answer of every action on a machine where the board is not held (L2). */
export function boardNotHeldAnswer(action: BoardAction): BoardActionAnswer {
  return refused(action, REFUSAL_NEEDS_PRIVATE, BOARD_NEEDS_PRIVATE);
}

/** The board of `level` at local reach (`boardProjection`), capture health only when `withHealth`. */
function projection(
  vault: string | null,
  store: StoreHandle,
  level: Parameters<typeof boardProjection>[2],
  context: BoardReadContext,
  withHealth = false,
): BoardAnswer {
  return boardProjection(vault, store, level, context, { withHealth });
}

/** A plain text of an answer; the board's own layouts come from `render-text.ts`. */
function plainText(answer: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(answer, null, 2);
}

function showAnswer(
  vault: string | null,
  request: BoardActionRequest,
  context: BoardActionContext,
  store: StoreHandle,
): BoardActionAnswer {
  const level = parseBoardLevel(request.board, context.project);
  if ("invalid" in level) {
    return refused(
      request.action,
      REFUSAL_INVALID_PROJECT,
      `brain_board: ${level.invalid} names no board; use common, project:<name>, no-project or topic:<id>`,
    );
  }
  const shown = {
    level,
    slice: request.slice ?? "board",
    fromServerStart:
      request.board === undefined && context.project !== null && context.project.fromServerStart,
  };
  // A view adds groups to the answer, computed from its own read and projection.
  const viewed = request.view === "project" || request.view === "portfolio";
  const own = viewed ? showBoardAnswer(vault, store, shown, context) : null;
  const answer: Record<string, unknown> = {
    ...(own?.answer ??
      context.pages.showWithPage(
        vault,
        store,
        shown,
        context,
        context.source.configPath,
        context.boardHost.view,
      )),
  };
  if (own !== null && request.view === "project") {
    answer["groups"] = projectView(
      own.board,
      (id) => own.local.topics.topics.get(id)?.title ?? null,
    );
  } else if (own !== null) {
    const common =
      own.board.level.kind === "common"
        ? own.board
        : boardProjection(vault, store, { kind: "common" }, context, { read: own.local });
    answer["portfolio"] = portfolioView(common);
  }
  if (own !== null) {
    context.pages.refreshBoardHtml(store, vault, context.now.getTime(), {
      ...configPathOption(context.source.configPath),
      foldTopics: context.source.foldTopics,
      view: context.boardHost.view,
    });
  }
  const rendered = renderBoardText(
    answer,
    request.layout !== undefined ? { layout: request.layout } : {},
  );
  return { action: request.action, changed: [], answer, text: rendered, refusal: null };
}

/** "Show the board" (`show.ts`, design D11): the text always, and the surface its table picks. */
function openAnswer(
  vault: string | null,
  request: BoardActionRequest,
  context: BoardActionContext,
  store: StoreHandle,
): BoardActionAnswer {
  const level = parseBoardLevel(request.board, context.project);
  if ("invalid" in level) {
    return refused(
      request.action,
      REFUSAL_INVALID_PROJECT,
      `brain_board: ${level.invalid} names no board; use common, project:<name>, no-project or topic:<id>`,
    );
  }
  const shown = showBoard(
    vault,
    {
      level,
      slice: request.slice ?? "board",
      fromServerStart:
        request.board === undefined && context.project !== null && context.project.fromServerStart,
      ...(request.layout !== undefined ? { layout: request.layout } : {}),
      ...(request.surface !== undefined ? { surface: request.surface } : {}),
      ...(request.new === true ? { new: true } : {}),
    },
    context,
    store,
    context.boardHost,
  );
  return {
    action: request.action,
    changed: [],
    answer: shown.answer,
    text: shown.text,
    refusal: shown.refusal === undefined ? null : { ...shown.refusal, names: [] },
  };
}

function whyAnswer(
  vault: string | null,
  request: BoardActionRequest,
  context: BoardActionContext,
  store: StoreHandle,
): BoardActionAnswer {
  const local = readLocal(store, context.source.foldTopics);
  const target = resolveTarget(local.fold, request.id, local.incomplete);
  if ("refusal" in target) return refused(request.action, ...target.refusal);
  const identity = target.kind === "card" ? target.card.identity : target.identity;
  const board = projection(vault, store, { kind: "common" }, context);
  const hidden = target.kind === "projected" ? hiddenTarget(board, identity) : null;
  if (hidden !== null) return refused(request.action, ...hidden);
  const answer = explainItem(vault, identity, {
    fold: local.fold,
    items: board.items,
    topics: local.topics,
    windows: projectionWindows(store),
    readable: context.readable,
    now: context.now,
    configPath: context.source.configPath,
  });
  if (!answer.found) {
    return refused(request.action, ...missingTarget(identity, partialOf(board)));
  }
  return {
    action: request.action,
    changed: [],
    answer,
    text: renderWhyText(answer),
    refusal: null,
  };
}

function writeAnswer(
  vault: string | null,
  request: BoardActionRequest,
  context: BoardActionContext,
  store: StoreHandle,
): BoardActionAnswer {
  const action = request.action;
  const agent = text(request.agent) ?? context.agent;
  const before = readLocal(store, context.source.foldTopics);
  const target = resolveTarget(before.fold, request.id, before.incomplete);
  if ("refusal" in target) return refused(action, ...target.refusal);
  const board =
    target.kind === "projected" ? projection(vault, store, { kind: "common" }, context) : null;
  // Before anything is completed or written: a projected item the caller's board does not show.
  const hidden = target.kind === "projected" ? hiddenTarget(board!, target.identity) : null;
  if (hidden !== null) return refused(action, ...hidden);
  const identities: string[] = [target.kind === "card" ? target.card.identity : target.identity];
  const options = {
    channel: context.channel,
    agent,
    source: context.source,
    ...(context.store !== undefined ? { store: context.store } : {}),
  };
  const priorStates = (): Array<string | null> =>
    identities.map((id) => stateOf(before, board, id));
  const done = (
    result: "changed" | "unchanged" | "looks-done",
    priors: Array<string | null>,
    groundsNotRecorded?: string,
  ) => {
    if (result === "unchanged") {
      const answer = { unchanged: true, identities };
      return {
        action,
        changed: [],
        answer,
        text: `unchanged: ${identities.join(", ")}`,
        refusal: null,
      };
    }
    const after = readLocal(store, context.source.foldTopics);
    const afterBoard =
      target.kind === "projected" ? projection(vault, store, { kind: "common" }, context) : null;
    const changed = identities.map((identity, i) => ({
      identity,
      before: priors[i] ?? null,
      after: stateOf(after, afterBoard, identity),
    }));
    const answer = {
      unchanged: false,
      result,
      changed,
      ...(groundsNotRecorded !== undefined ? { groundsNotRecorded } : {}),
    };
    return { action, changed, answer, text: plainText(answer), refusal: null } as BoardActionAnswer;
  };

  // A completion as done goes through its item's own record (design D5).
  const asDone = action === "close" && (request.reason ?? COLUMN_DONE) === COLUMN_DONE;
  if (asDone) {
    const priors = priorStates();
    const evidence = text(request.evidence);
    const relay = text(request.relay);
    const answer = completeItem(vault, identities[0]!, {
      actor: context.authority,
      agent,
      boardHost: context.boardHost,
      source: context.source,
      topics: context.topics,
      ...(evidence !== undefined ? { evidence } : {}),
      ...(relay !== undefined ? { relay } : {}),
      ...(context.store !== undefined ? { store: context.store } : {}),
    });
    if (answer === "already-done") return done("unchanged", priors);
    // Done, its grounds not recorded: the completion stands (review of WP3 and WP5, finding 5).
    if (typeof answer === "object" && "groundsNotRecorded" in answer) {
      return done("changed", priors, answer.groundsNotRecorded);
    }
    if (typeof answer === "object") {
      return refused(action, answer.refused, answer.message ?? `brain_board: ${answer.refused}`);
    }
    return done(answer === "looks-done" ? "looks-done" : "changed", priors);
  }
  if (target.kind === "projected") {
    if (action === "undo") return refused(action, REFUSAL_NO_UNDO, noUndoLine(target.identity));
    return projectedAnswer(vault, request, context, target.identity, board!, done, options);
  }
  const session = text(context.session);
  const writes = cardWrites(request, before, target.card, agent, session);
  if (writes === null) return done("unchanged", priorStates());
  if (!Array.isArray(writes)) {
    if ("refusal" in writes) return refused(action, ...writes.refusal);
    return refused(action, REFUSAL_UNKNOWN_TARGET, "brain_board: into and parent name a card");
  }
  const into = writes[0]!.body["into"];
  if (typeof into === "string") {
    const intoCard = before.fold.cards.get(into);
    if (intoCard !== undefined) identities.push(intoCard.identity);
  }
  const priors = priorStates();
  const written = writeBoardRecords(vault, writes, options);
  if ("refused" in written) return refused(action, written.refused, written.message, written.names);
  return done("changed", priors);
}

/** A placement of a projected item: a move, a claim or a release (design D2, the projected rows). */
function projectedAnswer(
  vault: string | null,
  request: BoardActionRequest,
  context: BoardActionContext,
  identity: string,
  board: BoardAnswer,
  done: (result: "changed" | "unchanged", priors: Array<string | null>) => BoardActionAnswer,
  options: Parameters<typeof writeBoardRecords>[2],
): BoardActionAnswer {
  const item = board.items.find((i) => i.identity === identity);
  if (item === undefined)
    return refused(request.action, ...missingTarget(identity, partialOf(board)));
  const agent = options.agent ?? context.agent;
  const holds = item.claims.some((claim) => claim.agent === agent);
  let column: BoardColumn = item.column;
  let claim: boolean | undefined;
  if (request.action === "move") column = request.column ?? COLUMN_TODO;
  else if (request.action === "claim") claim = true;
  else if (request.action === "release") claim = false;
  else {
    return refused(
      request.action,
      REFUSAL_UNKNOWN_TARGET,
      `brain_board: ${request.action} applies to a card; ${identity} is a projected item`,
    );
  }
  if (column === item.column && (claim === undefined || claim === holds)) {
    return done("unchanged", [item.column]);
  }
  const waitingFor = text(request.waitingFor);
  const written = writeBoardRecords(
    vault,
    [
      {
        kind: "board-placement",
        body: {
          identity,
          column,
          ...(column === COLUMN_WAITING && waitingFor !== undefined
            ? { waiting_for: waitingFor }
            : {}),
          ...(column === COLUMN_WAITING && request.waitingOn !== undefined
            ? { waiting_on: request.waitingOn }
            : {}),
          ...(claim !== undefined ? { claim } : {}),
          seen: {},
        },
      },
    ],
    options,
  );
  if ("refused" in written)
    return refused(request.action, written.refused, written.message, written.names);
  return done("changed", [item.column]);
}

function exportAnswer(
  vault: string | null,
  request: BoardActionRequest,
  context: BoardActionContext,
  store: StoreHandle,
): BoardActionAnswer {
  const shown = showAnswer(vault, { ...request, action: "show" }, context, store);
  if (shown.answer === null) return { ...shown, action: request.action };
  const exported = exportSlice(shown.answer, request.format ?? "text");
  const answer = { ...exported, computedAt: shown.answer["computedAt"] ?? null };
  const body =
    exported.format === "text"
      ? exported.content
      : fenceUntrustedContent(exported.content, BOARD_FENCE_ORIGIN);
  return {
    action: request.action,
    changed: [],
    answer,
    text: `${exported.note}\n${body}`,
    refusal: null,
  };
}

function checkAnswer(
  vault: string | null,
  request: BoardActionRequest,
  context: BoardActionContext,
  store: StoreHandle,
): BoardActionAnswer {
  const session = text(request.session);
  if (session === undefined) {
    return refused(request.action, REFUSAL_UNKNOWN_TARGET, "brain_board: check names the session");
  }
  const answer = checkTask(vault, {
    session,
    agent: text(request.agent) ?? context.agent,
    store,
    source: context.source,
  });
  if ("refused" in answer) {
    return refused(
      request.action,
      answer.refused,
      answer.refused === REFUSAL_NEEDS_PRIVATE ? BOARD_NEEDS_PRIVATE : LOCAL_ONLY_LINE,
    );
  }
  const body = answer as unknown as Readonly<Record<string, unknown>>;
  return {
    action: request.action,
    changed: [],
    answer: body,
    text: renderWhyText(body),
    refusal: null,
  };
}

/** What the actions ask of the host, checked whole whichever action is asked for. */
const ACTION_HOST = Object.freeze([
  "environment",
  "homeFolder",
  "machineConfig",
  "agentName",
  "repositoryLayout",
  "sessions.detectAdapterFromHead",
  "view.configuredViewTargetDir",
  "view.resolveViewTargetDir",
] as const);

/**
 * Serve one board action (see the module docblock). `vault` may be `null`:
 * the board lives in the store.
 */
export function runBoardAction(
  vault: string | null,
  request: BoardActionRequest,
  context: BoardActionContext,
): BoardActionAnswer {
  requireBoardHost(context.boardHost, "runBoardAction", ACTION_HOST);
  requireBoardStoreSource(context.source, "runBoardAction", ["look", "openWriter", "root"]);
  requirePolicyOperations(context.topics, BOARD_TOPIC_COMPLETION, "runBoardAction");
  if (privateWithheld()) return refused(request.action, REFUSAL_LOCAL_ONLY, LOCAL_ONLY_LINE);
  purgeLostHtml(vault, { ...context, view: context.boardHost.view });
  const store = boardStore(context);
  if (store === null) return boardNotHeldAnswer(request.action);
  switch (request.action) {
    case "show":
      return showAnswer(vault, request, context, store);
    case "open":
      return openAnswer(vault, request, context, store);
    case "why":
      return whyAnswer(vault, request, context, store);
    case "check":
      return checkAnswer(vault, request, context, store);
    case "export":
      return exportAnswer(vault, request, context, store);
    default: {
      const answer =
        request.action === "capture"
          ? { action: request.action, ...captureFor(vault, request, context, store) }
          : writeAnswer(vault, request, context, store);
      // A board write through this machine rewrites the page while it exists (D20.7).
      if (answer.refusal === null) {
        context.pages.refreshBoardHtml(store, vault, context.now.getTime(), {
          ...configPathOption(context.source.configPath),
          foldTopics: context.source.foldTopics,
          view: context.boardHost.view,
        });
      }
      return answer;
    }
  }
}

function captureFor(
  vault: string | null,
  request: BoardActionRequest,
  context: BoardActionContext,
  store: StoreHandle,
): Omit<BoardActionAnswer, "action"> {
  const { project: _p, captureProject: _c, authority: _a, ...rest } = context;
  return captureAction(vault, request, { ...rest, directory: context.directory ?? null, store });
}

/**
 * The page removed when the private partition is lost, before anything of
 * the action opens the store (design D20.7): no store can be opened then.
 */
function purgeLostHtml(
  vault: string | null,
  context: {
    readonly store?: StoreHandle;
    readonly source: BoardStoreSource;
    readonly view?: ViewTargetHost;
  },
): void {
  const view = requireViewTargetHost(context.view, "purgeLostHtml", ["configuredViewTargetDir"]);
  if (privateWithheld()) return;
  try {
    const root = context.store?.root ?? context.source.root(vault);
    purgeLostBoardHtml(root, vault, view, context.source.configPath);
  } catch {
    // No store root here: there is no page to remove either.
  }
}
