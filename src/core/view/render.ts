/**
 * The render pass of the view writer (design D7 "Render protocol", tasks
 * 2.8 and 2.9). Only the view writer renders; every other machine's pass
 * writes no page and names the writer.
 *
 * A pass:
 *
 *  1. catches up on every held partition (and stops when a shard could
 *     not be read: a render over a partial read could hide records);
 *  2. hands the role over when the user moved it (`writer.ts`), and waits
 *     one catch-up after a fresh claim;
 *  3. under the device-local render lock, for every page:
 *     a. compares the file on disk with the writer's own renders of it;
 *        a file that is none of them is a human edit, diffed against the
 *        merge base of the last render and stored as human records
 *        (`corrections.ts`, `view-records.ts`);
 *     b. ingests each conflict copy a sync tool made of the page the same
 *        way, then removes it;
 *     c. renders the page from the store, three-way merges base, the
 *        user's file and the render (the user wins), and writes it only
 *        when its bytes change (`page-io.ts`), re-checking right before
 *        the replacement and capturing the bytes it replaces; a racing
 *        edit in those bytes is ingested and the page rendered again;
 *     d. writes the render record with the new merge base;
 *  4. before the pages, removes the pages of a retiring folder (topics,
 *     reports, sources) the store no longer renders (a renamed, merged or
 *     undone topic, a removed report), ingesting any edit they carry
 *     first, and moves a renamed topic's companion files to its new
 *     folder;
 *  5. writes a `view-pass` heartbeat when it wrote nothing for a day.
 *
 * A missing or empty page is never read as an edit (deleting a page does
 * not retire every rule on it); it is rendered again.
 */

import { PartitionUnavailableError } from "../store/appender.ts";
import { readClock } from "../store/clock-store.ts";
import { isContentStop } from "../store/content-write-gates.ts";
import { renderBoardFamily } from "./board-family.ts";
import { withLocalLock } from "../store/local-lock.ts";
import { assertDestinationOutsideGatedVault } from "../migration-gate.ts";
import { textCarriesPrivateRegion, valueCarriesPrivateRegion } from "../store/private-region.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import {
  catchUpSettings,
  catchUpWhere,
  partitionRecords,
  withoutQuarantinedRead,
  type ViewCatchUp,
} from "../store/catch-up.ts";
import { withOwnRecord } from "./catch-up.ts";
import { VIEW_FIXED_WORDS, VIEW_RENDER_ATTEMPTS, VIEW_RENDER_KIND } from "./constants.ts";
import { VIEW_PULSE_PAGE } from "../paths/index.ts";
import {
  applyCorrections,
  foldCorrections,
  pageLines,
  reviewedEdits,
  withEarlierPages,
  withinTopics,
  additionTopics,
} from "./corrections.ts";
import { mergeEdit } from "./edit-merge.ts";
import {
  finishDefaultFolder,
  prepareDefaultFolder,
  takeDefaultFolderNotice,
} from "./default-folder.ts";
import { VIEW_STRINGS } from "./i18n.ts";
import { notePulsePageFailure, passPulsePage } from "./pulse-page.ts";
import {
  isMissingOperation,
  ViewOutOfTimeError,
  requireViewPassPorts,
  type ViewBoardOperations,
  type ViewPulseOperations,
  type ViewRuleOperations,
  type ViewTopicOperations,
} from "./ports.ts";
import { matchLines } from "./line-diff.ts";
import { lanePages } from "./lane-view-pages.ts";
import {
  capturePage,
  conflictCopies,
  keepOutOfView,
  NotAPageFileError,
  readPage,
  replacePage,
  type ReplaceHooks,
  type ReplacedPage,
  type ReplaceOutcome,
} from "./page-io.ts";
import { boardDecisions, decisionsPages } from "./decisions-page.ts";
import { aboutMePage, rulesPage } from "./rule-pages.ts";
import { withoutQuarantined } from "../store/repair-records.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { SETTING_VIEW_ABOUT_ME_LIMIT } from "../store/constants.ts";
import {
  confirmedPreferences,
  historyPages,
  sharedPreferences,
  viewEntries,
  viewInputs,
  type PageModel,
} from "./pages.ts";
import {
  assertVersionAdmitted,
  bytesSum,
  cannotStore,
  clearIntent,
  heartbeat,
  heldEditNotice,
  heldEditsDir,
  ingestedSinceLastRender,
  recoverable,
  recoveryOnlyVersions,
  replacedVersions,
  ingestVersion,
  keepVersionText,
  keptAlready,
  lastRender,
  loadBase,
  ownSums,
  pendingIntents,
  writeBase,
  writeIntent,
  writeRender,
  type RecordOptions,
  type RenderBase,
  type ReplacedReason,
  type VersionOutcome,
  VERSION_STOPPED,
} from "./view-records.ts";
import {
  readPageStats,
  sameStat,
  settledStat,
  statPage,
  writePageStats,
  type PageStats,
} from "./page-stats.ts";
import { isTopicArchivePage, pageFileInside } from "../paths/index.ts";
import type { ViewTargetOrigin } from "../paths/index.ts";
import { retirePages, type RetireContext } from "./retire.ts";
import { topicPages } from "./topic-pages.ts";
import { projectHubPages, projectHubPagesOf, weekHubs } from "./project-hubs.ts";
import { viewLinks } from "./view-links.ts";
import { topicRules, viewHeldRecords } from "./topic-held.ts";

export interface ViewPassOptions extends RecordOptions {
  /** The view folder; `null` when none is configured (nothing is written). */
  readonly target: string | null;
  /**
   * Where the target came from: `default` is the vault's own default
   * folder, the only one the release's rename may touch.
   */
  readonly targetOrigin?: ViewTargetOrigin;
  readonly hooks?: ReplaceHooks;
  /**
   * Asked before each page: `true` stops the pass there and reports the
   * remaining pages as deferred (a hook's time budget). The pass only
   * ever stops between pages.
   */
  readonly shouldStop?: () => boolean;
  /**
   * The epoch millisecond, on the pass's clock (`now`), at which a hook's
   * time budget ends; set with {@link shouldStop}. The pulse board's
   * refresh waits for its lock only until then.
   */
  readonly deadlineMs?: number;
  /**
   * The epoch millisecond, on the pass's clock, past which a read of the
   * store ends the pass with an error ({@link viewInputs}): for a pass that
   * must not outlive the render lock.
   */
  readonly readUntilMs?: number;
  /**
   * The machine config of the pass's caller, which the pulse board's
   * refresh reads (its page goes to the pass's own folder either way).
   */
  readonly configPath?: string;
  /** The pulse board's view and launch operations, supplied by host or entry code. */
  readonly pulse: ViewPulseOperations;
  /** What the pages of the task board take from the board module. */
  readonly board: ViewBoardOperations;
  /** What the pages of the rules take from the rules module. */
  readonly rules: ViewRuleOperations;
  /** What the pages and the writer role take from the topics module. */
  readonly topics: ViewTopicOperations;
}

/** What happened to one page. */
export interface PageReport {
  readonly page: string;
  readonly status:
    | "written"
    | "unchanged"
    | "removed"
    | "refused"
    | "busy"
    | "base-pending"
    | "deferred";
  /** Human records written from edits of this page. */
  readonly ingested: number;
  readonly detail?: string;
}

export type ViewPassReport =
  | { readonly status: "incomplete-read"; readonly shards: ReadonlyArray<string> }
  | { readonly status: "no-writer" }
  | { readonly status: "not-writer"; readonly writer: string }
  | { readonly status: "released"; readonly to: string }
  | { readonly status: "waiting-for-claim" }
  | { readonly status: "no-target" }
  | {
      readonly status: "rendered";
      readonly pages: ReadonlyArray<PageReport>;
      /**
       * What the user reads once: the old view folder keeps a file of their
       * own, or a private edit is kept in a file of this device.
       */
      readonly notice?: string;
    };

/**
 * Every page the store renders to now, with the user's corrections
 * applied. `now` is the render's clock: the decisions page holds the
 * decisions of a window before it.
 */
export function buildPages(
  store: StoreHandle,
  read: ViewCatchUp,
  ruleOperations: ViewRuleOperations,
  topicOperations: ViewTopicOperations,
  pulseOperations: ViewPulseOperations,
  now: number = Date.now(),
): Map<string, PageModel> {
  // What a content repair holds in quarantine (a test run's samples)
  // leaves every page (`repairs/records.ts`); nothing is deleted.
  const shared = withoutQuarantined(partitionRecords(read, "shared"));
  const strings = VIEW_STRINGS;
  const all = sharedPreferences(shared);
  const prefs = confirmedPreferences(all);
  // The decision page titles of this read, for every page that names a
  // decision: every shared version folded, none when the read missed one
  // (`topics/decision-titles.ts`).
  // The read without what the quarantine hides: a held decision page lends
  // no title to the pages either.
  const titles = topicOperations.decisionTitlesOfCatchUp(
    { ...read, records: new Map([["shared", shared] as const]) },
    ["shared"],
  );
  const entries = viewEntries(shared, all, titles, topicOperations);
  // Topic records, corrections and additions that carry a `<private>`
  // region stay off the pages, as every other record family's do.
  const plain = shared.filter((r) => !valueCarriesPrivateRegion(r.body));
  const owners = additionTopics(plain);
  const corrections = foldCorrections(plain, owners);
  // A topic shows the decisions it holds as decision items, derived from
  // the same shared records (`topics/held-decisions.ts`).
  const topics = topicOperations.withHeldDecisions(
    topicOperations.foldTopics(plain),
    plain,
    new Set(),
    titles,
  );
  // A topic page lists the notes and signals it holds (`topic-held.ts`),
  // none a content repair holds in quarantine, so none is counted either.
  const records = viewHeldRecords(withoutQuarantinedRead(read), topics, topicOperations);
  // Rules stand on the rules page: a topic page counts them, and never
  // shows an item a model derived from one. The full read names the rule
  // sources, failing closed: a quarantined rule still hides its items.
  const rules = topicRules(read, topics, records);
  // Whom each rule is about, from the shared records with no private
  // region, as every other family the pages show.
  const subjects = ruleOperations.foldRuleSubjects(plain);
  const limit = settingValue(
    foldSettings(
      shared.filter(
        (r) => r.kind === "setting-set" || r.kind === "setting-unset" || r.kind === "setting-entry",
      ),
    ),
    SETTING_VIEW_ABOUT_ME_LIMIT,
  );
  // The links that carry meaning between the pages (`view-links.ts`):
  // topic and weeks, week and topics, decision and topic. None from About
  // me or the rules page, and no index that links every topic.
  const folders = topicOperations.topicFolders(topics);
  const links = viewLinks(entries, topics, folders, topicOperations);
  // One hub per project its shared topics name, linked from its topics
  // and from the weeks they touch (change topics-by-project).
  const hubs = projectHubPages(topics, topicOperations);
  const models = [
    aboutMePage(
      store.storeId,
      prefs,
      subjects,
      ruleOperations,
      strings,
      typeof limit === "number" ? limit : 40,
    ),
    rulesPage(store.storeId, prefs, subjects, ruleOperations, strings),
    ...decisionsPages(
      store.storeId,
      entries,
      boardDecisions(shared, now, pulseOperations),
      strings,
      now,
      links.decisionTopic,
    ),
    ...historyPages(
      store.storeId,
      entries,
      strings,
      links.weekTopics,
      weekHubs(links.weekTopics, topics, hubs),
    ),
    ...topicPages(store.storeId, topics, strings, topicOperations, {
      records,
      rules,
      weeks: links.topicWeeks,
      hubs,
    }),
    ...projectHubPagesOf({
      topics: topicOperations,
      storeId: store.storeId,
      fold: topics,
      folders,
      hubs,
      entries,
      decisionTopic: links.decisionTopic,
      topicWeeks: links.topicWeeks,
      strings,
      now,
    }),
    ...lanePages(store.storeId, shared, strings),
  ];
  const carried = withinTopics(
    withEarlierPages(corrections, earlierTopicPaths(shared, models), owners),
    new Map(models.flatMap((m) => (m.topic === undefined ? [] : [[m.page, m.topic] as const]))),
    owners,
  );
  return new Map(models.map((m) => [m.page, applyCorrections(m, carried)]));
}

/**
 * Per live topic page, the other paths the render records name for the
 * same topic and the same kind of page (main page or archive): the names
 * an earlier build gave it. What the user added or hid there is carried
 * to the page under its new name (`corrections.ts` `withEarlierPages`).
 */
function earlierTopicPaths(
  shared: ReadonlyArray<StoreRecord>,
  models: ReadonlyArray<PageModel>,
): Map<string, string[]> {
  const live = new Map<string, string>();
  for (const model of models) {
    if (model.topic !== undefined) {
      live.set(`${model.topic}\u0000${isTopicArchivePage(model.page)}`, model.page);
    }
  }
  const out = new Map<string, string[]>();
  for (const record of shared) {
    if (record.kind !== VIEW_RENDER_KIND) continue;
    const page = record.body["page"];
    const topic = record.body["topic"];
    if (typeof page !== "string" || typeof topic !== "string") continue;
    const target = live.get(`${topic}\u0000${isTopicArchivePage(page)}`);
    if (target === undefined || target === page) continue;
    const list = out.get(target) ?? [];
    if (!list.includes(page)) list.push(page);
    out.set(target, list);
  }
  return out;
}

function textOf(lines: ReadonlyArray<string>): string {
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

function hasContent(bytes: Buffer | null): bytes is Buffer {
  return bytes !== null && pageLines(bytes.toString("utf8")).some((l) => l.trim() !== "");
}

interface PageContext {
  readonly store: StoreHandle;
  readonly options: ViewPassOptions;
  read: ViewCatchUp;
  /** The pages as `read` renders them; dropped when an ingest changes the records. */
  models?: Map<string, PageModel>;
  /** Device-local stats of the pages as the writer last left them. */
  readonly stats: PageStats;
  /** The first refusal of a stopped brain: the pass renders the other pages, then fails with it. */
  stopped?: Error;
  /**
   * Asked before each group of writes into the view folder: throws while a
   * migration holds the vault around it, also one that began during the pass.
   */
  readonly admit: () => void;
  /** What this pass tells the user once ({@link heldEditNotice}). */
  readonly notices: string[];
}

/** The pass's clock, in ms. */
function nowOf(ctx: PageContext): number {
  return (ctx.options.now ?? Date.now)();
}

function modelOf(ctx: PageContext, page: string): PageModel | undefined {
  ctx.models ??= buildPages(
    ctx.store,
    ctx.read,
    ctx.options.rules,
    ctx.options.topics,
    ctx.options.pulse,
    nowOf(ctx),
  );
  return ctx.models.get(page);
}

/**
 * The no-change case without reading the page: its file is exactly as the
 * writer left it (same size, modification and change time, file id), that
 * text is the last render, no conflict copy exists, and the page would
 * render to the same bytes.
 */
function unchangedByStat(ctx: PageContext, page: string, path: string): boolean {
  const cached = ctx.stats.get(page);
  const last = lastRender(ctx.read, page);
  if (cached === undefined || last === null || last.record.body["sum"] !== cached.sum) return false;
  // A page whose last render is not this release's is read once more, so
  // the render can vouch for its bytes (`fixed_words`).
  if (last.record.body["fixed_words"] !== VIEW_FIXED_WORDS) return false;
  if (!sameStat(cached, statPage(path)) || conflictCopies(path).length > 0) return false;
  const model = modelOf(ctx, page);
  return model !== undefined && bytesSum(textOf(model.lines.map((l) => l.text))) === cached.sum;
}

/** Whether recover still lists a version of `page` with the checksum `sum`. */
function stillListed(ctx: PageContext, page: string, sum: string): boolean {
  return replacedVersions(ctx.read, page).some(
    (v) => v.record.body["sum"] === sum && recoverable(v, nowOf(ctx)),
  );
}

/** Store a version that is not the writer's own render; returns the records written. */
function ingest(
  ctx: PageContext,
  page: string,
  base: RenderBase | null,
  text: string,
  reason: ReplacedReason,
): { records: number; isPrivate: boolean; refused: boolean; detail?: string } {
  // The same bytes seen twice (a conflict copy of an edit already read, a
  // race that delivered them again) are stored once.
  // Bytes once kept for recovery only (refused, kept whole from a page of
  // an earlier version, or found where no render had been) stay so,
  // whatever renders came since: they are never read as an edit again.
  // On the page itself, later, they are the owner's once more and are kept
  // once more, so the newest kept version is the one the owner made last;
  // a conflict copy of them is an old delivery while recover lists them.
  // An edit a stop kept was never judged: back on the page, it is read.
  const sum = bytesSum(text);
  if (reason === "conflict-copy") keepVersionText(ctx.store, ctx.read, page, text);
  const known = recoveryOnlyVersions(ctx.read, page).get(sum);
  const putBack = known?.refused === VERSION_STOPPED && reason !== "conflict-copy";
  const kept = putBack ? undefined : known;
  if (
    kept !== undefined &&
    (keptAlready(ctx.read, page, sum, nowOf(ctx)) ||
      (reason === "conflict-copy" && stillListed(ctx, page, sum)))
  ) {
    return {
      records: 0,
      isPrivate: kept.partition === "private",
      refused: true,
      ...(kept.refused !== null ? { detail: kept.refused } : {}),
    };
  }
  const seen = kept === undefined ? ingestedSinceLastRender(ctx.read, page).get(sum) : undefined;
  if (seen !== undefined) return { records: 0, isPrivate: seen === "private", refused: false };
  // An edit that cannot be trusted line by line (`reviewedEdits`) is kept
  // as bytes only (`view-replaced`, recoverable), never as human records;
  // the render report says why. An edit of a page whose render is not
  // proven this release's (no `fixed_words` stamp) is never read at all.
  // Bytes no render stood under (a page or a copy met before the page's
  // first render) are never read either: kept for recovery only.
  const reviewed =
    kept !== undefined || base === null || reason === "foreign"
      ? null
      : reviewedEdits(page, pageLines(base.text), base.keys, pageLines(text), ctx.options.topics, {
          earlierVersion: base.ownFixedWords !== true,
        });
  const detail = reviewed?.detail ?? kept?.refused ?? null;
  const outcome: VersionOutcome =
    reviewed === null
      ? { kept: true, ...(kept !== undefined && detail !== null ? { refused: detail } : {}) }
      : reviewed.refusal !== null
        ? { kept: true, ...(detail !== null ? { refused: detail } : {}) }
        : { read: reviewed.records };
  const done = ingestVersion(ctx.store, page, text, reason, outcome, ctx.options);
  ctx.read = catchUpWhere(ctx.store, viewInputs(ctx.options), ctx.options.now);
  delete ctx.models;
  return {
    records: done.records,
    isPrivate: done.partition === "private",
    refused: kept !== undefined || (reviewed !== null && reviewed.refusal !== null),
    ...(detail !== null ? { detail } : {}),
  };
}

function renderOnePage(ctx: PageContext, page: string, path: string): PageReport {
  if (unchangedByStat(ctx, page, path)) return { page, status: "unchanged", ingested: 0 };
  // The observation clock: wall-clock time (not the pass clock, it is
  // compared with file times), captured before this pass reads or writes
  // the page. A stat taken later proves the bytes only if the page's times
  // are older than this by the racy window: a clock read after the render
  // could be past a same-size edit that landed between the read and the
  // stat, and would vouch for it as the writer's own render.
  const observedAtMs = Date.now();
  const report = renderPageNow(ctx, page, path);
  const stat = statPage(path);
  const last = lastRender(ctx.read, page);
  // Cached only when this pass left the writer's own render on disk: a
  // page left as found (its base not synced, refused, busy) must be read
  // again next pass, or an edit on it would never be ingested. A stat
  // too recent to vouch for the bytes is not kept either: an edit saved
  // at the same size in the same tick of the volume's clock keeps it.
  const settled = report.status === "written" || report.status === "unchanged";
  if (stat !== null && last !== null && settled && settledStat(stat, observedAtMs)) {
    ctx.stats.set(page, { ...stat, sum: last.record.body["sum"] as string });
  } else {
    ctx.stats.delete(page);
  }
  return report;
}

function renderPageNow(ctx: PageContext, page: string, path: string): PageReport {
  const details: string[] = [];
  const report = renderPageAttempts(ctx, page, path, details);
  if (details.length === 0) return report;
  const said = [...(report.detail !== undefined ? [report.detail] : []), ...new Set(details)];
  return { ...report, detail: said.join("; ") };
}

function renderPageAttempts(
  ctx: PageContext,
  page: string,
  path: string,
  details: string[],
): PageReport {
  let ingested = 0;
  for (let attempt = 0; attempt < VIEW_RENDER_ATTEMPTS; attempt++) {
    ctx.admit();
    const last = lastRender(ctx.read, page);
    const base = last === null ? null : loadBase(ctx.store, last);
    if (last !== null && base === null) {
      return { page, status: "base-pending", ingested, detail: "the merge base has not synced" };
    }
    const own = ownSums(ctx.read, page);
    const disk = readPage(path);
    let edited = false;
    let privateEdit = false;
    if (hasContent(disk) && !own.has(bytesSum(disk))) {
      const done = ingest(ctx, page, base, disk.toString("utf8"), base ? "edit" : "foreign");
      ingested += done.records;
      if (done.detail !== undefined) details.push(done.detail);
      // A refused edit is not merged: the page is rendered back whole.
      edited = base !== null && !done.refused;
      privateEdit = done.isPrivate;
    }
    for (const copy of conflictCopies(path)) {
      // A name that is not a regular file (a folder, a link) is refused
      // where it is. A copy is taken out of its name before it is read: one
      // a sync tool writes again meanwhile is left for the next pass.
      readPage(copy);
      ctx.admit();
      const captured = capturePage(copy);
      if (captured === null) continue;
      try {
        if (hasContent(captured.bytes) && !own.has(bytesSum(captured.bytes))) {
          const done = ingest(ctx, page, base, captured.bytes.toString("utf8"), "conflict-copy");
          ingested += done.records;
          if (done.detail !== undefined) details.push(done.detail);
          privateEdit ||= done.isPrivate;
        }
      } catch (err) {
        captured.restore();
        throw err;
      }
      captured.discard();
    }
    const model = modelOf(ctx, page);
    if (model === undefined) return { page, status: "unchanged", ingested };
    const rendered = model.lines.map((l) => l.text);
    let lines = rendered;
    if (edited && !privateEdit && base !== null) {
      const baseLines = pageLines(base.text);
      lines = mergeEdit(
        baseLines,
        base.keys,
        pageLines(disk!.toString("utf8")),
        rendered,
        model.lines.map((l) => l.key),
      );
      if (textCarriesPrivateRegion(textOf(lines))) lines = rendered;
    }
    const match = matchLines(lines, rendered);
    const keys = lines.map((_, i) => (match[i]! >= 0 ? model.lines[match[i]!]!.key : null));
    const text = textOf(lines);
    const bytes = Buffer.from(text, "utf8");
    const intent = {
      page,
      ...(model.topic !== undefined ? { topic: model.topic } : {}),
      sum: bytesSum(bytes),
      base: writeBase(ctx.store, page, { text, keys }),
      bytes: bytes.length,
      fixed_words: VIEW_FIXED_WORDS,
    };
    if (disk !== null && disk.equals(bytes)) {
      // Already on disk: an edit the render now matches still needs its base
      // recorded, and bytes an earlier version rendered that this release
      // renders the same are vouched for, with no rewrite, so the page counts
      // as this release's from now on.
      if (!own.has(intent.sum) || base?.ownFixedWords !== true) {
        ctx.read = withOwnRecord(ctx.read, "shared", writeRender(ctx.store, intent, ctx.options));
      }
      return { page, status: edited ? "written" : "unchanged", ingested };
    }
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
      try {
        assertVersionAdmitted(ctx.store, replaced.toString("utf8"), ctx.options);
        // The clock read at the start of the pass may be damaged by now.
        readClock(ctx.store.deviceStateDir, ctx.store.device);
      } catch (err) {
        // The raced page goes back under its name, and no render is
        // recorded over it. The intent stays when it does not: the next
        // pass tells by it whether the page is our render.
        const back = returnRacedPage(ctx, page, path, bytes, outcome, base, isContentStop(err));
        if (back.returned) clearIntent(ctx.store, page);
        if (back.aside.length > 0 && err instanceof Error) {
          const note = `; an edit of ${page} could not be stored for recovery, its text is in ${back.aside.join(", ")}`;
          err.message += note;
          // The pass fails with the first refusal, which then names every such file.
          if (ctx.stopped !== undefined) ctx.stopped.message += note;
        }
        throw err;
      }
    }
    if (outcome.status === "placed") {
      ctx.read = withOwnRecord(ctx.read, "shared", writeRender(ctx.store, intent, ctx.options));
    }
    clearIntent(ctx.store, page);
    try {
      if (raced) {
        const done = ingest(ctx, page, base, replaced.toString("utf8"), "race");
        ingested += done.records;
        if (done.detail !== undefined) details.push(done.detail);
      }
    } catch (err) {
      // The edit is stored; only the read after it ran out of time.
      if (err instanceof ViewOutOfTimeError) outcome.discard();
      throw err;
    }
    outcome.discard();
    if (outcome.status === "placed" && !raced) return { page, status: "written", ingested };
  }
  return { page, status: "busy", ingested, detail: "the page kept changing during the render" };
}

/**
 * Put the raced page `outcome` captured back over our render `ours`, when
 * it may not be stored: the brain is `stopped`, the saved clock is damaged,
 * or this machine lacks the private partition the edit belongs to. No edit
 * is lost and the newest one stands on the page: an edit saved over the one
 * going back takes its place.
 * Every edit the page does not hold at the end is kept for recovery on a
 * stopped brain, the one kind of version it stores. One this machine can
 * never store goes to a file of this device, out of the view, and the pass
 * says so once; any other lies beside the page as a conflict copy, which a
 * later pass reads. Answers whether an edit stands under the page's name
 * again, and those copies.
 */
function returnRacedPage(
  ctx: PageContext,
  page: string,
  path: string,
  ours: Buffer,
  outcome: ReplacedPage & { readonly status: "placed" | "lost-race" },
  base: RenderBase | null,
  stopped: boolean,
): { readonly returned: boolean; readonly aside: ReadonlyArray<string> } {
  const edits: ReplacedPage[] = [outcome]; // oldest first
  let standing = ours;
  let placing = outcome.status === "placed";
  for (let attempt = 0; placing && attempt < VIEW_RENDER_ATTEMPTS; attempt++) {
    const newest = edits.at(-1)!.replaced!;
    let back: ReplaceOutcome;
    try {
      back = replacePage(path, newest, standing, ctx.options.hooks);
    } catch {
      break; // what stands there, or what another program put there, keeps the name
    }
    if (back.status === "changed") break;
    const found = back.replaced;
    placing = false;
    if (hasContent(found) && !found.equals(standing) && !found.equals(newest)) {
      edits.push(back);
      standing = newest;
      placing = back.status === "placed";
    } else {
      back.discard();
    }
  }
  let onPage: Buffer | null = null;
  try {
    onPage = readPage(path);
  } catch {
    // Not readable now: every edit is kept, one of them perhaps twice.
  }
  let returned = false;
  const aside: string[] = [];
  for (const edit of edits) {
    if (onPage !== null && edit.replaced!.equals(onPage)) {
      returned = true;
      edit.discard();
    } else if (stopped && keepForRecovery(ctx, page, edit.replaced!, base)) {
      edit.discard();
    } else if (cannotStore(ctx.store, edit.replaced!.toString("utf8"), ctx.options)) {
      // As a conflict copy it would be refused, and hold the page back, at every later pass.
      const file = edit.setAside(keepOutOfView(heldEditsDir(ctx.store)));
      ctx.notices.push(heldEditNotice(page, file));
    } else {
      aside.push(edit.setAside());
    }
  }
  return { returned, aside };
}

/**
 * Keep `bytes` for `o2b view recover`; whether they were stored. An edit
 * the pass would have judged line by line is marked as one the stop kept,
 * so its owner can put it back; any other stays for recovery only, as the
 * pass would have kept it.
 */
function keepForRecovery(
  ctx: PageContext,
  page: string,
  bytes: Buffer,
  base: RenderBase | null,
): boolean {
  const text = bytes.toString("utf8");
  const kept = recoveryOnlyVersions(ctx.read, page).get(bytesSum(text));
  const refused =
    kept !== undefined ? kept.refused : base?.ownFixedWords === true ? VERSION_STOPPED : null;
  try {
    const outcome = { kept: true, ...(refused !== null ? { refused } : {}) } as const;
    ingestVersion(ctx.store, page, text, "race", outcome, ctx.options);
    return true;
  } catch {
    return false;
  }
}

/** Write the render records a dead pass left only as intents. */
function recoverIntents(ctx: PageContext, target: string): void {
  let wrote = false;
  for (const intent of pendingIntents(ctx.store)) {
    const path = pageFileInside(target, intent.page);
    let disk: Buffer | null = null;
    try {
      disk = path === null ? null : readPage(path);
    } catch (err) {
      if (!(err instanceof NotAPageFileError)) throw err;
    }
    const recorded = ownSums(ctx.read, intent.page).has(intent.sum);
    if (disk !== null && bytesSum(disk) === intent.sum && !recorded) {
      writeRender(ctx.store, intent, ctx.options);
      wrote = true;
    }
    clearIntent(ctx.store, intent.page);
  }
  // Read again only when a render record was written: the pass's own read
  // (taken under the render lock) already holds everything else, and a
  // second whole-store read cost a large store as much as the first.
  if (wrote) ctx.read = catchUpWhere(ctx.store, viewInputs(ctx.options), ctx.options.now);
}

/** Errors of a page another program holds; the page is rendered on a later pass. */
const PAGE_BUSY_CODES: ReadonlySet<string> = new Set(["EBUSY", "EPERM", "EACCES"]);

function renderPages(ctx: PageContext, target: string): PageReport[] {
  recoverIntents(ctx, target);
  const reports: PageReport[] = [];
  ctx.models ??= buildPages(
    ctx.store,
    ctx.read,
    ctx.options.rules,
    ctx.options.topics,
    ctx.options.pulse,
    nowOf(ctx),
  );
  const retire: RetireContext = {
    store: ctx.store,
    read: () => ctx.read,
    models: () =>
      (ctx.models ??= buildPages(
        ctx.store,
        ctx.read,
        ctx.options.rules,
        ctx.options.topics,
        ctx.options.pulse,
        nowOf(ctx),
      )),
    stats: ctx.stats,
    admit: ctx.admit,
    ingest: (page, base, text, reason) => ingest(ctx, page, base, text, reason).records,
  };
  const failure = (page: string, err: unknown): PageReport => {
    if (!isContentStop(err)) return pageFailure(page, err);
    ctx.stopped ??= err;
    return { page, status: "refused", ingested: 0, detail: err.message };
  };
  reports.push(...retirePages(retire, target, failure, ctx.options.shouldStop));
  ctx.models ??= buildPages(
    ctx.store,
    ctx.read,
    ctx.options.rules,
    ctx.options.topics,
    ctx.options.pulse,
    nowOf(ctx),
  );
  // The page list of this pass: an ingest may rebuild the models, and a
  // page it renamed is retired by the next pass.
  for (const page of ctx.models.keys()) {
    if (ctx.options.shouldStop?.() === true) {
      reports.push({ page, status: "deferred", ingested: 0, detail: "the time budget ran out" });
      continue;
    }
    // A page whose folder is a link (or leads out of the view) is never written.
    const path = pageFileInside(target, page);
    if (path === null) {
      reports.push({
        page,
        status: "refused",
        ingested: 0,
        detail: "the page path leaves the view",
      });
      continue;
    }
    try {
      reports.push(renderOnePage(ctx, page, path));
    } catch (err) {
      reports.push(failure(page, err));
    }
  }
  return reports;
}

/** The report of a page whose render or removal failed for a reason a later pass may not have. */
function pageFailure(page: string, err: unknown): PageReport {
  if (isMissingOperation(err)) throw err;
  if (err instanceof PartitionUnavailableError || err instanceof NotAPageFileError) {
    return { page, status: "refused", ingested: 0, detail: err.message };
  }
  if (PAGE_BUSY_CODES.has((err as NodeJS.ErrnoException).code ?? "")) {
    // Windows refuses to rename a page another program holds open.
    return { page, status: "busy", ingested: 0, detail: (err as Error).message };
  }
  throw err;
}

/**
 * The pulse board's page in this pass (design D6): the board's
 * snapshot refreshed as the view writer, into the pass's folder and with
 * the pass's machine config, then the page rewritten when its bytes differ
 * from the render. A pass already told to stop renders nothing, and one
 * with a deadline waits for the refresh lock only until it (then it takes
 * the snapshot on disk), and for the page lock only for what is left of
 * it. A board stream that cannot be read whole renders
 * nothing; a failure is noted and never fails the pass. Returns the
 * page's report line only when a note of the person's own holds its path
 * (`refused`, the page not written), else `null`.
 */
function renderBoardPage(
  store: StoreHandle,
  options: ViewPassOptions,
  target: string,
  stats: PageStats,
): PageReport | null {
  if (options.shouldStop?.() === true) return null;
  try {
    const now = options.now ?? Date.now;
    const budgetMs =
      options.deadlineMs === undefined ? undefined : Math.max(0, options.deadlineMs - now());
    const started = now();
    const board = options.pulse.refreshPulse(store, {
      now,
      view: options.pulse,
      viewWriter: true,
      viewTarget: target,
      ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
      ...(budgetMs !== undefined ? { budgetMs } : {}),
    });
    if (board.incomplete.length === 0) {
      // The page lock too waits only for what is left of the budget.
      const left = budgetMs === undefined ? undefined : Math.max(0, budgetMs - (now() - started));
      const detail = passPulsePage(
        store,
        target,
        board.snapshot,
        stats,
        () => options.pulse.readPulseSnapshot(store),
        options.pulse,
        left,
      );
      if (detail !== null) {
        return { page: VIEW_PULSE_PAGE, status: "refused", ingested: 0, detail };
      }
    }
  } catch (err) {
    if (isMissingOperation(err)) throw err;
    notePulsePageFailure(store, err);
  }
  return null;
}

/**
 * One render pass on this machine. A view folder inside a vault a migration
 * holds is refused with the gate's own error before anything is written, and
 * the gate is asked again before each group of writes: a migration that
 * begins during the pass gets no page written after it began, the pass fails
 * with that error, and the next pass after the migration renders the rest.
 */
export function runViewPass(store: StoreHandle, options: ViewPassOptions): ViewPassReport {
  requireViewPassPorts(options, "runViewPass");
  const { topics } = options;
  // The writer records first: a machine that is not the writer reads
  // nothing else.
  const settings = catchUpSettings(store, options.now);
  if (settings === null) return { status: "incomplete-read", shards: ["shared/settings"] };
  const state = topics.foldViewWriter(settings);
  if (state.writer === null) return { status: "no-writer" };
  if (state.writer !== store.device) return { status: "not-writer", writer: state.writer };
  // A page is written before its record: a clock that cannot stamp the
  // record refuses the pass here, or the page would read as a human edit.
  readClock(store.deviceStateDir, store.device);
  const to = topics.releaseIfRequested(store, state, options);
  if (to !== null) return { status: "released", to };
  if (!topics.claimSettled(store, state)) return { status: "waiting-for-claim" };
  const admit = (): void => {
    if (options.target !== null) assertDestinationOutsideGatedVault(options.target);
  };
  admit();
  return withLocalLock(topics.renderLockTarget(store), (): ViewPassReport => {
    // Asked again under the lock: another pass may have handed the role
    // over while this one waited, and no render starts after a release.
    const settled = catchUpSettings(store, options.now);
    if (settled === null) return { status: "incomplete-read", shards: ["shared/settings"] };
    const current = topics.foldViewWriter(settled);
    if (current.writer !== store.device) {
      return current.writer === null
        ? { status: "no-writer" }
        : { status: "not-writer", writer: current.writer };
    }
    const handed = topics.releaseIfRequested(store, current, options);
    if (handed !== null) return { status: "released", to: handed };
    // The catch-up is taken under the lock too: a pass that rendered while
    // this one waited wrote render records a read from before the wait
    // would not know, and its pages would then read as a human edit.
    const read = catchUpWhere(store, viewInputs(options), options.now);
    if (read.unreadable.length > 0) {
      return { status: "incomplete-read", shards: read.unreadable.map((s) => s.path) };
    }
    const ctx: PageContext = {
      store,
      options,
      read,
      stats: readPageStats(store),
      admit: () => {
        try {
          admit();
        } catch (err) {
          if (err instanceof Error) ctx.stopped ??= err;
          throw err;
        }
      },
      notices: [],
    };
    try {
      return renderView(ctx, options.target);
    } catch (caught) {
      // A refusal outlives the time that ran out after it: it may name the file of an edit.
      const err = caught instanceof ViewOutOfTimeError ? (ctx.stopped ?? caught) : caught;
      // The pass ends in an error, which then carries what the user reads once.
      if (err instanceof Error && ctx.notices.length > 0) {
        err.message = [err.message, ...ctx.notices].join(". ");
      }
      throw err;
    }
  });
}

/** Whether the default folder may be settled now; a migration's gate leaves it to a later pass. */
function settlesFolder(ctx: PageContext): boolean {
  try {
    ctx.admit();
    return true;
  } catch {
    return false; // the pass fails with this refusal at its end
  }
}

/** The pass of a machine that writes the view, from the read of `ctx`, under the render lock. */
function renderView(ctx: PageContext, target: string | null): ViewPassReport {
  const { store, options } = ctx;
  // The default folder of an earlier release is renamed by the machine
  // that writes the view, before the pages are rendered (the pages go
  // into the new folder) and settled after it (an old folder that
  // arrived by sync is removed then).
  const defaultFolder = target !== null && options.targetOrigin === "default" ? target : null;
  if (defaultFolder !== null) {
    ctx.admit();
    prepareDefaultFolder(defaultFolder);
  }
  const pages = target === null ? [] : renderPages(ctx, target);
  // The board family throws for no failure of its own, only for a pass that
  // ends (out of time): a family that failed as a whole is one refused line,
  // and the pages' stats and heartbeat are as without it (review of WP15 and
  // WP16, finding 2).
  const family = target === null ? null : renderBoardFamily(ctx, target);
  const reports = family === null ? pages : [...pages, ...family.reports];
  // The pulse board's page: no page model (an edit of it is never
  // ingested), rendered before the default folder is settled, so the new
  // folder holds it; kept out of `pages`, so an idle pass stays idle. Its
  // one report line, a note of the person's own holding its path, is
  // added to the result only, never to the idle count.
  const boardPage = target === null ? null : renderBoardPage(store, options, target, ctx.stats);
  if (defaultFolder !== null && settlesFolder(ctx)) {
    // Only a page that is on disk (written, unchanged, or removed on
    // purpose) proves that the new folder holds it. A page that failed
    // (its merge base has not synced, the file is busy, the write was
    // refused) or was deferred is not there, and the legacy copy of it
    // must not be deleted for a page that was never written.
    const rendered = new Set(
      reports
        .filter((p) => p.status === "written" || p.status === "unchanged" || p.status === "removed")
        .map((p) => p.page),
    );
    const oldFolder = finishDefaultFolder(defaultFolder, rendered, (page, bytes) =>
      ownSums(ctx.read, page).has(bytesSum(bytes)),
    );
    const notice = takeDefaultFolderNotice(store.deviceStateDir, oldFolder, defaultFolder);
    if (notice !== null) ctx.notices.push(notice);
  }
  writePageStats(store, ctx.stats);
  if (ctx.stopped !== undefined) throw ctx.stopped;
  // The daily "alive" record only for a genuinely idle pass: a view
  // folder to render to, and every page already as rendered. A writer
  // that renders nothing (no folder, pages refused or busy) stays
  // silent, so the doctor's silent-writer check can say so.
  const counted = family === null || family.failed ? pages : reports;
  const idle = target !== null && counted.every((p) => p.status === "unchanged");
  if (idle) heartbeat(store, ctx.read, options);
  return target === null
    ? { status: "no-target" }
    : {
        status: "rendered",
        pages: boardPage === null ? reports : [...reports, boardPage],
        ...(ctx.notices.length > 0 ? { notice: ctx.notices.join("\n") } : {}),
      };
}
