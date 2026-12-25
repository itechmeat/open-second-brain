/**
 * The import of legacy items into the store in batches (design D11 step 5).
 *
 * An item is planned when the pass reads it: the partition it goes to, and
 * each of its records either matched to a dual-written copy the store
 * already holds or left to append. Planned items are written together
 * once {@link IMPORT_BATCH_ITEMS} wait, and at the end of the pass: every
 * record they lack goes to the store in one batch append (`appendRecords`:
 * one clock write, and one write and one fsync per shard it touches), then
 * every item's journal row in one journal append.
 *
 * Exactly once stays as it was: a record is in the store before its
 * journal row, and it carries the `migrated` mark that names its item, so
 * a run killed anywhere in a batch leaves records the resumed run reads
 * back from the store (`journalFromStore`) and never imports twice, and
 * journal rows it did not write yet.
 *
 * An import gives a file the time of the import, so a file left in the vault
 * would win over a text written in the store after it. {@link StoreTexts}
 * finds the items the store holds a later text of (or a later removal), and
 * their records are written at the weakest authority: the item is in the
 * store once, as an earlier version, and what stands there stays.
 *
 * While the store has a record whose text has not arrived, it may be a later
 * one of any item of its kind. An item the store knows is then left for a
 * later import; a page it holds nothing of is written at the weakest
 * authority, so it is there and the missing text wins over it once it comes.
 */

import { lstatSync } from "node:fs";

import { canonicalJson } from "../integrity/index.ts";
import { matchFrontmatterBlock, REMOTE_DENY_VISIBILITY_TOKEN } from "../paths/index.ts";
import { editFrontmatterText, formatFrontmatter, FrontmatterEditError } from "../vault.ts";
import { appendRecords, type AppendInput } from "../store/appender.ts";
import {
  authorityRank,
  recordAuthority,
  RegisterSet,
  TOMBSTONE,
  type RegisterEntry,
} from "../store/fold.ts";
import {
  LANE_ENTRY_KIND,
  LANE_ENTRY_REMOVE_KIND,
  laneEntryKey,
  migratedMark,
} from "../store/lane-records.ts";
import {
  foldPlace,
  inFoldOrder,
  isRepairUndo,
  isStateOnlyRecord,
  PREFERENCE_STATE_FIELDS,
  preferenceRecordAuthority,
  RETIRE_ONLY_FIELDS,
  withoutRepairsUndoneBy,
} from "../store/fold-preferences.ts";
import { ulidTime } from "../store/ulid.ts";
import { rawToKeep } from "../store/lane-raw.ts";
import { isPrivateFrontmatter } from "../store/dual-write-records.ts";
import { valueCarriesPrivateRegion } from "../store/private-region.ts";
import { gcHintTick } from "../store/gc-hint.ts";
import { scanShard } from "../store/reader.ts";
import { listShards } from "../store/shard-list.ts";
import { stateDirsOf } from "../store/store-paths.ts";
import {
  AUTHORITY_FIELD,
  partitionDir,
  PartitionUnavailableError,
  prepareRecords,
  type StoreRecord,
} from "../store-engine/index.ts";
import { endPrivacyBatchChunk } from "../store/reference-privacy.ts";
import {
  DERIVED_FIELDS,
  PINNED_CLEAR_KIND,
  PINNED_SET_KIND,
  PREFERENCE_COUNTER_FIELDS,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_SET_KIND,
  VAULT_ID_FIELD,
  type Authority,
} from "../store/constants.ts";
import type { StorePartition } from "../store-engine/index.ts";
import type { DualWriteRecord } from "../store/dual-write.ts";
import type { StoreHandle } from "../store/store-open.ts";
import type { LegacyItem } from "./destinations.ts";
import {
  appendJournalRows,
  forEachHeldRecord,
  journalSet,
  type Journal,
  type JournalRow,
} from "./journal.ts";
import type { JournalScope } from "./journal-scope.ts";
import { LEGACY_DEVICE_FIELD } from "../store/lane-records.ts";
import { MIGRATED_FIELD } from "../store/constants.ts";
import { writtenWhere, type WrittenWhere } from "./migration-records.ts";
import type { LeftFileNotes } from "./transition-watermark.ts";

/** How many planned items wait before they are written. */
export const IMPORT_BATCH_ITEMS = 512;

/** What a batch needs of the pass it serves. */
export interface ImportBatchContext {
  readonly store: StoreHandle;
  readonly vaultId: string | null;
  readonly agent: string;
  readonly dir: string;
  readonly journal: Journal;
  readonly scope: JournalScope;
  /** Take the dual-written copy that stands in for a record, if any. */
  readonly matchCopy: (record: DualWriteRecord) => { id: string; sum: string } | undefined;
  readonly partitionFor: (records: ReadonlyArray<DualWriteRecord>) => StorePartition;
  /** When the file of an item was last written, in milliseconds; 0 when that cannot be told. */
  readonly writtenAt: (key: string) => number;
  /**
   * Whether the file of an item, with these fields, is one of a private skill
   * or a staged rewrite of one, which needs no mark of its own.
   */
  readonly ofPrivateSkill: (key: string, fields: Readonly<Record<string, unknown>>) => boolean;
  /** Where the files are noted that are older than what the store holds. */
  readonly left?: LeftFileNotes;
  /** Called with the key of an item left for a later import. */
  readonly onWaits?: (key: string) => void;
  readonly afterItemAppended?: () => void;
  readonly afterPartAppended?: (part: number, parts: number) => void;
  /** Called after each shard's lines of a batch are written (fault injection). */
  readonly afterShardAppended?: () => void;
  /** Items per batch; {@link IMPORT_BATCH_ITEMS} when absent. */
  readonly batchItems?: number;
  /** Called after a batch is journaled, with how many items it held. */
  readonly afterFlush?: (items: number) => void;
}

/** A line of the store whose text has not arrived. */
export interface MissingText {
  /** The shard, from the folder of the store on. */
  readonly shard: string;
  /** Where the line starts, in bytes. */
  readonly offset: number;
}

interface Planned {
  readonly key: string;
  readonly sum: string;
  readonly partition: StorePartition;
  readonly ids: string[];
  readonly sums: string[];
  /** Part index to the input appended for it. */
  readonly writes: Array<{ readonly part: number; readonly input: AppendInput }>;
}

/** The weakest authority: a record that carries it wins over no text a person or an agent wrote. */
const EARLIER_VERSION: Authority = "model";

/** The field that names an earlier version's own authority. */
const ACTED_BY = "acted_by";

/** Whether an import wrote `record` as an earlier version. */
function keptAsEarlier(record: StoreRecord): boolean {
  return (
    migratedMark(record) !== null &&
    recordAuthority(record) === EARLIER_VERSION &&
    ACTED_BY in record.body
  );
}

/** The state of a rule: fields that only make sense together, and no words of it. */
const STATE_FIELDS: ReadonlySet<string> = new Set<string>([
  ...PREFERENCE_STATE_FIELDS,
  ...RETIRE_ONLY_FIELDS,
]);

/** The fields of a rule that hold no words of it: its state, its dates and its counts. */
const WORDLESS_FIELDS: ReadonlySet<string> = new Set<string>([
  ...STATE_FIELDS,
  ...DERIVED_FIELDS,
  ...PREFERENCE_COUNTER_FIELDS,
]);

const PAGE = "page";
const RULE = "rule";
const PINNED = "pinned";
const SUBJECTS = [PAGE, RULE, PINNED] as const;

/** What a record of `kind` says the text of; null for a record that says none. */
function subjectOf(kind: string): string | null {
  switch (kind) {
    case LANE_ENTRY_KIND:
    case LANE_ENTRY_REMOVE_KIND:
      return PAGE;
    case PREFERENCE_SET_KIND:
    case PREFERENCE_REMOVE_KIND:
      return RULE;
    case PINNED_SET_KIND:
    case PINNED_CLEAR_KIND:
      return PINNED;
    default:
      return null;
  }
}

/** Which page or rule a record says the text of (or the pinned context); null for any other record. */
function textKey(kind: string, body: Readonly<Record<string, unknown>>): string | null {
  switch (subjectOf(kind)) {
    case PAGE: {
      const { lane, entry } = body;
      return typeof lane === "string" && typeof entry === "string"
        ? `${PAGE} ${laneEntryKey(lane, entry)}`
        : null;
    }
    case RULE:
      return typeof body["preference"] === "string" ? `${RULE} ${body["preference"]}` : null;
    case PINNED:
      return PINNED;
    default:
      return null;
  }
}

/** The one text of a page or the pinned context, and of a rule that it exists. */
const WHOLE = "";
/** What a rule says beside its fields: that it exists. A removal takes that and every field away. */
const EXISTS = "exists";

/** What a record proposes, by field of a rule or whole; null for a removal, which takes it all away. */
function proposed(record: Pick<StoreRecord, "kind" | "body">): ReadonlyMap<string, string> | null {
  const { kind, body } = record;
  switch (kind) {
    case LANE_ENTRY_KIND:
      return new Map([[WHOLE, canonicalJson({ fields: body["fields"], text: body["text"] })]]);
    case PINNED_SET_KIND:
      return new Map([[WHOLE, canonicalJson(body["content"] ?? null)]]);
    case PREFERENCE_SET_KIND: {
      const stateOnly = isStateOnlyRecord(record);
      const fields = Object.entries((body["fields"] ?? {}) as Record<string, unknown>);
      return new Map([
        ...(stateOnly ? [] : [[WHOLE, EXISTS] as const]),
        ...fields
          .filter(([name]) => !stateOnly || STATE_FIELDS.has(name))
          .map(([name, value]) => [name, canonicalJson(value ?? null)] as const),
      ]);
    }
    default:
      return null;
  }
}

/** The records the store holds of one page or rule. */
interface Held {
  readonly records: StoreRecord[];
  /** The ids of those in the `private` partition. */
  readonly inPrivate: Set<string>;
}

/** How an item is written beside what the store holds. */
interface Placing {
  /** Not now: a record of the store whose text has not arrived may be a later one of the item. */
  readonly waits?: true;
  /** As an earlier version, of a rule only these fields: those the store has of it. */
  readonly below?: ReadonlySet<string>;
  /** Without these fields of a rule, of which the store holds later ones. */
  readonly without?: ReadonlySet<string>;
  /** In `private`, where the store holds the item. */
  readonly inPrivate?: true;
  /** What the file says of the words or the state of the item is older than the store. */
  readonly older?: true;
  /** Beside a text that has not arrived, of a page the store holds nothing of. */
  readonly early?: true;
  /**
   * The record of the page a private file is an earlier version of, where that
   * page is open, or still is in `shared` after a stopped move.
   */
  readonly open?: StoreRecord;
}

const AS_IT_IS: Placing = Object.freeze({});
/** Any text of the store wins over it. */
const EARLY: Placing = Object.freeze({ below: new Set<string>(), early: true });

/** How long the last line of a shard may still be on its way after the shard changed. */
const ARRIVING_MS = 60 * 60 * 1000;

/**
 * How the items of an import are written beside what the store holds of
 * them. The store holds a later text of an item when what stands there is a
 * text of a page or the pinned context of a stronger authority, imported or
 * not, against which the file would lose whenever it was written; or when it was
 * not imported and
 *
 *  - is a text, and the store alone holds this page (it was never taken from
 *    a file), or the text is not older than the file;
 *  - is a removal by a person, or one by an agent after the file was
 *    written, unless it was certainly made beside files.
 *
 * A text counts from the record that brought it, not from a later one that
 * repeats it, and an earlier version an import kept counts for nothing. Of a
 * rule only later words make the file an earlier version; a later state
 * alone stays beside the words of the file. The lines that arrived since the
 * last batch are read before each one; a batch reads the records of its own
 * keys only, so an import never holds the store.
 */
class StoreTexts {
  /** The keys with a record that can change how an item is written. */
  private readonly known = new Set<string>();
  /** The subjects of the records whose text has not arrived. */
  private readonly pending = new Set<string>();
  /** The lines of these records. */
  private readonly absent = new Map<string, MissingText>();
  /** How far each shard was read, and which file it was. */
  private readonly read = new Map<string, { readonly file: string; readonly offset: number }>();

  constructor(
    private readonly ctx: Pick<ImportBatchContext, "store" | "writtenAt" | "ofPrivateSkill">,
  ) {}

  /** The lines of the store read so far whose text has not arrived. */
  missing(): MissingText[] {
    return [...this.absent.values()];
  }

  /** Whether a text of the store has not arrived. */
  lacksText(): boolean {
    this.readArrived();
    return this.pending.size > 0;
  }

  /** How each item of a batch is written, in their order. */
  placings(
    items: ReadonlyArray<{
      readonly key: string;
      readonly records: ReadonlyArray<Pick<StoreRecord, "kind" | "body">>;
    }>,
  ): Placing[] {
    const subjects = items.map(({ records }) => {
      const said = records.find(({ kind, body }) => textKey(kind, body) !== null);
      return said === undefined
        ? null
        : { key: textKey(said.kind, said.body)!, of: subjectOf(said.kind)! };
    });
    if (subjects.every((subject) => subject === null)) return items.map(() => AS_IT_IS);
    this.readArrived();
    const held = this.held(
      new Set(
        subjects.flatMap((s) =>
          s !== null && (this.known.has(s.key) || this.pending.has(s.of)) ? [s.key] : [],
        ),
      ),
    );
    const where = held.size > 0 ? writtenWhere(this.ctx.store) : null;
    return subjects.map((subject, i) => {
      if (subject === null) return AS_IT_IS;
      const item = items[i]!;
      const records = held.get(subject.key);
      if (this.pending.has(subject.of)) {
        const unknown = records?.records.every(keptAsEarlier) ?? true;
        if (!unknown || subject.of !== PAGE) return { waits: true };
        return (records?.inPrivate.size ?? 0) > 0 ? { ...EARLY, inPrivate: true } : EARLY;
      }
      if (records === undefined || where === null) return AS_IT_IS;
      const said = item.records.filter(({ kind, body }) => textKey(kind, body) === subject.key);
      return placingOf(records, where, {
        writtenMs: this.ctx.writtenAt(item.key),
        authority: recordAuthority(said[0]!),
        saysPrivate: said.some(
          ({ body }) => saysPrivate(body) || this.ctx.ofPrivateSkill(item.key, fieldsOf(body)),
        ),
        says: new Map(said.flatMap((record) => [...(proposed(record) ?? [])])),
      });
    });
  }

  /**
   * Of `files`, imported while a text of the store was missing, those whose
   * page the store had another text of, or had removed; null while a text of
   * a page is still missing.
   */
  passedOver(files: ReadonlySet<string>): string[] | null {
    this.readArrived();
    if (this.pending.has(PAGE)) return null;
    const pages = new Map<string, string>();
    forEachHeldRecord(this.ctx.store, (_partition, record, pending) => {
      const file = pending ? undefined : migratedMark(record)?.key;
      if (file === undefined || !files.has(file) || !keptAsEarlier(record)) return;
      const page = textKey(record.kind, record.body);
      if (page !== null) pages.set(page, file);
    });
    const held = this.held(new Set(pages.keys()));
    return [...pages].flatMap(([page, file]) => {
      const { records } = prepareRecords(held.get(page)!.records);
      const register = new RegisterSet<string>();
      for (const record of records) {
        const authority = recordAuthority(record);
        const value = proposed(record)?.get(WHOLE) ?? TOMBSTONE;
        if (authority !== null) register.offer(WHOLE, { record, authority, value });
      }
      const { winner } = register.get(WHOLE)!;
      return keptAsEarlier(records[0]!) || migratedMark(winner.record)?.key === file ? [] : [file];
    });
  }

  /** Read the lines of every shard that arrived since the last call. */
  private readArrived(): void {
    const { store } = this.ctx;
    for (const partition of store.partitions) {
      const partitionRoot = partitionDir(store.root, partition);
      let shards: ReturnType<typeof listShards>;
      try {
        shards = listShards(partitionRoot, { stream: "events" });
      } catch {
        this.pendAll();
        continue;
      }
      for (const shard of shards) {
        try {
          this.readShard(partition, partitionRoot, shard);
        } catch {
          this.read.delete(shard.path);
          this.pendAll();
        }
      }
    }
  }

  /**
   * Nothing is known of what a part of the store holds, so every item it may
   * be about waits. The caller's own read of the store names a shard that
   * cannot be read.
   */
  private pendAll(): void {
    for (const of of SUBJECTS) this.pending.add(of);
  }

  private readShard(
    partition: StorePartition,
    partitionRoot: string,
    { path, rel, device }: ReturnType<typeof listShards>[number],
  ): void {
    const { dev, ino, size, ctimeMs } = lstatSync(path, { bigint: true });
    const file = `${dev}:${ino}`;
    const before = this.read.get(path);
    // A sync client puts a new file in the place of the one it updates.
    const offset =
      before !== undefined && before.file === file && size >= BigInt(before.offset)
        ? before.offset
        : 0;
    const dirs = stateDirsOf(this.ctx.store);
    const scan = scanShard(path, { partitionRoot, dirs, offset }, (line) => {
      gcHintTick();
      const { record } = line;
      if (line.bodyState === "pending") {
        const of = subjectOf(record.kind);
        if (of === null || line.quarantined === true) return;
        this.pending.add(of);
        const shard = `${partition}/${rel}`;
        this.absent.set(`${shard} ${line.offset}`, { shard, offset: line.offset });
        return;
      }
      // Of what files brought, only a text of a person can stand over another file.
      const fromFile = partition !== "private" && migratedMark(record) !== null;
      if (fromFile && recordAuthority(record) !== "human") return;
      const key = textKey(record.kind, record.body);
      if (key !== null) this.known.add(key);
    });
    this.read.set(path, { file, offset: scan.nextOffset });
    // Of the last line of a shard sync is still writing nothing is known, not
    // even what it is of. One that stays cut off is damage, and holds nothing up.
    // The modification time can be the one the other machine gave the shard.
    const arrives = device !== this.ctx.store.device && scan.pendingTailBytes > 0;
    if (arrives && Date.now() - Number(ctimeMs) < ARRIVING_MS) this.pendAll();
    // A link in the place of a shard is refused without an error, and is not read.
    if (scan.diagnostics.some(({ kind }) => kind === "not-a-file")) {
      this.read.delete(path);
      this.pendAll();
    }
  }

  private held(wanted: ReadonlySet<string>): Map<string, Held> {
    const out = new Map<string, Held>();
    if (wanted.size === 0) return out;
    const undos: StoreRecord[] = [];
    forEachHeldRecord(this.ctx.store, (partition, record, pending) => {
      if (pending) return;
      if (isRepairUndo(record)) undos.push(record);
      const key = textKey(record.kind, record.body);
      if (key === null || !wanted.has(key)) return;
      const same = out.get(key) ?? { records: [], inPrivate: new Set() };
      same.records.push(record);
      if (partition === "private") same.inPrivate.add(record.id);
      out.set(key, same);
    });
    const withoutUndone = withoutRepairsUndoneBy(undos);
    for (const [key, same] of out) {
      // The fold of the rules reads a repair the owner took back as never written.
      if (subjectOf(same.records[0]!.kind) !== RULE) continue;
      const records = withoutUndone(same.records);
      if (records.length === 0) out.delete(key);
      else out.set(key, { ...same, records: [...records] });
    }
    return out;
  }
}

/** For questions about the store alone, which look at no file. */
const UNASKED = { writtenAt: () => 0, ofPrivateSkill: () => false } as const;

/** What an item to import says, beside its records. */
interface Offered {
  /** When its file was written. */
  readonly writtenMs: number;
  /** Whose text it is by its own marks. */
  readonly authority: Authority | null;
  /** Its own marks, or those of the skill it is a file of, make it private. */
  readonly saysPrivate: boolean;
  /** By field of a rule, or whole. */
  readonly says: ReadonlyMap<string, string>;
}

/** The fields of a lane entry's record; none for another record. */
const fieldsOf = (body: StoreRecord["body"]): Readonly<Record<string, unknown>> =>
  (body["fields"] ?? {}) as Readonly<Record<string, unknown>>;

/**
 * Whether the item is private by what it says itself. The partition planned for
 * it can be `private` for less: while any text is missing, no item counts as open.
 */
function saysPrivate(body: StoreRecord["body"]): boolean {
  return isPrivateFrontmatter(fieldsOf(body)) || valueCarriesPrivateRegion(body);
}

/** What makes a file the page of this rule: a rule written in the store has none of it as a field. */
const FORM_FIELDS: ReadonlySet<string> = new Set(["id", "kind"]);

/** Whether the file says the same as what stands: dates and counts of a rule are no words of it. */
function saysTheSame(says: Offered["says"], registers: RegisterSet<string>): boolean {
  const empty = canonicalJson(null);
  return [...new Set([...says.keys(), ...registers.keys()])]
    .filter((name) => STATE_FIELDS.has(name) || !WORDLESS_FIELDS.has(name))
    .filter((name) => !FORM_FIELDS.has(name))
    .every((name) => {
      const value = registers.get(name)?.winner.value ?? empty;
      return value === (says.get(name) ?? empty);
    });
}

/** How `item` is placed beside `held`, the records of its key. */
function placingOf(held: Held, where: WrittenWhere, item: Offered): Placing {
  const fileMs = item.writtenMs;
  // The first one is no earlier version of anything: the store held nothing of
  // the page when it came in beside a missing text.
  const records = inFoldOrder(prepareRecords(held.records).records);
  const offered = records
    .filter((record, i) => i === 0 || !keptAsEarlier(record))
    .map((record) => ({ record, says: proposed(record) }));
  const names = new Set([WHOLE, ...offered.flatMap(({ says }) => [...(says?.keys() ?? [])])]);
  const now = Date.now();
  const registers = new RegisterSet<string>();
  for (const { record, says } of offered) {
    const authority = preferenceRecordAuthority(record);
    if (authority === null) continue;
    for (const name of says?.keys() ?? names) {
      registers.offer(name, { record, authority, value: says?.get(name) ?? TOMBSTONE });
    }
  }
  const fromFiles = offered.some(
    ({ record, says }) => says?.has(WHOLE) === true && !where.storeAlone(record),
  );
  const outranks = ({ authority }: RegisterEntry<string>): boolean =>
    item.authority !== null && authorityRank(authority) > authorityRank(item.authority);
  /** Whether what the store holds under `name` stands above the file. */
  const stands = (name: string): boolean => {
    const { winner, history } = registers.get(name)!;
    if (winner.value === TOMBSTONE) {
      if (migratedMark(winner.record) !== null || where.besideFiles(winner.record)) return false;
      return winner.authority === "human" || writtenMs(winner, history, now) > fileMs;
    }
    if (name === WHOLE && winner.value !== EXISTS && outranks(winner)) return true;
    const brought = broughtBy(winner, history);
    if (brought.value === EXISTS || migratedMark(brought.record) !== null) return false;
    return !fromFiles || writtenMs(brought, history, now) >= fileMs;
  };
  const standing = registers.keys().filter(stands);
  const below = standing.some((name) => !WORDLESS_FIELDS.has(name));
  const state = standing.some((name) => STATE_FIELDS.has(name));
  // Words of a rule the file has otherwise than a stronger authority wrote them.
  const outranked = [...item.says].some(([name, value]) => {
    const winner = registers.get(name)?.winner;
    return (
      winner !== undefined &&
      !WORDLESS_FIELDS.has(name) &&
      !FORM_FIELDS.has(name) &&
      winner.value !== value &&
      outranks(winner)
    );
  });
  // Where the page is, or, of a removed one that stays so, where it was.
  const whole = registers.get(WHOLE);
  const page =
    whole?.removed === true && below
      ? whole.history.findLast(({ value }) => value !== TOMBSTONE)
      : whole?.winner;
  const inPrivate =
    page !== undefined && page.value !== TOMBSTONE && held.inPrivate.has(page.record.id);
  const live = whole?.removed === false ? whole.winner.record : undefined;
  // What a machine without `private` reads: a move that was stopped left the text there.
  const inShared = new RegisterSet<string>();
  for (const entry of whole?.history ?? []) {
    if (!held.inPrivate.has(entry.record.id)) inShared.offer(WHOLE, entry);
  }
  return {
    ...(below ? { below: names } : {}),
    ...(!below && standing.length > 0
      ? { without: new Set([...standing, ...(state ? STATE_FIELDS : [])]) }
      : {}),
    ...((below || state || outranked) && !saysTheSame(item.says, registers) ? { older: true } : {}),
    ...(inPrivate ? { inPrivate: true } : {}),
    ...(below &&
    item.saysPrivate &&
    live?.kind === LANE_ENTRY_KIND &&
    (!inPrivate || inShared.get(WHOLE)?.removed === false)
      ? { open: live }
      : {}),
  };
}

/**
 * When the machine that wrote `record` wrote it, by its own clock. A record
 * of a machine whose store holds later ones takes their time and one more
 * step; its id keeps the time of the machine (`FORMAT.md`, `id`). A copy of
 * the state of a rule counts from the record it copies.
 */
function ownMs(record: StoreRecord): number {
  return Math.min(foldPlace(record).hlc.physical, ulidTime(record.id));
}

/**
 * When `entry` was written, which is never before what it replaced: the clock
 * of its machine may be behind. Times after `now` prove nothing.
 */
function writtenMs<V>(
  { record }: RegisterEntry<V>,
  history: ReadonlyArray<RegisterEntry<V>>,
  now: number,
): number {
  const at = history.findIndex((entry) => entry.record === record);
  const before = history.slice(0, Math.max(at, 0)).map((entry) => ownMs(entry.record));
  return Math.max(ownMs(record), ...before.filter((ms) => ms <= now));
}

/** The entry that brought the value of `winner`: later ones only repeat it. */
function broughtBy(
  winner: RegisterEntry<string>,
  history: ReadonlyArray<RegisterEntry<string>>,
): RegisterEntry<string> {
  let brought = winner;
  for (let i = history.indexOf(winner) - 1; i >= 0; i--) {
    const earlier = history[i]!;
    if (earlier.value === winner.value) brought = earlier;
    else if (earlier.authority === winner.authority) break;
  }
  return brought;
}

/**
 * The records that move the page of `record`, whose file is `file`, into
 * `private`, as a write that makes a page private has them: its removal, for a
 * machine that holds only `shared`, then its text once more, now with the mark.
 * The text has to be written first ({@link ImportBatch.flush}): a stop before the
 * removal then leaves the page private here and as open elsewhere as it was, and
 * the next import moves it again.
 * A rollback writes the page into a file, where the mark alone keeps it private.
 * The text may have come from a file; as it stands now it comes from none.
 */
function movedToPrivate({ body, agent, scope }: StoreRecord, file: string): AppendInput[] {
  const at = { stream: "events", agent, scope: scope ?? null } as const;
  const { [AUTHORITY_FIELD]: authority, lane, entry, raw, ...said } = body;
  const { [MIGRATED_FIELD]: _mark, [LEGACY_DEVICE_FIELD]: _device, ...rest } = said;
  const own = (body["fields"] ?? {}) as Readonly<Record<string, unknown>>;
  const { visibility = [] } = own;
  const tokens = [visibility, REMOTE_DENY_VISIBILITY_TOKEN].flat().map(String);
  const shown = tokens.length > 1 ? tokens : tokens[0]!;
  // A move that was stopped has given it the mark.
  const has = isPrivateFrontmatter(own);
  const fields = has ? own : { ...own, visibility: shown };
  const before = typeof raw === "string" ? raw : undefined;
  const marked = has || before === undefined ? before : withVisibility(before, shown);
  const text = typeof body["text"] === "string" ? body["text"] : "";
  const kept = rawToKeep(file, marked, fields, text);
  return [
    {
      ...at,
      partition: "shared",
      kind: LANE_ENTRY_REMOVE_KIND,
      body: { [AUTHORITY_FIELD]: authority, lane, entry },
    },
    {
      ...at,
      partition: "private",
      kind: LANE_ENTRY_KIND,
      body: {
        ...rest,
        [AUTHORITY_FIELD]: authority,
        lane,
        entry,
        fields,
        ...(kept !== undefined ? { raw: kept } : {}),
      },
    },
  ];
}

/**
 * The text of a page with `visibility` in its head; none when it has no head
 * to edit. A field that holds what an edit would lose stays as it is, and the
 * new one stands below it: of a field given twice, the last one counts.
 */
function withVisibility(raw: string, visibility: string | string[]): string | undefined {
  try {
    return editFrontmatterText(raw, { visibility });
  } catch (error) {
    if (!(error instanceof FrontmatterEditError)) throw error;
  }
  const lead = raw.startsWith("\uFEFF") ? 1 : 0;
  const head = matchFrontmatterBlock(raw.slice(lead));
  if (head === null) return undefined;
  const from = raw.indexOf("\n") + 1;
  const close = raw.indexOf("\n", from + head.block.length) + 1;
  const [, line] = formatFrontmatter({ visibility }, "").split("\n");
  const eol = raw.slice(0, from).endsWith("\r\n") ? "\r\n" : "\n";
  return raw.slice(0, close) + line + eol + raw.slice(close);
}

/** `input` written as `placing` says. */
function placed(input: AppendInput, { below, without }: Placing, inPrivate: boolean): AppendInput {
  let { body, scope } = input;
  if (input.kind === PREFERENCE_SET_KIND && (below !== undefined || without !== undefined)) {
    const fields = Object.fromEntries(
      Object.entries((body["fields"] ?? {}) as Record<string, unknown>).filter(([name]) =>
        below === undefined ? without?.has(name) !== true : below.has(name),
      ),
    );
    body = { ...body, fields };
    if (!("scope" in fields)) scope = null;
  }
  const own = body[AUTHORITY_FIELD];
  if (below !== undefined && own !== undefined) {
    body = { ...body, [AUTHORITY_FIELD]: EARLIER_VERSION, [ACTED_BY]: own };
  }
  return {
    ...input,
    body,
    ...(scope !== undefined ? { scope } : {}),
    ...(inPrivate ? { partition: "private" } : {}),
  };
}

/** The files whose imported text the store keeps as an earlier version, by vault-relative path. */
export function filesKeptAsEarlier(store: StoreHandle): string[] {
  const keys = new Set<string>();
  forEachHeldRecord(store, (_partition, record) => {
    if (keptAsEarlier(record)) keys.add(migratedMark(record)!.key);
  });
  return [...keys].toSorted();
}

/**
 * Name the files taken in while a text of the store was missing whose page
 * the store had a text of, once every text is here. Returns those that are
 * still open.
 */
export function settleEarly(store: StoreHandle, left: LeftFileNotes): ReadonlyArray<string> {
  const early = left.early();
  if (early.length === 0) return early;
  const older = new StoreTexts({ store, ...UNASKED }).passedOver(new Set(early));
  if (older === null) return early;
  left.settled(older);
  return [];
}

/** Whether a text of the store that can hold a file up has not arrived. */
export function lacksText(store: StoreHandle): boolean {
  return new StoreTexts({ store, ...UNASKED }).lacksText();
}

export class ImportBatch {
  private planned: Planned[] = [];
  private readonly texts: StoreTexts;

  constructor(private readonly ctx: ImportBatchContext) {
    this.texts = new StoreTexts(ctx);
  }

  /** The lines of the store that left items for a later import. */
  missing(): MissingText[] {
    return this.texts.missing();
  }

  /**
   * Plan one item. Throws {@link PartitionUnavailableError}, before
   * anything of the item is planned to be written, when a record it lacks
   * belongs to a partition this machine does not hold.
   */
  plan(
    item: LegacyItem,
    records: ReadonlyArray<DualWriteRecord>,
    key: string,
    sum: string,
    known: JournalRow | undefined,
  ): void {
    const ctx = this.ctx;
    const partition = known?.partition ?? ctx.partitionFor(records);
    const parts = records.length;
    const ids = Array.from({ length: parts }, (_, i) => known?.ids[i] ?? "");
    const sums = Array.from({ length: parts }, (_, i) => known?.sums[i] ?? "");
    const legacyDevice = item.shape === "line" ? item.device : "";
    const writes: Planned["writes"] = [];
    for (const [part, record] of records.entries()) {
      if (ids[part] !== "") continue;
      const copy = ctx.matchCopy(record);
      if (copy !== undefined) {
        ids[part] = copy.id;
        sums[part] = copy.sum;
        continue;
      }
      if (!ctx.store.partitions.has(partition)) {
        throw new PartitionUnavailableError(partition, ctx.store.root);
      }
      const agent =
        record.agent !== undefined && record.agent.trim() !== "" ? record.agent : ctx.agent;
      writes.push({
        part,
        input: {
          partition,
          stream: record.stream,
          ...(record.ledger !== undefined ? { ledger: record.ledger } : {}),
          kind: record.kind,
          agent,
          scope: record.scope ?? null,
          body: {
            ...record.body,
            [VAULT_ID_FIELD]: ctx.vaultId,
            [LEGACY_DEVICE_FIELD]: legacyDevice,
            [MIGRATED_FIELD]: { key, sum, part, parts, vault: ctx.scope.vault },
          },
        },
      });
    }
    this.planned.push({ key, sum, partition, ids, sums, writes });
    if (this.planned.length >= Math.max(1, this.ctx.batchItems ?? IMPORT_BATCH_ITEMS)) this.flush();
  }

  /** Write every planned item: its records, then its journal row. */
  flush(): void {
    const planned = this.planned;
    if (planned.length === 0) return;
    this.planned = [];
    const ctx = this.ctx;
    const placings = this.texts.placings(
      planned.map((p) => ({
        key: p.key,
        records: p.writes.map((w) => w.input),
      })),
    );
    const batch: Planned[] = [];
    const moves: AppendInput[] = [];
    const older: string[] = [];
    const early: string[] = [];
    const madePrivate: string[] = [];
    for (const [i, p] of planned.entries()) {
      const placing = placings[i]!;
      if (placing.waits === true) {
        ctx.onWaits?.(p.key);
        continue;
      }
      // An item written in part before stays where its first part is.
      const moved = placing.inPrivate === true && p.ids.every((id) => id === "");
      const writes = p.writes.map((w) => ({ ...w, input: placed(w.input, placing, moved) }));
      batch.push({ ...p, partition: writes[0]?.input.partition ?? p.partition, writes });
      if (placing.open !== undefined) moves.push(...movedToPrivate(placing.open, p.key));
      if (placing.older === true) older.push(p.key);
      else if (moved && p.partition !== "private") madePrivate.push(p.key);
      if (placing.early === true) early.push(p.key);
    }
    ctx.left?.add({ older, early, private: madePrivate }, new Set(batch.map((p) => p.key)));
    appendRecords(
      ctx.store,
      // The shards are written in the order the inputs name them, so this one
      // text, twice in the store, puts all private texts before the removals.
      moves.length > 0 ? [moves[1]!, ...moves] : [],
      ctx.afterShardAppended !== undefined ? { afterShard: ctx.afterShardAppended } : {},
    );
    const inputs = batch.flatMap((p) => p.writes.map((w) => w.input));
    const written = appendRecords(
      ctx.store,
      inputs,
      ctx.afterShardAppended !== undefined ? { afterShard: ctx.afterShardAppended } : {},
    );
    let at = 0;
    for (const p of batch) {
      for (const w of p.writes) {
        const { record } = written[at]!;
        at += 1;
        p.ids[w.part] = record.id;
        p.sums[w.part] = record.sum;
        ctx.afterPartAppended?.(w.part, p.ids.length);
      }
      ctx.afterItemAppended?.();
    }
    const rows: JournalRow[] = batch.map((p) => ({
      key: p.key,
      sum: p.sum,
      ids: p.ids,
      sums: p.sums,
      partition: p.partition,
      vault: ctx.scope.vault,
    }));
    appendJournalRows(ctx.dir, rows);
    for (const row of rows) journalSet(ctx.journal, row);
    ctx.afterFlush?.(rows.length);
    // A verdict on a page reference is never older than one batch.
    endPrivacyBatchChunk();
  }
}
