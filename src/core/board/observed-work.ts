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
 * commit is seen as changed. All it is asked in one run shares one budget;
 * when that is used up nothing moves, and the next run begins with the
 * sessions this one did not come to. The model `verification/observed-work` holds the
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
  beginLook,
  dropWorkRecord,
  dropWorkRecords,
  keepLook,
  keepPiece,
  newWorkRecord,
  readWorkRecord,
  readWorkRecords,
  writeWorkRecord,
  type ObservedCheckout,
  type ObservedSettings,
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
  type RequestWords,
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
/**
 * A record is kept for this long after its last change. One whose work is
 * still open then gets a last look, and as long again when that look failed.
 */
export const OBSERVED_KEEP_MS = 7 * DAY_MS;
/** The most working trees of a repository a piece of work names beside its own. */
const OTHER_TREES_MAX = 8;
/** The most time git may take in one run, all of its reads together. */
export const OBSERVED_GIT_BUDGET_MS = 30_000;
/** With less left no read is started: git needs longer to begin. */
const GIT_LEAST_MS = 10;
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

/** How long one read of git may take. */
export interface ObservedGitLimit {
  readonly timeoutMs: number;
}

/**
 * What git knows: the reads of `core/project-history`. `null` means that the
 * folder lies in no checkout. A git that gives no answer within the limit
 * throws, and then nothing is kept: the next run reads the same lines.
 */
export interface ObservedGit {
  readWorkCheckout(dir: string, limit: ObservedGitLimit): Awaitable<ObservedCheckout | null>;
  /**
   * The commits on any local branch committed at `sinceMs` or later. `dir` is
   * a working tree or the folder all trees of the repository share.
   */
  commitsSince(
    dir: string,
    sinceMs: number,
    limit: ObservedGitLimit,
  ): Awaitable<ReadonlyArray<ObservedCommit> | null>;
  /** Which of `paths` have uncommitted changes; every changed path for `null`. */
  uncommittedPaths(
    dir: string,
    paths: ReadonlyArray<string> | null,
    limit: ObservedGitLimit,
  ): Awaitable<ReadonlyArray<string> | null>;
}

/** The time of one run for git is used up ({@link OBSERVED_GIT_BUDGET_MS}). */
class GitBudgetSpentError extends Error {
  override readonly name = "GitBudgetSpentError";
}

/**
 * The reads of git of one run, which share one budget: each gets what those
 * before it left. The checkout of a folder is asked once.
 */
class BudgetedGit {
  #left: number;
  #unanswered: unknown = null;
  /** Whether git was asked in this look. */
  #asked = false;
  readonly #git: ObservedGit;
  readonly #checkouts = new Map<string, ObservedCheckout | null>();
  constructor(git: ObservedGit, budgetMs: number) {
    this.#git = git;
    this.#left = budgetMs;
  }
  get spent(): boolean {
    return this.#left < GIT_LEAST_MS;
  }
  beginLook(): void {
    this.#asked = false;
  }
  /** Whether `error` says that git was asked in this look and gave no answer, or not all, in time. */
  leftUnanswered(error: unknown): boolean {
    return error === this.#unanswered || (this.#asked && error instanceof GitBudgetSpentError);
  }
  async #ask<T>(read: (limit: ObservedGitLimit) => Awaitable<T>): Promise<T> {
    if (this.spent) throw new GitBudgetSpentError();
    this.#asked = true;
    const began = performance.now();
    try {
      return await read({ timeoutMs: Math.floor(this.#left) });
    } catch (error) {
      this.#unanswered = error;
      throw error;
    } finally {
      this.#left -= performance.now() - began;
    }
  }
  async checkoutOf(dir: string): Promise<ObservedCheckout | null> {
    const known = this.#checkouts.get(dir);
    if (known !== undefined) return known;
    const found = await this.#ask((limit) => this.#git.readWorkCheckout(dir, limit));
    this.#checkouts.set(dir, found);
    return found;
  }
  commitsSince(dir: string, since: number): Promise<ReadonlyArray<ObservedCommit> | null> {
    return this.#ask((limit) => this.#git.commitsSince(dir, since, limit));
  }
  uncommitted(
    dir: string,
    paths: ReadonlyArray<string> | null,
  ): Promise<ReadonlyArray<string> | null> {
    return this.#ask((limit) => this.#git.uncommittedPaths(dir, paths, limit));
  }
}

/**
 * The lines of a typed turn a card may show, each in the parts its private
 * regions leave: no host block, no private region, no line that held a
 * secret, and none at all when the capture boundary leaves the message out.
 */
export type ShownLines = (turn: SessionTurn) => ReadonlyArray<ShownLine>;

/** What the caller supplies. */
export interface ObservedHost {
  /** Read on from `place`, `null` for a transcript read for the first time. */
  readTranscript(path: string, place: TranscriptPlace | null): Awaitable<TranscriptRead>;
  /** The turn whose line begins at `offset`, or `null`. */
  readTurnAt(path: string, offset: number): Awaitable<SessionTurn | null>;
  /**
   * What a card may show of the messages of a session captured under
   * `settings`. Throws when those cannot be read: nothing is kept then.
   */
  shownLines(settings: ObservedSettings): Awaitable<ShownLines>;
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
  /** The settings the session of the event was captured under. */
  readonly settings: ObservedSettings;
  /** What the caller has left for git, when that is less than {@link OBSERVED_GIT_BUDGET_MS}. */
  readonly gitBudgetMs?: number;
}

/** Why the look at a session wrote nothing, or not all: a code or the name of an error, never a text. */
export interface ObservedFailure {
  readonly session: string;
  readonly reason: string;
}

export interface ObservedAnswer {
  /** How many records were looked at. */
  readonly looked: number;
  /** How many were due and wait for the next run: too many for one, or git's time was used up. */
  readonly postponed: number;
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

/** What a card says of the typed `turn`, `null` when no line of it can be quoted. */
const wordsOf = (shown: ShownLines, turn: SessionTurn): RequestWords | null =>
  requestWords(shown(turn), turn.text ?? "");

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
type PlacedWork = Pick<
  WorkPiece,
  "checkout" | "folder" | "trees" | "elsewhere" | "paths" | "commits"
>;

const within = (spans: ReadonlyArray<CommitSpan>, commit: ObservedCommit): boolean =>
  spans.some((s) => commit.committerMs >= second(s.from) && commit.committerMs <= s.to);

/** Whether the working tree with this top is still there: files a removed one left behind lie in none. */
const treeStandsAt = (top: string): boolean => existsSync(join(top, ".git"));
const treeStands = (checkout: ObservedCheckout): boolean => treeStandsAt(checkout.topLevel);
/** Where its commits are asked: in the repository when the tree is gone. */
const commitsFolder = (checkout: ObservedCheckout): string =>
  treeStands(checkout) ? checkout.topLevel : checkout.commonDir;

/** The nearest folder from `folder` upwards that git takes for the top of a working tree, `null` for none. */
function treeTopOf(folder: string): string | null {
  for (let at = folder; ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return at;
    if (dirname(at) === at) return null;
  }
}

/** Where a changed file lies, seen from the checkout `own`. */
type FilePlace =
  | { readonly tree: string | null; readonly path: string }
  /** In another repository, or in a tree git does not know any more. */
  | { readonly elsewhere: true }
  /** In no repository. */
  | null;

async function placeFile(
  git: BudgetedGit,
  own: ObservedCheckout,
  file: string,
): Promise<FilePlace> {
  const top = treeTopOf(dirname(realPathOf(file)));
  const inside = gitPathOf(own, file);
  // A tree of its own can lie inside this one. Files of a removed tree lie in none.
  if (inside !== null && (top === null || gitPathOf(own, top) === null)) {
    return { tree: null, path: inside };
  }
  if (top === null) return null;
  const checkout = await git.checkoutOf(top);
  if (checkout === null || realPathOf(checkout.commonDir) !== realPathOf(own.commonDir)) {
    return { elsewhere: true };
  }
  const path = gitPathOf(checkout, file);
  if (path === null) return null;
  return { tree: checkout.topLevel === own.topLevel ? null : checkout.topLevel, path };
}

/** The commits the calls of a turn made. */
interface RanCommits {
  /** The checkout they are in: `own`, else the first folder that has some. */
  readonly at: ObservedCheckout | null;
  readonly paths: ReadonlyArray<string>;
  /** A call made one in another repository. */
  readonly elsewhere: boolean;
}

/**
 * The commits the calls of `work` made in `own` and in the repositories of
 * `folders`. One call can commit in several, so each repository is asked once.
 */
async function commitsOf(
  git: BudgetedGit,
  work: TurnWork,
  own: ObservedCheckout | null,
  folders: ReadonlyArray<string>,
): Promise<RanCommits> {
  let at: ObservedCheckout | null = null;
  let paths: ReadonlyArray<string> = [];
  let elsewhere = false;
  if (work.commits.length === 0) return { at, paths, elsewhere };
  const asked = new Set<string>();
  for (const folder of own === null ? folders : [own, ...folders]) {
    // In the working tree of the work git has nothing to add.
    if (typeof folder === "string" && treeTopOf(realPathOf(folder)) === own?.topLevel) continue;
    // oxlint-disable-next-line no-await-in-loop -- one repository after the other, from one budget
    const checkout = typeof folder === "string" ? await git.checkoutOf(folder) : folder;
    if (checkout === null || !existsSync(commitsFolder(checkout))) continue;
    const repository = realPathOf(checkout.commonDir);
    if (asked.has(repository)) continue;
    asked.add(repository);
    // oxlint-disable-next-line no-await-in-loop -- as above
    const commits = await git.commitsSince(commitsFolder(checkout), second(work.at));
    const ran = (commits ?? []).filter((commit) => within(work.commits, commit));
    if (ran.length === 0) continue;
    if (at === null && (own === null || checkout === own)) {
      at = checkout;
      paths = ran.flatMap((commit) => commit.paths);
    } else elsewhere = true;
  }
  return { at, paths, elsewhere };
}

/**
 * Where the work of a turn lies: in `held`, the checkout of the open piece of
 * work, else in that of its first changed file that is in one, else in that
 * of the folder the session is in for work that is a commit only. `null` for
 * no work in git.
 */
async function placeWork(
  git: BudgetedGit,
  record: WorkRecord,
  work: TurnWork,
  held: ObservedCheckout | null,
): Promise<PlacedWork | null> {
  const files = work.paths.map((path) => resolve(record.cwd, path));
  let own = held;
  for (const file of files) {
    if (own !== null) break;
    const top = treeTopOf(dirname(realPathOf(file)));
    // oxlint-disable-next-line no-await-in-loop -- the first file in a checkout decides
    own = top === null ? null : await git.checkoutOf(top);
  }
  const paths = new Set<string>();
  const trees = new Set<string>();
  let elsewhere = false;
  for (const file of own === null ? [] : files) {
    // oxlint-disable-next-line no-await-in-loop -- git is asked once for each tree
    const place = await placeFile(git, own!, file);
    if (place === null) continue;
    if ("elsewhere" in place) {
      elsewhere = true;
      continue;
    }
    paths.add(place.path);
    if (place.tree !== null) trees.add(place.tree);
  }
  const [first] = paths;
  const folders = record.left === null ? [record.cwd] : [record.cwd, record.left];
  const ran = await commitsOf(git, work, own, folders);
  elsewhere ||= ran.elsewhere;
  const checkout = own ?? ran.at;
  if (checkout === null || (first === undefined && ran.at === null && !elsewhere)) return null;
  return {
    checkout,
    folder: first?.includes("/") ? dirname(first) : "",
    trees: [...trees],
    elsewhere,
    paths: [...new Set([...paths, ...ran.paths])],
    commits: ran.at === null ? [] : work.commits,
  };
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
  const trees = [...new Set([...piece.trees, ...placed.trees])];
  return {
    ...piece,
    last: Math.max(piece.last, work.n),
    trees: trees.slice(0, OTHER_TREES_MAX),
    // Of a tree the record does not name nothing is asked either.
    elsewhere: piece.elsewhere || placed.elsewhere || trees.length > OTHER_TREES_MAX,
    paths: paths.slice(0, OBSERVED_PATHS_MAX),
    more: piece.more || paths.length > OBSERVED_PATHS_MAX,
    commits: [...piece.commits, ...placed.commits].slice(-OBSERVED_PATHS_MAX),
    worked: Math.max(piece.worked, work.last),
  };
}

/** Another worker or an event changed the record while it was read on: the lines are read again. */
const RECORD_CHANGED = Symbol("record changed");

/** What a look read, for {@link settleLook}. */
interface TakenLook {
  readonly record: WorkRecord;
  /** The transcript was read to its end, or nothing was added to it for long. */
  readonly judged: boolean;
}

/** What one run needs beside a record. */
interface ObservedRun {
  readonly vault: string | null;
  readonly store: StoreHandle;
  readonly git: BudgetedGit;
  readonly context: ObservedContext;
}

/**
 * The first half of a look: read on, find the piece of work, keep the record.
 * `null` when the transcript is gone or was rewritten: the record goes and the
 * card stays; and when the transcript is not there yet. A text is why nothing
 * could be kept.
 */
async function takeLook(
  run: ObservedRun,
  record: WorkRecord,
): Promise<TakenLook | null | string | typeof RECORD_CHANGED> {
  const { host, now } = run.context;
  const storeId = run.store.storeId;
  const shown = await host.shownLines(record.settings);
  const read = await host.readTranscript(record.transcript, record.place);
  if (read.state !== "read") {
    // A host writes the first request after its hooks ran, so a transcript
    // that was never read can still come.
    if (record.place !== null) dropWorkRecord(storeId, record.session);
    return null;
  }
  const before = read.complete ? record.turns : { ...record.turns, read: null };
  const { state, work } = readTurns(before, read.turns, {
    since: record.since,
    quotable: (turn) => wordsOf(shown, turn) !== null,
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
    const placed = await placeWork(run.git, record, turn, goesOn ? piece!.checkout : null);
    if (placed === null) continue;
    if (!goesOn) {
      piece = {
        key: observedKey(record.session, turn.turn),
        first: turn.n,
        at: turn.at,
        last: turn.n,
        request: turn.request!,
        checkout: placed.checkout,
        folder: placed.folder,
        trees: [],
        elsewhere: false,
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
  const seen: WorkRecord = {
    ...record,
    place: read.place,
    turns: state,
    piece,
    changed: read.turns.length > 0 ? at : record.changed,
  };
  const next: WorkRecord = { ...seen, idle: read.whole && hasEnded(seen, at) };
  if (!keepLook(storeId, next)) return RECORD_CHANGED;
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

/**
 * Whether `piece` holds work read after its card was parked. The record as it
 * stands says when that was: another worker can have parked it since this look.
 */
function worksOn(storeId: string, session: string, piece: WorkPiece): boolean {
  const standing = readWorkRecord(storeId, session)?.piece;
  return standing?.key === piece.key && piece.worked > standing.parked;
}

/** What a settled look did. */
interface Settled {
  readonly made: string | null;
  readonly moved: string | null;
  readonly failure: string | null;
  /** The card waits for a further look: this one lost its record to another worker. */
  readonly waits?: true;
}

const NOTHING_SETTLED: Settled = Object.freeze({ made: null, moved: null, failure: null });

/** The facts that decide the column: of git, and whether the card has open children. */
interface WorkFacts {
  /** The checkout of the work is gone, as a removed worktree is. */
  readonly gone: boolean;
  /** The subject of the commit that holds the work. */
  readonly evidence: string | null;
  /** How many files of the work have uncommitted changes. */
  readonly open: number;
  /** The files of a linked tree are there, and git does not know them. */
  readonly unchecked?: true;
  /** Git gave no answer at the last look there is. */
  readonly unanswered?: true;
}

async function factsOf(host: ObservedHost, git: BudgetedGit, piece: WorkPiece): Promise<WorkFacts> {
  const { checkout } = piece;
  const lost: WorkFacts = { gone: true, evidence: null, open: 0 };
  if (!existsSync(commitsFolder(checkout))) return lost;
  const gone = !treeStands(checkout);
  const commits = await git.commitsSince(commitsFolder(checkout), second(piece.at));
  if (commits === null) return lost;
  let open = 0;
  let isChecked = true;
  // What was not committed went with a tree that is gone.
  for (const top of [checkout.topLevel, ...piece.trees].filter(treeStandsAt)) {
    // oxlint-disable-next-line no-await-in-loop -- one tree after the other, from one budget
    const files = await git.uncommitted(top, piece.more ? null : piece.paths);
    if (files === null && top === checkout.topLevel) return lost;
    if (files === null) isChecked = false;
    else open += files.length;
  }
  const work = new Set(piece.paths.map((path) => pathKey(piece.checkout, path)));
  // The author's date: a rebase of older work brings no commit of this one. A
  // commit the session itself ran counts by its own date, so an amended one does.
  const since = second(piece.at);
  const landed = commits
    .filter((c) => c.authorMs >= since || (c.committerMs >= since && within(piece.commits, c)))
    .filter((c) => c.paths.some((path) => work.has(pathKey(piece.checkout, path))))
    .toSorted((a, b) => b.committerMs - a.committerMs)
    .at(0);
  const known = { gone, open, ...(isChecked ? {} : { unchecked: true as const }) };
  if (landed === undefined) return { ...known, evidence: null };
  const subject = cutAtWord(
    host.hideSecrets(landed.subject).replace(/\s+/gu, " ").trim(),
    BOARD_LINE_MAX_CHARS,
  );
  return { ...known, evidence: subject === "" ? "a commit without a subject" : subject };
}

const counted = (n: number, one: string, more: string): string => (n === 1 ? one : `${n} ${more}`);

/** The note of a card taken to To do: why it is not done. It counts files and names none. */
function openNote(facts: WorkFacts, piece: WorkPiece, card: BoardCard): string {
  const { gone, evidence, open } = facts;
  const reasons: string[] = [];
  if (facts.unanswered === true) reasons.push("git gave no answer about its work");
  else if (open > 0) {
    reasons.push(`${counted(open, "1 changed file is", "changed files are")} not committed`);
  } else if (evidence === null) {
    reasons.push(gone ? "its working folder is gone" : "no commit holds its work");
  }
  if (facts.unchecked === true) reasons.push("a linked working tree could not be checked");
  if (piece.elsewhere) reasons.push("work in another repository was not checked");
  const children = card.openChildren.length;
  if (children > 0) reasons.push(counted(children, "a child card is open", "child cards are open"));
  return `the session ended and ${reasons.join(", and ")}`;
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
  const words = wordsOf(await context.host.shownLines(record.settings), turn);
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
  const folder = join(piece.checkout.topLevel, piece.folder);
  const from = existsSync(folder) ? folder : piece.checkout.topLevel;
  // The vault of this session: the event that brought the look may be of another one.
  const { vault, standIn } = record.settings;
  const project = resolveBoardProject(from, standIn === true ? null : vault, {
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
async function settleLook(run: ObservedRun, look: TakenLook, isLast: boolean): Promise<Settled> {
  const { record } = look;
  const { host, now } = run.context;
  const { piece } = record;
  if (piece === null) return NOTHING_SETTLED;
  const storeId = run.store.storeId;
  const board = (): LocalRead => readLocal(run.store, run.context.source.foldTopics);
  // The board is read again only after something was written or waited for.
  let local = board();
  let made: string | null = null;
  if (cardOf(local, piece.key) === null) {
    const answer = await makeCard(run, record, piece);
    if ("failure" in answer) return { ...NOTHING_SETTLED, failure: answer.failure };
    made = answer.id;
    local = board();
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
  const standing = cardOf(local, piece.key);
  if (over && standing !== null && isOpenCard(standing)) {
    try {
      facts = await factsOf(host, run.git, piece);
    } catch (err) {
      if (!isLast || !run.git.leftUnanswered(err)) return done(null, nameOf(err));
      facts = { gone: false, evidence: null, open: 0, unanswered: true };
    }
    local = board();
  }
  const card = cardOf(local, piece.key);
  if (card === null) return done(null, REFUSAL_STORE_INCOMPLETE);
  if (!isOpenCard(card)) {
    if (!piece.closed) keepPiece(storeId, record.session, piece.key, { closed: true });
    return done(null, null);
  }
  const base = {
    card: card.id,
    rule: RULE_OBSERVED,
    seen: seenFor(local, card, [GROUP_LIFECYCLE]),
  };
  let writes: BoardWrite[] = [];
  let kept: Partial<Pick<WorkPiece, "parked" | "closed">> = {};
  const committed = facts !== null && facts.evidence !== null && facts.open === 0;
  if (
    committed &&
    facts!.unchecked !== true &&
    !piece.elsewhere &&
    card.openChildren.length === 0
  ) {
    writes = [
      { kind: CARD_CLOSE_KIND, body: { ...base, reason: COLUMN_DONE, evidence: facts!.evidence! } },
    ];
    kept = { closed: true };
  } else if (ended && facts !== null) {
    if (card.column === COLUMN_DOING) {
      kept = { parked: piece.worked };
      writes = [
        { kind: CARD_NOTE_KIND, body: { ...base, remainder: openNote(facts, piece, card) } },
        { kind: CARD_MOVE_KIND, body: { ...base, to: COLUMN_TODO } },
      ];
    }
  } else if (card.column === COLUMN_TODO && worksOn(storeId, record.session, piece)) {
    writes = [{ kind: CARD_MOVE_KIND, body: { ...base, to: COLUMN_DOING } }];
  }
  if (writes.length === 0) return done(null, null);
  // Where the work stood is kept before the card is parked, so a run stopped
  // between the two does not take the parked card back for work it had seen.
  // Only a move that was written counts as a change of the record.
  if (kept.parked !== undefined) keepPiece(storeId, record.session, piece.key, kept);
  const refused = write(run, writes);
  // Another hand moved the card meanwhile: the rule leaves it, which is no failure.
  if (refused !== null) return done(null, refused === REFUSAL_OTHER_HAND ? null : refused);
  keepPiece(storeId, record.session, piece.key, kept, at);
  return done(card.id, null);
}

/** Whether a record can still change its card, or its session still work on. */
const isWatched = (record: WorkRecord): boolean =>
  !record.idle || (record.piece !== null && !record.piece.closed);

/**
 * Whether nothing of the work waits for a look: its session ended, and its
 * card is closed. `parked` is kept before the card is moved, so it does not
 * prove that the move was written.
 */
const isSettled = ({ idle, piece }: WorkRecord): boolean =>
  idle && (piece === null || piece.closed);

/** For how long `record` was not changed. */
const ageOf = (record: WorkRecord, now: number): number =>
  now - Math.max(record.changed, record.over, record.ended);

/** Whether `record` goes without a look: it expired settled, or its last look failed for long enough. */
function isGone(record: WorkRecord, now: number): boolean {
  const age = ageOf(record, now);
  if (age < OBSERVED_KEEP_MS) return false;
  const triedLast = ageOf(record, record.looked) >= OBSERVED_KEEP_MS;
  return isSettled(record) || (triedLast && age >= 2 * OBSERVED_KEEP_MS);
}

/** The marks of settings that were not there when an event was captured. */
const ABSENT_SETTINGS = ["noConfig", "noTree", "noSettings"] as const;

/**
 * The settings a record holds after an event captured under `next`: these,
 * unless some that `held` had are gone. What they left out of the words
 * before would be readable then, so the session waits for them.
 */
const settingsAfter = (held: ObservedSettings, next: ObservedSettings): ObservedSettings =>
  ABSENT_SETTINGS.some((mark) => next[mark] === true && held[mark] !== true) ? held : next;

/** The record of the event's session with what the event says, new when the session has none. */
function withEvent(
  held: WorkRecord | null,
  event: ObservedEvent,
  settings: ObservedSettings,
): WorkRecord {
  const { session, transcript, cwd } = event;
  const record =
    held !== null && held.transcript === transcript
      ? held
      : newWorkRecord(
          { session, transcript, settings, cwd, since: event.at - FIRST_SIGHT_SLACK_MS },
          NO_TURNS,
        );
  return {
    ...record,
    settings: settingsAfter(record.settings, settings),
    cwd,
    left: cwd === record.cwd ? record.left : record.cwd,
    changed: Math.max(record.changed, event.at),
    over: event.turnOver || event.sessionEnded ? Math.max(record.over, event.at) : record.over,
    ended: event.sessionEnded ? Math.max(record.ended, event.at) : record.ended,
    idle: false,
    step: record.step + 1,
  };
}

/** One look at the record of `session`, both halves; `null` when it had nothing to settle. */
async function lookAt(run: ObservedRun, session: string, isLast: boolean): Promise<Settled | null> {
  const record = beginLook(run.store.storeId, session, run.context.now.getTime());
  if (record === null) return null;
  run.git.beginLook();
  let look: Awaited<ReturnType<typeof takeLook>>;
  try {
    look = await takeLook(run, record);
  } catch (err) {
    // What was read before is settled all the same when no other look comes.
    const isOpen = record.piece !== null && !record.piece.closed;
    if (!isLast || !isOpen || !run.git.leftUnanswered(err)) throw err;
    look = { record, judged: true };
  }
  if (look === RECORD_CHANGED) return { ...NOTHING_SETTLED, waits: true };
  if (typeof look === "string") return { ...NOTHING_SETTLED, failure: look };
  return look === null ? null : settleLook(run, look, isLast);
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
    postponed: 0,
    made: [] as string[],
    moved: [] as string[],
    failed: [] as ObservedFailure[],
  };
  if (privateWithheld()) return answer;
  const store = configuredBoardStore(context.source);
  if (store === null || !boardHeld(store)) return answer;
  const storeId = store.storeId;
  if (!boardCaptureOn(store)) {
    // What happens meanwhile is not observed later either: each session is seen anew.
    dropWorkRecords(storeId);
    return answer;
  }
  const now = context.now.getTime();
  const git = new BudgetedGit(
    context.host.git,
    Math.min(OBSERVED_GIT_BUDGET_MS, context.gitBudgetMs ?? OBSERVED_GIT_BUDGET_MS),
  );
  const run: ObservedRun = { vault, store, git, context };
  let own: string | null = null;
  if (event !== null) {
    const record = withEvent(readWorkRecord(storeId, event.session), event, context.settings);
    writeWorkRecord(storeId, record);
    // The end of a turn is looked at at once: no later event may come.
    if (event.turnOver || event.sessionEnded) own = event.session;
  }
  const due: WorkRecord[] = [];
  for (const record of readWorkRecords(storeId)) {
    const { session } = record;
    try {
      if (isGone(record, now)) dropWorkRecord(storeId, session);
      else if (
        session === own ||
        (isWatched(record) && now - record.looked >= OBSERVED_LOOK_EVERY_MS)
      ) {
        due.push(record);
      }
    } catch (err) {
      answer.failed.push({ session, reason: nameOf(err) });
    }
  }
  const order = due.toSorted(
    (a, b) => Number(b.session === own) - Number(a.session === own) || a.looked - b.looked,
  );
  for (const record of order.slice(0, OBSERVED_LOOKS_MAX)) {
    if (git.spent) break;
    const { session } = record;
    const isLast = ageOf(record, now) >= OBSERVED_KEEP_MS;
    answer.looked += 1;
    try {
      // oxlint-disable-next-line no-await-in-loop -- one session after the other, under one lock
      const settled = await lookAt(run, session, isLast);
      if (settled !== null) {
        if (settled.made !== null) answer.made.push(settled.made);
        if (settled.moved !== null) answer.moved.push(settled.moved);
        if (settled.failure !== null) answer.failed.push({ session, reason: settled.failure });
      }
      const standing = isLast ? readWorkRecord(storeId, session) : null;
      const isDone = settled === null || (settled.failure === null && settled.waits !== true);
      if (standing !== null && isDone && ageOf(standing, now) >= OBSERVED_KEEP_MS) {
        dropWorkRecord(storeId, session);
      }
    } catch (err) {
      answer.failed.push({ session, reason: nameOf(err) });
    }
  }
  answer.postponed = due.length - answer.looked;
  return answer;
}
