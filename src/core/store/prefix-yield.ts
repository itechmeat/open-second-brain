/**
 * What the verified prefix of a shard yielded for one question (change
 * lighter-faster-context, design D6.4).
 *
 * A reader that needs a few facts of a long stream (what was spent today,
 * the last dream that changed rules) pays for the whole stream each time:
 * every line is parsed to find them. This memory keeps, per store, shard
 * and question, what the read of the shard up to a byte yielded, with the
 * length, the sha256 and the stamp of those bytes. The next reader proves
 * the bytes unchanged and parses only what follows them:
 *
 *  - the shard has the same size and its stamp vouches (`fs-stamp.ts`): the
 *    kept yield answers, for one `stat`;
 *  - the shard is as long or longer and its first bytes hash to the kept
 *    sum: only the bytes after them are parsed;
 *  - anything else: the shard is read whole.
 *
 * These are the rules of the engine's memory of verified prefixes
 * (`store-engine/prefix-trust.ts`). It cannot stand in for this one: it
 * moves on with every read, so it says what was verified and not what this
 * question has seen.
 *
 * An entry is made only from a clean read: no diagnostic, no unfinished
 * last line, no record whose body lies in a blob (present or not), because
 * a blob can disappear, break or come back while the shard keeps its bytes.
 * A shard with such a record is parsed from the last clean prefix each
 * time, or whole. A yield depends on nothing else but the bytes: neither on
 * the order of records nor on a clock, and a line an older version or
 * another process appended lies after the kept bytes.
 *
 * The memory is device-local state in the store's state directory, never in
 * the synced store: one file per store root and question, written by atomic
 * rename over what the file holds at the time. Two processes that write at
 * once lose at most each other's newest entries; a lost, damaged (it ends
 * with its own sum) or foreign file costs a whole read. A question keeps no text of a record in it, only
 * what points at one or a number: the file outlives the partition it was
 * read from.
 */

import { createHash, type Hash } from "node:crypto";
import { type BigIntStats, lstatSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { atomicWriteFileSync } from "../fs-atomic.ts";
import { ensureFolderForOwner, sameDevIno, stampVouches, statSettled } from "../fs/index.ts";
import {
  compareHlc,
  parseHlc,
  partitionDir,
  STORE_PARTITIONS,
  VERIFIED_PREFIXES_VERIFIER,
  type Hlc,
  type ReadRecord,
  type ShardEntry,
  type StoreInspection,
  type StorePartition,
  type StreamRef,
} from "../store-engine/index.ts";
import { gcHintTick } from "./gc-hint.ts";
import {
  fromCaller,
  noteReadClock,
  replacedShards,
  rethrowCaller,
  scanShard,
  type PassOver,
  type ReadShardOptions,
} from "./reader.ts";
import { hashRange } from "./read/stream-read.ts";
import { isRealDirBelowPartition } from "./safe-fs.ts";
import { recordsSeenShards, trackSeenShards } from "./seen-shards.ts";
import { listShards } from "./shard-list.ts";
import { deviceStateDirFor, type StateDirs } from "./store-paths.ts";

/** Layout of the memory file; a file of another one is read as empty. */
const PREFIX_YIELD_LAYOUT = 1;

/** Gathers the yield of one shard. */
export interface YieldCollector<Y> {
  /** One verified record, in file order; its body may be a pending blob reference. */
  add(read: ReadRecord): void;
  /** What the shard yielded up to here; read once. */
  done(): Y;
}

/** A question whose answer is made of what each shard yields. */
export interface YieldQuestion<Y> {
  /** Names the memory file: lower-case words joined by hyphens. */
  readonly name: string;
  /** Raised with every change of what a yield holds or means. */
  readonly version: number;
  /** Collect a shard from its start (`null`), or on from what its prefix yielded. */
  readonly collect: (kept: Y | null) => YieldCollector<Y>;
  /**
   * A yield read back from the memory, or `null` when it is no yield or
   * cannot answer what is asked now; the shard is then read whole.
   */
  readonly parse: (raw: unknown) => Y | null;
  /** Lines the question can do without parsing (`reader.ts` `PassOver`). */
  readonly passOver?: PassOver;
}

/** What one shard yielded, and what the answer cost. */
export interface ShardYield<Y> {
  readonly partition: StorePartition;
  readonly partitionRoot: string;
  readonly shard: ShardEntry;
  readonly yielded: Y;
  /** `stat`: nothing was read; `tail`: only what follows the kept prefix; `whole`. */
  readonly read: "stat" | "tail" | "whole";
  /** Records parsed. */
  readonly lines: number;
}

/** The answer of every shard of a stream in the partitions this machine holds. */
export interface PrefixYields<Y> {
  /** Partition by partition, in the order the shards are listed. */
  readonly shards: ReadonlyArray<ShardYield<Y>>;
  /**
   * `<partition>/<shard>`, or the stream, of what could not be opened or
   * listed. A shard read only in part (a damaged line, a blob that has not
   * arrived) is not named: its readable records are in its yield.
   */
  readonly unreadable: ReadonlyArray<string>;
  /**
   * `<partition>/<shard>` of what this machine read before and finds no
   * more, without the shards of a retired device and those a compaction
   * replaced: what they held is in no yield. For a reader whose answer is a
   * total. Only when a shard is gone are the others read for a compaction.
   */
  readonly missing: () => ReadonlyArray<string>;
}

/** One remembered prefix. */
interface Entry<Y> {
  readonly length: number;
  readonly sha256: string;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  /** Wall clock (ms) before the `stat` and the read the entry was made from. */
  readonly readAtMs: number;
  /** The newest clock of the prefix, `null` for none: a reuse receives it as the read did. */
  readonly hlc: string | null;
  readonly yielded: Y;
}

function memoryPath(store: StoreInspection, name: string, dirs: StateDirs | undefined): string {
  const root = createHash("sha256").update(resolve(store.root)).digest("hex").slice(0, 16);
  return join(deviceStateDirFor(store.storeId, dirs), `prefix-yield-${name}-${root}.json`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The text of a memory file: `open`, its JSON without the closing brace, and the sum of that. */
function sealed(open: string): string {
  return `${open},"sum":"${createHash("sha256").update(open).digest("hex")}"}\n`;
}

/** What {@link sealed} adds to the text it closes, in characters. */
const SEAL_LENGTH = sealed("").length;

/**
 * The raw entries of the memory at `path`; none when it is missing, damaged
 * or made under other rules. The bytes of a shard prove what was read, not
 * that this file still says it, so the file is held to its own sum.
 */
function rawEntries(path: string, storeId: string, version: number): Record<string, unknown> {
  try {
    const text = readFileSync(path, "utf8");
    if (sealed(text.slice(0, -SEAL_LENGTH)) !== text) return {};
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) &&
      parsed["layout"] === PREFIX_YIELD_LAYOUT &&
      parsed["verifier"] === VERIFIED_PREFIXES_VERIFIER &&
      parsed["store"] === storeId &&
      parsed["version"] === version &&
      isObject(parsed["shards"])
      ? parsed["shards"]
      : {};
  } catch {
    return {};
  }
}

function entryOf<Y>(raw: unknown, question: YieldQuestion<Y>): Entry<Y> | null {
  if (!isObject(raw)) return null;
  const { length, sha256, readAtMs, hlc } = raw;
  if (
    typeof length !== "number" ||
    !Number.isSafeInteger(length) ||
    length < 0 ||
    typeof sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(sha256) ||
    typeof readAtMs !== "number" ||
    !(hlc === null || (typeof hlc === "string" && parseHlc(hlc) !== null))
  ) {
    return null;
  }
  const yielded = question.parse(raw["yield"]);
  if (yielded === null) return null;
  try {
    return {
      length,
      sha256,
      dev: BigInt(raw["dev"] as string),
      ino: BigInt(raw["ino"] as string),
      mtimeNs: BigInt(raw["mtimeNs"] as string),
      ctimeNs: BigInt(raw["ctimeNs"] as string),
      readAtMs,
      hlc,
      yielded,
    };
  } catch {
    return null;
  }
}

function serialised<Y>(entry: Entry<Y>): Record<string, unknown> {
  return {
    length: entry.length,
    sha256: entry.sha256,
    dev: String(entry.dev),
    ino: String(entry.ino),
    mtimeNs: String(entry.mtimeNs),
    ctimeNs: String(entry.ctimeNs),
    readAtMs: entry.readAtMs,
    hlc: entry.hlc,
    yield: entry.yielded,
  };
}

function sameStamp(a: BigIntStats, b: BigIntStats): boolean {
  return (
    sameDevIno(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs
  );
}

/** A shard as this read met it. */
interface ShardPlace {
  readonly partitionRoot: string;
  readonly path: string;
  readonly dirs: StateDirs | undefined;
  /** Whether every folder from the partition to the shard is a real one. */
  readonly realFolders: () => boolean;
}

interface ShardAnswer<Y> extends Pick<ShardYield<Y>, "yielded" | "read" | "lines"> {
  /** The entry to keep; absent, the memory of the shard stays as it is. */
  readonly keep?: Entry<Y>;
}

/** A kept prefix the shard still holds, and the hash state of its bytes. */
interface ProvenPrefix<Y> {
  readonly entry: Entry<Y>;
  readonly hash: Hash;
}

/** Answer for one shard; `null` for what is no regular file. Throws what the open or the read throws. */
function readShardYield<Y>(
  place: ShardPlace,
  question: YieldQuestion<Y>,
  kept: Entry<Y> | null,
): ShardAnswer<Y> | null {
  const { partitionRoot, path, dirs } = place;
  // The clock before the stat, the stat before the read: the racy-window rule.
  const readAtMs = Date.now();
  const before = lstatSync(path, { bigint: true });
  let proven: ProvenPrefix<Y> | null = null;
  // No file id, no way to tell a replaced file from an appended one.
  if (kept !== null && before.isFile() && before.ino !== 0n) {
    if (stampVouches({ ...kept, size: BigInt(kept.length) }, before) && place.realFolders()) {
      if (kept.hlc !== null) noteReadClock({ partitionRoot, dirs }, kept.hlc);
      return { yielded: kept.yielded, read: "stat", lines: 0 };
    }
    if (Number(before.size) >= kept.length) {
      const hash = hashRange(path, partitionRoot, createHash("sha256"), 0, kept.length);
      if (hash !== null && hash.copy().digest("hex") === kept.sha256) {
        proven = { entry: kept, hash };
      }
    }
  }
  const from = proven?.entry.length ?? 0;
  const upTo = Number(before.size);
  const sumOfRest = (): string | null =>
    hashRange(path, partitionRoot, proven?.hash.copy() ?? createHash("sha256"), from, upTo)?.digest(
      "hex",
    ) ?? null;
  // Times this young do not show a write that lands now, so the bytes are
  // summed on both sides of the read; settled times are proof by themselves.
  const settled = statSettled(before, readAtMs);
  const sumBefore = settled ? null : sumOfRest();

  const collector = question.collect(proven?.entry.yielded ?? null);
  let newest: Hlc | null = null;
  let newestText: string | null = proven?.entry.hlc ?? null;
  if (newestText !== null) newest = parseHlc(newestText);
  const clock = (hlc: string): void => {
    const read = parseHlc(hlc);
    if (read !== null && (newest === null || compareHlc(read, newest) > 0)) {
      newest = read;
      newestText = hlc;
    }
  };
  let lines = 0;
  let inline = true;
  const { passOver } = question;
  const options: ReadShardOptions = {
    partitionRoot,
    dirs,
    ...(from > 0 ? { offset: from } : {}),
    ...(passOver !== undefined
      ? {
          passOver: (text, device) => {
            const hlc = passOver(text, device);
            if (hlc !== null) clock(hlc);
            return hlc;
          },
        }
      : {}),
  };
  const scan = scanShard(path, options, (read) => {
    gcHintTick();
    lines += 1;
    clock(read.record.hlc);
    if (read.bodyState !== "inline") inline = false;
    fromCaller(() => collector.add(read));
  });
  if (scan.diagnostics.some((d) => d.kind === "not-a-file")) return null;
  const after = lstatSync(path, { bigint: true });
  // What was parsed belongs to the proven prefix only when it came from the
  // same file: one replaced after the check is read whole.
  if (proven !== null && (!sameDevIno(before, after) || Number(after.size) < from)) {
    return readShardYield(place, question, null);
  }
  if (proven !== null && proven.entry.hlc !== null) {
    noteReadClock({ partitionRoot, dirs }, proven.entry.hlc);
  }
  const answer = {
    yielded: collector.done(),
    read: proven === null ? ("whole" as const) : ("tail" as const),
    lines,
  };
  // An unfinished last line ends the read before the end of the shard.
  const clean =
    inline &&
    scan.diagnostics.length === 0 &&
    scan.nextOffset === upTo &&
    before.ino !== 0n &&
    sameStamp(before, after);
  if (!clean) return answer;
  const sha256 = sumOfRest();
  if (
    sha256 === null ||
    (!settled && sumBefore !== sha256) ||
    !sameStamp(after, lstatSync(path, { bigint: true }))
  ) {
    return answer;
  }
  const { dev, ino, mtimeNs, ctimeNs } = after;
  const keep = {
    length: upTo,
    sha256,
    dev,
    ino,
    mtimeNs,
    ctimeNs,
    readAtMs,
    hlc: newestText,
    yielded: answer.yielded,
  };
  return { ...answer, keep };
}

/**
 * Ask `question` of the stream `ref` in every partition of `store` this
 * machine holds, through the memory of what verified prefixes yielded. The
 * answer is the one a read of every shard from its start gives.
 */
export function readPrefixYields<Y>(
  store: StoreInspection,
  ref: StreamRef,
  question: YieldQuestion<Y>,
  dirs?: StateDirs,
): PrefixYields<Y> {
  const path = memoryPath(store, question.name, dirs);
  const raw = rawEntries(path, store.storeId, question.version);
  const shards: ShardYield<Y>[] = [];
  const unreadable: string[] = [];
  const learned = new Map<string, Entry<Y>>();
  const listed = new Set<string>();
  const gone: (() => string[])[] = [];
  const stream = ref.ledger === undefined ? ref.stream : `${ref.stream}/${ref.ledger}`;
  for (const partition of STORE_PARTITIONS) {
    if (!store.partitions.has(partition)) continue;
    const partitionRoot = partitionDir(store.root, partition);
    let entries: ReadonlyArray<ShardEntry>;
    try {
      entries = listShards(partitionRoot, ref);
    } catch {
      unreadable.push(`${partition}/${stream}`);
      // Its shards are unknown, not gone: what is kept of them stays.
      for (const key of Object.keys(raw)) if (key.startsWith(`${partition}/`)) listed.add(key);
      continue;
    }
    const folders = new Map<string, boolean>();
    for (const shard of entries) {
      const key = `${partition}/${shard.rel}`;
      listed.add(key);
      const folder = dirname(shard.path);
      const realFolders = (): boolean => {
        const known = folders.get(folder) ?? isRealDirBelowPartition(partitionRoot, folder);
        folders.set(folder, known);
        return known;
      };
      try {
        const place = { partitionRoot, path: shard.path, dirs, realFolders };
        const answer = readShardYield(place, question, entryOf(raw[key], question));
        if (answer === null) {
          unreadable.push(key);
          continue;
        }
        const { keep, ...yielded } = answer;
        if (keep !== undefined) learned.set(key, keep);
        shards.push({ partition, partitionRoot, shard, ...yielded });
      } catch (err) {
        rethrowCaller(err);
        unreadable.push(key);
      }
    }
    // The ledger of seen shards learns of a new one here as from any read.
    const track = (replaced?: ReadonlySet<string>): string[] =>
      trackSeenShards(
        partitionRoot,
        { prefix: `${stream}/` },
        entries.map((shard) => shard.rel),
        replaced,
        dirs,
      );
    if (track().length > 0) {
      gone.push(() =>
        track(replacedIn(entries, { partitionRoot, dirs })).map((rel) => `${partition}/${rel}`),
      );
    }
  }
  if (learned.size > 0 || Object.keys(raw).some((key) => !listed.has(key))) {
    save(path, store.storeId, question.version, learned, listed);
  }
  return { shards, unreadable, missing: () => gone.flatMap((names) => names()) };
}

/** The shards that the compactions recorded in `entries` replaced. One that cannot be read names none. */
function replacedIn(
  entries: ReadonlyArray<ShardEntry>,
  options: ReadShardOptions,
): ReadonlySet<string> {
  return replacedShards(
    entries.flatMap(({ path }) => {
      try {
        return scanShard(path, options, () => gcHintTick()).compactions;
      } catch {
        return [];
      }
    }),
  );
}

/**
 * Write what this read learned over what the file holds now, without the
 * shards that left. Never throws: a memory that cannot be written costs the
 * next reader a whole read.
 */
function save<Y>(
  path: string,
  storeId: string,
  version: number,
  learned: ReadonlyMap<string, Entry<Y>>,
  listed: ReadonlySet<string>,
): void {
  // A read that may leave no trace of itself leaves none here either.
  if (!recordsSeenShards()) return;
  try {
    const shards: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(rawEntries(path, storeId, version))) {
      if (listed.has(key)) shards[key] = entry;
    }
    for (const [key, entry] of learned) shards[key] = serialised(entry);
    ensureFolderForOwner(dirname(path));
    const text = JSON.stringify({
      layout: PREFIX_YIELD_LAYOUT,
      verifier: VERIFIED_PREFIXES_VERIFIER,
      store: storeId,
      version,
      shards,
    });
    atomicWriteFileSync(path, sealed(text.slice(0, -1)), { mode: 0o600 });
  } catch {
    // Best effort, as above.
  }
}
