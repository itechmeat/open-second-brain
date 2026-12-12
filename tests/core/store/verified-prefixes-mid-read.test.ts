/**
 * The proof of a trusted prefix covers the very bytes the reader parses
 * (`src/core/store/verified-prefixes.ts`): a line may skip the envelope
 * check only when the bytes handed to the parser are proven to be the
 * bytes that verified before, by the buffer they are parsed from.
 *
 * Each case rewrites one line of a remembered shard in place, at the same
 * length and with a wrong checksum, between the moment the old code took
 * its proof and the moment the reader read the line: before the reader's
 * `readSync` (stamp mode, the proof was the `fstat` before it), or before
 * the reader's `readSync` that follows the hash read (hash mode, the old
 * code read the prefix twice). The property: the read either reports the
 * changed line (`corrupt-line`) or returns exactly the original records
 * (the rewrite came after those bytes were in the buffer); never the
 * rewritten record with no diagnostic.
 *
 * The `readSync` of the shard is intercepted with the forwarding
 * `node:fs` mock idiom of `tests/core/brain/log-append-io.test.ts`, for
 * the shard's file descriptor only, armed per test. Every module under
 * test is imported after the mock.
 */
import * as fsNamespace from "node:fs";
import {
  afterEach,
  describe,
  expect,
  mock,
  setDefaultTimeout,
  setSystemTime,
  test,
} from "bun:test";

const realReadSync = fsNamespace.readSync;
const realWriteSync = fsNamespace.writeSync;
const realFstatSync = fsNamespace.fstatSync;
const realOpenSync = fsNamespace.openSync;
const realCloseSync = fsNamespace.closeSync;

/** One armed interception: the shard's fd, and the rewrite to land before its n-th `readSync`. */
interface Plan {
  readonly dev: number;
  readonly ino: number;
  readonly beforeCall: number;
  readonly rewrite: () => void;
  /** Whether the rewrite landed. */
  done: boolean;
  calls: number;
}
let plan: Plan | undefined;

function isArmed(fd: number): boolean {
  if (plan === undefined || plan.done) return false;
  const st = realFstatSync(fd);
  return st.dev === plan.dev && st.ino === plan.ino;
}

mock.module("node:fs", () => ({
  ...fsNamespace,
  readSync(
    fd: number,
    buffer: Buffer,
    offset: number,
    length: number,
    position: number | null,
  ): number {
    if (isArmed(fd)) {
      plan!.calls += 1;
      if (plan!.calls >= plan!.beforeCall) {
        plan!.done = true;
        plan!.rewrite();
      }
    }
    return realReadSync(fd, buffer, offset, shortLength(fd, length), position);
  },
  closeSync(fd: number): void {
    // A read that never reached the n-th call (one read of the whole
    // shard): the rewrite lands once the bytes are all in the buffer.
    if (isArmed(fd)) {
      plan!.done = true;
      plan!.rewrite();
    }
    realCloseSync(fd);
  },
}));

/**
 * A short read to force: the shard's descriptor, and how many bytes
 * fewer than asked its n-th `readSync` moves (the rest stays for the
 * next call, as a short read does). Independent of `plan`.
 */
let short:
  | {
      readonly dev: number;
      readonly ino: number;
      readonly call: number;
      readonly by: number;
      calls: number;
    }
  | undefined;

function shortLength(fd: number, length: number): number {
  if (short === undefined || length <= short.by) return length;
  const st = realFstatSync(fd);
  if (st.dev !== short.dev || st.ino !== short.ino) return length;
  short.calls += 1;
  return short.calls === short.call ? length - short.by : length;
}

const { RACY_WINDOW_MS } = await import("../../../src/core/fs-stamp.ts");
const { appendRecords } = await import("../../../src/core/store/appender.ts");
const { VERIFIED_PREFIXES_BLOCK_BYTES } =
  await import("../../../src/core/store/verified-prefixes.ts");
const { readShard } = await import("../../../src/core/store/reader.ts");
const { readStreamRecords } = await import("../../../src/core/store/read/stream-read.ts");
const { openStore } = await import("../../../src/core/store/store-open.ts");
const { partitionDir } = await import("../../../src/core/store/store-paths.ts");
const {
  flushVerifiedPrefixes,
  resetVerifiedPrefixesForTests,
  trustVerifiedPrefixes,
  verifiedPrefixStats,
  withVerifiedOnce,
} = await import("../../../src/core/store/verified-prefixes.ts");
const { CLI_SPAWN_BUDGET_MS } = await import("../../helpers/cli-timeout.ts");
type StoreEnv = import("./fixtures/store-env.ts").StoreEnv;
const { makeStoreEnv } = await import("./fixtures/store-env.ts");

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | null = null;
afterEach(() => {
  plan = undefined;
  short = undefined;
  setSystemTime();
  resetVerifiedPrefixesForTests();
  env?.cleanup();
  env = null;
});

const NEWLINE = 10;
const SHARD = `log/dev-a/${new Date().toISOString().slice(0, 7)}.jsonl`;

function append(e: StoreEnv, from: number, count: number, textOf: (i: number) => string): string {
  const results = appendRecords(
    openStore({ root: e.storeRoot, device: "dev-a" }),
    Array.from({ length: count }, (_, i) => ({
      partition: "shared" as const,
      stream: "log" as const,
      kind: "log-event",
      agent: "t",
      body: {
        timestamp: "2026-11-20T09:00:00Z",
        event_type: "note",
        body: { text: textOf(from + i) },
      },
    })),
  );
  return results[0]!.path;
}

const linesOf = (from: number, count: number): string =>
  append(env!, from, count, (i) => `event ${i}`);

/**
 * Arm the rewrite of the line that holds `find` in the shard at `path`:
 * `find` becomes `replace` (same byte length) in place, by a write of the
 * same length through another descriptor, before the n-th `readSync` of
 * the shard's descriptor.
 */
function arm(
  path: string,
  find: string,
  replace: string,
  beforeCall: number,
  searchFrom = 0,
): number {
  expect(Buffer.byteLength(replace)).toBe(Buffer.byteLength(find));
  const bytes = fsNamespace.readFileSync(path);
  const at = bytes.indexOf(find, searchFrom);
  expect(at).toBeGreaterThan(0);
  // Where the line that holds it starts (what a diagnostic reports).
  const lineStart = bytes.subarray(0, at).lastIndexOf(NEWLINE) + 1;
  const probe = realOpenSync(path, "r");
  const st = realFstatSync(probe);
  realCloseSync(probe);
  plan = {
    dev: st.dev,
    ino: st.ino,
    beforeCall,
    done: false,
    calls: 0,
    rewrite: () => {
      const firstWrite = fsNamespace.statSync(path);
      const wfd = realOpenSync(path, "r+");
      realWriteSync(wfd, Buffer.from(replace), 0, Buffer.byteLength(replace), at);
      realCloseSync(wfd);
      // Never rest on the file system's timestamp grain (about 16 ms on
      // Windows, longer than a test takes): the shard's times were made to
      // look settled with a clock moved forward, so a rewrite in the same
      // tick would keep them, which no rewrite of a settled file does. The
      // rewrite carries a modification time the first write did not have,
      // as in `verified-prefixes.test.ts`.
      fsNamespace.utimesSync(path, firstWrite.atime, new Date(firstWrite.mtimeMs + 5_000));
    },
  };
  return lineStart;
}

/** A read in a fresh process that opts in (the memory comes from disk only). */
function trusting() {
  resetVerifiedPrefixesForTests();
  trustVerifiedPrefixes();
}

function readLog(e: StoreEnv) {
  return readStreamRecords(e.storeRoot, "shared", { stream: "log" });
}

function readShardTrusted(e: StoreEnv, path: string) {
  return readShard(path, { partitionRoot: partitionDir(e.storeRoot, "shared") });
}

/** Make the shard's n-th `readSync` move `by` bytes fewer than asked. */
function armShort(path: string, call: number, by: number): void {
  const probe = realOpenSync(path, "r");
  const st = realFstatSync(probe);
  realCloseSync(probe);
  short = { dev: st.dev, ino: st.ino, call, by, calls: 0 };
}

/** Make the times of the shard settle, as `verified-prefixes.test.ts` does, before the read that remembers it. */
function settle(): void {
  setSystemTime(new Date(Date.now() + RACY_WINDOW_MS + 1_000));
}

/** Byte offsets of the lines of `bytes`: `[start, end)` per line, `end` past its newline. */
function lineRanges(bytes: Buffer): { readonly start: number; readonly end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  let start = 0;
  for (let at = bytes.indexOf(NEWLINE); at !== -1; at = bytes.indexOf(NEWLINE, at + 1)) {
    ranges.push({ start, end: at + 1 });
    start = at + 1;
  }
  return ranges;
}

/** A shard of more than two blocks: lines of about 4 KiB, `event <i> ` then padding, so each text is unique. */
function bigShard(count: number): string {
  return append(env!, 0, count, (i) => `event ${i} ${"x".repeat(4000)}`);
}

/** What a read of the shard without any trust returns, called while the original bytes are on disk. */
function readLogOriginal(e: StoreEnv, path: string): ReturnType<typeof readShard>["records"] {
  resetVerifiedPrefixesForTests();
  return readShard(path, { partitionRoot: partitionDir(e.storeRoot, "shared") }).records;
}

/** The text of line `i` of a big shard, and its same-length replacement with a wrong checksum. */
function bigText(i: number): { readonly find: string; readonly replace: string } {
  const find = `event ${i} `;
  return { find, replace: `event X${" ".repeat(find.length - 7)}` };
}

/** A remembered shard of two blocks with one record appended after it: the prefix is proven by hash. */
function twoBlocks(prefix: string): { readonly path: string; readonly size: number } {
  env = makeStoreEnv(prefix, { legacyTree: false });
  const path = bigShard(270);
  const size = fsNamespace.statSync(path).size;
  // Two remembered blocks: a little over one.
  expect(size).toBeGreaterThan(VERIFIED_PREFIXES_BLOCK_BYTES);
  expect(size).toBeLessThan(2 * VERIFIED_PREFIXES_BLOCK_BYTES);
  trusting();
  expect(readLog(env).unreadable).toEqual([]);
  flushVerifiedPrefixes();
  append(env, 270, 1, (i) => `event ${i}`);
  return { path, size };
}

describe("the proof of a trusted prefix is the buffer that is parsed", () => {
  test("stamp mode: a line rewritten after the vouching fstat and before the read is verified", () => {
    env = makeStoreEnv("o2b-verified-mid-stamp-", { legacyTree: false });
    const path = linesOf(0, 10);
    // The times are settled when the shard is remembered, so the stamp of
    // the next read vouches without hashing.
    settle();
    trusting();
    expect(readLog(env).unreadable).toEqual([]);
    flushVerifiedPrefixes();
    const at = arm(path, "event 3", "event X", 1);
    trusting();
    const read = readShardTrusted(env, path);
    expect(plan?.done).toBe(true);
    // The rewritten line is checked and found, not handed out clean.
    expect(read.diagnostics.map((d) => [d.kind, d.offset])).toEqual([["corrupt-line", at]]);
    expect(read.records).toHaveLength(9);
    expect(verifiedPrefixStats()).toMatchObject({ trustedLines: 0, verifiedLines: 10 });
    expect(readLog(env).unreadable).toEqual([SHARD]);
  });

  test("hash mode: a line rewritten between the hash read and the parse read is never handed out clean", () => {
    env = makeStoreEnv("o2b-verified-mid-hash-", { legacyTree: false });
    const path = linesOf(0, 10);
    // What a read of the original bytes returns, checked without any trust.
    resetVerifiedPrefixesForTests();
    const original = JSON.stringify(readShardTrusted(env, path).records);
    trusting();
    expect(readLog(env).unreadable).toEqual([]);
    flushVerifiedPrefixes();
    // An append: the stamp no longer vouches, the prefix is proven by hash.
    append(env, 10, 1, (i) => `event ${i}`);
    arm(path, "event 3", "event X", 2);
    trusting();
    const read = readShardTrusted(env, path);
    expect(plan?.done).toBe(true);
    // Either the changed line is reported, or the read parsed the bytes
    // that verified (the rewrite came after them): the original records.
    if (read.diagnostics.length === 0) {
      expect(JSON.stringify(read.records.slice(0, 10))).toBe(original);
      expect(read.records).toHaveLength(11);
    } else {
      expect(read.diagnostics.map((d) => d.kind)).toEqual(["corrupt-line"]);
      expect(read.records).toHaveLength(10);
    }
    expect(read.records.some((r) => JSON.stringify(r.record).includes("event X"))).toBe(false);
    expect(verifiedPrefixStats().verifiedLines).toBe(1);
  });

  test("hash mode over several blocks: block 0 is trusted, the changed line of block 1 is reported, the rest is verified", () => {
    env = makeStoreEnv("o2b-verified-mid-blocks-", { legacyTree: false });
    const path = bigShard(600);
    trusting();
    expect(readLog(env).unreadable).toEqual([]);
    flushVerifiedPrefixes();
    // An append: the stamp no longer vouches, the prefix is proven block by block.
    append(env, 600, 1, (i) => `event ${i}`);
    const bytes = fsNamespace.readFileSync(path);
    const ranges = lineRanges(bytes);
    expect(ranges.length).toBe(601);
    // A line whole inside the second block.
    const inside = ranges.findIndex(
      (r) =>
        r.start >= VERIFIED_PREFIXES_BLOCK_BYTES + 10 &&
        r.end <= 2 * VERIFIED_PREFIXES_BLOCK_BYTES - 10,
    );
    expect(inside).toBeGreaterThan(0);
    const text = bigText(inside);
    const at = arm(path, text.find, text.replace, 2);
    trusting();
    const read = readShardTrusted(env, path);
    expect(plan?.done).toBe(true);
    expect(read.diagnostics.map((d) => [d.kind, d.offset])).toEqual([["corrupt-line", at]]);
    expect(read.records.some((r) => JSON.stringify(r.record).includes("event X"))).toBe(false);
    // The lines that end in block 0 were trusted, every line after the
    // change was verified: block 0 compared and matched, block 1 compared
    // and found changed, no block after it.
    const trusted = ranges.filter((r) => r.end <= VERIFIED_PREFIXES_BLOCK_BYTES).length;
    expect(trusted).toBeGreaterThan(200);
    expect(verifiedPrefixStats()).toMatchObject({
      trustedLines: trusted,
      verifiedLines: ranges.length - trusted,
      prefixHashes: 2,
      remembered: 0,
    });
  });

  test("a line that spans a block boundary is trusted only once both its blocks are proven", () => {
    env = makeStoreEnv("o2b-verified-mid-span-", { legacyTree: false });
    const path = bigShard(600);
    trusting();
    expect(readLog(env).unreadable).toEqual([]);
    flushVerifiedPrefixes();
    // Same size, times inside the racy window: the prefix is proven by hash.
    const ranges = lineRanges(fsNamespace.readFileSync(path));
    const span = ranges.findIndex(
      (r) => r.start < VERIFIED_PREFIXES_BLOCK_BYTES && r.end > VERIFIED_PREFIXES_BLOCK_BYTES,
    );
    expect(span).toBeGreaterThan(0);
    // Both blocks match: every line is trusted, the spanning one too.
    trusting();
    const whole = readShardTrusted(env, path);
    expect(whole.diagnostics).toEqual([]);
    expect(whole.records).toHaveLength(600);
    expect(verifiedPrefixStats()).toMatchObject({
      trustedLines: 600,
      verifiedLines: 0,
      prefixHashes: 3,
    });

    // The part of the spanning line that lies in block 1 rewritten before
    // the second chunk is read: its second block is not the remembered
    // one, so the line is verified whole (its carried part from the first
    // chunk included) and found, as is every line after it. A rewrite of
    // its part in block 0 after that chunk was read changes nothing the
    // reader parses: the record is the verified one.
    const at = arm(path, "x".repeat(64), "y".repeat(64), 2, VERIFIED_PREFIXES_BLOCK_BYTES + 10);
    trusting();
    const read = readShardTrusted(env, path);
    expect(plan?.done).toBe(true);
    expect(read.diagnostics.map((d) => [d.kind, d.offset])).toEqual([["corrupt-line", at]]);
    expect(read.records).toHaveLength(599);
    const trusted = ranges.filter((r) => r.end <= VERIFIED_PREFIXES_BLOCK_BYTES).length;
    expect(verifiedPrefixStats()).toMatchObject({
      trustedLines: trusted,
      verifiedLines: 600 - trusted,
      // Both blocks were compared: block 0 matched, block 1 did not, and
      // no block after it was.
      prefixHashes: 2,
    });
  });

  test("a rewrite of bytes already in the buffer leaves the record the verified ones", () => {
    env = makeStoreEnv("o2b-verified-mid-carried-", { legacyTree: false });
    const path = bigShard(600);
    trusting();
    expect(readLog(env).unreadable).toEqual([]);
    flushVerifiedPrefixes();
    const ranges = lineRanges(fsNamespace.readFileSync(path));
    const span = ranges.findIndex(
      (r) => r.start < VERIFIED_PREFIXES_BLOCK_BYTES && r.end > VERIFIED_PREFIXES_BLOCK_BYTES,
    );
    const original = JSON.stringify(readLogOriginal(env, path)[span]);
    // The text at the start of the spanning line (block 0, read with the
    // first chunk) rewritten before the second chunk: both blocks still
    // hash to the remembered ones, and the line parsed is the original.
    const text = bigText(span);
    arm(path, text.find, text.replace, 2);
    trusting();
    const read = readShardTrusted(env, path);
    expect(plan?.done).toBe(true);
    expect(read.diagnostics).toEqual([]);
    expect(JSON.stringify(read.records[span])).toBe(original);
    // Nothing changed in the file's times after the read, so nothing is remembered anew.
    expect(verifiedPrefixStats()).toMatchObject({
      trustedLines: 600,
      verifiedLines: 0,
      remembered: 0,
    });
  });

  test("hash mode: a chunk one byte short still compares both blocks, and a change in block 1 is found", () => {
    const { path, size } = twoBlocks("o2b-verified-mid-short-byte-");
    // The first chunk comes up one byte short, so the second one starts
    // at `B - 1` and crosses the boundary between block 0 and block 1:
    // each byte must land in its own block's hash, or block 0 mismatches.
    armShort(path, 1, 1);
    trusting();
    const read = readShardTrusted(env!, path);
    expect(short?.calls).toBeGreaterThanOrEqual(2);
    expect(read.diagnostics).toEqual([]);
    expect(read.records).toHaveLength(271);
    const ranges = lineRanges(fsNamespace.readFileSync(path).subarray(0, size));
    // The lines of the first chunk were parsed before block 0's bytes
    // were complete, so they were verified, as was the appended line past
    // the remembered prefix. Block 0 and block 1 were each compared from
    // its own bytes and matched, and every line parsed after that was
    // trusted.
    const lagging = ranges.filter((r) => r.end <= VERIFIED_PREFIXES_BLOCK_BYTES - 1).length;
    expect(lagging).toBeGreaterThan(0);
    expect(verifiedPrefixStats()).toMatchObject({
      trustedLines: 270 - lagging,
      verifiedLines: lagging + 1,
      prefixHashes: 2,
    });

    // A short chunk of half a block with a change in block 1: the second
    // chunk completes block 0, which is compared and confirmed, so the
    // lines of it that end in block 0 are trusted; block 1 does not
    // match, and every line from there on is verified, the changed one
    // reported.
    resetVerifiedPrefixesForTests();
    const bytes = fsNamespace.readFileSync(path);
    const inside = ranges.findIndex(
      (r) => r.start >= VERIFIED_PREFIXES_BLOCK_BYTES + 10 && r.end <= size - 10,
    );
    expect(inside).toBeGreaterThan(0);
    const text = bigText(inside);
    const changed = ranges[inside]!;
    const wfd = realOpenSync(path, "r+");
    realWriteSync(wfd, Buffer.from(text.replace), 0, text.replace.length, bytes.indexOf(text.find));
    realCloseSync(wfd);
    armShort(path, 1, VERIFIED_PREFIXES_BLOCK_BYTES / 2);
    trusting();
    const after = readShardTrusted(env!, path);
    expect(short?.calls).toBeGreaterThanOrEqual(2);
    expect(after.diagnostics.map((d) => [d.kind, d.offset])).toEqual([
      ["corrupt-line", changed.start],
    ]);
    expect(after.records.some((r) => JSON.stringify(r.record).includes("event X"))).toBe(false);
    expect(after.records).toHaveLength(270);
    const firstChunk = ranges.filter((r) => r.end <= VERIFIED_PREFIXES_BLOCK_BYTES / 2).length;
    const inBlock0 = ranges.filter((r) => r.end <= VERIFIED_PREFIXES_BLOCK_BYTES).length;
    expect(inBlock0 - firstChunk).toBeGreaterThan(0);
    expect(verifiedPrefixStats()).toMatchObject({
      trustedLines: inBlock0 - firstChunk,
      verifiedLines: 271 - (inBlock0 - firstChunk),
      prefixHashes: 2,
    });
  });

  test("the process-local scope (withVerifiedOnce) is proven the same way", () => {
    env = makeStoreEnv("o2b-verified-mid-scope-", { legacyTree: false });
    const path = linesOf(0, 10);
    let read: ReturnType<typeof readShard> | undefined;
    let at = -1;
    const stats = withVerifiedOnce(() => {
      settle();
      expect(readLog(env!).unreadable).toEqual([]);
      at = arm(path, "event 3", "event X", 1);
      read = readShardTrusted(env!, path);
      return verifiedPrefixStats();
    });
    expect(plan?.done).toBe(true);
    expect(read!.diagnostics.map((d) => [d.kind, d.offset])).toEqual([["corrupt-line", at]]);
    expect(read!.records).toHaveLength(9);
    expect(stats).toMatchObject({ trustedLines: 0, verifiedLines: 20 });
  });
});
