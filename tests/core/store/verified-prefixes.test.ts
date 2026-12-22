/**
 * The device-local memory of verified shard prefixes
 * (`src/core/store/verified-prefixes.ts`): a process that opts in (the
 * hooks) skips the envelope check of the bytes it verified before and that
 * are unchanged; an append verifies only its tail; a truncation, a changed
 * byte in the verified prefix or an unreadable memory reads the shard whole;
 * a process that does not opt in (`o2b doctor`, every command) checks
 * every line whatever the memory says; two processes writing the memory at
 * once leave a memory that reads.
 *
 * The process-local scope (`withVerifiedOnce`, `withVerifiedOnceAsync`):
 * inside it a second read of a shard trusts only the bytes the same scope
 * verified and that are proven unchanged; nothing is read from or written
 * to disk; outside it, and after it, every line is checked.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { RACY_WINDOW_MS } from "../../../src/core/fs/index.ts";
import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import { STORE_SHARD_CORRUPT_LINE_CODE } from "../../../src/core/paths/index.ts";
import { buildOperatorSnapshot } from "../../../src/core/brain/temporal/operator-snapshot.ts";
import { appendRecords } from "../../../src/core/store/appender.ts";
import { readShard } from "../../../src/core/store/reader.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore, readStoreId } from "../../../src/core/store/store-open.ts";
import { deviceStateDirFor, partitionDir } from "../../../src/core/store/store-paths.ts";
import {
  VERIFIED_PREFIXES_BLOCK_BYTES,
  VERIFIED_PREFIXES_LAYOUT,
  VERIFIED_PREFIXES_VERIFIER,
  flushVerifiedPrefixes,
  resetVerifiedPrefixesForTests,
  trustVerifiedPrefixes,
  trustsVerifiedPrefixes,
  verifiedPrefixStats,
  withTrustedVerifiedPrefixes,
  withVerifiedOnce,
  withVerifiedOnceAsync,
} from "../../../src/core/store/verified-prefixes.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../../src/core/serving/diagnostic-host.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { snapshotHygieneScan } from "../../helpers/upkeep-ports.ts";

// The concurrency case spawns processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HERE = dirname(fileURLToPath(import.meta.url));
const READER = resolve(HERE, "fixtures", "verified-prefixes-reader.ts");

let env: StoreEnv | null = null;
afterEach(() => {
  setSystemTime();
  resetVerifiedPrefixesForTests();
  env?.cleanup();
  env = null;
});

function append(e: StoreEnv, from: number, count: number): string {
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
        body: { text: `event ${from + i}` },
      },
    })),
  );
  return results[0]!.path;
}

/**
 * The log shard of device `dev-a` this month, relative to its partition:
 * the appender names a shard by the month it writes in, not by the
 * timestamp inside a record's body.
 */
const SHARD = `log/dev-a/${new Date().toISOString().slice(0, 7)}.jsonl`;

const readLog = (e: StoreEnv) => readStreamRecords(e.storeRoot, "shared", { stream: "log" });

/**
 * A read in a fresh process that opts in: the memory comes from disk
 * only, and what the read learned is on disk when it returns.
 */
function trustingRead(e: StoreEnv) {
  resetVerifiedPrefixesForTests();
  trustVerifiedPrefixes();
  const read = readLog(e);
  const stats = verifiedPrefixStats();
  flushVerifiedPrefixes();
  resetVerifiedPrefixesForTests();
  return { read, stats };
}

/** Let another pending scope's continuation run before the next step. */
function tick(): Promise<void> {
  return new Promise((done) => setTimeout(done, 5));
}

interface Counts {
  readonly trusted: number;
  readonly verified: number;
}

function counts(): Counts {
  const now = verifiedPrefixStats();
  return { trusted: now.trustedLines, verified: now.verifiedLines };
}

function between(from: Counts, to: Counts): Counts {
  return { trusted: to.trusted - from.trusted, verified: to.verified - from.verified };
}

function memoryFiles(e: StoreEnv): string[] {
  const storeId = readStoreId(partitionDir(e.storeRoot, "shared"))!;
  const dir = deviceStateDirFor(storeId);
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.startsWith("verified-prefixes-"))
        .map((name) => join(dir, name))
    : [];
}

/** The block hashes of a prefix, as an entry holds them: one per 1 MiB block from byte 0, the last partial. */
function blockHashesOf(bytes: Buffer): string[] {
  const blocks: string[] = [];
  for (
    let at = 0;
    at < bytes.length || (at === 0 && bytes.length === 0);
    at += VERIFIED_PREFIXES_BLOCK_BYTES
  ) {
    blocks.push(
      createHash("sha256")
        .update(bytes.subarray(at, at + VERIFIED_PREFIXES_BLOCK_BYTES))
        .digest("hex"),
    );
    if (bytes.length === 0) break;
  }
  return blocks;
}

/** One byte of the shard turned into another, same length. */
function changeByte(path: string, find: string, replace: string): void {
  const text = readFileSync(path, "utf8");
  expect(text.includes(find)).toBe(true);
  writeFileSync(path, text.replace(find, replace));
}

describe("verified prefixes", () => {
  test("a second process trusts the lines the first verified and checks none again", () => {
    env = makeStoreEnv("o2b-verified-hit-", { legacyTree: false });
    append(env, 0, 20);
    const first = trustingRead(env);
    expect(first.stats).toMatchObject({ trustedLines: 0, verifiedLines: 20, remembered: 1 });
    expect(memoryFiles(env)).toHaveLength(1);
    const second = trustingRead(env);
    expect(second.stats).toMatchObject({ trustedLines: 20, verifiedLines: 0 });
    expect(second.read.records.map((r) => r.id)).toEqual(first.read.records.map((r) => r.id));
    expect(second.read.unreadable).toEqual([]);
  });

  test("a settled stamp vouches for the shard without hashing it", () => {
    env = makeStoreEnv("o2b-verified-stamp-", { legacyTree: false });
    append(env, 0, 5);
    setSystemTime(new Date(Date.now() + RACY_WINDOW_MS + 1_000));
    trustingRead(env);
    const again = trustingRead(env);
    expect(again.stats).toMatchObject({ trustedLines: 5, verifiedLines: 0, prefixHashes: 0 });
  });

  test("an append verifies only the new tail", () => {
    env = makeStoreEnv("o2b-verified-append-", { legacyTree: false });
    append(env, 0, 20);
    trustingRead(env);
    append(env, 20, 3);
    const after = trustingRead(env);
    expect(after.stats).toMatchObject({
      trustedLines: 20,
      verifiedLines: 3,
      prefixHashes: 1,
      remembered: 1,
    });
    expect(after.read.records).toHaveLength(23);
    // The new length is remembered: the next read trusts all of it.
    expect(trustingRead(env).stats).toMatchObject({ trustedLines: 23, verifiedLines: 0 });
  });

  test("a truncated shard is read whole and verified", () => {
    env = makeStoreEnv("o2b-verified-truncate-", { legacyTree: false });
    const path = append(env, 0, 10);
    trustingRead(env);
    const lines = readFileSync(path, "utf8").split("\n");
    truncateSync(path, Buffer.byteLength(lines.slice(0, 4).join("\n") + "\n"));
    const after = trustingRead(env);
    expect(after.stats).toMatchObject({ trustedLines: 0, verifiedLines: 4 });
    expect(after.read.records).toHaveLength(4);
  });

  test("a changed byte in the verified prefix is verified again and found", () => {
    env = makeStoreEnv("o2b-verified-byte-", { legacyTree: false });
    const path = append(env, 0, 10);
    trustingRead(env);
    changeByte(path, "event 3", "event X");
    const after = trustingRead(env);
    expect(after.stats.trustedLines).toBe(0);
    expect(after.stats.verifiedLines).toBe(10);
    expect(after.read.records).toHaveLength(9);
    expect(after.read.unreadable).toEqual([SHARD]);
    // A read that was not clean is not remembered: the next one checks again.
    expect(trustingRead(env).stats).toMatchObject({ trustedLines: 0, verifiedLines: 10 });
  });

  test("a process that does not opt in checks every line, whatever the memory says", () => {
    env = makeStoreEnv("o2b-verified-doctor-", { legacyTree: false });
    const path = append(env, 0, 6);
    trustingRead(env);
    trustingRead(env);
    // A memory entry that vouches for changed bytes, as a planted or a
    // mistaken file could: the stamp and the block hashes of the shard as
    // it is now.
    changeByte(path, "event 2", "event X");
    const [file] = memoryFiles(env);
    const memory = JSON.parse(readFileSync(file!, "utf8")) as {
      shards: Record<string, Record<string, unknown>>;
    };
    const stat = statSync(path, { bigint: true });
    const bytes = readFileSync(path);
    memory.shards[`shared/${SHARD}`] = {
      ...memory.shards[`shared/${SHARD}`],
      size: Number(stat.size),
      blocks: blockHashesOf(bytes),
      dev: String(stat.dev),
      ino: String(stat.ino),
      mtimeNs: String(stat.mtimeNs),
      ctimeNs: String(stat.ctimeNs),
    };
    writeFileSync(file!, JSON.stringify(memory));
    // A hook trusts it ...
    expect(trustingRead(env).stats).toMatchObject({ trustedLines: 6, verifiedLines: 0 });
    // ... the reads of a command that checks the store do not.
    resetVerifiedPrefixesForTests();
    const read = readShard(path, { partitionRoot: partitionDir(env.storeRoot, "shared") });
    expect(read.records).toHaveLength(5);
    expect(read.diagnostics.map((d) => d.kind)).toEqual(["corrupt-line"]);
    expect(readLog(env).unreadable).toEqual([SHARD]);
  });

  test("an unreadable memory costs a full read and is written anew", () => {
    env = makeStoreEnv("o2b-verified-corrupt-", { legacyTree: false });
    append(env, 0, 8);
    trustingRead(env);
    trustingRead(env);
    const [file] = memoryFiles(env);
    writeFileSync(file!, "{ not json");
    const after = trustingRead(env);
    expect(after.stats).toMatchObject({ trustedLines: 0, verifiedLines: 8, remembered: 1 });
    expect(trustingRead(env).stats).toMatchObject({ trustedLines: 8, verifiedLines: 0 });
  });

  test("a memory of layout 1 (a whole-prefix sha256, no blocks) is read as empty and written as layout 2", () => {
    env = makeStoreEnv("o2b-verified-layout-", { legacyTree: false });
    const path = append(env, 0, 6);
    trustingRead(env);
    const [file] = memoryFiles(env);
    const memory = JSON.parse(readFileSync(file!, "utf8")) as {
      version: number;
      verifier: string;
      shards: Record<string, Record<string, unknown>>;
    };
    expect(memory.version).toBe(VERIFIED_PREFIXES_LAYOUT);
    const entry = memory.shards[`shared/${SHARD}`]!;
    expect(entry["blocks"]).toEqual(blockHashesOf(readFileSync(path)));
    // What a layout-1 file held: the same entry with the whole prefix's
    // sha256 and no blocks.
    const layout1 = {
      ...memory,
      version: 1,
      shards: {
        [`shared/${SHARD}`]: {
          size: entry["size"],
          sha256: createHash("sha256").update(readFileSync(path)).digest("hex"),
          dev: entry["dev"],
          ino: entry["ino"],
          mtimeNs: entry["mtimeNs"],
          ctimeNs: entry["ctimeNs"],
          readAtMs: entry["readAtMs"],
        },
      },
    };
    writeFileSync(file!, JSON.stringify(layout1));
    // Read as empty: every line is verified once more ...
    const after = trustingRead(env);
    expect(after.stats).toMatchObject({ trustedLines: 0, verifiedLines: 6, remembered: 1 });
    // ... and remembered under the new layout.
    const written = JSON.parse(readFileSync(file!, "utf8")) as {
      version: number;
      verifier: string;
      shards: Record<string, unknown>;
    };
    expect(written).toEqual({
      version: 2,
      verifier: VERIFIED_PREFIXES_VERIFIER,
      shards: expect.any(Object),
    });
    expect(trustingRead(env).stats).toMatchObject({ trustedLines: 6, verifiedLines: 0 });
    // An entry whose block count does not match its size is not trusted.
    const mismatch = JSON.parse(readFileSync(file!, "utf8")) as {
      shards: Record<string, Record<string, unknown>>;
    };
    mismatch.shards[`shared/${SHARD}`]!["blocks"] = [];
    writeFileSync(file!, JSON.stringify(mismatch));
    expect(trustingRead(env).stats).toMatchObject({ trustedLines: 0, verifiedLines: 6 });
  });

  test("the reader's chunk is the block the prefix is hashed by", () => {
    // The engine's scan feeds each chunk whole, so a chunk completes blocks;
    // pinned by the text of the file that defines the read chunk, read as data.
    const reader = readFileSync(
      resolve(HERE, "..", "..", "..", "src", "core", "store-engine", "scan.ts"),
      "utf8",
    );
    expect(reader).toContain("const READ_CHUNK_BYTES = VERIFIED_PREFIXES_BLOCK_BYTES;");
    expect(VERIFIED_PREFIXES_BLOCK_BYTES).toBe(1024 * 1024);
  });

  test("two processes reading and writing the memory at once leave one that reads", async () => {
    env = makeStoreEnv("o2b-verified-race-", { legacyTree: false });
    append(env, 0, 30);
    const run = () =>
      Bun.spawn(["bun", READER, env!.storeRoot, "40"], {
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env },
      });
    const procs = [run(), run()];
    // A third writer appends meanwhile, so the two see the shard change.
    for (let i = 0; i < 5; i++) append(env, 30 + i, 1);
    const outs = await Promise.all(
      procs.map(async (p) => ({
        exit: await p.exited,
        stdout: await new Response(p.stdout).text(),
        stderr: await new Response(p.stderr).text(),
      })),
    );
    for (const out of outs) {
      expect({ exit: out.exit, stderr: out.stderr }).toEqual({ exit: 0, stderr: "" });
      // Every read of the reader saw every record that was there.
      expect(
        out.stdout
          .trim()
          .split("\n")
          .every((line) => /^ok \d+$/.test(line)),
      ).toBe(true);
    }
    const files = memoryFiles(env);
    expect(files).toHaveLength(1);
    const parsed = JSON.parse(readFileSync(files[0]!, "utf8")) as { shards: object };
    expect(Object.keys(parsed.shards)).toEqual([`shared/${SHARD}`]);
    // No temporary file of an atomic write is left beside it.
    expect(readdirSync(dirname(files[0]!)).filter((n) => n.includes("verified-prefixes"))).toEqual([
      files[0]!.slice(dirname(files[0]!).length + 1),
    ]);
    const after = trustingRead(env);
    expect(after.read.records).toHaveLength(35);
    // The memory holds the prefix of whichever read flushed last: all of
    // it when that read came after the fifth append, as it almost always
    // does, but a busy machine may let a read end between two appends.
    expect(after.stats.trustedLines).toBeGreaterThanOrEqual(30);
    expect(after.stats.trustedLines).toBeLessThanOrEqual(35);
  });
});

describe("the scoped trust (withTrustedVerifiedPrefixes)", () => {
  test("trust is on inside and off after, and a read inside it writes the memory", () => {
    env = makeStoreEnv("o2b-verified-scoped-", { legacyTree: false });
    append(env, 0, 12);
    expect(trustsVerifiedPrefixes()).toBe(false);
    const stats = withTrustedVerifiedPrefixes(() => {
      expect(trustsVerifiedPrefixes()).toBe(true);
      const read = readLog(env!);
      expect(read.records).toHaveLength(12);
      return verifiedPrefixStats();
    });
    expect(stats).toMatchObject({ trustedLines: 0, verifiedLines: 12, remembered: 1 });
    expect(trustsVerifiedPrefixes()).toBe(false);
    // The flush at the end of the scope put what the read verified on disk.
    expect(memoryFiles(env)).toHaveLength(1);
    expect(trustingRead(env).stats).toMatchObject({ trustedLines: 12, verifiedLines: 0 });
  });

  test("trust is off again when the scoped function throws", () => {
    env = makeStoreEnv("o2b-verified-scoped-throw-", { legacyTree: false });
    append(env, 0, 4);
    expect(() =>
      withTrustedVerifiedPrefixes(() => {
        expect(trustsVerifiedPrefixes()).toBe(true);
        // A read verified the shard before the scope failed.
        readLog(env!);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(trustsVerifiedPrefixes()).toBe(false);
    expect(memoryFiles(env)).toHaveLength(1);
  });

  test("a nested scope leaves trust on until the outer one ends", () => {
    expect(trustsVerifiedPrefixes()).toBe(false);
    withTrustedVerifiedPrefixes(() => {
      withTrustedVerifiedPrefixes(() => undefined);
      expect(trustsVerifiedPrefixes()).toBe(true);
    });
    expect(trustsVerifiedPrefixes()).toBe(false);
  });

  test("inside a process that already trusts it leaves trust on after it returns", () => {
    resetVerifiedPrefixesForTests();
    trustVerifiedPrefixes();
    const answer = withTrustedVerifiedPrefixes(() => {
      expect(trustsVerifiedPrefixes()).toBe(true);
      return 41 + 1;
    });
    expect(answer).toBe(42);
    expect(trustsVerifiedPrefixes()).toBe(true);
  });
});

test("an append to the end of the shard is not taken for a change of its prefix", () => {
  env = makeStoreEnv("o2b-verified-raw-append-", { legacyTree: false });
  const path = append(env, 0, 4);
  trustingRead(env);
  // A blank line after the verified bytes: no record, the prefix stands.
  appendFileSync(path, "\n");
  const after = trustingRead(env);
  expect(after.stats).toMatchObject({ trustedLines: 4, prefixHashes: 1 });
  expect(after.read.records).toHaveLength(4);
});

/** A gate a test opens by hand. */
interface Gate {
  readonly reached: Promise<void>;
  readonly release: () => void;
}

function gate(): Gate {
  let open!: () => void;
  const reached = new Promise<void>((done) => {
    open = done;
  });
  return { reached, release: open };
}

describe("the process-local scope (withVerifiedOnce)", () => {
  test("a shard read twice in one scope verifies its lines once and returns the same records", () => {
    env = makeStoreEnv("o2b-once-hit-", { legacyTree: false });
    const path = append(env, 0, 20);
    // Pinned inside the racy window: on a runner paused for two seconds
    // between the append and the read the times would count as settled,
    // and the second read would take stamp mode (no hash) instead.
    setSystemTime(new Date(statSync(path).mtimeMs));
    const result = withVerifiedOnce(() => {
      const first = readLog(env!);
      const afterFirst = verifiedPrefixStats();
      const second = readLog(env!);
      return { first, second, afterFirst, stats: verifiedPrefixStats() };
    });
    expect(result.afterFirst).toMatchObject({ trustedLines: 0, verifiedLines: 20, remembered: 1 });
    // The second read compared the prefix's one block by hash (the stamp
    // is inside the racy window), trusted all 20 lines and remembered the
    // shard anew. The file's `afterEach` resets the clock.
    expect(result.stats).toMatchObject({
      trustedLines: 20,
      verifiedLines: 20,
      prefixHashes: 1,
      remembered: 2,
    });
    expect(result.second.records).toEqual(result.first.records);
    expect(result.second.unreadable).toEqual([]);
    // Nothing on disk: the scope's memory lives and dies in the process.
    expect(memoryFiles(env)).toEqual([]);
    expect(verifiedPrefixStats()).toEqual(result.stats);
  });

  test("outside a scope nothing is trusted, and after the scope a read verifies again", () => {
    env = makeStoreEnv("o2b-once-outside-", { legacyTree: false });
    append(env, 0, 10);
    // Outside any scope a read is not a trusting one: nothing is counted.
    expect(readLog(env).unreadable).toEqual([]);
    expect(verifiedPrefixStats()).toEqual({
      trustedLines: 0,
      verifiedLines: 0,
      prefixHashes: 0,
      remembered: 0,
    });
    withVerifiedOnce(() => readLog(env!));
    expect(trustsVerifiedPrefixes()).toBe(false);
    // The scope ended: the next scope has no memory of the first one.
    const again = withVerifiedOnce(() => {
      readLog(env!);
      return verifiedPrefixStats();
    });
    expect(again).toMatchObject({ trustedLines: 0, verifiedLines: 20 });
    expect(trustsVerifiedPrefixes()).toBe(false);
    expect(memoryFiles(env)).toEqual([]);
  });

  test("an append between the two reads trusts the prefix and verifies only the tail", () => {
    env = makeStoreEnv("o2b-once-append-", { legacyTree: false });
    const path = append(env, 0, 20);
    const stats = withVerifiedOnce(() => {
      readLog(env!);
      append(env!, 20, 3);
      readLog(env!);
      return verifiedPrefixStats();
    });
    expect(stats).toMatchObject({ trustedLines: 20, verifiedLines: 23, prefixHashes: 1 });
    // The appended records are there to stay.
    expect(readFileSync(path, "utf8").trim().split("\n")).toHaveLength(23);
  });

  test("a byte rewritten at the same size between the reads is verified again", () => {
    env = makeStoreEnv("o2b-once-rewrite-", { legacyTree: false });
    const path = append(env, 0, 10);
    let stats: ReturnType<typeof verifiedPrefixStats> | undefined;
    withVerifiedOnce(() => {
      readLog(env!);
      changeByte(path, "event 3", "event X");
      readLog(env!);
      stats = verifiedPrefixStats();
      return undefined;
    });
    expect(stats).toMatchObject({ trustedLines: 0, verifiedLines: 20, prefixHashes: 1 });
  });

  test("a same-size rewrite after the racy window is verified again, not vouched by the stamp", () => {
    env = makeStoreEnv("o2b-once-settled-", { legacyTree: false });
    const path = append(env, 0, 10);
    // The clock past the racy window BEFORE the first read: the stamp the
    // read records is settled, so an unchanged second read is vouched by
    // it (no hash), and only a rewrite that moves the file's times makes
    // the third read verify again.
    setSystemTime(new Date(statSync(path).mtimeMs + RACY_WINDOW_MS + 1_000));
    let second: ReturnType<typeof readLog> | undefined;
    let third: ReturnType<typeof readLog> | undefined;
    const stats = withVerifiedOnce(() => {
      const first = readLog(env!);
      const afterFirst = verifiedPrefixStats();
      second = readLog(env!);
      const afterSecond = verifiedPrefixStats();
      expect(second.records).toEqual(first.records);
      expect(second.unreadable).toEqual([]);
      // Unchanged and settled: the stamp vouched, nothing was hashed.
      expect(afterSecond.trustedLines - afterFirst.trustedLines).toBe(10);
      expect(afterSecond.prefixHashes).toBe(afterFirst.prefixHashes);

      // A rewrite at the same size, on a clock coarse enough to need it:
      // a different modification and change time than the first write.
      Bun.sleepSync(50);
      const firstWrite = statSync(path);
      changeByte(path, "event 3", "event X");
      // Never rest on the file system's timestamp grain: the rewrite
      // carries a modification time the first write did not have.
      utimesSync(path, firstWrite.atime, new Date(firstWrite.mtimeMs + 5_000));
      const before = verifiedPrefixStats();
      third = readLog(env!);
      const after = verifiedPrefixStats();
      // Nothing trusted, every line verified, the corrupt line reported.
      expect(after.trustedLines).toBe(before.trustedLines);
      expect(after.verifiedLines - before.verifiedLines).toBe(10);
      return after;
    });
    expect(third!.unreadable).toEqual([SHARD]);
    expect(third!.records).toHaveLength(9);
    // The third read compared the remembered block by hash and found it changed.
    expect(stats).toMatchObject({ trustedLines: 10, verifiedLines: 20, prefixHashes: 1 });
  });

  test("a shard with a corrupt line reports the diagnostic on both reads", () => {
    env = makeStoreEnv("o2b-once-corrupt-", { legacyTree: false });
    const path = append(env, 0, 10);
    changeByte(path, "event 3", "event X");
    const result = withVerifiedOnce(() => {
      const first = readShard(path, { partitionRoot: partitionDir(env!.storeRoot, "shared") });
      const second = readShard(path, { partitionRoot: partitionDir(env!.storeRoot, "shared") });
      return { first, second, stats: verifiedPrefixStats() };
    });
    for (const read of [result.first, result.second]) {
      expect(read.records).toHaveLength(9);
      expect(read.diagnostics.map((d) => d.kind)).toEqual(["corrupt-line"]);
    }
    expect(result.second.diagnostics).toEqual(result.first.diagnostics);
    expect(result.stats).toMatchObject({ trustedLines: 0, verifiedLines: 20, remembered: 0 });
  });

  test("overlapping sibling async scopes with no enclosing scope keep the memory until the last one ends", async () => {
    env = makeStoreEnv("o2b-once-siblings-", { legacyTree: false });
    append(env, 0, 10);
    const read = () => {
      const before = verifiedPrefixStats();
      const result = readLog(env!);
      const after = verifiedPrefixStats();
      return { read: result, trusted: after.trustedLines - before.trustedLines };
    };
    const aHolds = gate();
    const aRead = gate();
    const bHolds = gate();
    const bStarted = gate();
    let bReads = 0;
    const scopeA = withVerifiedOnceAsync(async () => {
      expect(read().trusted).toBe(0);
      aRead.release();
      await aHolds.reached;
    });
    const scopeB = withVerifiedOnceAsync(async () => {
      bStarted.release();
      await bHolds.reached;
      // A ended while B was open: the memory must have survived it.
      bReads = read().trusted;
    });
    await aRead.reached;
    await bStarted.reached;
    expect(trustsVerifiedPrefixes()).toBe(true);
    // A is released and ends while B is still open.
    aHolds.release();
    await scopeA;
    expect(trustsVerifiedPrefixes()).toBe(true);
    bHolds.release();
    await scopeB;
    expect(bReads).toBe(10);
    expect(trustsVerifiedPrefixes()).toBe(false);
    // After both: a new scope verifies again, and outside trust is off.
    const closed = counts();
    withVerifiedOnce(() => readLog(env!));
    expect(between(closed, counts())).toEqual({ trusted: 0, verified: 10 });
    expect(memoryFiles(env)).toEqual([]);
  });

  test("nested and overlapping async scopes keep the memory until depth zero", async () => {
    env = makeStoreEnv("o2b-once-nested-", { legacyTree: false });
    append(env, 0, 10);
    const read = () => {
      const before = verifiedPrefixStats();
      readLog(env!);
      const after = verifiedPrefixStats();
      return { trusted: after.trustedLines - before.trustedLines };
    };
    await withVerifiedOnceAsync(async () => {
      const first = read();
      expect(first.trusted).toBe(0);
      await tick();
      // Overlapping: the inner scope ends first, the memory must stay.
      const inner = withVerifiedOnceAsync(async () => {
        await tick();
        expect(read().trusted).toBe(10);
        withVerifiedOnce(() => {
          expect(read().trusted).toBe(10);
        });
        await tick();
        expect(read().trusted).toBe(10);
      });
      const outer = withVerifiedOnce(async () => {
        await tick();
        expect(read().trusted).toBe(10);
      });
      await Promise.all([inner, outer]);
      expect(trustsVerifiedPrefixes()).toBe(true);
      expect(read().trusted).toBe(10);
      return undefined;
    });
    expect(trustsVerifiedPrefixes()).toBe(false);
    expect(read().trusted).toBe(0);
    expect(memoryFiles(env)).toEqual([]);
  });

  test("the memory is dropped when the scoped function throws", () => {
    env = makeStoreEnv("o2b-once-throw-", { legacyTree: false });
    append(env, 0, 6);
    expect(() =>
      withVerifiedOnce(() => {
        readLog(env!);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(trustsVerifiedPrefixes()).toBe(false);
    // A new scope does not inherit what the failed one verified.
    const again = withVerifiedOnce(() => {
      readLog(env!);
      return verifiedPrefixStats();
    });
    expect(again).toMatchObject({ trustedLines: 0, verifiedLines: 12 });
    expect(memoryFiles(env)).toEqual([]);
  });

  test("in a process that already trusts the scope changes nothing", async () => {
    resetVerifiedPrefixesForTests();
    trustVerifiedPrefixes();
    env = makeStoreEnv("o2b-once-hook-", { legacyTree: false });
    append(env, 0, 8);
    // A hook's read persists what it verified ...
    expect(readLog(env).unreadable).toEqual([]);
    flushVerifiedPrefixes();
    resetVerifiedPrefixesForTests();
    trustVerifiedPrefixes();
    // ... and inside the scope the second read trusts that persistent
    // memory, as it would outside it; nothing is written eagerly.
    const stats = await withVerifiedOnceAsync(async () => {
      readLog(env!);
      readLog(env!);
      return verifiedPrefixStats();
    });
    expect(stats).toMatchObject({ trustedLines: 16, verifiedLines: 0 });
    expect(trustsVerifiedPrefixes()).toBe(true);
  });

  test("the doctor reports a corrupt line the same on every pass inside the scope", () => {
    // A switched (store-only) machine: the doctor's reads then come from
    // the store, each a whole read of its shard.
    env = makeStoreEnv("o2b-once-doctor-", { legacyTree: false });
    switchDevice(env.storeRoot);
    const path = append(env, 0, 10);
    changeByte(path, "event 3", "event X");
    const before = verifiedPrefixStats();
    const reports = withVerifiedOnce(() => [
      runDoctor(
        env!.vault,
        {
          searchOperations,
          policy: testRulePolicy,
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          readIndexStamp: attestationIndexStamp,
          host: diagnosticHost,
          configPath: defaultConfigPath(),
          env: process.env,
          readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        },
        defaultConfigPath(),
      ),
      runDoctor(
        env!.vault,
        {
          searchOperations,
          policy: testRulePolicy,
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          readIndexStamp: attestationIndexStamp,
          host: diagnosticHost,
          configPath: defaultConfigPath(),
          env: process.env,
          readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        },
        defaultConfigPath(),
      ),
    ]);
    const inScope = verifiedPrefixStats();
    for (const report of reports) {
      const corrupt = report.errors.filter((e) => e.code === STORE_SHARD_CORRUPT_LINE_CODE);
      expect(corrupt).toHaveLength(1);
      expect(corrupt[0]!.path).toBe(`shared/${SHARD}`);
    }
    expect(JSON.stringify(reports[0])).toBe(JSON.stringify(reports[1]));
    // The corrupt shard is never remembered: each of the three passes
    // verified its 10 lines again, inside the scope and out of it.
    expect(inScope.verifiedLines - before.verifiedLines).toBeGreaterThanOrEqual(20);
    runDoctor(
      env.vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(
      JSON.stringify(
        runDoctor(
          env.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            configPath: defaultConfigPath(),
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          },
          defaultConfigPath(),
        ),
      ),
    ).toBe(JSON.stringify(reports[0]));
    expect(verifiedPrefixStats().verifiedLines - inScope.verifiedLines).toBeGreaterThanOrEqual(20);
    expect(memoryFiles(env)).toEqual([]);
  });

  test("the operator snapshot is the same inside and outside the scope", async () => {
    env = makeStoreEnv("o2b-once-snapshot-", { legacyTree: false });
    switchDevice(env.storeRoot);
    append(env, 0, 30);
    // A clean store: the second snapshot trusts what the first verified.
    const plain = JSON.stringify(
      await buildOperatorSnapshot(env.vault, {
        hygieneScan: snapshotHygieneScan,
        searchOperations,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        doctorPass: (target, options) =>
          runDoctor(
            target,
            {
              searchOperations,
              policy: testRulePolicy,
              protectToOwner: restrictToOwner,
              platformDirsEnv: processDirsEnv(),
              readIndexStamp: attestationIndexStamp,
              host: diagnosticHost,
              configPath: defaultConfigPath(),
              env: process.env,
              ...options,
              readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            },
            defaultConfigPath(),
          ),
        configPath: defaultConfigPath(),
      }),
    );
    // Every build is one scope, and one snapshot reads the log shard more
    // than once, so each build verifies the store once and trusts the rest.
    const plainStart = counts();
    const outside = await buildOperatorSnapshot(env.vault, {
      hygieneScan: snapshotHygieneScan,
      searchOperations,
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      doctorPass: (target, options) =>
        runDoctor(
          target,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            configPath: defaultConfigPath(),
            env: process.env,
            ...options,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          },
          defaultConfigPath(),
        ),
    });
    const plainDelta = between(plainStart, counts());
    const firstStart = counts();
    const first = await withVerifiedOnceAsync(() =>
      buildOperatorSnapshot(env!.vault, {
        hygieneScan: snapshotHygieneScan,
        searchOperations,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        doctorPass: (target, options) =>
          runDoctor(
            target,
            {
              searchOperations,
              policy: testRulePolicy,
              protectToOwner: restrictToOwner,
              platformDirsEnv: processDirsEnv(),
              readIndexStamp: attestationIndexStamp,
              host: diagnosticHost,
              configPath: defaultConfigPath(),
              env: process.env,
              ...options,
              readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            },
            defaultConfigPath(),
          ),
        configPath: defaultConfigPath(),
      }),
    );
    const firstDelta = between(firstStart, counts());
    const secondStart = counts();
    const second = await withVerifiedOnceAsync(() =>
      buildOperatorSnapshot(env!.vault, {
        hygieneScan: snapshotHygieneScan,
        searchOperations,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        doctorPass: (target, options) =>
          runDoctor(
            target,
            {
              searchOperations,
              policy: testRulePolicy,
              protectToOwner: restrictToOwner,
              platformDirsEnv: processDirsEnv(),
              readIndexStamp: attestationIndexStamp,
              host: diagnosticHost,
              configPath: defaultConfigPath(),
              env: process.env,
              ...options,
              readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            },
            defaultConfigPath(),
          ),
        configPath: defaultConfigPath(),
      }),
    );
    const secondDelta = between(secondStart, counts());
    expect(firstDelta.trusted).toBeGreaterThan(0);
    // Each scope stands alone: every build verifies the same lines and
    // trusts the same, and nothing carries over from the build before.
    expect(firstDelta).toEqual(plainDelta);
    expect(secondDelta).toEqual(plainDelta);
    expect(JSON.stringify(outside)).toBe(plain);
    expect(JSON.stringify(first)).toBe(plain);
    expect(JSON.stringify(second)).toBe(plain);
    expect(memoryFiles(env)).toEqual([]);
    // A corrupt line: the same snapshot outside and inside the scope.
    const path = append(env, 30, 5);
    changeByte(path, "event 3", "event X");
    const corruptPlain = JSON.stringify(
      await buildOperatorSnapshot(env.vault, {
        hygieneScan: snapshotHygieneScan,
        searchOperations,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        doctorPass: (target, options) =>
          runDoctor(
            target,
            {
              searchOperations,
              policy: testRulePolicy,
              protectToOwner: restrictToOwner,
              platformDirsEnv: processDirsEnv(),
              readIndexStamp: attestationIndexStamp,
              host: diagnosticHost,
              configPath: defaultConfigPath(),
              env: process.env,
              ...options,
              readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            },
            defaultConfigPath(),
          ),
        configPath: defaultConfigPath(),
      }),
    );
    const scoped = await withVerifiedOnceAsync(() =>
      buildOperatorSnapshot(env!.vault, {
        hygieneScan: snapshotHygieneScan,
        searchOperations,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        doctorPass: (target, options) =>
          runDoctor(
            target,
            {
              searchOperations,
              policy: testRulePolicy,
              protectToOwner: restrictToOwner,
              platformDirsEnv: processDirsEnv(),
              readIndexStamp: attestationIndexStamp,
              host: diagnosticHost,
              configPath: defaultConfigPath(),
              env: process.env,
              ...options,
              readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            },
            defaultConfigPath(),
          ),
        configPath: defaultConfigPath(),
      }),
    );
    expect(JSON.stringify(scoped)).toBe(corruptPlain);
    expect(memoryFiles(env)).toEqual([]);
  });
});
