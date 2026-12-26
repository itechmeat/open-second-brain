/**
 * The board's step in the dream pass and its quiet questions (change
 * task-board, WP12; design D8 "the deterministic parts", "Quiet cards",
 * "Fail open", D6.7 item 7, D7.4, D10.1, D10.2, L1 to L4, L7).
 *
 * {@link runBoardDreamStep} runs between the topic pass and the view pass
 * ({@link withBoardPass}, one call in `dreamPass`), on a live pass only,
 * on this device's board only, where the store is in use and this
 * machine holds the private partition; elsewhere it does nothing and the
 * summary has no `board` part (L2). Its parts, each in its own guard:
 *
 *  1. **expiry**: `expireInbox` (D7.4).
 *  2. **quiet**: an accepted card (To do, Doing, Waiting) or one deferred
 *     by condition, with no record for more than `board.quiet_days`, gets
 *     one `quiet` proposal, unless one is open on it. Every applied record
 *     is the card's last record, the proposal and an `ack` included, so a
 *     card is not asked again the next day, and after `ack` only once
 *     another full period has passed. Any later record of the card that is
 *     not itself a proposal answers the question: the fold drops it, and a
 *     new quiet period starts at that record.
 *  3. **triggers**: `raiseDueTriggers` (D10.3), on an owned brain (the pass
 *     runs on the owner's device), and on an unbound one only on the view
 *     writer's device (L7.2). When trigger pages cannot be read it raises
 *     nothing, and the step warns {@link BOARD_TRIGGERS_WITHHELD} with
 *     their number. Its only caller is this step, which runs
 *     inside the live pass under the device-local pass lock
 *     (`withDreamPassLock`), so two runs on one device never overlap.
 *  4. **relayed-quotes**: each relayed quote (`checked: false`) of an open
 *     card whose session's logs the pass was handed (`BoardDreamReads`,
 *     read before the pass by `readBoardDreamLogs`: every log of this
 *     machine that names the session) is looked for in every turn of every
 *     one of them through the intake's own check (`checkTurnsQuote`: the least
 *     size, one contiguous span, the role, an inserted, delegated or tool
 *     turn, a board identity). A found quote writes nothing and stays the
 *     relayed entry it is: it cannot promote a card. A card with a quote
 *     found in no turn of them, every one read whole, gets one
 *     `quote-missing` proposal, unless one was
 *     recorded on it after its last relayed quote (open or acknowledged);
 *     nothing moves.
 *  5. **session-logs**: the counts of this machine's logs admitted to this
 *     store and withheld, from the same reads; no path. A scan ledger that
 *     is present and cannot be read is the warning
 *     {@link BOARD_SCAN_LEDGER_UNREADABLE}.
 *  6. **questions**: on the dream owner's device, the `board-same` and
 *     `board-route` items of this device's board (`offerBoardQuestions`,
 *     WP14 14.1e). `board.capture` does not stop them: they ask about cards
 *     that exist.
 *
 * While this device's `board` shards are not read whole, no `quiet` or
 * `quote-missing` proposal is added (D7.4; expiry defers on its own). The
 * proposals are written on the `queue` channel (model authority): the
 * permission table lets a model, never a rule, propose (D2).
 *
 * **Fail open.** A part that throws is a warning `board-step-failed` whose
 * message names the part only, never the error's own message (a damaged
 * clock is said, with the command that ends it); the parts after it still
 * run, and the step never throws into the pass.
 *
 * {@link quietCardQuestions} is the one source of the pending quiet
 * questions: none below local reach, before anything is read; the longest
 * quiet first (lead ruling on the report of WP12, item 3a). A section of
 * the full digest or the morning brief lists at most
 * {@link QUIET_QUESTIONS_LISTED} of them, then one line with the number
 * left and the command that shows them all, the stuck slice
 * ({@link QUIET_QUESTIONS_MORE_COMMAND}).
 */

import type {
  BoardDreamReads,
  DreamBoardOutcome,
  DreamOptions,
  DreamPassStep,
  DreamPlace,
  DreamRunSummary,
} from "../dream/index.ts";
import { fenceUntrustedContent } from "../text/index.ts";
import { TRANSPORT_REACH, type TransportReach } from "../paths/index.ts";
import {
  MissingOperationError,
  requireBoardHost,
  requirePolicyOperations,
  type BoardHost,
} from "../paths/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { DAY_MS } from "../store/constants.ts";
import { assertStoreNativeWrite } from "../store/content-write-gates.ts";
import { StoreClockDamagedError } from "../store-engine/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import type { TopicsGroupsOf } from "../topics/index.ts";
export type { BoardDreamReads, BoardSessionLogs, BoardSessionRead } from "../dream/index.ts";
import { readLocal, type LocalRead } from "./action-writes.ts";
import {
  CARD_PROPOSAL_KIND,
  COLUMN_DOING,
  COLUMN_DONE,
  COLUMN_TODO,
  COLUMN_WAITING,
  PROPOSAL_QUIET,
  STATE_DEFERRED,
} from "./constants.ts";
import { offerSessionLogs, OFFER_DREAM } from "./board-candidates-operation.ts";
import {
  BOARD_TOPIC_READS,
  requireBoardDream,
  type BoardDreamFunctions,
  type BoardTopicReads,
} from "./board-item-spec.ts";
import { offerBoardQuestions } from "./board-questions-operations.ts";
import { expireInbox } from "./expire.ts";
import { quietQuestionOpen } from "./fold.ts";
import type { BoardCard, BoardFold } from "./fold-types.ts";
import { checkTurnsQuote } from "./intake.ts";
import {
  boardCaptureOn,
  boardHeld,
  boardShardsUnread,
  boardStoreOf,
  boardTopicFoldOf,
  configuredBoardStore,
  requireBoardStoreChoice,
  requireBoardStoreSource,
  type BoardStoreChoice,
  type BoardStoreSource,
} from "./read.ts";
import { readScanLedger } from "./scan-ledger.ts";
import { boardTitleLine, type SessionBoard } from "./session-block.ts";
import { boardQuietDays, raiseDueTriggers } from "./triggers.ts";
import { writeBoardRecords, type BoardWrite } from "./write.ts";

/** The parts of the step, in order (design D8). */
export const BOARD_STEP_PARTS = Object.freeze([
  "expiry",
  "quiet",
  "triggers",
  "relayed-quotes",
  "session-logs",
  "questions",
] as const);
export type BoardStepPart = (typeof BOARD_STEP_PARTS)[number];

/** The code of a board warning in the dream summary. */
export const BOARD_STEP_FAILED = "board-step-failed";
/**
 * The code of the warning that due-soon triggers were not raised because
 * trigger pages could not be read; its message holds their number only
 * (review of WP12, ruling 3).
 */
export const BOARD_TRIGGERS_WITHHELD = "board-triggers-withheld";
/**
 * The code of the warning that the board's scan ledger is present and
 * cannot be read; its message is the ledger's own fixed words (review of
 * WP12, ruling 8).
 */
export const BOARD_SCAN_LEDGER_UNREADABLE = "board-scan-ledger-unreadable";

/** The most quiet questions a section of the full digest or the morning brief lists. */
export const QUIET_QUESTIONS_LISTED = 10;
/**
 * The command that shows every quiet card: the stuck slice of the common
 * board lists each card whose question is pending, whatever its project.
 * The level is named, since run in a project's folder the board's level
 * is that project's, which leaves out the cards of another project and of
 * none (review of WP13, finding 1).
 */
export const QUIET_QUESTIONS_MORE_COMMAND = "o2b brain board show --slice stuck --board common";
const QUOTE_MISSING = "quote-missing";

/** Whether `card` is open: in a column other than Done, or deferred. */
export const openCard = (card: BoardCard): boolean =>
  card.state === STATE_DEFERRED || (card.column !== null && card.column !== COLUMN_DONE);

export interface BoardDreamContext {
  /** The machine the pass runs on. */
  readonly place: DreamPlace;
  readonly vault: string | null;
  readonly store: StoreHandle;
  readonly nowMs: number;
  /** An owned brain (the pass runs on the dream owner's device), else unbound. */
  readonly owned: boolean;
  /** The session logs read before the pass; absent when none were read. */
  readonly reads?: BoardDreamReads;
  /** The host the entry of the pass supplies. */
  readonly boardHost: BoardHost;
  /** The functions of the pass, from its entry. */
  readonly dream: Pick<BoardDreamFunctions, (typeof OFFER_DREAM)[number]>;
  /** What the step reads of the topics, from the entry of the pass. */
  readonly topics: BoardDreamTopics;
}

/** What a pass reads of the topics: their fold, their read and the role of the view writer. */
export type BoardDreamTopics = BoardTopicReads &
  Pick<TopicsGroupsOf<"viewWriter">, "readViewWriter">;

const DREAM_TOPICS = Object.freeze([
  ...BOARD_TOPIC_READS,
  "readViewWriter",
] as const satisfies ReadonlyArray<keyof BoardDreamTopics>);

/**
 * What the entry of a pass hands the board: the host, the store of its one
 * configuration, and the functions of the pass, loaded before it starts.
 */
export interface BoardDreamInputs {
  readonly boardHost: BoardHost;
  readonly source: BoardStoreSource;
  readonly dream: BoardDreamFunctions;
  readonly topics: BoardDreamTopics;
}

export interface BoardDreamStepResult {
  readonly warnings: ReadonlyArray<{ readonly code: string; readonly message: string }>;
  /** Admitted logs of this machine the production part would offer (WP14 produces). */
  readonly offeredLogs: number;
  /** Logs of this machine not admitted to this store. */
  readonly withheldLogs: number;
  /** `board.capture` is off: the production part offered nothing (design D6.8). */
  readonly captureOff?: true;
}

/**
 * A quiet card's pending question, with its commands: keep, defer and
 * close for a card in a column; keep and bring back (`reopen`) for a card
 * deferred until a condition, which can be neither deferred again nor
 * closed before it is back.
 */
export interface QuietQuestion {
  readonly identity: string;
  /** The board's title line ({@link boardTitleLine}) without backticks: data, never a command. */
  readonly title: string;
  readonly keep: string;
  readonly defer?: string;
  readonly close?: string;
  readonly reopen?: string;
}

const failed = (part: BoardStepPart, err: unknown) => ({
  code: BOARD_STEP_FAILED,
  // The error itself may quote a transcript, so only a cause of fixed words is told.
  message:
    err instanceof StoreClockDamagedError
      ? `the board's ${part} step wrote nothing: the saved clock of this device is damaged; ` +
        "run `o2b store clock restore`"
      : `the board's ${part} step failed; the other board steps ran`,
});

/** Whether `card` is accepted or deferred by condition: the cards a quiet question may ask about. */
const quietable = (card: BoardCard): boolean =>
  card.state === COLUMN_TODO ||
  card.state === COLUMN_DOING ||
  card.state === COLUMN_WAITING ||
  (card.state === STATE_DEFERRED && card.deferCondition !== null);

const openProposal = (card: BoardCard, kind: string): boolean =>
  card.proposals.some((proposal) => proposal.proposal === kind);

/** The `quiet` proposals due at `nowMs` (see the module docblock, part 2). */
function quietWrites(local: LocalRead, store: StoreHandle, nowMs: number): BoardWrite[] {
  const threshold = boardQuietDays(store) * DAY_MS;
  const writes: BoardWrite[] = [];
  for (const card of local.fold.cards.values()) {
    if (!quietable(card) || nowMs - card.updatedMs <= threshold) continue;
    if (quietQuestionOpen(card)) continue;
    writes.push({
      kind: CARD_PROPOSAL_KIND,
      body: { card: card.id, proposal: PROPOSAL_QUIET, seen: {} },
    });
  }
  return writes;
}

/** Whether a `quote-missing` proposal was recorded on `card` after the last record that gave it a relayed quote. */
function flaggedSince(local: LocalRead, card: BoardCard, relayedRecords: Set<string>): boolean {
  const history = local.fold.history.get(card.id) ?? [];
  let last = -1;
  history.forEach((entry, i) => {
    if (relayedRecords.has(entry.record)) last = i;
  });
  return history.some(
    (entry, i) =>
      i > last &&
      entry.kind === CARD_PROPOSAL_KIND &&
      entry.outcome === "applied" &&
      local.records.get(entry.record)?.body["proposal"] === QUOTE_MISSING,
  );
}

/** The `quote-missing` proposals of the relayed quotes found in no turn (part 4). */
function relayedWrites(local: LocalRead, reads: BoardDreamReads): BoardWrite[] {
  const writes: BoardWrite[] = [];
  for (const card of local.fold.cards.values()) {
    if (!openCard(card) || openProposal(card, QUOTE_MISSING)) continue;
    const relayed = card.evidence.filter(
      ({ entry }) => !entry.checked && entry.session !== null && reads.sessions.has(entry.session),
    );
    // Missing: found in no turn of any log naming the session, every one of them read whole.
    const missing = relayed.some(({ entry }) => {
      const read = reads.sessions.get(entry.session!)!;
      if (!read.whole) return false;
      return !read.logs.some((log) => {
        // No path: the check needs the turns only, and the root plays no part in it.
        const source = {
          kind: "session" as const,
          session: entry.session!,
          turns: log.turns,
          lineageRoot: null,
        };
        return log.turns.some(
          (turn) =>
            "quote" in
            checkTurnsQuote(
              { quote: entry.quote, turn: turn.index, role: entry.role },
              source,
              "queue",
            ),
        );
      });
    });
    if (!missing || flaggedSince(local, card, new Set(relayed.map((item) => item.record)))) {
      continue;
    }
    writes.push({
      kind: CARD_PROPOSAL_KIND,
      body: { card: card.id, proposal: QUOTE_MISSING, seen: {} },
    });
  }
  return writes;
}

/** Whether this device is the view writer (an unbound brain raises triggers only there). */
function viewWriterHere(
  store: StoreHandle,
  readViewWriter: BoardDreamTopics["readViewWriter"],
): boolean {
  return readViewWriter(store).writer === store.device;
}

/** What the step asks of the host. */
const STEP_HOST = Object.freeze(["agentName"] as const);

/** What the step asks of its caller, checked by name before anything is read. */
function requireStepInputs(inputs: BoardDreamInputs, operation: string): BoardDreamInputs {
  requireBoardHost(inputs.boardHost, operation, STEP_HOST);
  requireBoardStoreSource(inputs.source, operation, ["look"]);
  requireBoardDream(inputs.dream, operation, [...OFFER_DREAM, "withDreamPassLock"]);
  requirePolicyOperations(inputs.topics, DREAM_TOPICS, operation);
  return inputs;
}

/** Run the board's step in the dream pass (see the module docblock). */
export function runBoardDreamStep(context: BoardDreamContext): BoardDreamStepResult {
  const boardHost = requireBoardHost(context.boardHost, "runBoardDreamStep", STEP_HOST);
  const dream = requireBoardDream(context.dream, "runBoardDreamStep", OFFER_DREAM);
  const { vault, store, nowMs, topics } = context;
  requirePolicyOperations(topics, DREAM_TOPICS, "runBoardDreamStep");
  const { foldTopics } = topics;
  const target = { store, configPath: context.place.configPath, foldTopics };
  const warnings: Array<{ code: string; message: string }> = [];
  const guard = (part: BoardStepPart, run: () => void): void => {
    try {
      run();
    } catch (err) {
      // An operation the caller left out is a defect of the composition, never a failed part.
      if (err instanceof MissingOperationError) throw err;
      warnings.push(failed(part, err));
    }
  };
  const reads = context.reads?.storeId === store.storeId ? context.reads : undefined;
  const propose = (writes: BoardWrite[]): void => {
    if (writes.length === 0) return;
    const written = writeBoardRecords(vault, writes, { channel: "queue", ...target, boardHost });
    if ("refused" in written) throw new Error("refused");
  };
  guard("expiry", () => {
    const answer = expireInbox(vault, nowMs, { ...target, boardHost });
    if (answer.refused !== null) throw new Error("refused");
  });
  guard("quiet", () => {
    const local = readLocal(store, foldTopics);
    if (local.incomplete.length === 0) propose(quietWrites(local, store, nowMs));
  });
  guard("triggers", () => {
    if (vault === null || !(context.owned || viewWriterHere(store, topics.readViewWriter))) return;
    const answer = raiseDueTriggers(vault, nowMs, target);
    if ("refused" in answer) throw new Error("refused");
    if ("withheld" in answer) {
      warnings.push({
        code: BOARD_TRIGGERS_WITHHELD,
        message: `due-soon triggers not raised: ${answer.unreadablePages} trigger page(s) could not be read`,
      });
    }
  });
  guard("relayed-quotes", () => {
    if (reads === undefined) return;
    const local = readLocal(store, foldTopics);
    if (local.incomplete.length === 0) propose(relayedWrites(local, reads));
  });
  let offeredLogs = 0;
  let withheldLogs = 0;
  // `board.capture: off` stops the dream's own capture too: no log is offered (design D6.8).
  let captureOff = false;
  guard("session-logs", () => {
    captureOff = !boardCaptureOn(store);
    offeredLogs = captureOff ? 0 : (reads?.admitted ?? 0);
    withheldLogs = captureOff ? 0 : (reads?.withheld ?? 0);
    const ledger = readScanLedger(store.storeId);
    if (ledger.warning !== undefined) {
      warnings.push({ code: BOARD_SCAN_LEDGER_UNREADABLE, message: ledger.warning });
    }
    // The production (WP14): on the dream owner's device only, the ledger reconciled first.
    if (captureOff || reads === undefined || !context.owned) return;
    warnings.push(
      ...offerSessionLogs({
        vault,
        place: context.place,
        store,
        dream,
        topics,
        logs: reads.logs ?? [],
        ...(reads.pointed !== undefined ? { pointed: reads.pointed } : {}),
        ...(reads.scanAfter !== undefined ? { scanAfter: reads.scanAfter } : {}),
      }).warnings,
    );
  });
  // The closed questions about the cards that exist (WP14 14.1e): on the dream owner's device only.
  guard("questions", () => {
    if (context.owned) offerBoardQuestions({ vault, place: context.place, store, dream, topics });
  });
  return { warnings, offeredLogs, withheldLogs, ...(captureOff ? { captureOff: true } : {}) };
}

/** The board line of a pass while `board.capture` is off (fixed words, design D6.8). */
export const BOARD_CAPTURE_OFF_LINE =
  "board: capture is off (board.capture: off), so no session log of this machine was " +
  "offered for this machine's board";

/** The summary's `board` part of `result`: counts and fixed words only. */
function boardOutcome(
  result: BoardDreamStepResult,
  reads: BoardDreamReads | undefined,
): DreamBoardOutcome {
  const logsRead = reads !== undefined && reads.scan !== "none";
  if (result.captureOff === true) {
    return {
      summary: BOARD_CAPTURE_OFF_LINE,
      offeredLogs: 0,
      withheldLogs: 0,
      logsRead,
      warnings: result.warnings,
    };
  }
  const logs = logsRead
    ? `${result.offeredLogs} session log(s) of this machine admitted for this machine's board, ` +
      `${result.withheldLogs} withheld (other workspaces)` +
      (reads.scan === "part"
        ? ", from the part of the logs read in this pass's time; the next pass goes on from there"
        : "")
    : "session logs of this machine not read in this pass";
  return {
    summary:
      `board: ${logs}; sessions of other machines reach their own boards ` +
      "through live capture there only",
    offeredLogs: result.offeredLogs,
    withheldLogs: result.withheldLogs,
    logsRead,
    warnings: result.warnings,
  };
}

/**
 * The board's step in the pass (design D8): on a live pass where the
 * private partition is held, after the topic pass and before the view
 * pass; otherwise the summary unchanged. `store` is the store the dream
 * owner gate handed the pass, which already holds this device's pass lock.
 * Where the gate handed none on a live pass (a vault that keeps its legacy
 * tree: the gate answers `unbound` without looking at the store), the
 * board's own store is used as an unbound brain's, under the device-local
 * pass lock this step takes for itself, so two board steps on one device
 * never overlap. It adds no checkpoint of the pass's deadline (it is
 * bounded: well under a second on 1000 cards and twenty logs of a
 * megabyte). Throws only the refusal of a frozen vault or of one a migration
 * holds, before it writes anything.
 */
export function withBoardPass(
  summary: DreamRunSummary,
  opts: DreamOptions,
  vault: string | null,
  store: StoreHandle | null,
  owned: boolean,
  inputs: BoardDreamInputs,
): DreamRunSummary {
  const { boardHost, source, dream, topics } = requireStepInputs(inputs, "withBoardPass");
  if (opts.dryRun === true) return summary;
  // A freeze or a migration that began since the pass did stops it here, by
  // name: the catch below is for a store or a lock, never for a refusal.
  assertStoreNativeWrite({ vault, configPath: opts.place.configPath });
  try {
    if (privateWithheld()) return summary;
    const board = store ?? configuredBoardStore(source);
    if (board === null || !boardHeld(board)) return summary;
    const run = (): DreamRunSummary => {
      const reads = opts.boardReads;
      const result = runBoardDreamStep({
        vault,
        place: opts.place,
        store: board,
        nowMs: (opts.now ?? new Date()).getTime(),
        owned: store !== null && owned,
        boardHost,
        dream,
        topics,
        ...(reads !== undefined ? { reads } : {}),
      });
      return {
        ...summary,
        board: boardOutcome(result, reads?.storeId === board.storeId ? reads : undefined),
      };
    };
    return store !== null ? run() : dream.withDreamPassLock(board, run);
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    // A store that cannot be opened, or the pass lock held past its wait:
    // no board part this pass.
    return summary;
  }
}

/** The commands of a quiet question on `card` at `now`: a deferred card is kept or brought back. */
function questionOf(card: BoardCard, quietDays: number, now: Date): QuietQuestion {
  const until = new Date(now.getTime() + quietDays * DAY_MS).toISOString().slice(0, 10);
  const asked = {
    identity: card.identity,
    title: boardTitleLine(card.title).replaceAll("`", ""),
    keep: `o2b brain board ack ${card.identity}`,
  };
  if (card.state === STATE_DEFERRED) {
    return { ...asked, reopen: `o2b brain board reopen ${card.identity}` };
  }
  return {
    ...asked,
    defer: `o2b brain board defer ${card.identity} --until ${until}`,
    close: `o2b brain board close ${card.identity} --reason cancelled`,
  };
}

/**
 * When `card` went quiet: the time of its last applied record other than
 * its open `quiet` proposals (the proposal restarts the clock of the next
 * question, not how long the card has been quiet).
 */
function quietSinceMs(fold: BoardFold, card: BoardCard): number {
  const open = new Set(
    card.proposals.filter((proposal) => proposal.proposal === PROPOSAL_QUIET).map((p) => p.record),
  );
  let since = card.createdMs;
  for (const entry of fold.history.get(card.id) ?? []) {
    if (entry.outcome === "applied" && !open.has(entry.record) && entry.atMs > since) {
      since = entry.atMs;
    }
  }
  return since;
}

/**
 * The pending quiet questions visible at `options.reach`: none below local
 * reach or inside a caller's scope below it, before anything is read; none
 * on a machine with no store or without the private partition, or while
 * this device's board is not read whole. Otherwise one per card with an
 * open `quiet` proposal, the longest quiet first (identity order between
 * cards quiet since the same moment). `options.board` is a read of this
 * device's board a caller already made (the session start hook reads it
 * once for its block and its notice); without it the board is read here.
 */
export function quietCardQuestions(
  vault: string | null,
  options: {
    readonly reach?: TransportReach;
    readonly now: Date;
    readonly board?: SessionBoard;
  } & BoardStoreChoice,
): QuietQuestion[] {
  void vault;
  requireBoardStoreChoice(options, "quietCardQuestions");
  if (options.reach !== TRANSPORT_REACH.local || privateWithheld()) return [];
  const store = options.board?.store ?? boardStoreOf(options);
  if (store === null || !boardHeld(store)) return [];
  const { fold, incomplete } =
    options.board === undefined
      ? readLocal(store, boardTopicFoldOf(options))
      : {
          fold: options.board.read.fold,
          incomplete: boardShardsUnread(options.board.read.unreadable),
        };
  if (incomplete.length > 0) return [];
  const quietDays = boardQuietDays(store);
  return [...fold.cards.values()]
    .filter((card) => quietable(card) && quietQuestionOpen(card))
    .map((card) => ({ card, since: quietSinceMs(fold, card) }))
    .toSorted(
      (a, b) =>
        a.since - b.since ||
        (a.card.identity < b.card.identity ? -1 : a.card.identity > b.card.identity ? 1 : 0),
    )
    .map(({ card }) => questionOf(card, quietDays, options.now));
}

/** The heading of the quiet questions' Markdown section. */
export const QUIET_QUESTIONS_HEADING = "## Board: quiet cards";

/**
 * The fence origin of the quiet questions' titles in a render that
 * reaches an agent (review of WP12, ruling 4).
 */
export const BOARD_QUIET_ORIGIN = "board-quiet";

/**
 * Who reads a render of the quiet questions: an agent (the session-start
 * notice, an MCP tool's answer, `o2b://digest/latest`), or a person (the
 * CLI's text).
 */
export type QuietReader = "agent" | "person";

/**
 * The titles of `questions`, each after its card's identity, inside one
 * untrusted-content fence: a title is data, so in a render that reaches an
 * agent no command line holds one (review of WP12, ruling 4).
 */
export function quietTitlesFence(questions: ReadonlyArray<QuietQuestion>): string {
  return fenceUntrustedContent(
    questions.map((q) => `${q.identity}: ${q.title}`).join("\n"),
    BOARD_QUIET_ORIGIN,
  );
}

/**
 * The quiet questions as a Markdown section (the full digest and the
 * morning brief): the first {@link QUIET_QUESTIONS_LISTED}, then one line
 * with the number left and the command that shows them; "" when there is
 * none. For an agent (the default) their titles stand in one fence
 * ({@link quietTitlesFence}) and each card's line holds its identity and
 * its commands only (keep, defer and close; keep and bring back for a card
 * deferred until a condition); for a person each line quotes
 * the title before the identity, as the digest quotes a vault-derived
 * title (review of WP12, ruling 4).
 */
export function renderQuietQuestions(
  questions: ReadonlyArray<QuietQuestion>,
  reader: QuietReader = "agent",
): string {
  if (questions.length === 0) return "";
  const listed = questions.slice(0, QUIET_QUESTIONS_LISTED);
  const left = questions.length - listed.length;
  const commands = (q: QuietQuestion): string =>
    q.reopen !== undefined
      ? `keep \`${q.keep}\`, bring back \`${q.reopen}\``
      : `keep \`${q.keep}\`, defer \`${q.defer}\`, close \`${q.close}\``;
  const lines =
    reader === "person"
      ? listed.map((q) => `- "${q.title}" (${q.identity}): ${commands(q)}`)
      : [quietTitlesFence(listed), "", ...listed.map((q) => `- ${q.identity}: ${commands(q)}`)];
  return [
    QUIET_QUESTIONS_HEADING,
    "",
    ...lines,
    ...(left > 0 ? [`- ${left} more: \`${QUIET_QUESTIONS_MORE_COMMAND}\``] : []),
    "",
  ].join("\n");
}

/**
 * The board step of the pass list. What it asks of its caller is checked
 * here, before a pass starts, so a missing operation never reads as a pass
 * with no board.
 */
export function boardDreamPassStep(inputs: BoardDreamInputs): DreamPassStep {
  requireStepInputs(inputs, "boardDreamPassStep");
  return {
    name: "board",
    run: ({ summary, opts, vault, store, owned }) =>
      withBoardPass(summary, opts, vault, store, owned, inputs),
  };
}
