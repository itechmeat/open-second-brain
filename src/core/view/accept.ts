/**
 * `o2b view accept <page>`: the owner applies a deliberate large edit of a
 * view page that the render refused as a possible truncation (an edit that
 * deletes most of the page's keyed lines, `corrections.ts`).
 *
 * The render keeps such an edit for recovery only and applies nothing. The
 * command finds the newest kept version of the page refused that way (in
 * the last {@link VIEW_RECOVER_DAYS} days), reads it against the render it
 * was made on, and says what it changes: how many rules it retires, how
 * many lines it hides, rewords and adds. Run again with `--apply <id>` it
 * stores exactly those changes as the owner's records, under the render
 * lock; the next render shows the page as edited.
 *
 * A version that lost the page's id line or its title, or that is the page
 * cut short (its first lines as rendered and nothing after), is a
 * truncated file, not an edit: it stays refused. The command is one of `OWNER_VERBS`:
 * the program refuses it where nothing shows the owner's call.
 */

import { compareRecords, type StoreRecord } from "../store-engine/index.ts";
import { parseHlc } from "../store-engine/index.ts";
import { withLocalLock } from "../store/local-lock.ts";
import { DAY_MS, PREFERENCE_SET_KIND } from "../store/constants.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { catchUp } from "./catch-up.ts";
import { VIEW_RECOVER_DAYS } from "./constants.ts";
import {
  editOutcome,
  isDeletionRecord,
  pageLines,
  refusedAsMassDeletion,
  viewAcceptCommand,
} from "./corrections.ts";
import type { EditRecord } from "./edit-record.ts";
import { ID_LINE_KEY } from "./pages.ts";
import {
  ingestVersion,
  loadBase,
  loadReplaced,
  rendersOf,
  replacedVersions,
  type RecordOptions,
} from "./view-records.ts";
import type { ViewTopicOperations } from "./ports.ts";
import { requirePolicyOperations } from "../paths/index.ts";

/** What a kept large edit changes. */
export interface LargeEditCounts {
  /** Rule lines deleted: each retires its rule. */
  readonly retired: number;
  /** Other lines deleted: each is hidden on the page. */
  readonly hidden: number;
  /** Lines reworded. */
  readonly reworded: number;
  /** Lines added. */
  readonly added: number;
}

/** A kept large edit, ready to apply. */
export interface LargeEdit {
  /** The id of the kept version (`view-replaced` record). */
  readonly id: string;
  readonly page: string;
  /** When it was kept, ISO-8601. */
  readonly at: string;
  readonly counts: LargeEditCounts;
  readonly records: ReadonlyArray<EditRecord>;
  readonly text: string;
}

/** What reading an edit takes from the topics module. */
export type ViewAcceptTopics = Pick<ViewTopicOperations, "topicBodyRejection">;

/** Why there is nothing to accept. */
export interface NothingToAccept {
  readonly reason: string;
}

function counted(records: ReadonlyArray<EditRecord>): LargeEditCounts {
  let retired = 0;
  let hidden = 0;
  let reworded = 0;
  let added = 0;
  for (const record of records) {
    if (isDeletionRecord(record)) {
      if (record.kind === PREFERENCE_SET_KIND) retired++;
      else hidden++;
    } else if (record.kind === "view-addition") added++;
    else reworded++;
  }
  return { retired, hidden, reworded, added };
}

/**
 * The newest kept version of `page` the render refused as deleting most of
 * its lines, read against the render it was made on; or why there is none.
 */
export function keptLargeEdit(
  store: StoreHandle,
  page: string,
  topics: ViewAcceptTopics,
  now: () => number = Date.now,
): LargeEdit | NothingToAccept {
  requirePolicyOperations(topics, ["topicBodyRejection"], "keptLargeEdit");
  const read = catchUp(store, now);
  const since = now() - VIEW_RECOVER_DAYS * DAY_MS;
  const isRefused = (v: { readonly record: StoreRecord }): boolean =>
    refusedAsMassDeletion(
      typeof v.record.body["refused"] === "string" ? v.record.body["refused"] : null,
    );
  const versions = replacedVersions(read, page).toSorted((x, y) =>
    compareRecords(x.record, y.record),
  );
  // Only the newest kept version of the page can be accepted: one taken in
  // after it (the accepted edit itself, or a later edit of the owner's)
  // makes a refused version stale, so it is applied once and never over a
  // newer edit.
  const newest = versions.at(-1);
  const version =
    newest !== undefined && isRefused(newest) && parseHlc(newest.record.hlc)!.physical >= since
      ? newest
      : undefined;
  if (version === undefined) {
    const stale = versions.some((v) => isRefused(v) && parseHlc(v.record.hlc)!.physical >= since);
    return {
      reason: stale
        ? `the refused edit of ${page} was accepted or the page was edited since; there is nothing to accept (edit the page again if the large edit is still wanted)`
        : `no edit of ${page} was refused for deleting most of its lines in the last ${VIEW_RECOVER_DAYS} days`,
    };
  }
  const render = rendersOf(read, page)
    .filter((r) => compareRecords(r.record, version.record) < 0)
    .at(-1);
  const base = render === undefined ? null : loadBase(store, render);
  const text = loadReplaced(store, version);
  if (base === null || text === null) {
    return {
      reason: "the kept edit or the render it was made on has not synced to this machine yet",
    };
  }
  const baseLines = pageLines(base.text);
  const edited = pageLines(text);
  // A truncated file loses the page's head: its id line or its title.
  const idAt = base.keys.indexOf(ID_LINE_KEY);
  const titleAt = base.keys.indexOf("h:title");
  const keeps = (at: number): boolean => at < 0 || edited.includes(baseLines[at]!);
  if (!keeps(idAt) || !keeps(titleAt) || cutShort(baseLines, edited)) {
    return {
      reason:
        "the kept version is the page cut short or lost its first lines (its id line or its " +
        "title), so it is a truncated file, not an edit; it stays refused (o2b view recover " +
        "shows it)",
    };
  }
  const { records, refusals } = editOutcome(page, baseLines, base.keys, edited, topics);
  if (refusals.length > 0) {
    return {
      reason:
        `the kept edit holds lines the page does not take (${refusals.length}); edit the page ` +
        "again without them, nothing was applied",
    };
  }
  return {
    id: version.record.id,
    page,
    at: new Date(parseHlc(version.record.hlc)!.physical).toISOString(),
    counts: counted(records),
    records,
    text,
  };
}

/**
 * Whether `edited` is `base` cut short: its lines are the first lines of
 * the page, as rendered, with only the last one possibly cut, and the rest
 * missing. That is what a truncated file looks like; an edit deletes lines
 * here and there and keeps what follows them.
 */
function cutShort(base: ReadonlyArray<string>, edited: ReadonlyArray<string>): boolean {
  if (edited.length >= base.length) return false;
  for (let i = 0; i < edited.length; i++) {
    const last = i === edited.length - 1;
    if (edited[i] === base[i]) continue;
    if (last && base[i]!.startsWith(edited[i]!)) continue;
    return false;
  }
  return true;
}

/** Whether a lookup found an edit. */
export function isLargeEdit(value: LargeEdit | NothingToAccept): value is LargeEdit {
  return "id" in value;
}

/**
 * Apply the kept large edit `id` of `page` as the owner's records. Throws
 * when `id` is not the newest kept large edit of the page (the owner saw
 * another one, or a newer edit was kept since).
 */
export function applyLargeEdit(
  store: StoreHandle,
  page: string,
  id: string,
  topics: ViewAcceptTopics & Pick<ViewTopicOperations, "renderLockTarget">,
  options: RecordOptions,
): LargeEdit {
  requirePolicyOperations(topics, ["renderLockTarget", "topicBodyRejection"], "applyLargeEdit");
  return withLocalLock(topics.renderLockTarget(store), () => {
    const found = keptLargeEdit(store, page, topics, options.now);
    if (!isLargeEdit(found)) throw new Error(found.reason);
    if (found.id !== id) {
      throw new Error(
        `${id} is not the newest kept large edit of ${page} (that is ${found.id}); run ${viewAcceptCommand(page)} again`,
      );
    }
    ingestVersion(store, page, found.text, "edit", { read: [...found.records] }, options);
    return found;
  });
}
