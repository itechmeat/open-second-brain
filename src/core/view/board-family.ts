/**
 * The vault board family's one writer (change task-board, WP15; design
 * L5, D13, D19, D26 `renderBoardFamily`, D29 I6; spec board-vault-view).
 *
 *  - **Off by default.** Nothing is rendered, written or retired while the
 *    shared setting `board.vault_board` is not `on` (L5).
 *  - **From the vault audience only.** One `buildBoard(vault, { store,
 *    audience: "vault" })` per pass on the pass's own handle: the shared
 *    projected items the view's lane rule admits, never a card, a
 *    placement or any other board record (L5, D21). A projection that is
 *    `partial` defers the family whole: nothing written, nothing retired
 *    (D19.6). So does a pass whose time budget has run out; a budget that
 *    runs out while the family works defers every file not yet placed or
 *    retired (review of WP15 and WP16, finding 5).
 *  - **Never in the pages' way** (finding 2). Whatever the family throws is
 *    one `refused` line for its page in the pass's report; the pages' own
 *    results, their stats and the heartbeat are as without the family.
 *  - **Names.** The plain set, or the prefixed set for good when a plain
 *    name was a file of the user's on the first render
 *    (`chooseBoardFamilyNames`, D13 "A name already taken"); with both
 *    taken nothing is written (doctor reports `board-name-taken`). A name
 *    is taken by an entry of the view folder equal to it under the
 *    owned-path predicate's comparison (`entryTaking`, finding 6).
 *  - **A view, never an input** (D19). A file whose bytes are none of the
 *    writer's own renders is kept with the view's `ingestVersion` as a
 *    `view-replaced` version, with no record derived from it, judged by the
 *    view's own `editIsPrivate`, and written again; a private edit on a
 *    machine without the private partition is left in place, unread, and
 *    reported `refused`. A sync-conflict copy of a Markdown family file is
 *    kept the same way and taken out. A file of a family name with no
 *    render record of this store is never written over, whatever its
 *    content (finding 7). The same bytes are kept once, whichever pass sees
 *    them again.
 *  - **Records.** Each file is recorded by the view's own `view-render`
 *    record (page, checksum, size, a base blob of the text with no line
 *    keys) through `writeIntent` and `writeRender`, so the pass's
 *    `recoverIntents` recovers an interrupted render.
 *  - **Retirement, by the family alone** (D19.5). After the files are
 *    written, a project page (and, from WP16, a note) with a render record
 *    of this store that is not in the current selection is kept as above
 *    when edited, then removed; so is `board.base` while the notes are off
 *    (finding 3). Only files of the exact shapes the family writes, read in
 *    NFC. Each folder is listed once a pass.
 *
 * The only module that writes, renames or removes a path
 * `isBoardFamilyPath` accepts (I6; `board-census.test.ts`).
 */

import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";

import type { BoardAnswer, BoardFamilyNames, BoardItem } from "../board/index.ts";
import { PartitionUnavailableError } from "../store-engine/index.ts";
import { readClock } from "../store/clock-store.ts";
import {
  SETTING_BOARD_VAULT_BOARD,
  SETTING_BOARD_VAULT_CAP,
  SETTING_BOARD_VAULT_NOTES,
} from "../store/constants.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { valueCarriesPrivateRegion } from "../store/private-region.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { renderBoardBase } from "./board-base.ts";
import { pageFileInside } from "../paths/index.ts";
import { renderCardNote } from "./board-notes.ts";
import { renderBoardPage, selectBoardItems, type BoardPageLevel } from "./board-page.ts";
import { catchUpWhere, partitionRecords, type ViewCatchUp } from "../store/catch-up.ts";
import { withOwnRecord } from "./catch-up.ts";
import { VIEW_FIXED_WORDS, VIEW_RENDER_ATTEMPTS, VIEW_RENDER_KIND } from "./constants.ts";
import { VIEW_STRINGS } from "./i18n.ts";
import {
  capturePage,
  conflictCopies,
  keepOutOfView,
  NotAPageFileError,
  readPage,
  replacePage,
  type ReplaceHooks,
} from "./page-io.ts";
import { viewInputs } from "./pages.ts";
import {
  partitionFor,
  bytesSum,
  cannotStore,
  clearIntent,
  heldEditNotice,
  heldEditsDir,
  ingestVersion,
  keepVersionText,
  keptAlready,
  lastRender,
  ownSums,
  recoverable,
  replacedVersions,
  writeBase,
  writeIntent,
  writeRender,
  type RecordOptions,
  type ReplacedReason,
} from "./view-records.ts";
import {
  isMissingOperation,
  ViewOutOfTimeError,
  type ViewBoardOperations,
  type ViewTopicOperations,
} from "./ports.ts";

/** What the family needs of the view pass: its handle, its options and its catch-up. */
export interface BoardFamilyContext {
  readonly store: StoreHandle;
  readonly options: RecordOptions & {
    readonly topics: Pick<
      ViewTopicOperations,
      "foldTopics" | "isDecisionEvent" | "isTopicRecordKind"
    >;
    readonly board: ViewBoardOperations;
    readonly hooks?: ReplaceHooks;
    readonly shouldStop?: () => boolean;
    readonly readUntilMs?: number;
  };
  /** The pass's catch-up; the family replaces it after each record it writes. */
  read: ViewCatchUp;
  /** Asked before each group of writes into the view folder; throws while a migration holds it. */
  readonly admit: () => void;
  /** What the pass tells the user once. */
  readonly notices: string[];
}

/** What happened to one family file, in the shape of the view pass's page report. */
export interface BoardFamilyReport {
  readonly page: string;
  readonly status: "written" | "unchanged" | "removed" | "refused" | "busy" | "deferred";
  readonly ingested: number;
  readonly detail?: string;
}

/** What the family did in one pass. */
export interface BoardFamilyPass {
  readonly reports: ReadonlyArray<BoardFamilyReport>;
  /** Whether the family failed as a whole: its one report is then the refused line for its page. */
  readonly failed: boolean;
}

/** The cap when the setting is not set (design D14). */
const VAULT_CAP_DEFAULT = 300;

/** Errors of a file another program holds; the file is written on a later pass. */
const FILE_BUSY_CODES: ReadonlySet<string> = new Set(["EBUSY", "EPERM", "EACCES"]);

/** One family file of this pass: its page (relative to the view folder) and its text. */
interface FamilyFile {
  readonly page: string;
  readonly text: string;
}

/** The folders of this pass as listed once: path to names, none for a folder that cannot be listed. */
type Listings = Map<string, ReadonlyArray<string>>;

/** The names of the folder `dir`, listed at most once a pass (review of WP15 and WP16, finding 5). */
function listed(listings: Listings, dir: string): ReadonlyArray<string> {
  let names = listings.get(dir);
  if (names === undefined) {
    try {
      names = readdirSync(dir);
    } catch {
      names = [];
    }
    listings.set(dir, names);
  }
  return names;
}

/** The report of a file the time budget left for a later pass. */
function deferred(page: string): BoardFamilyReport {
  return { page, status: "deferred", ingested: 0, detail: "the time budget ran out" };
}

function stopped(ctx: BoardFamilyContext): boolean {
  return ctx.options.shouldStop?.() === true;
}

function hasContent(bytes: Buffer | null): bytes is Buffer {
  return bytes !== null && bytes.toString("utf8").trim() !== "";
}

function nowOf(ctx: BoardFamilyContext): number {
  return ctx.options.now?.() ?? Date.now();
}

/** The pages of every render record the pass's catch-up holds. */
function recordedPages(read: ViewCatchUp): string[] {
  return partitionRecords(read, "shared")
    .filter((record) => record.kind === VIEW_RENDER_KIND)
    .map((record) => record.body["page"])
    .filter((page): page is string => typeof page === "string");
}

/** The report of a file whose write or removal failed for a reason a later pass may not have. */
function fileFailure(page: string, err: unknown): BoardFamilyReport {
  if (err instanceof PartitionUnavailableError || err instanceof NotAPageFileError) {
    return { page, status: "refused", ingested: 0, detail: err.message };
  }
  if (FILE_BUSY_CODES.has((err as NodeJS.ErrnoException).code ?? "")) {
    return { page, status: "busy", ingested: 0, detail: (err as Error).message };
  }
  throw err;
}

/**
 * Keep `text`, bytes that are none of the writer's renders of `page`, as a
 * replaced version with no record derived from it (D19.1). The same bytes
 * seen again around one render are stored once (`keptAlready`), and a
 * conflict copy of bytes recover still lists is an old delivery, never a
 * new edit. Throws `PartitionUnavailableError` for a private verdict on a
 * machine without the private partition.
 */
function keep(ctx: BoardFamilyContext, page: string, text: string, reason: ReplacedReason): void {
  const sum = bytesSum(text);
  const nowMs = nowOf(ctx);
  if (reason === "conflict-copy") keepVersionText(ctx.store, ctx.read, page, text);
  const known =
    reason === "conflict-copy"
      ? replacedVersions(ctx.read, page).some(
          (v) => v.record.body["sum"] === sum && recoverable(v, nowMs),
        )
      : keptAlready(ctx.read, page, sum, nowMs);
  if (known) return;
  ingestVersion(ctx.store, page, text, reason, { kept: true }, ctx.options);
  ctx.read = catchUpWhere(ctx.store, viewInputs(ctx.options), ctx.options.now);
}

/** Write one family file when its bytes change, keeping whatever it replaces (D19). */
function placeFile(
  ctx: BoardFamilyContext,
  target: string,
  file: FamilyFile,
  detail: string | null,
  listings: Listings,
): BoardFamilyReport {
  const { page } = file;
  const done = (status: BoardFamilyReport["status"]): BoardFamilyReport => ({
    page,
    status,
    ingested: 0,
    ...(detail !== null ? { detail } : {}),
  });
  const path = pageFileInside(target, page);
  if (path === null) {
    return { page, status: "refused", ingested: 0, detail: "the page path leaves the view" };
  }
  const bytes = Buffer.from(file.text, "utf8");
  const sum = bytesSum(bytes);
  for (let attempt = 0; attempt < VIEW_RENDER_ATTEMPTS; attempt++) {
    const own = ownSums(ctx.read, page);
    const disk = readPage(path);
    let edited = false;
    // A file of this name that the writer never rendered is the user's,
    // whatever it holds, blank included (review of WP15 and WP16, finding 7).
    if (disk !== null && lastRender(ctx.read, page) === null) {
      return { page, status: "refused", ingested: 0, detail: "a file of the user's has this name" };
    }
    if (hasContent(disk) && !own.has(bytesSum(disk))) {
      keep(ctx, page, disk.toString("utf8"), "edit");
      edited = true;
    }
    if (page.endsWith(".md")) {
      for (const copy of conflictCopies(path, listed(listings, dirname(path)))) {
        readPage(copy);
        ctx.admit();
        const captured = capturePage(copy);
        if (captured === null) continue;
        try {
          if (hasContent(captured.bytes) && !own.has(bytesSum(captured.bytes))) {
            keep(ctx, page, captured.bytes.toString("utf8"), "conflict-copy");
            edited = true;
          }
        } catch (err) {
          captured.restore();
          throw err;
        }
        captured.discard();
      }
    }
    if (disk !== null && disk.equals(bytes)) {
      if (!own.has(sum)) {
        const intent = {
          page,
          sum,
          base: writeBase(ctx.store, page, { text: file.text, keys: [] }),
          bytes: bytes.length,
          fixed_words: VIEW_FIXED_WORDS,
        };
        ctx.read = withOwnRecord(ctx.read, "shared", writeRender(ctx.store, intent, ctx.options));
      }
      return done(edited ? "written" : "unchanged");
    }
    const intent = {
      page,
      sum,
      base: writeBase(ctx.store, page, { text: file.text, keys: [] }),
      bytes: bytes.length,
      fixed_words: VIEW_FIXED_WORDS,
    };
    ctx.admit();
    writeIntent(ctx.store, intent);
    const outcome = replacePage(path, bytes, disk, ctx.options.hooks);
    if (outcome.status === "changed") {
      clearIntent(ctx.store, page);
      continue;
    }
    const replaced = outcome.replaced;
    const raced =
      hasContent(replaced) &&
      (disk === null || !replaced.equals(disk)) &&
      !own.has(bytesSum(replaced)) &&
      !(outcome.status === "placed" && replaced.equals(bytes));
    if (raced) {
      const text = replaced.toString("utf8");
      try {
        // Kept for recovery only, a stopped brain included; one that cannot be goes back.
        partitionFor(ctx.store, text, ctx.options);
        readClock(ctx.store.deviceStateDir, ctx.store.device);
      } catch (err) {
        clearIntent(ctx.store, page);
        if (cannotStore(ctx.store, text, ctx.options)) {
          const file = outcome.undo(keepOutOfView(heldEditsDir(ctx.store)));
          if (file !== null) ctx.notices.push(heldEditNotice(page, file));
        } else {
          // Only the clock refuses it: it lies beside the page, where a later pass reads a Markdown copy.
          const copy = outcome.undo();
          if (copy !== null) {
            ctx.notices.push(
              `An edit of ${page} could not be stored for recovery, its text is in ${copy}`,
            );
          }
        }
        throw err;
      }
    }
    if (outcome.status === "placed") {
      ctx.read = withOwnRecord(ctx.read, "shared", writeRender(ctx.store, intent, ctx.options));
    }
    clearIntent(ctx.store, page);
    try {
      if (raced) keep(ctx, page, replaced.toString("utf8"), "race");
    } catch (err) {
      // The edit is stored; only the read after it ran out of time.
      if (err instanceof ViewOutOfTimeError) outcome.discard();
      throw err;
    }
    outcome.discard();
    if (outcome.status === "placed" && !raced) return done("written");
  }
  return { page, status: "busy", ingested: 0, detail: "the page kept changing during the render" };
}

/**
 * Remove the family files of `folder` that a render record of this store
 * names and this pass no longer renders, keeping an edit first (D19.5).
 * Only names of the exact shape `isShape` accepts, read in NFC.
 */
function retireFolder(
  ctx: BoardFamilyContext,
  target: string,
  folder: string,
  isShape: (name: string) => boolean,
  live: ReadonlySet<string>,
  listings: Listings,
): BoardFamilyReport[] {
  const dir = pageFileInside(target, folder);
  if (dir === null) return [];
  const reports: BoardFamilyReport[] = [];
  for (const name of listed(listings, dir).toSorted()) {
    const normal = name.normalize("NFC");
    const page = `${folder}/${normal}`;
    if (!isShape(normal) || live.has(page) || lastRender(ctx.read, page) === null) continue;
    const report = retireFile(ctx, page, join(dir, name));
    if (report !== null) reports.push(report);
  }
  return reports;
}

/**
 * Remove the family file `page` at `path`, which a render record of this
 * store names and this pass no longer renders, keeping an edit first
 * (D19.5); `null` when there is no file. Deferred when the time budget has
 * run out.
 */
function retireFile(ctx: BoardFamilyContext, page: string, path: string): BoardFamilyReport | null {
  try {
    if (stopped(ctx)) return readPage(path) === null ? null : deferred(page);
    ctx.admit();
    const captured = capturePage(path);
    if (captured === null) return null;
    try {
      if (hasContent(captured.bytes) && !ownSums(ctx.read, page).has(bytesSum(captured.bytes))) {
        keep(ctx, page, captured.bytes.toString("utf8"), "edit");
      }
    } catch (err) {
      captured.restore();
      throw err;
    }
    captured.discard();
    return { page, status: "removed", ingested: 0 };
  } catch (err) {
    if (isMissingOperation(err)) throw err;
    return fileFailure(page, err);
  }
}

/** The topic names of the pass's shared topic records without a private region (L5). */
function topicNames(ctx: BoardFamilyContext): (id: string) => string | null {
  const { topics } = ctx.options;
  const records = partitionRecords(ctx.read, "shared").filter(
    (record) => topics.isTopicRecordKind(record.kind) && !valueCarriesPrivateRegion(record.body),
  );
  const fold = topics.foldTopics(records);
  return (id) => fold.topics.get(id)?.title ?? null;
}

/** The family's files of this pass, from the one vault-audience answer. */
function familyFiles(
  ctx: BoardFamilyContext,
  answer: BoardAnswer,
  names: BoardFamilyNames,
  settings: ReturnType<typeof foldSettings>,
): FamilyFile[] {
  const strings = VIEW_STRINGS;
  const { board } = ctx.options;
  const capSetting = settingValue(settings, SETTING_BOARD_VAULT_CAP);
  const cap = typeof capSetting === "number" ? capSetting : VAULT_CAP_DEFAULT;
  // `board.vault_notes` (on by default, read only while the family is on).
  const notesOn = settingValue(settings, SETTING_BOARD_VAULT_NOTES) !== "off";
  const details = answer.details ?? new Map();
  const doneOn = (identity: string): string | null => details.get(identity)?.doneOn ?? null;
  const selection = selectBoardItems(answer.items, cap, doneOn, board);
  const topicName = topicNames(ctx);
  const noteOf = (identity: string): string =>
    `${names.cardsDir}/${board.boardNoteName(board.boardItemKey(identity))}`;
  const base = {
    storeId: ctx.store.storeId,
    about: strings.boardAbout,
    board,
    topicName,
    doneOn,
  };
  const page = (
    items: ReadonlyArray<BoardItem>,
    level: BoardPageLevel,
    notShown: number,
    up: string,
  ): string =>
    renderBoardPage({ items }, level, {
      ...base,
      notShown,
      ...(notesOn ? { noteLink: (identity: string) => `${up}${noteOf(identity)}` } : {}),
    });
  const files: FamilyFile[] = [
    { page: names.page, text: page(selection.items, { kind: "common" }, selection.notShown, "") },
  ];
  const projects = [
    ...new Set(selection.items.flatMap((item) => (item.project === null ? [] : [item.project]))),
  ].toSorted();
  for (const key of projects) {
    const all = answer.items.filter((item) => item.project === key).length;
    const shown = selection.items.filter((item) => item.project === key);
    files.push({
      page: `${names.projectsDir}/${board.projectPageName(key)}.md`,
      text: page(shown, { kind: "project", key }, all - shown.length, "../"),
    });
  }
  if (!notesOn) return files;
  for (const item of selection.items) {
    files.push({
      page: noteOf(item.identity),
      text: renderCardNote(item, {
        storeId: ctx.store.storeId,
        about: strings.boardAbout,
        board,
        topicName: item.topic === null ? null : topicName(item.topic),
        detail: details.get(item.identity) ?? null,
      }),
    });
  }
  files.push({ page: names.base, text: renderBoardBase(ctx.store.storeId, projects, board) });
  return files;
}

/** Why the family uses the prefixed names: the entries of the view folder that take the plain names. */
function prefixedDetail(
  taking: (name: string) => string | null,
  board: ViewBoardOperations,
): string {
  const plain = board.boardFamilyNames(false);
  const taken = [plain.page, plain.base, plain.cardsDir, plain.projectsDir].flatMap((name) => {
    const entry = taking(name);
    return entry === null ? [] : [entry];
  });
  return taken.length === 0
    ? "the plain names were files of the user's on the first render"
    : `the plain name ${taken.join(", ")} is a file of the user's`;
}

/**
 * Render the vault board family into the view folder `target` (see the
 * module docblock); the reports join the view pass's page reports. Never
 * throws but for an operation a caller left out and for a pass out of time:
 * any other failure in the family is one `refused` line for its page and
 * `failed`, so nothing the family does stops or changes the pages' pass
 * (review of WP15 and WP16, finding 2).
 */
export function renderBoardFamily(ctx: BoardFamilyContext, target: string): BoardFamilyPass {
  const at = { page: ctx.options.board.boardFamilyNames(false).page };
  try {
    return { reports: renderFamily(ctx, target, at), failed: false };
  } catch (err) {
    if (isMissingOperation(err) || err instanceof ViewOutOfTimeError) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    const detail = `the board failed: ${reason}`;
    return { reports: [{ page: at.page, status: "refused", ingested: 0, detail }], failed: true };
  }
}

/** The family's pass; `at.page` names the family's page once the names are chosen. */
function renderFamily(
  ctx: BoardFamilyContext,
  target: string,
  at: { page: string },
): BoardFamilyReport[] {
  const { board, topics } = ctx.options;
  const settings = foldSettings(partitionRecords(ctx.read, "shared"));
  if (settingValue(settings, SETTING_BOARD_VAULT_BOARD) !== "on") return [];
  const listings: Listings = new Map();
  const taking = board.entryTaking(listed(listings, target));
  const choice = board.chooseBoardFamilyNames(
    recordedPages(ctx.read),
    (name) => taking(name) !== null,
  );
  if (choice === null) return [];
  const { names } = choice;
  at.page = names.page;
  if (stopped(ctx)) return [deferred(names.page)];
  const answer = board.buildBoard(ctx.options.vault, {
    store: ctx.store,
    // A render takes no machine config: the lanes follow the one of the running call.
    configPath: undefined,
    foldTopics: topics.foldTopics,
    audience: "vault",
    readable: () => true,
    now: new Date(nowOf(ctx)),
    level: { kind: "common" },
    project: null,
    captureProject: null,
  });
  if ("refused" in answer) return [];
  if (answer.partial !== null) {
    const sources = answer.partial.sources.join(", ");
    return [
      {
        page: names.page,
        status: "deferred",
        ingested: 0,
        detail: `the board's sources were not read whole: ${sources}`,
      },
    ];
  }
  const detail = choice.prefixed ? prefixedDetail(taking, board) : null;
  const files = familyFiles(ctx, answer, names, settings);
  const reports: BoardFamilyReport[] = [];
  for (const [i, file] of files.entries()) {
    // The budget is asked before each file; what is left waits for a later
    // pass, and nothing is retired from a family not wholly placed.
    if (stopped(ctx)) {
      reports.push(...files.slice(i).map((rest) => deferred(rest.page)));
      return reports;
    }
    try {
      reports.push(placeFile(ctx, target, file, detail, listings));
    } catch (err) {
      if (isMissingOperation(err)) throw err;
      reports.push(fileFailure(file.page, err));
    }
  }
  const live = new Set(files.map((file) => file.page));
  reports.push(
    ...retireFolder(ctx, target, names.projectsDir, board.isProjectPageFileName, live, listings),
  );
  reports.push(...retireFolder(ctx, target, names.cardsDir, board.isBoardNoteName, live, listings));
  // board.base goes with the notes (finding 3): a base this store rendered
  // is retired while the notes are off.
  if (!live.has(names.base) && lastRender(ctx.read, names.base) !== null) {
    const path = pageFileInside(target, names.base);
    const report = path === null ? null : retireFile(ctx, names.base, path);
    if (report !== null) reports.push(report);
  }
  return reports;
}
