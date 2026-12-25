/**
 * Cards from work that was seen (change board-observed-work): a request the
 * person typed, on which the session changed files or committed, is a card in
 * Doing; it goes to Done with the commit and to To do when its session ends
 * before that. The rule `observed` writes them, and the permission table
 * decides what it may do.
 *
 * {@link observeWork} runs after a captured event and looks at the records of
 * this device, one after the other. A look has two halves:
 *
 *  1. {@link takeLook} reads the transcript on, joins the work to the piece of
 *     work it belongs to and keeps both in the device record. Nothing is
 *     written to the board before that record stands: a card written first
 *     could be closed and, after a crash, made a second time from a turn the
 *     record does not know to be taken.
 *  2. {@link settleLook} brings the board in line with the record: the card of
 *     the piece exists, and its column follows the work. Every step can be
 *     repeated, so a run that was stopped is completed by the next one.
 *
 * Git is asked after the transcript was read, so a file changed since the
 * commit is seen as changed. The model `verification/observed-work` holds the
 * order and its three laws.
 *
 * What the session shows and what git knows come in through
 * {@link ObservedHost}: this module reads neither.
 */

import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import type { BoardHost, SessionTurn, TranscriptPlace, TranscriptRead } from "../paths/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { DAY_MS } from "../store/constants.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { readLocal, seenFor, type LocalRead } from "./action-writes.ts";
import {
  BOARD_LINE_MAX_CHARS,
  BOARD_UNDO_KIND,
  CARD_CLOSE_KIND,
  CARD_CREATE_KIND,
  CARD_DEFER_KIND,
  CARD_EXPIRE_KIND,
  CARD_MOVE_KIND,
  CARD_NOTE_KIND,
  CARD_REOPEN_KIND,
  COLUMN_DOING,
  COLUMN_DONE,
  COLUMN_TODO,
  GROUP_LIFECYCLE,
  RELAYED_ORIGIN,
  REFUSAL_OTHER_HAND,
  REFUSAL_STORE_INCOMPLETE,
  retryValue,
  RULE_OBSERVED,
} from "./constants.ts";
import type { BoardCard } from "./fold-types.ts";
import { checkTurnsQuote } from "./intake.ts";
import { resolveBoardProject } from "./project-resolver.ts";
import {
  dropWorkRecord,
  newWorkRecord,
  readWorkRecord,
  readWorkRecords,
  writeWorkRecord,
  type ObservedCheckout,
  type WorkPiece,
  type WorkRecord,
} from "./observed-record.ts";
import {
  cutAtWord,
  NO_TURNS,
  OBSERVED_PATHS_MAX,
  readTurns,
  requestWords,
  type CommitSpan,
  type ShownLine,
  type TurnWork,
} from "./observed-turns.ts";
import { boardCaptureOn, boardHeld, configuredBoardStore, type BoardStoreSource } from "./read.ts";
import { newCardId } from "./records.ts";
import { writeBoardRecords, type BoardWrite } from "./write.ts";

/** The most records looked at in one run. */
export const OBSERVED_LOOKS_MAX = 16;
/** The least time between two looks at one record. */
export const OBSERVED_LOOK_EVERY_MS = 60_000;
/** A transcript that was still for this long belongs to a session that ended. */
export const OBSERVED_SILENT_MS = 12 * 60 * 60_000;
/** A record is kept for this long after its last change. */
export const OBSERVED_KEEP_MS = 7 * DAY_MS;
/** The line of a prompt can carry a time a little before that of its event. */
const FIRST_SIGHT_SLACK_MS = 60_000;

/** A commit as git tells it. */
export interface ObservedCommit {
  readonly subject: string;
  readonly authorMs: number;
  readonly committerMs: number;
  /** The files it touches, relative to the top of the checkout. */
  readonly paths: ReadonlyArray<string>;
}

type Awaitable<T> = T | Promise<T>;

/**
 * What git knows: the reads of `core/project-history` within the caller's time
 * limit. `null` means that the folder lies in no checkout. A git that gives no
 * answer throws, and then nothing is kept: the next run reads the same lines.
 */
export interface ObservedGit {
  readWorkCheckout(dir: string): Awaitable<ObservedCheckout | null>;
  /** The commits on any local branch committed at `sinceMs` or later. */
  commitsSince(dir: string, sinceMs: number): Awaitable<ReadonlyArray<ObservedCommit> | null>;
  /** Which of `paths` have uncommitted changes; every changed path for `null`. */
  uncommittedPaths(
    dir: string,
    paths: ReadonlyArray<string> | null,
  ): Awaitable<ReadonlyArray<string> | null>;
}

/** What the caller supplies. */
export interface ObservedHost {
  /** Read on from `place`, `null` for a transcript read for the first time. */
  readTranscript(path: string, place: TranscriptPlace | null): Awaitable<TranscriptRead>;
  /** The turn whose line begins at `offset`, or `null`. */
  readTurnAt(path: string, offset: number): Awaitable<SessionTurn | null>;
  /**
   * The lines of a typed turn a card may show, each in the parts its private
   * regions leave: no host block, no private region, no line that held a
   * secret, and none at all when the capture boundary leaves the message out.
   */
  shownLines(turn: SessionTurn): ReadonlyArray<ShownLine>;
  /** `text` of a commit with every secret and every private region hidden. */
  hideSecrets(text: string): string;
  readonly git: ObservedGit;
}

/** A captured event of a session a person works in. */
export interface ObservedEvent {
  readonly session: string;
  readonly transcript: string;
  readonly cwd: string;
  /** When the host fired it (ms). */
  readonly at: number;
  /** The host reports the end of the turn. */
  readonly turnOver: boolean;
  /** The host reports the end of the session. */
  readonly sessionEnded: boolean;
}

export interface ObservedContext {
  readonly agent: string;
  readonly now: Date;
  /** The user's home folder, for the project of a card. */
  readonly homeDir: string;
  readonly source: BoardStoreSource;
  readonly boardHost: BoardHost;
  readonly host: ObservedHost;
}

/** Why the look at a session wrote nothing, or not all: a code or the name of an error, never a text. */
export interface ObservedFailure {
  readonly session: string;
  readonly reason: string;
}

export interface ObservedAnswer {
  /** How many records were looked at. */
  readonly looked: number;
  /** The cards made and moved, by id. */
  readonly made: ReadonlyArray<string>;
  readonly moved: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<ObservedFailure>;
}

/** The request's line is not where the record says, or its words cannot back a card. */
const REQUEST_UNREADABLE = "request-unreadable";

/** An error by its name: its message can hold a path or a text. */
const nameOf = (err: unknown): string => (err instanceof Error ? err.name : "Error");

const second = (ms: number): number => Math.floor(ms / 1000) * 1000;

/** The path without its links, also where its last parts do not exist any more. */
function realPathOf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(realPathOf(parent), basename(path));
  }
}

/** The native `path` of a tool in the form of git, or `null` outside `checkout`. */
export function gitPathOf(checkout: ObservedCheckout, path: string): string | null {
  const real = realPathOf(path);
  const fold = (text: string): string => (checkout.ignoreCase ? text.toLowerCase() : text);
  const top = realPathOf(checkout.topLevel);
  let inside = relative(top, real);
  if (inside.startsWith("..") && fold(real).startsWith(fold(top + sep))) {
    inside = real.slice(top.length + 1);
  }
  if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    return null;
  }
  return inside.split(sep).join("/").normalize("NFC");
}

/** `path` as two paths of git are compared in `checkout`. */
const pathKey = (checkout: ObservedCheckout, path: string): string => {
  const whole = path.normalize("NFC");
  return checkout.ignoreCase ? whole.toLowerCase() : whole;
};

/** The retry identity of a card: its session and the turn the work began in. */
export function observedKey(session: string, turn: string): string {
  const hash = createHash("sha256")
    .update(JSON.stringify([session, turn]))
    .digest("hex");
  return `observed-${hash.slice(0, 40)}`;
}

const isOpenCard = (card: BoardCard): boolean =>
  card.column !== null && card.column !== COLUMN_DONE;

/** The kinds that change a column besides a claim, which closes nothing. */
const MOVING_KINDS: ReadonlySet<string> = new Set([
  CARD_MOVE_KIND,
  CARD_CLOSE_KIND,
  CARD_REOPEN_KIND,
  CARD_DEFER_KIND,
  CARD_EXPIRE_KIND,
  BOARD_UNDO_KIND,
]);

/** Whether the last move of `card` is the rule's own, or it was not moved yet. */
function lastMoveIsOwn(local: LocalRead, card: BoardCard): boolean {
  const moves = (local.fold.history.get(card.id) ?? []).filter(
    (entry) => MOVING_KINDS.has(entry.kind) && entry.outcome === "applied",
  );
  const last = moves.at(-1);
  return last === undefined || local.records.get(last.record)?.body["rule"] === RULE_OBSERVED;
}

function cardOf(local: LocalRead, key: string): BoardCard | null {
  const id = local.fold.retries.get(key);
  return id === undefined ? null : (local.fold.cards.get(id) ?? null);
}

/** The work of a turn placed in a checkout. */
interface PlacedWork {
  readonly checkout: ObservedCheckout;
  readonly paths: ReadonlyArray<string>;
  readonly commits: ReadonlyArray<CommitSpan>;
}

const within = (spans: ReadonlyArray<CommitSpan>, commit: ObservedCommit): boolean =>
  spans.some((s) => commit.committerMs >= second(s.from) && commit.committerMs <= s.to);

/**
 * Where the work of a turn lies: the checkout of its first changed file that
 * is in one, or that of the session's folder for work that is a commit only.
 * `null` for no work in git, and for work in another checkout than `held`.
 */
async function placeWork(
  git: ObservedGit,
  cwd: string,
  work: TurnWork,
  held: ObservedCheckout | null,
): Promise<PlacedWork | null> {
  let checkout = held;
  for (const path of work.paths) {
    if (checkout !== null) break;
    // oxlint-disable-next-line no-await-in-loop -- the first file in a checkout decides
    checkout = await git.readWorkCheckout(dirname(resolve(cwd, path)));
  }
  const own = checkout;
  const paths =
    own === null
      ? []
      : work.paths.map((p) => gitPathOf(own, resolve(cwd, p))).filter((p) => p !== null);
  if (work.commits.length > 0) {
    const at = own ?? (await git.readWorkCheckout(cwd));
    if (at !== null) {
      const commits = await git.commitsSince(at.topLevel, second(work.at));
      const ran = (commits ?? []).filter((commit) => within(work.commits, commit));
      if (ran.length > 0) {
        return {
          checkout: at,
          paths: [...new Set([...paths, ...ran.flatMap((commit) => commit.paths)])],
          commits: work.commits,
        };
      }
    }
  }
  return own === null || paths.length === 0 ? null : { checkout: own, paths, commits: [] };
}

function joined(piece: WorkPiece, work: TurnWork, placed: PlacedWork): WorkPiece {
  const held = new Set(piece.paths.map((path) => pathKey(piece.checkout, path)));
  const paths = [...piece.paths];
  for (const path of placed.paths) {
    const key = pathKey(piece.checkout, path);
    if (held.has(key)) continue;
    held.add(key);
    paths.push(path);
  }
  return {
    ...piece,
    last: Math.max(piece.last, work.n),
    paths: paths.slice(0, OBSERVED_PATHS_MAX),
    more: piece.more || paths.length > OBSERVED_PATHS_MAX,
    commits: [...piece.commits, ...placed.commits].slice(-OBSERVED_PATHS_MAX),
    worked: Math.max(piece.worked, work.last),
  };
}

/** What a look read, for {@link settleLook}. */
export interface TakenLook {
  readonly record: WorkRecord;
  /** The transcript was read to its end, or nothing was added to it for long. */
  readonly judged: boolean;
}

/** What one run needs beside a record. */
export interface ObservedRun {
  readonly vault: string | null;
  readonly store: StoreHandle;
  readonly context: ObservedContext;
}

/**
 * The first half of a look: read on, find the piece of work, keep the record.
 * `null` when the transcript is gone or was rewritten: the record goes and the
 * card stays. A text is why nothing could be kept.
 */
export async function takeLook(
  run: ObservedRun,
  record: WorkRecord,
): Promise<TakenLook | null | string> {
  const { host, now } = run.context;
  const storeId = run.store.storeId;
  const read = await host.readTranscript(record.transcript, record.place);
  if (read.state !== "read") {
    dropWorkRecord(storeId, record.session);
    return null;
  }
  const before =
    record.place === null && !read.complete ? { ...record.turns, read: null } : record.turns;
  const { state, work } = readTurns(before, read.turns, {
    since: record.since,
    quotable: (turn) => requestWords(host.shownLines(turn)) !== null,
  });
  const local = readLocal(run.store, run.context.source.foldTopics);
  if (local.incomplete.length > 0) return REFUSAL_STORE_INCOMPLETE;
  let piece = record.piece;
  const card = piece === null ? null : cardOf(local, piece.key);
  let goesOn = piece !== null && (card === null || isOpenCard(card));
  const ownClose = card !== null && lastMoveIsOwn(local, card);
  for (const turn of work) {
    if (!goesOn) {
      const request = turn.request;
      if (request === null || state.tooled) continue;
      if (piece !== null && (turn.n <= piece.last || (!ownClose && request.n <= piece.last))) {
        continue;
      }
    }
    // oxlint-disable-next-line no-await-in-loop -- each turn's work is placed after the one before
    const placed = await placeWork(host.git, record.cwd, turn, goesOn ? piece!.checkout : null);
    if (placed === null) continue;
    if (!goesOn) {
      piece = {
        key: observedKey(record.session, turn.turn),
        first: turn.n,
        at: turn.at,
        last: turn.n,
        request: turn.request!,
        checkout: placed.checkout,
        paths: [],
        more: false,
        commits: [],
        worked: turn.last,
        parked: 0,
        closed: false,
      };
      goesOn = true;
    }
    piece = joined(piece!, turn, placed);
  }
  const at = now.getTime();
  const next: WorkRecord = {
    ...record,
    place: read.place,
    turns: state,
    piece,
    looked: at,
    changed: read.turns.length > 0 ? at : record.changed,
  };
  writeWorkRecord(storeId, next);
  return { record: next, judged: read.whole || isSilent(next, at) };
}

const lastSignOf = (record: WorkRecord): number =>
  Math.max(record.turns.last, record.since, record.over, record.ended);
const isSilent = (record: WorkRecord, now: number): boolean =>
  now - lastSignOf(record) >= OBSERVED_SILENT_MS;
/** Whether an end reported at `at` still holds: the transcript has no later entry. */
const holds = (record: WorkRecord, at: number): boolean => at > 0 && at >= record.turns.last;
const hasEnded = (record: WorkRecord, now: number): boolean =>
  holds(record, record.ended) || isSilent(record, now);

/** What a settled look did. */
export interface Settled {
  readonly made: string | null;
  readonly moved: string | null;
  readonly failure: string | null;
}

/** The facts of git that decide the column. */
interface WorkFacts {
  /** The checkout of the work is gone, as a removed worktree is, and nobody can say more. */
  readonly gone: boolean;
  readonly evidence: string | null;
  /** How many files of the work have uncommitted changes. */
  readonly open: number;
}

async function factsOf(host: ObservedHost, piece: WorkPiece): Promise<WorkFacts> {
  const { topLevel } = piece.checkout;
  const lost: WorkFacts = { gone: true, evidence: null, open: 0 };
  if (!existsSync(topLevel)) return lost;
  const commits = await host.git.commitsSince(topLevel, second(piece.at));
  const open = await host.git.uncommittedPaths(topLevel, piece.more ? null : piece.paths);
  if (commits === null || open === null) return lost;
  const work = new Set(piece.paths.map((path) => pathKey(piece.checkout, path)));
  // The author's date: a rebase of older work brings no commit of this one. A
  // commit the session itself ran counts by its own date, so an amended one does.
  const since = second(piece.at);
  const landed = commits
    .filter((c) => c.authorMs >= since || (c.committerMs >= since && within(piece.commits, c)))
    .filter((c) => c.paths.some((path) => work.has(pathKey(piece.checkout, path))))
    .toSorted((a, b) => b.committerMs - a.committerMs)
    .at(0);
  if (landed === undefined) return { gone: false, evidence: null, open: open.length };
  const subject = cutAtWord(
    host.hideSecrets(landed.subject).replace(/\s+/gu, " ").trim(),
    BOARD_LINE_MAX_CHARS,
  );
  const evidence = subject === "" ? "a commit without a subject" : subject;
  return { gone: false, evidence, open: open.length };
}

/** The note of a card taken to To do: it counts files and names none. */
function openNote({ gone, open }: WorkFacts): string {
  if (gone) return "the session ended and its working folder is gone";
  if (open === 0) return "the session ended and no commit holds its work";
  return `the session ended and ${open} changed file${open === 1 ? " is" : "s are"} not committed`;
}

function write(run: ObservedRun, writes: ReadonlyArray<BoardWrite>): string | null {
  const answer = writeBoardRecords(run.vault, writes, {
    channel: "rule",
    agent: run.context.agent,
    source: run.context.source,
  });
  return "refused" in answer ? answer.refused : null;
}

async function makeCard(
  run: ObservedRun,
  record: WorkRecord,
  piece: WorkPiece,
): Promise<{ readonly id: string } | { readonly failure: string }> {
  const { context } = run;
  const turn = await context.host.readTurnAt(record.transcript, piece.request.offset);
  if (turn === null || turn.turnId !== piece.request.turn || turn.typed !== true) {
    return { failure: REQUEST_UNREADABLE };
  }
  const words = requestWords(context.host.shownLines(turn));
  if (words === null) return { failure: REQUEST_UNREADABLE };
  const index = piece.request.index ?? 0;
  const checked = checkTurnsQuote(
    { quote: words.quote, turn: index, role: "user" },
    {
      kind: "session",
      session: record.session,
      turns: [{ index, role: "user", text: turn.text ?? "" }],
      lineageRoot: null,
    },
    "rule",
  );
  if (!("quote" in checked)) return { failure: checked.reason };
  const project = resolveBoardProject(piece.checkout.topLevel, run.vault, {
    reach: "local",
    homeDir: context.homeDir,
    boardHost: context.boardHost,
    source: context.source,
  });
  const id = newCardId(Date.now());
  const failure = write(run, [
    {
      kind: CARD_CREATE_KIND,
      body: {
        card: id,
        title: words.title,
        column: COLUMN_DOING,
        origin: RELAYED_ORIGIN,
        source: `session:${record.session}`,
        evidence: [{ ...checked, turn: piece.request.index }],
        debtor: "user",
        ...(project === null ? {} : { project: project.key, project_via: project.via }),
        rule: RULE_OBSERVED,
        retry: retryValue(piece.key, "create"),
      },
    },
  ]);
  return failure === null ? { id } : { failure };
}

/** The second half of a look: the card of the piece exists, and its column follows the work. */
export async function settleLook(run: ObservedRun, look: TakenLook): Promise<Settled> {
  const { record } = look;
  const { host, now } = run.context;
  const { piece } = record;
  const nothing: Settled = { made: null, moved: null, failure: null };
  if (piece === null) return nothing;
  const storeId = run.store.storeId;
  const board = (): LocalRead => readLocal(run.store, run.context.source.foldTopics);
  let made: string | null = null;
  if (cardOf(board(), piece.key) === null) {
    const answer = await makeCard(run, record, piece);
    if ("failure" in answer) return { ...nothing, failure: answer.failure };
    made = answer.id;
  }
  const done = (moved: string | null, failure: string | null): Settled => ({
    made,
    moved,
    failure,
  });
  const at = now.getTime();
  const ended = look.judged && hasEnded(record, at);
  const over =
    ended || (look.judged && (holds(record, record.over) || record.turns.typed > piece.last));
  let facts: WorkFacts | null = null;
  if (over) {
    const standing = cardOf(board(), piece.key);
    if (standing !== null && isOpenCard(standing)) {
      try {
        facts = await factsOf(host, piece);
      } catch (err) {
        return done(null, nameOf(err));
      }
    }
  }
  const local = board();
  const card = cardOf(local, piece.key);
  if (card === null) return done(null, REFUSAL_STORE_INCOMPLETE);
  if (!isOpenCard(card)) {
    if (!piece.closed) writeWorkRecord(storeId, { ...record, piece: { ...piece, closed: true } });
    return done(null, null);
  }
  const base = {
    card: card.id,
    rule: RULE_OBSERVED,
    seen: seenFor(local, card, [GROUP_LIFECYCLE]),
  };
  let writes: BoardWrite[] = [];
  let kept = piece;
  if (facts !== null && facts.evidence !== null && facts.open === 0) {
    writes = [
      { kind: CARD_CLOSE_KIND, body: { ...base, reason: COLUMN_DONE, evidence: facts.evidence } },
    ];
    kept = { ...piece, closed: true };
  } else if (ended && facts !== null) {
    if (card.column === COLUMN_DOING) {
      kept = { ...piece, parked: piece.worked };
      writes = [
        { kind: CARD_NOTE_KIND, body: { ...base, remainder: openNote(facts) } },
        { kind: CARD_MOVE_KIND, body: { ...base, to: COLUMN_TODO } },
      ];
    }
  } else if (card.column === COLUMN_TODO && piece.worked > piece.parked) {
    writes = [{ kind: CARD_MOVE_KIND, body: { ...base, to: COLUMN_DOING } }];
  }
  if (writes.length === 0) return done(null, null);
  // Where the work stood is kept before the card is parked, so a run stopped
  // between the two does not take the parked card back for work it had seen.
  if (kept.parked !== piece.parked) {
    writeWorkRecord(storeId, { ...record, piece: kept, changed: at });
  }
  const refused = write(run, writes);
  // Another hand moved the card meanwhile: the rule leaves it, which is no failure.
  if (refused !== null) return done(null, refused === REFUSAL_OTHER_HAND ? null : refused);
  writeWorkRecord(storeId, { ...record, piece: kept, changed: at });
  return done(card.id, null);
}

/** Whether a record can still change its card, or a session still work on. */
const isWatched = (record: WorkRecord, now: number): boolean =>
  record.piece !== null && !record.piece.closed ? true : !hasEnded(record, now);

/** The record of the event's session with what the event says, new when the session has none. */
function withEvent(held: WorkRecord | null, event: ObservedEvent): WorkRecord {
  const record =
    held !== null && held.transcript === event.transcript
      ? held
      : newWorkRecord(
          event.session,
          event.transcript,
          event.cwd,
          event.at - FIRST_SIGHT_SLACK_MS,
          NO_TURNS,
        );
  return {
    ...record,
    over: event.turnOver || event.sessionEnded ? Math.max(record.over, event.at) : record.over,
    ended: event.sessionEnded ? Math.max(record.ended, event.at) : record.ended,
  };
}

/**
 * Look at the work of this device after a captured event. The caller calls it
 * once for each event the capture boundary let through, with `event` `null`
 * for one of a child session, a delegated agent or an automated run: such a
 * session makes no card, and the others are looked at all the same.
 *
 * Nothing is read or written without the private partition, below local reach
 * or with `board.capture` off. One session's failure is named in the answer
 * and holds no other back.
 */
export async function observeWork(
  vault: string | null,
  event: ObservedEvent | null,
  context: ObservedContext,
): Promise<ObservedAnswer> {
  const answer = {
    looked: 0,
    made: [] as string[],
    moved: [] as string[],
    failed: [] as ObservedFailure[],
  };
  if (privateWithheld()) return answer;
  const store = configuredBoardStore(context.source);
  if (store === null || !boardHeld(store) || !boardCaptureOn(store)) return answer;
  const storeId = store.storeId;
  const now = context.now.getTime();
  const run: ObservedRun = { vault, store, context };
  let own: string | null = null;
  if (event !== null) {
    const record = withEvent(readWorkRecord(storeId, event.session), event);
    writeWorkRecord(storeId, record);
    // The end of a turn is looked at at once: no later event may come.
    if (event.turnOver || event.sessionEnded) own = event.session;
  }
  const due: WorkRecord[] = [];
  for (const record of readWorkRecords(storeId)) {
    if (now - Math.max(record.changed, record.over, record.ended) >= OBSERVED_KEEP_MS) {
      dropWorkRecord(storeId, record.session);
    } else if (
      record.session === own ||
      (isWatched(record, now) && now - record.looked >= OBSERVED_LOOK_EVERY_MS)
    ) {
      due.push(record);
    }
  }
  const order = due.toSorted(
    (a, b) => Number(b.session === own) - Number(a.session === own) || a.looked - b.looked,
  );
  for (const record of order.slice(0, OBSERVED_LOOKS_MAX)) {
    answer.looked += 1;
    try {
      // oxlint-disable-next-line no-await-in-loop -- one session after the other, under one lock
      const look = await takeLook(run, record);
      if (look === null) continue;
      if (typeof look === "string") {
        answer.failed.push({ session: record.session, reason: look });
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- as above
      const settled = await settleLook(run, look);
      if (settled.made !== null) answer.made.push(settled.made);
      if (settled.moved !== null) answer.moved.push(settled.moved);
      if (settled.failure !== null) {
        answer.failed.push({ session: record.session, reason: settled.failure });
      }
    } catch (err) {
      answer.failed.push({
        session: record.session,
        reason: nameOf(err),
      });
    }
  }
  return answer;
}
