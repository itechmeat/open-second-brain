/**
 * Capture of the explicit sources (change task-board, WP9; design D6,
 * D6.4, D6.6, D6.7, D6.8, D7.1, D7.2, D26 `captureItems`, D29 I3).
 *
 * In this order, before anything is read (the refusals of the whole call;
 * nothing is written on any of them):
 *
 *  1. **Local reach** (L3): inside a caller's scope below local reach,
 *     `local-only`.
 *  2. **The private partition** (L2): on a store without it, or with no
 *     store, `needs-private` with the line `BOARD_NEEDS_PRIVATE`; a store
 *     that exists and cannot be inspected throws its own error.
 *  3. **The request**: an item field the capture does not know (`privacy`
 *     among them: every card is private, L1) is refused naming it, and an
 *     explicit project that keys to nothing is `invalid-project`.
 *  4. **The switch** (D6.8): `board.capture: off` answers `capture-off`;
 *     then a directory given without the home folder the resolver needs is
 *     `malformed` (lead ruling 5 on the review of WP9).
 *  5. **A generated source**: a transcript in this device's board folder
 *     or a page of the board family (`generatedSourceReason`).
 *  6. **The projected items** are read (`buildBoard`), before any write: a
 *     board that is refused is the whole call's refusal; one not read whole
 *     makes the answer `partial`, naming the sources, and the items go on
 *     (lead ruling 3 on the review of WP9).
 *
 * Then each item on its own, with one result per item; nothing is thrown
 * out of the item loop: an item's own failure (a resolver error,
 * `project-unresolved`; anything else, `item-failed`) is its refusal, and
 * the other items stand (lead ruling 5 on the review of WP9). A step the
 * writer refuses whose retry key the fold holds after it (another
 * execution of the same request) answers what the fold holds (ruling 8).
 *
 *  - **Bounds and quote.** The item's planned card is checked by the
 *    board's own validator (`validateBoardRecord`, the bounds of
 *    `records.ts`: a title one line of at most 200 characters, a
 *    `waiting_for` one line of at most 500, a quote at most 4000, and a
 *    request's quote, its `relay`, one line of at most 500), refused with
 *    the field named; nothing is cut. Its quote passes the intake's own
 *    check (`checkCaptureQuote`). With the session's turns read (the
 *    caller reads them before the call), the quote is located in the turns
 *    of the role its kind claims (a request the user's, a promise the
 *    agent's, any other the agent's or the user's), latest first, and
 *    checked there; a quote found in no turn it may claim is refused, never
 *    recorded as relayed. Without the turns (a live capture: the server
 *    cannot read the running session) the quote is relayed by the agent
 *    or the person, `checked: false`.
 *  - **Retry identity** (D6.4.1). The retry key hashes the session id, the
 *    kind, the normalised title, the debtor and the request's own
 *    `project` field as given (absent, empty or the name), never a
 *    resolved value; a key the fold holds answers from the fold
 *    (`capture-match.ts`), and only a capture whose key no record holds
 *    resolves its project, right before it writes.
 *  - **Projected items, equivalence, Inbox acceptance** (`capture-match.ts`).
 *  - **Project** (D6.6): an explicit name keyed (`project_via: explicit`),
 *    `""` none, else `resolveBoardProject` of the caller's verified
 *    directory, else none.
 *  - **Kinds** (D6): `next-step`, `promise` and `request` (with the quote
 *    as its `relay`) in To do, `waiting` in Waiting, `discovered` (with
 *    `discovered_from`) and `finding` in Inbox, where the intake's echo
 *    rule refuses a repeat of a closed card (`echo-of-closed`); a human's
 *    `add` is a `manual` card in To do. A promise is owed by the agent,
 *    every other kind by the user.
 *
 * Every record goes through `writeBoardRecords`, one call per step, on the
 * caller's channel; every record carries `retry` with its step.
 */

import { createHash } from "node:crypto";

import { type BoardHost, MissingOperationError, requireBoardHost } from "../paths/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { assertStoreNativeWrite } from "../store/content-write-gates.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { readLocal, resolveTarget, seenFor, type LocalRead } from "./action-writes.ts";
import {
  captureTitleKey,
  equivalentCard,
  heldCapture,
  heldSteps,
  identityOf,
  liveRetryKey,
  projectedMatch,
  type HeldCapture,
} from "./capture-match.ts";
import {
  BOARD_NEEDS_PRIVATE,
  BOARD_RECEIPT_KIND,
  CARD_CREATE_KIND,
  CARD_EVIDENCE_KIND,
  CARD_MOVE_KIND,
  COLUMN_INBOX,
  COLUMN_TODO,
  GROUP_LIFECYCLE,
  REFUSAL_INVALID_PROJECT,
  REFUSAL_LOCAL_ONLY,
  REFUSAL_MALFORMED,
  REFUSAL_NEEDS_PRIVATE,
  REFUSAL_UNKNOWN_TARGET,
  retryValue,
  type OriginKind,
  type ProjectVia,
} from "./constants.ts";
import {
  boundsProblem,
  CAPTURE_OFF_LINE,
  REFUSAL_CAPTURE_OFF,
  REFUSAL_UNKNOWN_FIELD,
  checkCheckpointStep,
  checkedQuote,
  ITEM_FIELDS,
  KIND_COLUMN,
  planItem,
  QUOTE_ROLES,
  refusal,
  str,
  type CaptureAnswer,
  type CaptureOutcome,
  type CaptureRefusal,
  type CaptureResult,
  type Planned,
} from "./capture-check.ts";
import type { BoardCard } from "./fold-types.ts";
import {
  INTAKE_ECHO_OF_CLOSED,
  INTAKE_GENERATED_SOURCE,
  type SessionIntakeSource,
} from "./intake.ts";
import { echoedClosedCard } from "./intake-join.ts";
import { boardProjectKey } from "./project.ts";
import { resolveBoardProject } from "./project-resolver.ts";
import { buildBoard, type BoardItem } from "./projection.ts";
import { generatedSourceReason, type SourceTurn } from "./provenance.ts";
import {
  boardCaptureOn,
  boardHeld,
  configPathOption,
  configuredBoardStore,
  requireBoardStoreSource,
  type BoardStoreSource,
} from "./read.ts";
import { newCardId, type BoardEvidenceEntry } from "./records.ts";
import { writeBoardRecords, type BoardWrite, type BoardWriteChannel } from "./write.ts";

export {
  CAPTURE_KINDS,
  CAPTURE_MANUAL,
  CAPTURE_OFF_LINE,
  REFUSAL_CAPTURE_OFF,
  REFUSAL_UNKNOWN_FIELD,
  type CaptureAnswer,
  type CaptureKind,
  type CaptureOutcome,
  type CaptureRefusal,
  type CaptureResult,
} from "./capture-check.ts";

const LOCAL_ONLY_LINE = "brain_board: the board is served at local reach only";
/** A step whose append failed (a folder that cannot be written, a full disk): the item's refusal. */
export const REFUSAL_WRITE_FAILED = "write-failed";
/** The project of an item's directory could not be resolved (the resolver threw): the item's refusal. */
export const REFUSAL_PROJECT_UNRESOLVED = "project-unresolved";
/** An item failed in a way no other code names: that item's refusal; the other items stand. */
export const REFUSAL_ITEM_FAILED = "item-failed";

/** The caller of a capture: who writes, from where, and what it read before the call. */
export interface CaptureContext {
  readonly channel: Exclude<BoardWriteChannel, "queue" | "rule">;
  readonly agent: string;
  /** The caller's predicate over vault-relative paths: which projected items it sees. */
  readonly readable: (rel: string) => boolean;
  readonly now: Date;
  /** The verified directory (D27.5): the CLI's working directory, or the MCP workspace; `null` for none. */
  readonly directory: string | null;
  /** The user's home folder, named by the caller for the resolver; needed with a directory. */
  readonly homeDir?: string;
  /** The session id; `null` or absent for none. */
  readonly session?: string | null;
  /** The request's own `project` field, exactly as given (D6.4.1). */
  readonly project?: string;
  /**
   * The session's transcript as the caller read it before the call
   * (`readSessionTurns`): its turns, `null` when they could not be read,
   * the id of the adapter that read them, and the lineage root. Absent: not
   * read (a live capture).
   */
  readonly transcript?: {
    readonly turns: ReadonlyArray<SourceTurn> | null;
    readonly adapter?: string | null;
    readonly lineageRoot: string | null;
    readonly path?: string;
  };
  readonly source: BoardStoreSource;
  /** The handle to use instead of the store the source looks at (design D26). */
  readonly store?: StoreHandle;
  /** The session facts and view target resolution the caller supplies. */
  readonly boardHost: BoardHost;
  /**
   * The items are the checkpoint's own next steps (WP9 9.2), set by the
   * checkpoint's board step only and honoured on the `checkpoint` channel
   * for a `next-step` whose quote is its title: such a step grounds itself
   * and the least size of a quote does not apply to it (lead ruling on WP9
   * deviation 10). Every quote a `capture` item gives keeps it.
   */
  readonly checkpointSteps?: true;
}

const whole = (code: string, message: string, field: string | null = null): CaptureAnswer => ({
  results: [],
  refused: refusal(code, message, field),
});

/** The retry key of a capture (design D6.4.1): never a resolved project. */
export function captureRetryKey(
  session: string | null,
  kind: string,
  title: string,
  debtor: string,
  project: string | undefined,
): string {
  // A title that normalises to nothing is keyed by its trimmed self (lead ruling 2 on the review of WP9).
  const named = captureTitleKey(title);
  const parts = [
    session ?? "",
    kind,
    "normal" in named ? named.normal : named,
    debtor,
    project ?? null,
  ];
  return `capture-${createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 40)}`;
}

/** The store of the capture, or `null` when the board is not held here (L2). */
function captureStore(context: CaptureContext): StoreHandle | null {
  if (context.store !== undefined) return boardHeld(context.store) ? context.store : null;
  const store = configuredBoardStore(context.source);
  return store !== null && boardHeld(store) ? store : null;
}

/**
 * Capture `items` (see the module docblock). `vault` may be `null`: the
 * board lives in the store, and a projected item is read from the lanes.
 */
export function captureItems(
  vault: string | null,
  items: ReadonlyArray<Readonly<Record<string, unknown>>>,
  context: CaptureContext,
): CaptureAnswer {
  const boardHost = requireBoardHost(context.boardHost, "captureItems", [
    "environment",
    "repositoryLayout",
    "sessions.detectAdapterFromHead",
    "view.configuredViewTargetDir",
  ]);
  const { configPath } = requireBoardStoreSource(context.source, "captureItems", [
    "look",
    "openWriter",
  ]);
  if (privateWithheld()) return whole(REFUSAL_LOCAL_ONLY, LOCAL_ONLY_LINE);
  const store = captureStore(context);
  if (store === null) return whole(REFUSAL_NEEDS_PRIVATE, BOARD_NEEDS_PRIVATE);
  if (!Array.isArray(items) || items.length === 0) {
    return whole(REFUSAL_MALFORMED, "brain_board: capture needs at least one item", "items");
  }
  for (const raw of items) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return whole(REFUSAL_MALFORMED, "brain_board: each item is an object", "items");
    }
    const unknown = Object.keys(raw).find((field) => !ITEM_FIELDS.has(field));
    if (unknown !== undefined) {
      return whole(
        REFUSAL_UNKNOWN_FIELD,
        `brain_board: a card has no field ${unknown}${unknown === "privacy" ? ": every card is private to this machine" : ""}`,
        unknown,
      );
    }
  }
  const explicit = context.project;
  if (explicit !== undefined && explicit !== "" && boardProjectKey(explicit) === null) {
    return whole(
      REFUSAL_INVALID_PROJECT,
      `brain_board: the project ${JSON.stringify(explicit)} keys to no name`,
      "project",
    );
  }
  if (!boardCaptureOn(store)) return whole(REFUSAL_CAPTURE_OFF, CAPTURE_OFF_LINE);
  // What can be checked for the whole call is checked before the first write (lead ruling 5 on the review of WP9).
  if (context.directory !== null && context.homeDir === undefined) {
    return whole(REFUSAL_MALFORMED, "brain_board: a capture's directory needs the home folder");
  }
  // A stopped brain refuses the call by name; below, a failed append is one item's failure.
  assertStoreNativeWrite({
    vault,
    ...configPathOption(configPath),
  });
  const session = context.session?.trim() || null;
  const transcriptPath = context.transcript?.path;
  if (transcriptPath !== undefined) {
    const generated = generatedSourceReason(
      { path: transcriptPath },
      {
        vault,
        ...configPathOption(configPath),
        deviceStateDir: store.deviceStateDir,
      },
      boardHost.view,
    );
    if (generated !== null) {
      return whole(INTAKE_GENERATED_SOURCE, `brain_board: ${generated}`, "session");
    }
  }
  const source: SessionIntakeSource = {
    kind: "session",
    session: session ?? "",
    ...(transcriptPath !== undefined ? { path: transcriptPath } : {}),
    turns: context.transcript?.turns ?? null,
    adapter: context.transcript?.adapter ?? null,
    lineageRoot: context.transcript?.lineageRoot ?? null,
  };
  // The projected items, read whole or not before the first write (lead ruling 3 on the review of WP9).
  const board = buildBoard(vault, {
    store,
    source: context.source,
    audience: "local",
    readable: context.readable,
    now: context.now,
    level: { kind: "common" },
    project: null,
    captureProject: null,
    health: false,
  });
  if ("refused" in board) {
    return whole(
      board.refused,
      board.refused === REFUSAL_NEEDS_PRIVATE ? BOARD_NEEDS_PRIVATE : LOCAL_ONLY_LINE,
    );
  }
  const run = new CaptureRun(vault, store, context, source, session, board.items);
  const results = items.map((raw, index) => run.guarded(raw, index));
  return {
    results,
    refused: null,
    ...(board.partial !== null ? { partial: { sources: board.partial.sources } } : {}),
  };
}

/** One capture call: the items in order, each reading the board its predecessors left. */
class CaptureRun {
  private readonly pointer: string;
  private readonly actor: "human" | "agent";

  constructor(
    private readonly vault: string | null,
    private readonly store: StoreHandle,
    private readonly context: CaptureContext,
    private readonly source: SessionIntakeSource,
    private readonly session: string | null,
    private readonly projected: ReadonlyArray<BoardItem>,
  ) {
    // A capture with no session id has no session to point at.
    this.pointer = `session:${session ?? "none"}`;
    this.actor = context.channel === "cli" ? "human" : "agent";
  }

  /**
   * One item, never thrown out of the loop (lead ruling 5 on the review of
   * WP9): an item's own failure is its refusal, and the other items stand.
   */
  guarded(raw: Readonly<Record<string, unknown>>, index: number): CaptureResult {
    try {
      return this.one(raw, index);
    } catch (err) {
      // An operation the caller left out is a defect of the composition, never one item's failure.
      if (err instanceof MissingOperationError) throw err;
      const message = err instanceof Error ? err.message : String(err);
      return this.refused(
        index,
        str(raw["title"]) ?? "",
        refusal(REFUSAL_ITEM_FAILED, `brain_board: the item failed: ${message}`),
      );
    }
  }

  private one(raw: Readonly<Record<string, unknown>>, index: number): CaptureResult {
    const planned = planItem(raw, index, this.context);
    const title = str(raw["title"]) ?? "";
    if (!("kind" in planned)) return this.refused(index, title, planned);
    const relayed: BoardEvidenceEntry = {
      quote: planned.quote,
      session: this.session,
      turn: null,
      role: (QUOTE_ROLES[planned.kind] ?? ["user"])[0]!,
      span: null,
      lineage_root: "unknown",
      checked: false,
      generated: false,
    };
    const bounds = boundsProblem(planned, relayed, this.pointer, this.actor);
    if (bounds !== null) return this.refused(index, title, bounds);
    // The checkpoint's own step has its own path (ruling 8 on the review of WP10).
    const check = this.context.checkpointSteps === true ? checkCheckpointStep : checkedQuote;
    const entry = check(
      planned,
      this.source,
      this.context.channel,
      this.context.boardHost.sessions,
    );
    if (!("quote" in entry) || typeof entry.quote !== "string") {
      return this.refused(index, title, entry as CaptureRefusal);
    }
    const local = readLocal(this.store, this.context.source.foldTopics);
    const own = captureRetryKey(
      this.session,
      planned.kind,
      planned.title,
      planned.debtor,
      this.context.project,
    );
    const key = liveRetryKey(local, own, this.session);
    const held = heldCapture(local, key, planned.kind === "request");
    if (held !== null) return this.fromHeld(planned, held, key, entry, local);
    const match = projectedMatch(this.projected, planned.title, str(raw["ref"]));
    if (match !== null && "unknown" in match) {
      return this.refused(
        index,
        title,
        refusal(
          REFUSAL_UNKNOWN_TARGET,
          `brain_board: ${match.unknown} is not on this board`,
          "ref",
        ),
      );
    }
    if (match !== null) return this.receipt(planned, key, match.identity);
    // The project, decided now, right before the first write of this key (D6.6, D29 I3).
    let project: ReturnType<CaptureRun["decideProject"]>;
    try {
      project = this.decideProject();
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      const message = err instanceof Error ? err.message : String(err);
      return this.refused(
        index,
        title,
        refusal(
          REFUSAL_PROJECT_UNRESOLVED,
          `brain_board: the project was not resolved: ${message}`,
        ),
      );
    }
    const same = equivalentCard(local.fold, planned.title, project.key, planned.debtor);
    if (same !== null) return this.evidence(planned, key, entry, same, local);
    return this.create(planned, key, entry, project, local);
  }

  private result(
    planned: { readonly index: number; readonly title: string },
    result: CaptureOutcome,
    identity: string | null,
    state: string | null,
    card: Pick<BoardCard, "project" | "projectVia"> | null,
  ): CaptureResult {
    return {
      item: planned.index,
      title: planned.title,
      result,
      identity,
      state,
      project: card?.project ?? null,
      projectVia: card?.projectVia ?? null,
      refusal: null,
    };
  }

  private refused(index: number, title: string, why: CaptureRefusal): CaptureResult {
    return {
      item: index,
      title,
      result: "refused",
      identity: null,
      state: null,
      project: null,
      projectVia: null,
      refusal: why,
    };
  }

  /** Write one step; the writer's refusal as the item's, or `null`. */
  private write(writes: ReadonlyArray<BoardWrite>): CaptureRefusal | null {
    let answer: ReturnType<typeof writeBoardRecords>;
    try {
      answer = writeBoardRecords(this.vault, writes, {
        channel: this.context.channel,
        agent: this.context.agent,
        ...(this.context.store !== undefined ? { store: this.context.store } : {}),
        source: this.context.source,
      });
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      // An append that fails is this item's failure: the others of the call go on,
      // and a retry of its key writes the step the fold does not hold (D6.4.1).
      return refusal(
        REFUSAL_WRITE_FAILED,
        `brain_board: the step was not written: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!("refused" in answer)) return null;
    const field = answer.field === "evidence" || answer.field === "relay" ? "quote" : answer.field;
    return refusal(answer.refused, answer.message, field);
  }

  private decideProject(): { readonly key: string | null; readonly via: ProjectVia | null } {
    const explicit = this.context.project;
    if (explicit !== undefined) {
      return explicit === ""
        ? { key: null, via: null }
        : { key: boardProjectKey(explicit), via: "explicit" };
    }
    if (this.context.directory === null) return { key: null, via: null };
    // The caller names the home folder (the resolver refuses it as a project, D27.3);
    // `captureItems` refused a directory without one before any write.
    const resolved = resolveBoardProject(this.context.directory, this.vault, {
      reach: "local",
      homeDir: this.context.homeDir!,
      boardHost: this.context.boardHost,
      source: this.context.source,
    });
    return resolved === null ? { key: null, via: null } : { key: resolved.key, via: resolved.via };
  }

  /** A key the fold holds (D6.4.1, D6.4.3). */
  private fromHeld(
    planned: Planned,
    held: HeldCapture,
    key: string,
    entry: BoardEvidenceEntry,
    local: LocalRead,
  ): CaptureResult {
    if (held.kind === "on-board")
      return this.result(planned, "on-board", held.identity, null, null);
    if (held.kind === "duplicate") {
      return this.result(
        planned,
        "duplicate",
        identityOf(held.card, held.id),
        held.card?.state ?? null,
        held.card,
      );
    }
    const failed = this.accept(planned, key, entry, held.card, local);
    if (failed !== null) return this.fromFold(planned, key, failed);
    return this.settled(planned, key, "accepted", held.card.id, COLUMN_TODO, entry);
  }

  /** The receipt of a projected item the capture restates (D6.4.3). */
  private receipt(planned: Planned, key: string, identity: string): CaptureResult {
    const failed = this.write([
      { kind: BOARD_RECEIPT_KIND, body: { identity, retry: retryValue(key, "on-board") } },
    ]);
    // A receipt whose write fails leaves the answer on-board and the step not recorded (D6.4.3):
    // a resend tries the receipt again while the item is still open.
    const answer = this.result(planned, "on-board", identity, null, null);
    return failed === null ? answer : { ...answer, notRecorded: true };
  }

  /** The Inbox acceptance of a request, its own step (D6.4.2). */
  private accept(
    planned: Planned,
    key: string,
    entry: BoardEvidenceEntry,
    card: BoardCard,
    local: LocalRead,
  ): CaptureRefusal | null {
    void entry;
    return this.write([
      {
        kind: CARD_MOVE_KIND,
        body: {
          card: card.id,
          to: COLUMN_TODO,
          relay: planned.quote,
          retry: retryValue(key, "accept"),
          seen: seenFor(local, card, [GROUP_LIFECYCLE]),
        },
      },
    ]);
  }

  /** Evidence on an equivalent open card, and a request's acceptance of an Inbox candidate. */
  private evidence(
    planned: Planned,
    key: string,
    entry: BoardEvidenceEntry,
    card: BoardCard,
    local: LocalRead,
  ): CaptureResult {
    const failed = this.write([
      {
        kind: CARD_EVIDENCE_KIND,
        body: { card: card.id, evidence: [entry], retry: retryValue(key, "evidence"), seen: {} },
      },
    ]);
    if (failed !== null) return this.fromFold(planned, key, failed);
    const after = readLocal(this.store, this.context.source.foldTopics);
    const fresh = after.fold.cards.get(card.id) ?? card;
    if (planned.kind !== "request" || card.state !== COLUMN_INBOX) {
      return this.result(planned, "evidence-added", card.identity, fresh.state, fresh);
    }
    const refusedAccept = this.accept(planned, key, entry, fresh, after);
    if (refusedAccept !== null) return this.fromFold(planned, key, refusedAccept);
    void local;
    return this.settled(planned, key, "accepted", card.id, COLUMN_TODO, entry);
  }

  /**
   * Ruling 8 on the review of WP9: a step the writer refused (not
   * `write-failed`), or one the fold folded into another card (the writer
   * takes a second create of a held retry key, and the fold makes it an
   * alias of the key's first card), answers what the fold holds for the
   * key, as a resend would: `on-board`, or `duplicate` with the card's
   * state; never a refusal for work that is done. `own`: the card the step
   * wrote, which does not count.
   */
  private fromFold(planned: Planned, key: string, failed: CaptureRefusal): CaptureResult {
    const held = failed.code === REFUSAL_WRITE_FAILED ? null : this.heldElsewhere(planned, key);
    return held ?? this.refused(planned.index, planned.title, failed);
  }

  private heldElsewhere(planned: Planned, key: string, own?: string): CaptureResult | null {
    const held = heldCapture(
      readLocal(this.store, this.context.source.foldTopics),
      key,
      planned.kind === "request",
    );
    if (held?.kind === "on-board")
      return this.result(planned, "on-board", held.identity, null, null);
    if (held?.kind !== "duplicate" || held.card === null || held.card.id === own) return null;
    return this.result(planned, "duplicate", held.card.identity, held.card.state, held.card);
  }

  /**
   * What a write did, read from the fold after it (ruling 2, WP8 fixes; ruling 5, WP10): the card
   * in the state `expected`, or with its own step applied and moved on since; else `not-applied`.
   */
  private settled(
    planned: Planned,
    key: string,
    outcome: CaptureOutcome,
    id: string,
    expected: string,
    entry: BoardEvidenceEntry,
  ) {
    const local = readLocal(this.store, this.context.source.foldTopics);
    const card = local.fold.cards.get(id);
    const own = heldSteps(local, key, id).has(outcome === "created" ? "create" : "accept");
    if (card !== undefined && (card.state === expected || own)) {
      const done = this.result(planned, outcome, card.identity, card.state, card);
      // A relayed quote is the agent's or the person's word (lead ruling 1 on the review of WP9).
      return entry.checked ? done : { ...done, relayed: true as const };
    }
    const why = `the step was written and the board does not apply it (${card?.state ?? "no card"})`;
    const failed = refusal("not-applied", `brain_board: ${why}`);
    return (
      this.heldElsewhere(planned, key, id) ?? this.refused(planned.index, planned.title, failed)
    );
  }

  /** A new card of the item's kind (design D6). */
  private create(
    planned: Planned,
    key: string,
    entry: BoardEvidenceEntry,
    project: { readonly key: string | null; readonly via: ProjectVia | null },
    local: LocalRead,
  ): CaptureResult {
    const f = planned.fields;
    let discoveredFrom: string | undefined;
    const from = str(f["discovered_from"]);
    if (from !== undefined) {
      const target = resolveTarget(local.fold, from, local.incomplete);
      if ("refusal" in target || target.kind !== "card") {
        return this.refused(
          planned.index,
          planned.title,
          refusal(
            REFUSAL_UNKNOWN_TARGET,
            `brain_board: discovered_from ${from} names no card of this board`,
            "discovered_from",
          ),
        );
      }
      discoveredFrom = target.card.id;
    }
    const column = KIND_COLUMN[planned.kind]!;
    if (column === COLUMN_INBOX) {
      // The intake's echo rule (design D7.2): a repeat of a closed card with no user quote.
      const closed = echoedClosedCard(
        local.fold,
        {
          title: planned.title,
          debtor: planned.debtor,
          project: project.key,
          retry: key,
          evidence: [entry],
        },
        { checkedUserOnly: false },
      );
      if (closed !== null) {
        return this.refused(
          planned.index,
          planned.title,
          refusal(
            INTAKE_ECHO_OF_CLOSED,
            `brain_board: "${planned.title}" repeats the closed card ${closed.identity} with no quote of the user's own turn`,
          ),
        );
      }
    }
    const id = newCardId(Date.now());
    const failed = this.write([
      {
        kind: CARD_CREATE_KIND,
        body: {
          card: id,
          title: planned.title,
          column,
          origin: planned.kind as OriginKind,
          source: this.pointer,
          evidence: [entry],
          debtor: planned.debtor,
          ...(f["due"] !== undefined ? { due: f["due"] } : {}),
          ...(f["waiting_for"] !== undefined ? { waiting_for: f["waiting_for"] } : {}),
          ...(f["waiting_on"] !== undefined ? { waiting_on: f["waiting_on"] } : {}),
          ...(discoveredFrom !== undefined ? { discovered_from: discoveredFrom } : {}),
          ...(planned.kind === "request" ? { relay: planned.quote } : {}),
          ...(project.key !== null ? { project: project.key, project_via: project.via } : {}),
          retry: retryValue(key, "create"),
        },
      },
    ]);
    if (failed !== null) return this.fromFold(planned, key, failed);
    return this.settled(planned, key, "created", id, column, entry);
  }
}
