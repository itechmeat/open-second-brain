/**
 * The store records of the render protocol (design D7, task 2.8): render
 * records with their merge base, replaced page versions, ingested human
 * edits, the idle heartbeat and the device-local render intents.
 *
 *  - `view-render` `{ page, topic?, sum, base, bytes }` (`log`, `shared`): the page
 *    now holds the bytes whose sha256 is `sum`; `base` names the blob that
 *    keeps that text and the key of each line, the base of the next
 *    three-way merge. Written only after the page is in place.
 *  - `view-replaced` `{ page, sum, blob, bytes, reason }` (`log`): bytes of
 *    a page that were not the writer's own render (a human edit, a racing
 *    edit, a conflict copy, a foreign file), kept as a blob so
 *    `o2b view recover` can list them.
 *  - `view-pass` `{ written: 0 }` (`log`, `shared`): an idle pass, at most
 *    once a day, so doctor can tell a quiet writer from a silent one.
 *
 * An ingest is one writer operation: its privacy is judged once over the
 * whole edited text (the `<private>` region test, and the page references
 * of the vault when one is configured), it runs inside that verdict's
 * operation scope, and its replaced version and every human record it
 * writes land in that one partition. A private ingest on a machine without
 * the private partition is refused before anything is written.
 *
 * A render intent (device-local, never synced) is written right before a
 * page is put in place and removed after its render record: when the
 * process dies in between, the next pass finds the page holding the
 * intent's bytes and writes the missing record, so the writer's own render
 * is never mistaken for a human edit.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { sha256Hex } from "../integrity/index.ts";
import { appendRecord, appendRecords, type AppendInput } from "../store/appender.ts";
import { PartitionUnavailableError } from "../store-engine/index.ts";
import { writeBlob } from "../store/blobs.ts";
import { assertStoreContentWrite, assertStoreNativeWrite } from "../store/content-write-gates.ts";
import { DAY_MS } from "../store/constants.ts";
import { STORE_TMP_DIR, type StorePartition } from "../store-engine/index.ts";
import { canonicalBodyText } from "../store-engine/index.ts";
import { compareRecords, type StoreRecord } from "../store-engine/index.ts";
import { callerInput, opaqueFields, operationPrivacy } from "../store/operation-privacy.ts";
import { withOperationPrivacy } from "../store/operation-scope.ts";
import { textCarriesPrivateRegion } from "../store/private-region.ts";
import { parseHlc } from "../store-engine/index.ts";
import { readBlobBody } from "../store/reader.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { partitionDir } from "../store-engine/index.ts";
import {
  VIEW_HELD_EDITS_DIR,
  VIEW_INTENT_DIR,
  VIEW_PASS_INTERVAL_MS,
  VIEW_PASS_KIND,
  VIEW_RECOVER_DAYS,
  VIEW_FIXED_WORDS,
  VIEW_RENDER_KIND,
  VIEW_REPLACED_KIND,
} from "./constants.ts";
import { VIEW_STATE_DIR } from "../paths/index.ts";
import type { EditRecord } from "./edit-record.ts";
import { allRecords } from "./catch-up.ts";
import type { ViewCatchUp } from "../store/catch-up.ts";

/** The merge base a render record names. */
export interface RenderBase {
  readonly text: string;
  readonly keys: ReadonlyArray<string | null>;
  /**
   * Whether the render was stamped with this release's fixed words
   * (`fixed_words`, {@link VIEW_FIXED_WORDS}); `false` for a render an
   * earlier release made, whose page may hold the words of another
   * language. Absent where the base is not loaded from a render record.
   */
  readonly ownFixedWords?: boolean;
}

/** Why a page version was kept. */
export type ReplacedReason = "edit" | "race" | "conflict-copy" | "foreign";

/** Where a record was found. */
export interface PlacedRecord {
  readonly record: StoreRecord;
  readonly partition: StorePartition;
}

export function bytesSum(bytes: Buffer | string): string {
  return sha256Hex(typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes);
}

function located(read: ViewCatchUp, kind: string, page: string): PlacedRecord[] {
  const out: PlacedRecord[] = [];
  for (const [partition, records] of read.records) {
    for (const record of records) {
      if (record.kind === kind && record.body["page"] === page) out.push({ record, partition });
    }
  }
  return out.toSorted((a, b) => compareRecords(a.record, b.record));
}

/** Every render record of `page`, on any device, oldest first. */
export function rendersOf(read: ViewCatchUp, page: string): PlacedRecord[] {
  return located(read, VIEW_RENDER_KIND, page);
}

/** The latest render record of `page`, on any device. */
export function lastRender(read: ViewCatchUp, page: string): PlacedRecord | null {
  return located(read, VIEW_RENDER_KIND, page).at(-1) ?? null;
}

/** Checksums of every text the writer rendered into `page`: never a human edit. */
export function ownSums(read: ViewCatchUp, page: string): Set<string> {
  return new Set(located(read, VIEW_RENDER_KIND, page).map((p) => p.record.body["sum"] as string));
}

/**
 * The reason on a version a stopped brain could not leave on the page: an
 * ordinary edit nobody has judged yet, unlike every other version kept for
 * recovery only. Its owner puts it back on the page, and it is read.
 */
export const VERSION_STOPPED =
  "an edit saved while the brain was stopped; save it on the page again to apply it";

/** Versions of `page` already ingested since its last render: checksum to the partition they went to. */
export function ingestedSinceLastRender(
  read: ViewCatchUp,
  page: string,
): Map<string, StorePartition> {
  const last = lastRender(read, page);
  return new Map(
    located(read, VIEW_REPLACED_KIND, page)
      .filter((v) => last === null || compareRecords(v.record, last.record) > 0)
      .filter((v) => v.record.body["refused"] !== VERSION_STOPPED)
      .map((v) => [v.record.body["sum"] as string, v.partition] as const),
  );
}

/** How long the same bytes met again after one render count as the version already kept. */
const SAME_VERSION_MS = DAY_MS;

/** Whether recover still lists `version` at `nowMs`. */
export function recoverable(version: PlacedRecord, nowMs: number): boolean {
  return parseHlc(version.record.hlc)!.physical >= nowMs - VIEW_RECOVER_DAYS * DAY_MS;
}

/**
 * Whether the bytes of checksum `sum`, met on `page` now, are the version
 * of it already kept: it is the newest kept version, recover still lists
 * it, and no render stood since, or one did and the version is less than a
 * day old (a second delivery around one render). The same bytes met later,
 * or after another version, are the owner's again: they are kept again, so
 * recover lists them for its full time and the newest version is the last
 * one made.
 */
export function keptAlready(read: ViewCatchUp, page: string, sum: string, nowMs: number): boolean {
  const newest = replacedVersions(read, page).at(-1);
  if (newest === undefined || newest.record.body["sum"] !== sum) return false;
  if (!recoverable(newest, nowMs)) return false;
  const renders = rendersOf(read, page).filter(
    (r) => compareRecords(r.record, newest.record) > 0,
  ).length;
  if (renders === 0) return true;
  return renders === 1 && nowMs - parseHlc(newest.record.hlc)!.physical < SAME_VERSION_MS;
}

/**
 * The versions of `page` kept for recovery only (`recovery_only`, which
 * {@link ingestVersion} writes on every version not read into records),
 * whenever they were stored, by checksum, with the reason a refusal gave:
 * such bytes are never read as an edit again, whatever render came since,
 * but for the ones a stop kept ({@link VERSION_STOPPED}).
 */
export function recoveryOnlyVersions(
  read: ViewCatchUp,
  page: string,
): Map<string, { readonly partition: StorePartition; readonly refused: string | null }> {
  const out = new Map<
    string,
    { readonly partition: StorePartition; readonly refused: string | null }
  >();
  for (const v of located(read, VIEW_REPLACED_KIND, page)) {
    const refused = v.record.body["refused"];
    if (v.record.body["recovery_only"] === true || typeof refused === "string") {
      out.set(v.record.body["sum"] as string, {
        partition: v.partition,
        refused: typeof refused === "string" ? refused : null,
      });
    }
  }
  return out;
}

/** The replaced versions of `page`, oldest first. */
export function replacedVersions(read: ViewCatchUp, page: string): PlacedRecord[] {
  return located(read, VIEW_REPLACED_KIND, page);
}

/** The merge base of a render record; `null` while its blob has not arrived. */
export function loadBase(store: StoreHandle, render: PlacedRecord): RenderBase | null {
  const blob = render.record.body["base"];
  if (typeof blob !== "string") return null;
  const read = readBlobBody(partitionDir(store.root, render.partition), blob);
  if (read.status !== "ok") return null;
  const { text, keys } = read.body;
  if (typeof text !== "string" || !Array.isArray(keys)) return null;
  return {
    text,
    keys: keys.map((k) => (typeof k === "string" ? k : null)),
    ownFixedWords: render.record.body["fixed_words"] === VIEW_FIXED_WORDS,
  };
}

/** The text of a replaced version; `null` while its blob has not arrived. */
export function loadReplaced(store: StoreHandle, version: PlacedRecord): string | null {
  const blob = version.record.body["blob"];
  if (typeof blob !== "string") return null;
  const read = readBlobBody(partitionDir(store.root, version.partition), blob);
  return read.status === "ok" && typeof read.body["text"] === "string" ? read.body["text"] : null;
}

/**
 * Before a conflict copy holding `text` is dropped as a version already
 * kept: write the text that version names when this machine does not hold
 * it yet (its blob has not synced), so the copy is never the only one.
 */
export function keepVersionText(
  store: StoreHandle,
  read: ViewCatchUp,
  page: string,
  text: string,
): void {
  const sum = bytesSum(text);
  for (const version of replacedVersions(read, page)) {
    if (version.record.body["sum"] !== sum || loadReplaced(store, version) !== null) continue;
    writeBlob(
      partitionDir(store.root, version.partition),
      canonicalBodyText({ page, text }),
      tempDir(store),
    );
  }
}

function tempDir(store: StoreHandle): { tempDir: string } {
  return { tempDir: join(store.deviceStateDir, STORE_TMP_DIR) };
}

export interface RecordOptions {
  readonly agent: string;
  readonly now?: () => number;
  /** The vault whose page references the privacy verdict resolves (none: regions only). */
  readonly vault: string | null;
  /** The machine config the caller was started with (none: the machine's own). */
  readonly configPath?: string;
}

/**
 * Refuse to take an edit while the brain is stopped, in the words any
 * content write is refused with: on a machine that keeps its pages the
 * store's door does not see the freeze marker of the vault.
 */
export function assertEditsAdmitted(options: RecordOptions): void {
  assertStoreNativeWrite({
    vault: options.vault,
    ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
  });
}

/**
 * Refuse an edit saved while its page was replaced, before a render is
 * recorded over it, when this machine may not take it: any while the brain
 * is stopped, since the page can still go back, and a private one without
 * the private partition.
 */
export function assertVersionAdmitted(
  store: StoreHandle,
  text: string,
  options: RecordOptions,
): void {
  assertEditsAdmitted(options);
  assertStoreContentWrite(options.vault, options.configPath);
  partitionFor(store, text, options);
}

/** The partition a version holding `text` goes to; {@link PartitionUnavailableError} where this machine lacks it. */
export function partitionFor(
  store: StoreHandle,
  text: string,
  options: RecordOptions,
): StorePartition {
  const partition: StorePartition = editIsPrivate(text, options.vault) ? "private" : "shared";
  if (!store.partitions.has(partition)) throw new PartitionUnavailableError(partition, store.root);
  return partition;
}

/** Whether this machine can store no version of `text`; one that cannot be judged counts as such. */
export function cannotStore(store: StoreHandle, text: string, options: RecordOptions): boolean {
  try {
    partitionFor(store, text, options);
    return false;
  } catch {
    return true;
  }
}

/** The device-local folder of the edits {@link cannotStore} names, once their page cannot hold them. */
export function heldEditsDir(store: StoreHandle): string {
  return join(store.deviceStateDir, VIEW_STATE_DIR, VIEW_HELD_EDITS_DIR);
}

/** What the person is told, once, of an edit kept in {@link heldEditsDir}. */
export function heldEditNotice(page: string, file: string): string {
  return (
    `A private edit of ${page} could not be stored, because this machine does not hold the ` +
    `private part of the store. Its text is in ${file}, on this machine only; save it again on ` +
    "a machine that holds the private part."
  );
}

/** Whether an edited text must stay out of `shared`. */
export function editIsPrivate(text: string, vault: string | null): boolean {
  if (vault === null) return textCarriesPrivateRegion(text);
  return operationPrivacy(vault, { content: [callerInput({ text }, opaqueFields())] })();
}

/**
 * Keep `text` as a replaced version of `page` and write the human records
 * `edits` derived from it, all in the one partition of the operation's
 * verdict. Throws {@link PartitionUnavailableError} for a private edit on a
 * machine without the private partition, before anything is written.
 */
/**
 * What became of a version a pass stores: read into the human records
 * `read` (an applied edit, even one that changed nothing), or kept for
 * recovery only (`kept`), with the reason a refusal gave when it was one.
 */
export type VersionOutcome =
  | { readonly read: ReadonlyArray<EditRecord> }
  | { readonly kept: true; readonly refused?: string };

export function ingestVersion(
  store: StoreHandle,
  page: string,
  text: string,
  reason: ReplacedReason,
  outcome: VersionOutcome,
  options: RecordOptions,
): { readonly partition: StorePartition; readonly records: number } {
  const edits = "read" in outcome ? outcome.read : [];
  const partition = partitionFor(store, text, options);
  const isPrivate = partition === "private";
  // A stopped brain takes no edit: the page keeps it for the first pass
  // after the stop. A version kept for recovery is no content write.
  if (edits.length > 0) {
    assertEditsAdmitted(options);
    assertStoreContentWrite(options.vault, options.configPath);
  }
  const now = options.now !== undefined ? { now: options.now } : {};
  return withOperationPrivacy(isPrivate, () => {
    const blob = writeBlob(
      partitionDir(store.root, partition),
      canonicalBodyText({ page, text }),
      tempDir(store),
    );
    // The replaced version and its human records are one batch: the
    // admission judges them together, so a frozen machine writes none of
    // them (the edit stays on the page for the first pass after the
    // freeze lifts) and an unfrozen one writes all, in this order. A
    // version with no edits is a lone `view-replaced`, exempt from the
    // freeze as before.
    const inputs: AppendInput[] = [
      {
        partition,
        stream: "log",
        kind: VIEW_REPLACED_KIND,
        agent: options.agent,
        body: {
          page,
          sum: bytesSum(text),
          blob: blob.sha,
          bytes: Buffer.byteLength(text),
          reason,
          // Every version not read into records is kept for recovery only,
          // whoever stores it and why, and a refusal says why: the same
          // bytes met again (a replacement that failed, a conflict copy, a
          // sync after later renders) are never read as an edit.
          ...("kept" in outcome ? { recovery_only: true } : {}),
          ...("kept" in outcome && outcome.refused !== undefined
            ? { refused: outcome.refused }
            : {}),
        },
      },
      ...edits.map((edit): AppendInput => ({
        partition,
        stream: edit.stream,
        kind: edit.kind,
        agent: options.agent,
        ...(edit.topic !== undefined ? { topic: edit.topic } : {}),
        body: edit.body,
      })),
    ];
    appendRecords(store, inputs, now);
    return { partition, records: edits.length };
  });
}

/** Store the merge base of a render and return its blob sha. */
export function writeBase(store: StoreHandle, page: string, base: RenderBase): string {
  return writeBlob(
    partitionDir(store.root, "shared"),
    canonicalBodyText({ page, text: base.text, keys: [...base.keys] }),
    tempDir(store),
  ).sha;
}

/** Record that `page` now holds the bytes of `intent`, rendered over its base blob. */
export function writeRender(
  store: StoreHandle,
  intent: RenderIntent,
  options: RecordOptions,
): StoreRecord {
  return appendRecord(
    store,
    {
      partition: "shared",
      stream: "log",
      kind: VIEW_RENDER_KIND,
      agent: options.agent,
      body: {
        page: intent.page,
        ...(intent.topic !== undefined ? { topic: intent.topic } : {}),
        sum: intent.sum,
        base: intent.base,
        bytes: intent.bytes,
        // Only a page this release rendered says its fixed words are
        // English: an intent an earlier release left, recovered now, does
        // not, and its page stays one of an earlier version.
        ...(intent.fixed_words === VIEW_FIXED_WORDS ? { fixed_words: VIEW_FIXED_WORDS } : {}),
      },
    },
    options.now !== undefined ? { now: options.now } : {},
  ).record;
}

/** Write a `view-pass` when this device has published nothing in the view for a day. */
export function heartbeat(store: StoreHandle, read: ViewCatchUp, options: RecordOptions): boolean {
  const nowMs = (options.now ?? Date.now)();
  const last = allRecords(read).findLast(
    (r) => r.device === store.device && (r.kind === VIEW_PASS_KIND || r.kind === VIEW_RENDER_KIND),
  );
  if (last !== undefined && nowMs - parseHlc(last.hlc)!.physical < VIEW_PASS_INTERVAL_MS) {
    return false;
  }
  appendRecord(
    store,
    {
      partition: "shared",
      stream: "log",
      kind: VIEW_PASS_KIND,
      agent: options.agent,
      body: { written: 0 },
    },
    options.now !== undefined ? { now: options.now } : {},
  );
  return true;
}

/** A page about to be put in place, kept device-local until its render record is written. */
export interface RenderIntent {
  readonly page: string;
  /** The topic a topic page or archive shows. */
  readonly topic?: string;
  readonly sum: string;
  readonly base: string;
  readonly bytes: number;
  /** {@link VIEW_FIXED_WORDS} on an intent of this release; absent on one an earlier release left. */
  readonly fixed_words?: string;
}

function intentDir(store: StoreHandle): string {
  return join(store.deviceStateDir, VIEW_STATE_DIR, VIEW_INTENT_DIR);
}

function intentPath(store: StoreHandle, page: string): string {
  return join(intentDir(store), `${sha256Hex(page).slice(0, 32)}.json`);
}

export function writeIntent(store: StoreHandle, intent: RenderIntent): void {
  mkdirSync(intentDir(store), { recursive: true });
  writeFileSync(intentPath(store, intent.page), `${JSON.stringify(intent)}\n`);
}

export function clearIntent(store: StoreHandle, page: string): void {
  try {
    unlinkSync(intentPath(store, page));
  } catch {
    // none
  }
}

/** Intents a dead pass left behind. */
export function pendingIntents(store: StoreHandle): RenderIntent[] {
  const dir = intentDir(store);
  if (!existsSync(dir)) return [];
  const out: RenderIntent[] = [];
  for (const name of readdirSync(dir).toSorted()) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), "utf8")) as Partial<RenderIntent>;
      if (
        typeof parsed.page === "string" &&
        typeof parsed.sum === "string" &&
        typeof parsed.base === "string" &&
        typeof parsed.bytes === "number"
      ) {
        out.push(parsed as RenderIntent);
        continue;
      }
    } catch {
      // unreadable: dropped below
    }
    try {
      unlinkSync(join(dir, name));
    } catch {
      // Already gone (another pass), held open, or not a file: left for a
      // later pass; a stray entry never stops the render.
    }
  }
  return out;
}
