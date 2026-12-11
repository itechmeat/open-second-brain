/**
 * The device-local memory of verified shard prefixes: for a process that
 * opts in ({@link trustVerifiedPrefixes}), a shard read from its start
 * skips the envelope check (the checksum over the canonical JSON of every
 * record, most of the cost of a read) for the lines it verified before,
 * as long as those bytes are unchanged.
 *
 * What is remembered, per shard: the length of a prefix whose every line
 * verified (a read with no diagnostic), the sha256 of each 1 MiB block of
 * those bytes ({@link VERIFIED_PREFIXES_BLOCK_BYTES}, the last one partial),
 * and the file's stamp (device, inode, size, times) when they were read.
 *
 * The proof covers the very bytes that are parsed. The reader feeds the
 * trust object each chunk of the shard right after its `readSync` and
 * before any line of it is parsed ({@link PrefixTrust.feed}), and a line
 * skips the envelope check only when its end is at or before the confirmed
 * end: the end of the longest run of bytes from 0 proven, BY THE BUFFERS
 * THAT ARE PARSED, to be the bytes that verified before. That run grows
 * under one of two rules, chosen before the read:
 *
 *  - stamp mode (same size, and the stamp still vouches: same inode, size
 *    and times, observed outside the racy window, `fs-stamp.ts`): after
 *    each chunk is in the buffer, one `fstat` must still equal the stamp
 *    that vouched. A write between the two moves the times (ctime cannot
 *    be set by a user), and the stamp was vouched only when its times are
 *    at least the racy window older than its read, so a changed file never
 *    matches. No hashing.
 *  - hash mode (the file grew, or the stamp does not vouch): each block
 *    of the remembered prefix is hashed from the bytes fed and compared
 *    with the remembered one; a match confirms the block, the first
 *    mismatch ends the run for good.
 *
 * Bytes that arrive out of order, with a gap, or past a mismatch end the
 * run for good: trust is contiguous from 0 only, so a line that spans
 * chunks or a changed block is verified whole. A line whose end is past
 * the confirmed end is verified, as without the memory: a changed line is
 * reported, never handed out clean.
 *
 * Anything else (no entry, a shorter file) trusts nothing and reads the
 * shard whole, verifying every line, as without the memory; the blocks of
 * what it verifies are hashed along the way, to remember. A trusted line
 * is still parsed, its device still checked against the shard's, and a
 * blob body still read and checked: only the envelope check of unchanged
 * bytes is skipped.
 *
 * Only the hooks opt in ({@link trustVerifiedPrefixes}): they must answer
 * inside the host's time limit on a large store (today the session start
 * injection, the view render, the lifecycle capture with its workers and
 * the Stop quote check). One other use is scoped to a single synchronous
 * call, {@link withTrustedVerifiedPrefixes}: the
 * dream digest notice the MCP server builds for its `initialize` answer,
 * which is the notice the session start hook reads under the same trust.
 * No command does, so `o2b doctor` and every other command find a record
 * that fails verification exactly as before, and no MCP tool call runs
 * with the trust on.
 *
 * The second mode is the process-local scope
 * ({@link withVerifiedOnce}, {@link withVerifiedOnceAsync}), for the
 * commands that read the store several times over (`o2b brain status`,
 * `o2b doctor`). It trusts nothing from disk: its memory starts empty
 * when the outermost scope opens, is never read from or written to a
 * file, and is dropped when that scope ends. Inside it, a read trusts
 * only bytes that a read of the same scope verified and that are proven
 * unchanged by the same rules, so every record a command returns was
 * checked by the envelope rules in that command. In a process that
 * already trusts the persistent memory (a hook) the scope changes
 * nothing.
 *
 * The memory is device-local state (the store's directory under the
 * state base, keyed by the store root as the seen-shards ledger is),
 * never in the synced store. It is written by atomic rename (a temporary
 * file renamed over it), merged with what is on disk at the time, so two
 * sessions writing at once lose at most each other's newest entries; a
 * lost, stale or unreadable file only costs a full read. A kill in the
 * middle of a write leaves the old file whole, and a file cut short does
 * not parse, so it is never trusted. Every entry vouches only for the
 * bytes it hashed, so an old entry a writer puts back after another
 * dropped it trusts nothing that changed since: its blocks are compared
 * with the bytes the reader holds, never with a separate read.
 *
 * It is written as soon as what it holds is worth keeping, not only when
 * the process exits: once the reads have checked many lines since the
 * last write, and at the end of a hook's read pass
 * ({@link flushVerifiedPrefixes}). A hook the host kills at its time limit
 * keeps what it verified before the kill; the exit write is left with
 * whatever came after.
 *
 * The remembered checks are kept across releases: they are made under the
 * envelope rules version (`ENVELOPE_RULES_VERSION`, next to
 * `verifyEnvelope`) and the store format version, in a file of this
 * layout ({@link VERIFIED_PREFIXES_LAYOUT}), and a file made under any
 * other key (a file of 2.0.9 or 2.0.10, keyed on the release) is read as
 * empty: one full check, then remembered under the new key.
 *
 * The memory is trusted as much as the store is, and no more: it sits in
 * this user's own state directory, so whoever can write it can write the
 * store's shards as well. It is not signed, and the state base is not meant
 * to live in a synced folder.
 */

import { createHash, type Hash } from "node:crypto";
import { type BigIntStats, fstatSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import { atomicWriteText } from "../fs-atomic.ts";
import { sameDevIno } from "../fs-identity.ts";
import { stampVouches } from "../fs-stamp.ts";
import { processDirsEnv } from "../platform-dirs.ts";
import { STORE_FORMAT_VERSION, STORE_PARTITIONS, type StorePartition } from "./constants.ts";
import { ENVELOPE_RULES_VERSION } from "./envelope.ts";
import { readStoreId } from "./store-open.ts";
import { deviceStateDirFor } from "./store-paths.ts";

/** File name of the memory, before the store-root key. */
const MEMORY_FILE = "verified-prefixes";

/**
 * Layout of the memory file: what each remembered entry means. A file of
 * another layout is read as empty. `tests/core/store/envelope-rules-pin.test.ts`
 * pins the code that writes and reads an entry and fails until this is
 * raised with any change to it.
 */
export const VERIFIED_PREFIXES_LAYOUT = 2;

/**
 * The block the prefix is hashed by. The reader reads a shard from byte 0
 * in chunks of this size, so each chunk it feeds completes whole blocks;
 * `tests/core/store/verified-prefixes-mid-read.test.ts` holds the two
 * equal.
 */
export const VERIFIED_PREFIXES_BLOCK_BYTES = 1 << 20;

/**
 * What the remembered checks were made under: the rules a line is checked
 * by and the store format, not the release, so an update that leaves both
 * as they were keeps the memory. A build that checks by other rules checks
 * every line again. The text never equals the release-keyed one of 2.0.9
 * and 2.0.10 (`<release>/<format>`), so their files are read as empty.
 */
export const VERIFIED_PREFIXES_VERIFIER = `envelope-rules-${ENVELOPE_RULES_VERSION}/format-${STORE_FORMAT_VERSION}`;

/**
 * Once the reads of this process have checked this many lines since the
 * memory was last written (in one shard or across several), the next
 * shard they remember writes it at once: a check that large (a tenth of a
 * second or more) is worth a write of a few milliseconds, and a hook
 * killed later keeps it.
 */
export const VERIFIED_PREFIXES_EAGER_LINES = 4096;

interface PrefixEntry {
  /** Bytes from the shard's start whose every line verified. */
  readonly size: number;
  /**
   * sha256 of each {@link VERIFIED_PREFIXES_BLOCK_BYTES} block of those
   * bytes from byte 0, the last one partial (ending at `size`):
   * `Math.ceil(size / VERIFIED_PREFIXES_BLOCK_BYTES)` of them, none for
   * an empty prefix.
   */
  readonly blocks: readonly string[];
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  /** Wall-clock time (ms) taken before the read that verified the bytes. */
  readonly readAtMs: number;
}

interface Memory {
  readonly path: string;
  readonly entries: Map<string, PrefixEntry>;
  /** Keys this process changed (set or dropped) since its last flush. */
  readonly touched: Set<string>;
}

let trusting = false;
let exitHook = false;
const memories = new Map<string, Memory>();
/** Depth of open process-local scopes; the scope memory exists while it is above zero. */
let scopeDepth = 0;
/** The memory of the open scope: per memory file, per shard key, `null` while no scope is open. */
let scopeEntries: Map<string, Map<string, PrefixEntry>> | null = null;
/** Memory file of each partition root, `null` for one outside a store. */
const memoryFileOf = new Map<string, { file: string; partition: StorePartition } | null>();

const stats = { trustedLines: 0, verifiedLines: 0, prefixHashes: 0, remembered: 0 };
/** Lines the reads of this process checked since the memory was last written. */
let checkedSinceWrite = 0;

/** Whether `raw` is an entry's block list: one hex sha256 per block of a prefix of `size` bytes, no other. */
function isBlockList(raw: unknown, size: number): raw is readonly string[] {
  if (!Array.isArray(raw) || raw.length !== Math.ceil(size / VERIFIED_PREFIXES_BLOCK_BYTES)) {
    return false;
  }
  return raw.every((sum) => typeof sum === "string" && /^[0-9a-f]{64}$/.test(sum));
}

/**
 * Counters since the process started: lines whose envelope check was
 * skipped, lines checked in a trusting read, blocks of a remembered prefix
 * whose hash was compared with the bytes read (hash mode), entries
 * remembered.
 */
export function verifiedPrefixStats(): {
  readonly trustedLines: number;
  readonly verifiedLines: number;
  readonly prefixHashes: number;
  readonly remembered: number;
} {
  return { ...stats };
}

/**
 * Let the shard reads of this process trust remembered verifications
 * (the hooks). The memory is written once the reads have checked many
 * lines ({@link VERIFIED_PREFIXES_EAGER_LINES}), by
 * {@link flushVerifiedPrefixes} (called when a whole-log read pass ends,
 * `brain/log-days.ts`), and when the process exits, if anything is left
 * unwritten.
 */
export function trustVerifiedPrefixes(): void {
  trusting = true;
  if (!exitHook) {
    exitHook = true;
    process.on("exit", () => flushVerifiedPrefixes());
  }
}

/** Whether this process trusts remembered verifications (a hook, or inside a scope). */
export function trustsVerifiedPrefixes(): boolean {
  return trusting || scopeDepth > 0;
}

/**
 * Run the synchronous `fn` with the shard reads trusting the memory, when
 * the process does not already trust, and turn it off again in `finally`
 * (after a flush, as a hook's read pass ends with one). In a process that
 * already trusts ({@link trustVerifiedPrefixes}) it only runs `fn`.
 *
 * The scope is SYNCHRONOUS only: `trusting` is one flag for the whole
 * process, so an `await` inside `fn` would let other work run under the
 * trust after the scope meant to end. It exists for the dream digest
 * notice of the MCP handshake (`buildInstructions`), which is the notice
 * the session start hook reads under the same trust; tool calls never
 * run inside it. No exit hook is installed: the flush in `finally`
 * covers what the scope verified.
 */
export function withTrustedVerifiedPrefixes<T>(fn: () => T): T {
  if (trusting) return fn();
  trusting = true;
  try {
    return fn();
  } finally {
    trusting = false;
    flushVerifiedPrefixes();
  }
}

/**
 * Run the synchronous `fn` in a process-local scope: inside it, a shard
 * read trusts only bytes that a read inside the same open scope verified
 * and that are proven unchanged since (stamp vouches, or the prefix
 * hashes to the remembered sha256). Every record the read returns was
 * checked by the envelope rules inside this scope.
 *
 * What is NOT trusted: anything on disk (the memory is neither read nor
 * written here, there is no flush and no exit hook), anything verified by
 * another process, and anything verified before the scope opened or
 * after it ended. A shard with any diagnostic is never remembered, so
 * each read of it verifies and reports again. In a process that already
 * trusts the persistent memory (a hook) the scope changes nothing.
 *
 * The depth counter is shared with {@link withVerifiedOnceAsync}: the
 * memory is created when the depth goes from 0 to 1 and dropped when it
 * returns to 0, in `finally`, also on a throw.
 */
export function withVerifiedOnce<T>(fn: () => T): T {
  if (trusting) return fn();
  openScope();
  try {
    return fn();
  } finally {
    closeScope();
  }
}

/**
 * The asynchronous form of {@link withVerifiedOnce}, for a body that
 * awaits between its reads. Overlapping scopes in one process (a server
 * answering two calls at once) share one depth counter, so the memory
 * lives until the last of them ends; nothing is trusted after that.
 */
export async function withVerifiedOnceAsync<T>(fn: () => Promise<T>): Promise<T> {
  if (trusting) return fn();
  openScope();
  try {
    return await fn();
  } finally {
    closeScope();
  }
}

function openScope(): void {
  scopeDepth += 1;
  if (scopeDepth === 1) scopeEntries = new Map();
}

/** The entries of the open scope for the shards under one memory file. */
function scopedMemory(file: string): Map<string, PrefixEntry> {
  let entries = scopeEntries!.get(file);
  if (entries === undefined) {
    entries = new Map();
    scopeEntries!.set(file, entries);
  }
  return entries;
}

function closeScope(): void {
  scopeDepth -= 1;
  if (scopeDepth === 0) scopeEntries = null;
}

function isPartition(value: string): value is StorePartition {
  return (STORE_PARTITIONS as ReadonlyArray<string>).includes(value);
}

function locate(partitionRoot: string): { file: string; partition: StorePartition } | null {
  const known = memoryFileOf.get(partitionRoot);
  if (known !== undefined) return known;
  let found: { file: string; partition: StorePartition } | null = null;
  const partition = basename(partitionRoot);
  if (isPartition(partition)) {
    try {
      const storeId = readStoreId(partitionRoot);
      if (storeId !== null) {
        const storeRoot = resolve(dirname(partitionRoot));
        const rootKey = createHash("sha256").update(storeRoot).digest("hex").slice(0, 16);
        const dir = deviceStateDirFor(storeId, processDirsEnv());
        found = { file: join(dir, `${MEMORY_FILE}-${rootKey}.json`), partition };
      }
    } catch {
      found = null;
    }
  }
  memoryFileOf.set(partitionRoot, found);
  return found;
}

function parseEntries(text: string): Map<string, PrefixEntry> {
  const out = new Map<string, PrefixEntry>();
  const parsed = JSON.parse(text) as {
    version?: unknown;
    verifier?: unknown;
    shards?: Record<string, unknown>;
  };
  if (
    parsed.version !== VERIFIED_PREFIXES_LAYOUT ||
    parsed.verifier !== VERIFIED_PREFIXES_VERIFIER ||
    typeof parsed.shards !== "object" ||
    parsed.shards === null
  ) {
    return out;
  }
  for (const [key, raw] of Object.entries(parsed.shards)) {
    const e = raw as Record<string, unknown>;
    if (
      typeof e["size"] !== "number" ||
      !Number.isSafeInteger(e["size"]) ||
      e["size"] < 0 ||
      !isBlockList(e["blocks"], e["size"]) ||
      typeof e["readAtMs"] !== "number"
    ) {
      continue;
    }
    try {
      out.set(key, {
        size: e["size"],
        blocks: [...e["blocks"]],
        dev: BigInt(e["dev"] as string),
        ino: BigInt(e["ino"] as string),
        mtimeNs: BigInt(e["mtimeNs"] as string),
        ctimeNs: BigInt(e["ctimeNs"] as string),
        readAtMs: e["readAtMs"],
      });
    } catch {
      // An entry that does not parse is not trusted; the shard is read whole.
    }
  }
  return out;
}

function readEntries(file: string): Map<string, PrefixEntry> {
  try {
    return parseEntries(readFileSync(file, "utf8"));
  } catch {
    return new Map();
  }
}

function memoryFor(file: string): Memory {
  let memory = memories.get(file);
  if (memory === undefined) {
    memory = { path: file, entries: readEntries(file), touched: new Set() };
    memories.set(file, memory);
  }
  return memory;
}

function serialise(entries: ReadonlyMap<string, PrefixEntry>): string {
  const shards: Record<string, unknown> = {};
  for (const key of [...entries.keys()].toSorted()) {
    const e = entries.get(key)!;
    shards[key] = {
      size: e.size,
      blocks: e.blocks,
      dev: String(e.dev),
      ino: String(e.ino),
      mtimeNs: String(e.mtimeNs),
      ctimeNs: String(e.ctimeNs),
      readAtMs: e.readAtMs,
    };
  }
  return `${JSON.stringify({ version: VERIFIED_PREFIXES_LAYOUT, verifier: VERIFIED_PREFIXES_VERIFIER, shards })}\n`;
}

/**
 * Write what this process learned: its changed entries over what the file
 * holds now (another session may have written since this one read it),
 * by atomic rename. Writes nothing when nothing changed since the last
 * write. Never throws; a write that fails only costs time.
 */
export function flushVerifiedPrefixes(): void {
  checkedSinceWrite = 0;
  for (const memory of memories.values()) {
    if (memory.touched.size === 0) continue;
    try {
      const merged = readEntries(memory.path);
      for (const key of memory.touched) {
        const mine = memory.entries.get(key);
        if (mine === undefined) merged.delete(key);
        else merged.set(key, mine);
      }
      mkdirSync(dirname(memory.path), { recursive: true });
      atomicWriteText(memory.path, serialise(merged));
      memory.touched.clear();
    } catch {
      // Best-effort: a memory that cannot be written is rebuilt by a later read.
    }
  }
}

/** Forget the loaded memories and the counters (tests that stand for a new process). */
export function resetVerifiedPrefixesForTests(): void {
  trusting = false;
  memories.clear();
  memoryFileOf.clear();
  stats.trustedLines = 0;
  stats.verifiedLines = 0;
  stats.prefixHashes = 0;
  stats.remembered = 0;
  checkedSinceWrite = 0;
  scopeDepth = 0;
  scopeEntries = null;
}

/** Whether `stat` is still the file the entry's stamp vouched for (every field equal). */
function stampEqual(entry: PrefixEntry, stat: BigIntStats): boolean {
  return (
    entry.dev === stat.dev &&
    entry.ino === stat.ino &&
    BigInt(entry.size) === stat.size &&
    entry.mtimeNs === stat.mtimeNs &&
    entry.ctimeNs === stat.ctimeNs
  );
}

/**
 * A trusting read of one shard: what it may skip, proven by the bytes it
 * is fed as it reads them.
 */
export interface PrefixTrust {
  /**
   * The end of the longest run of bytes from 0 proven so far to be the
   * verified bytes BY THE BUFFERS THAT WERE PARSED. A line that ends at or
   * before it skips the envelope check. The end never moves back.
   */
  confirmedUntil(): number;
  /**
   * The bytes of one chunk the read just got from `readSync` at `base`,
   * called before any line of it is parsed. Feeds must be contiguous from
   * byte 0. In stamp mode one `fstat` after the bytes are in the buffer
   * extends the confirmed run over the chunk (capped at the remembered
   * size) while the stamp that vouched still holds; in hash mode every
   * remembered block whose bytes are now complete is compared, a match
   * extends the run to the block's end. A mismatch, a stamp that moved,
   * bytes out of order or a gap ends the trust for good. Never throws.
   */
  feed(base: number, bytes: Buffer): void;
  /** Counts one line: skipped (trusted) or checked. */
  count(trusted: boolean): void;
  /**
   * After the read: remember the shard as verified up to `nextOffset`
   * when the read was clean (no diagnostic, nothing held back), every byte
   * of the file was fed and the file did not change while it was read;
   * forget the entry when the read was not clean. The entry stores the
   * block hashes of the bytes this read parsed. A read under a stamp that
   * vouched to the end keeps the entry as it is (nothing new to remember);
   * one whose stamp stopped vouching mid-read remembers nothing.
   */
  finish(read: {
    readonly clean: boolean;
    readonly nextOffset: number;
    readonly size: number;
  }): void;
}

/**
 * The trust a read of the shard open at `fd` from its start may place in
 * the memory, the persistent one of a hook or the one of the open
 * process-local scope; `null` when this process trusts neither (or the
 * shard is outside a store). Never throws.
 */
export function prefixTrustFor(
  fd: number,
  path: string,
  partitionRoot: string,
): PrefixTrust | null {
  if (!trusting && scopeEntries === null) return null;
  let located: { file: string; partition: StorePartition } | null;
  let before: BigIntStats;
  // Before the stat and the read, as the racy-window rule asks (`fs-stamp.ts`).
  const readAtMs = Date.now();
  try {
    located = locate(partitionRoot);
    if (located === null) return null;
    before = fstatSync(fd, { bigint: true });
  } catch {
    return null;
  }
  const key = `${located.partition}/${relative(partitionRoot, path).split("\\").join("/")}`;
  // A hook trusts the persistent memory; a scope trusts its own, in memory.
  const persistent = trusting;
  const memory = persistent ? memoryFor(located.file) : null;
  const entries = memory === null ? scopedMemory(located.file) : memory.entries;
  const entry = entries.get(key);
  const size = Number(before.size);
  // Stamp mode: the entry stands and each chunk is proven by one `fstat`.
  // Hash mode: the remembered blocks are compared with the bytes fed.
  let stamp = false;
  let compared = false;
  if (entry !== undefined && size >= entry.size) {
    if (
      size === entry.size &&
      stampVouches(
        {
          dev: entry.dev,
          ino: entry.ino,
          size: BigInt(entry.size),
          mtimeNs: entry.mtimeNs,
          ctimeNs: entry.ctimeNs,
          readAtMs: entry.readAtMs,
        },
        before,
      )
    ) {
      stamp = true;
    } else {
      compared = true;
    }
  }
  /** The confirmed end of the verified bytes (a run from 0). */
  let confirmed = 0;
  /** The trust ended for good: nothing past `confirmed` is trusted. */
  let stopped = !stamp && !compared;
  /** The feeds stopped being contiguous from 0: nothing more is proven or remembered. */
  let broken = false;
  /** The first byte not yet fed. */
  let fed = 0;
  // Hash mode: the remembered block being confirmed, and its running hash
  // from the block's start (`null` once every block is confirmed or one
  // mismatched).
  let block = 0;
  let blockHash: Hash | null = compared ? createHash("sha256") : null;
  // The new entry: the blocks of the whole read, hashed as fed. None in
  // stamp mode (no hashing there: the entry stands).
  const blocks: string[] = [];
  let newHash: Hash | null = stamp ? null : createHash("sha256");

  return {
    confirmedUntil: () => confirmed,
    feed(base, bytes) {
      if (base !== fed || broken) {
        stopped = true;
        broken = true;
        return;
      }
      const end = base + bytes.length;
      fed = end;
      // The new entry's blocks: the running hash is cut at each block boundary.
      for (let cursor = 0; newHash !== null && cursor < bytes.length;) {
        const boundary = (blocks.length + 1) * VERIFIED_PREFIXES_BLOCK_BYTES;
        const take = Math.min(bytes.length - cursor, boundary - (base + cursor));
        newHash.update(bytes.subarray(cursor, cursor + take));
        cursor += take;
        if (base + cursor === boundary) {
          blocks.push(newHash.digest("hex"));
          newHash = createHash("sha256");
        }
      }
      if (stopped) return;
      if (stamp) {
        // The bytes are in the buffer: the stamp that vouched must still hold.
        try {
          if (stampEqual(entry!, fstatSync(fd, { bigint: true })))
            confirmed = Math.min(entry!.size, end);
          else stopped = true;
        } catch {
          stopped = true;
        }
        return;
      }
      // Hash mode: the bytes inside the remembered prefix feed the block
      // being confirmed, cut at each remembered block's end, so a chunk
      // that crosses a boundary puts each byte in its own block's hash.
      // A block is compared as soon as its bytes are complete; the first
      // mismatch ends the trust for good.
      for (
        let cursor = 0;
        blockHash !== null && cursor < bytes.length && base + cursor < entry!.size;
      ) {
        const blockEnd = Math.min((block + 1) * VERIFIED_PREFIXES_BLOCK_BYTES, entry!.size);
        const take = Math.min(bytes.length - cursor, blockEnd - (base + cursor));
        blockHash.update(bytes.subarray(cursor, cursor + take));
        cursor += take;
        if (base + cursor !== blockEnd) continue;
        const sum = blockHash.digest("hex");
        stats.prefixHashes += 1;
        if (sum !== entry!.blocks[block]) {
          stopped = true;
          blockHash = null;
          return;
        }
        confirmed = blockEnd;
        block += 1;
        blockHash = block < entry!.blocks.length ? createHash("sha256") : null;
      }
    },
    count(trusted) {
      if (trusted) stats.trustedLines += 1;
      else {
        stats.verifiedLines += 1;
        if (memory !== null) checkedSinceWrite += 1;
      }
    },
    finish(read) {
      if (!read.clean) {
        if (entry !== undefined) {
          entries.delete(key);
          memory?.touched.add(key);
        }
        return;
      }
      // Under a stamp that vouched to the end of the read the entry stands
      // as it is; one that stopped vouching has nothing to remember.
      if (stamp) return;
      if (broken || read.nextOffset !== read.size || fed !== read.size || newHash === null) return;
      let after: BigIntStats;
      try {
        after = fstatSync(fd, { bigint: true });
      } catch {
        return;
      }
      if (
        !sameDevIno(before, after) ||
        after.size !== before.size ||
        after.mtimeNs !== before.mtimeNs ||
        after.ctimeNs !== before.ctimeNs ||
        Number(after.size) !== read.size
      ) {
        return;
      }
      // The last block is partial unless the size is a whole number of blocks.
      if (fed % VERIFIED_PREFIXES_BLOCK_BYTES !== 0) blocks.push(newHash.digest("hex"));
      entries.set(key, {
        size: read.size,
        blocks,
        dev: after.dev,
        ino: after.ino,
        mtimeNs: after.mtimeNs,
        ctimeNs: after.ctimeNs,
        readAtMs,
      });
      if (memory !== null) memory.touched.add(key);
      stats.remembered += 1;
      // A large check is written now, so a kill before the pass ends keeps it.
      if (checkedSinceWrite >= VERIFIED_PREFIXES_EAGER_LINES) flushVerifiedPrefixes();
    },
  };
}
