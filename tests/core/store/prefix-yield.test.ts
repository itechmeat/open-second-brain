/**
 * What a verified prefix of a shard yielded for one question
 * (`src/core/store/prefix-yield.ts`): an unchanged shard costs one `stat`,
 * an appended one its tail; whatever the stamp and the hash cannot prove
 * unchanged is read whole; only a clean read is kept; and every answer is
 * the one a full reading gives.
 */
import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import { RACY_WINDOW_MS } from "../../../src/core/fs/index.ts";
import {
  BLOB_REF_KEY,
  partitionDir,
  type StorePartition,
} from "../../../src/core/store-engine/index.ts";
import { appendRecords } from "../../../src/core/store/appender.ts";

import * as reader from "../../../src/core/store/reader.ts";
import { withoutSeenRecording } from "../../../src/core/store/seen-shards.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { readStoreId } from "../../../src/core/store/store-inspect.ts";
import { blobPath, deviceStateDirFor } from "../../../src/core/store/store-paths.ts";
import { askNumbers, numbersInFull } from "./fixtures/prefix-yield-question.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  setSystemTime();
  env?.cleanup();
  env = null;
});

function store(): StoreEnv {
  env = makeStoreEnv("o2b-yield-");
  return env;
}

interface Appending {
  readonly partition?: StorePartition;
  readonly device?: string;
  /** Text beside the number; above 16 KiB the body leaves its line for a blob. */
  readonly text?: string;
}

function append(e: StoreEnv, numbers: ReadonlyArray<number>, how: Appending = {}): string {
  return appendRecords(
    openStore({ root: e.storeRoot, device: how.device ?? "dev-a" }),
    numbers.map((n) => ({
      partition: how.partition ?? "shared",
      stream: "events" as const,
      kind: "note",
      agent: "t",
      body: { n, ...(how.text !== undefined ? { text: how.text } : {}) },
    })),
  )[0]!.path;
}

/** Move this process's clock past the racy window of `path`, so that its stamp vouches. */
function settle(path: string): void {
  setSystemTime(new Date(fs.statSync(path).ctimeMs + RACY_WINDOW_MS + 1_000));
}

/**
 * Write a file in place until its times moved. {@link settle} tells of a wait that did not
 * happen, and after a real one no write lands in the tick of the clock the last one had.
 */
function rewrite(path: string, text: string): void {
  const { mtimeNs, ctimeNs } = fs.lstatSync(path, { bigint: true });
  let now: fs.BigIntStats;
  do {
    writeFileSync(path, text);
    now = fs.lstatSync(path, { bigint: true });
  } while (now.mtimeNs === mtimeNs && now.ctimeNs === ctimeNs);
}

/** One question: the numbers it answers, and how each shard was read. */
function ask(e: StoreEnv): { numbers: number[]; reads: string[] } {
  const answer = askNumbers(e.storeRoot);
  expect(answer.unreadable).toEqual([]);
  const numbers = answer.shards.flatMap((shard) => shard.yielded);
  expect(numbers).toEqual(numbersInFull(e.storeRoot));
  return { numbers, reads: answer.shards.map((s) => `${s.read} ${s.lines}`) };
}

function memoryFile(e: StoreEnv): string {
  const dir = deviceStateDirFor(readStoreId(partitionDir(e.storeRoot, "shared"))!);
  const names = existsSync(dir) ? readdirSync(dir) : [];
  const found = names.filter((name) => name.startsWith("prefix-yield-numbers-"));
  expect(found.length).toBeLessThanOrEqual(1);
  return join(dir, found[0] ?? "none");
}

const range = (from: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => from + i);

/** The text of a memory that holds `value` and the sum of what stands before it. */
function sealed(value: Record<string, unknown>): string {
  const open = JSON.stringify(value).slice(0, -1);
  return `${open},"sum":"${createHash("sha256").update(open).digest("hex")}"}\n`;
}

describe("the memory of what a verified prefix yielded", () => {
  test("an unchanged shard costs one stat and is not opened", () => {
    const e = store();
    const path = append(e, range(0, 5));
    settle(path);
    expect(ask(e).reads).toEqual(["whole 5"]);

    const stats: string[] = [];
    const opens: string[] = [];
    const lstat = fs.lstatSync;
    const open = fs.openSync;
    const statSpy = spyOn(fs, "lstatSync").mockImplementation(((p: fs.PathLike, o?: object) => {
      stats.push(String(p));
      return lstat(p, o);
    }) as typeof fs.lstatSync);
    const openSpy = spyOn(fs, "openSync").mockImplementation(((
      p: fs.PathLike,
      ...rest: [fs.OpenMode]
    ) => {
      opens.push(String(p));
      return open(p, ...rest);
    }) as typeof fs.openSync);
    try {
      const again = askNumbers(e.storeRoot);
      expect(again.shards.map((s) => `${s.read} ${s.lines}`)).toEqual(["stat 0"]);
      expect(again.shards[0]!.yielded).toEqual([0, 1, 2, 3, 4]);
    } finally {
      statSpy.mockRestore();
      openSpy.mockRestore();
    }
    expect(stats.filter((p) => p === path)).toHaveLength(1);
    expect(opens.filter((p) => p === path)).toEqual([]);
  });

  test("only the tail an append left is parsed, whoever appended it", () => {
    const e = store();
    append(e, range(0, 5));
    expect(ask(e).reads).toEqual(["whole 5"]);
    append(e, [5, 6]);
    expect(ask(e)).toEqual({ numbers: range(0, 7), reads: ["tail 2"] });
    expect(ask(e).reads).toEqual(["tail 0"]);
    append(e, [7], { device: "dev-b" });
    append(e, [8], { partition: "private" });
    expect(ask(e).reads).toEqual(["tail 0", "whole 1", "whole 1"]);
  });

  test("a stamp younger than the racy window is never trusted alone", () => {
    const e = store();
    const path = append(e, range(0, 3));
    ask(e);
    expect(ask(e).reads).toEqual(["tail 0"]);
    settle(path);
    // Settled now: the hash answers once more, then the stamp does.
    expect(ask(e).reads).toEqual(["tail 0"]);
    expect(ask(e).reads).toEqual(["stat 0"]);
  });

  test("a changed byte at equal size leads to a whole reading, its times set back too", () => {
    const e = store();
    const path = append(e, range(0, 4));
    settle(path);
    ask(e);
    expect(ask(e).reads).toEqual(["stat 0"]);
    const { atime, mtime } = fs.statSync(path);
    const text = readFileSync(path, "utf8");
    const lines = text.split("\n");
    rewrite(path, [lines[1], lines[0], lines[2], lines[3], ""].join("\n"));
    utimesSync(path, atime, mtime);
    expect(readFileSync(path).length).toBe(text.length);
    expect(ask(e)).toEqual({ numbers: [1, 0, 2, 3], reads: ["whole 4"] });
  });

  test("a shorter shard, and another file under the name, are read right", () => {
    const e = store();
    const path = append(e, range(0, 4));
    ask(e);
    const text = readFileSync(path, "utf8");
    truncateSync(path, text.split("\n").slice(0, 2).join("\n").length + 1);
    expect(ask(e)).toEqual({ numbers: [0, 1], reads: ["whole 2"] });
    // A newer copy a sync tool delivers under the name holds the kept prefix.
    writeFileSync(`${path}.copy`, text);
    renameSync(`${path}.copy`, path);
    expect(ask(e)).toEqual({ numbers: [0, 1, 2, 3], reads: ["tail 2"] });
  });

  test("a shard replaced or changed while it is read is not taken for the proven one", () => {
    const e = store();
    const path = append(e, range(0, 3));
    ask(e);
    const kept = readFileSync(path, "utf8").split("\n");
    append(e, [3]);
    const tail = readFileSync(path, "utf8").split("\n")[3]!;
    /** Ask while `change` runs before or after the bytes are parsed. */
    const askWhile = (when: "before" | "after", change: () => void): number[] => {
      const real = reader.scanShard;
      const spy = spyOn(reader, "scanShard").mockImplementationOnce((...call) => {
        if (when === "before") change();
        const scan = real(...call);
        if (when === "after") change();
        return scan;
      });
      try {
        return askNumbers(e.storeRoot).shards.flatMap((s) => s.yielded);
      } finally {
        spy.mockRestore();
      }
    };
    const other = [kept[1], kept[0], kept[2], tail, ""].join("\n");
    const replaced = askWhile("before", () => {
      writeFileSync(`${path}.copy`, other);
      renameSync(`${path}.copy`, path);
    });
    expect(replaced).toEqual([1, 0, 2, 3]);
    ask(e);
    append(e, [4]);
    /** Swap the first two lines in place, at the same size. */
    const swap = (): void => {
      const lines = readFileSync(path, "utf8").split("\n");
      rewrite(path, [lines[1], lines[0], ...lines.slice(2)].join("\n"));
    };
    askWhile("after", swap);
    expect(ask(e)).toEqual({ numbers: [0, 1, 2, 3, 4], reads: ["whole 5"] });
    // The same with times that vouch, where the bytes are summed once.
    append(e, [5]);
    settle(path);
    askWhile("after", swap);
    expect(ask(e)).toEqual({ numbers: [1, 0, 2, 3, 4, 5], reads: ["whole 6"] });
  });

  test("a change no stamp shows, made while the shard is read, is not kept", () => {
    const e = store();
    const path = append(e, range(0, 3));
    // A volume where every write lands in one tick of the clock.
    const atNs = BigInt(Date.now()) * 1_000_000n;
    const lstat = fs.lstatSync;
    const frozen = spyOn(fs, "lstatSync").mockImplementation(((p: fs.PathLike, o?: object) => {
      const stat = lstat(p, o) as fs.Stats | fs.BigIntStats;
      if (typeof stat.ino === "bigint") Object.assign(stat, { mtimeNs: atNs, ctimeNs: atNs });
      return stat;
    }) as typeof fs.lstatSync);
    const scan = reader.scanShard;
    const spy = spyOn(reader, "scanShard").mockImplementationOnce((...call) => {
      const read = scan(...call);
      const lines = readFileSync(path, "utf8").split("\n");
      writeFileSync(path, [lines[1], lines[0], ...lines.slice(2)].join("\n"));
      return read;
    });
    try {
      askNumbers(e.storeRoot);
      expect(ask(e)).toEqual({ numbers: [1, 0, 2], reads: ["whole 3"] });
    } finally {
      spy.mockRestore();
      frozen.mockRestore();
    }
  });

  test("a shard that left takes its entry along", () => {
    const e = store();
    append(e, [1]);
    const gone = append(e, [2], { device: "dev-b" });
    ask(e);
    rmSync(gone);
    expect(askNumbers(e.storeRoot).shards.flatMap((s) => s.yielded)).toEqual([1]);
    expect(readFileSync(memoryFile(e), "utf8")).not.toContain("dev-b");
  });

  test.skipIf(process.platform === "win32")(
    "a shard behind a linked folder is refused, whatever its stamp says",
    () => {
      const e = store();
      const path = append(e, range(0, 3));
      settle(path);
      ask(e);
      const stream = dirname(dirname(path));
      renameSync(stream, join(e.parent, "moved"));
      symlinkSync(join(e.parent, "moved"), stream);
      const answer = askNumbers(e.storeRoot);
      expect(answer.shards).toEqual([]);
      expect(answer.unreadable).toHaveLength(1);
    },
  );

  test("damage that leaves valid JSON is found: a number changed, a row lost", () => {
    const e = store();
    append(e, range(0, 3));
    ask(e);
    const file = memoryFile(e);
    const good = readFileSync(file, "utf8");
    for (const text of [good.replace("[0,1,2]", "[0,1,9]"), good.replace("[0,1,2]", "[0,1]")]) {
      expect(text).not.toBe(good);
      writeFileSync(file, text);
      expect(ask(e)).toEqual({ numbers: [0, 1, 2], reads: ["whole 3"] });
      expect(readFileSync(file, "utf8")).toContain("[0,1,2]");
    }
    expect(ask(e).reads).toEqual(["tail 0"]);
  });

  test("a memory that is damaged, of another layout, question or store is no memory", () => {
    const e = store();
    append(e, range(0, 3));
    ask(e);
    const file = memoryFile(e);
    const good = readFileSync(file, "utf8");
    const { sum, ...parsed } = JSON.parse(good) as Record<string, unknown>;
    expect(sealed(parsed)).toBe(good);
    const shards = parsed["shards"] as Record<string, Record<string, unknown>>;
    const key = Object.keys(shards)[0]!;
    const damaged: string[] = [
      "",
      good.slice(0, good.length / 2),
      "[]",
      "null",
      // One that states no sum, as an earlier build left it.
      `${JSON.stringify(parsed)}\n`,
      sealed({ ...parsed, layout: 0 }),
      sealed({ ...parsed, verifier: "other" }),
      sealed({ ...parsed, version: 99 }),
      sealed({ ...parsed, store: "01ARZ3NDEKTSV4RRFFQ69G5FAV" }),
      sealed({ ...parsed, shards: [] }),
      ...[
        { yield: "text" },
        { yield: undefined },
        { length: -1 },
        { length: 1.5 },
        { length: "7" },
        { sha256: "00" },
        { ino: "x" },
        { readAtMs: null },
        { hlc: 7 },
      ].map((wrong) => sealed({ ...parsed, shards: { [key]: { ...shards[key], ...wrong } } })),
    ];
    for (const text of damaged) {
      writeFileSync(file, text);
      expect(ask(e)).toEqual({ numbers: [0, 1, 2], reads: ["whole 3"] });
      expect(JSON.parse(readFileSync(file, "utf8"))["shards"][key]["yield"]).toEqual([0, 1, 2]);
    }
  });

  test("the memory of a copied store at another root is its own", () => {
    const e = store();
    append(e, range(0, 3));
    ask(e);
    const copy = join(e.parent, "copy");
    fs.cpSync(e.storeRoot, copy, { recursive: true });
    const answer = askNumbers(copy);
    expect(answer.shards.map((s) => s.read)).toEqual(["whole"]);
  });

  test("a read with a damaged line keeps nothing", () => {
    const e = store();
    const path = append(e, range(0, 2));
    appendFileSync(path, '{"v":1,"id":"damaged"}\n');
    append(e, [2]);
    expect(ask(e)).toEqual({ numbers: [0, 1, 2], reads: ["whole 3"] });
    expect(ask(e).reads).toEqual(["whole 3"]);
    expect(existsSync(memoryFile(e))).toBe(false);
  });

  test("an unfinished last line keeps nothing, and is read once it is whole", () => {
    const e = store();
    const path = append(e, range(0, 3));
    const text = readFileSync(path, "utf8");
    const cut = text.length - 20;
    truncateSync(path, cut);
    expect(ask(e)).toEqual({ numbers: [0, 1], reads: ["whole 2"] });
    expect(ask(e).reads).toEqual(["whole 2"]);
    appendFileSync(path, text.slice(cut));
    expect(ask(e)).toEqual({ numbers: [0, 1, 2], reads: ["whole 3"] });
    expect(ask(e).reads).toEqual(["tail 0"]);
  });

  test("a body in a blob keeps nothing, and the blob may go, break and come back", () => {
    const e = store();
    const path = append(e, range(0, 2));
    ask(e);
    append(e, [2], { text: "x".repeat(20_000) });
    append(e, [3]);
    settle(path);
    // The clean prefix before it stays kept; what follows is parsed each time.
    expect(ask(e)).toEqual({ numbers: [0, 1, 2, 3], reads: ["tail 2"] });
    expect(ask(e).reads).toEqual(["tail 2"]);
    const line = readFileSync(path, "utf8")
      .split("\n")
      .find((l) => l.includes(BLOB_REF_KEY))!;
    const sum = (JSON.parse(line) as { body: Record<string, string> }).body[BLOB_REF_KEY]!;
    const blob = blobPath(partitionDir(e.storeRoot, "shared"), sum);
    copyFileSync(blob, join(e.parent, "blob"));
    rmSync(blob);
    expect(ask(e).numbers).toEqual([0, 1, 3]);
    writeFileSync(blob, "damaged");
    expect(ask(e).numbers).toEqual([0, 1, 3]);
    copyFileSync(join(e.parent, "blob"), blob);
    expect(ask(e).numbers).toEqual([0, 1, 2, 3]);
  });

  test("a shard first read with a blob in it is read whole every time", () => {
    const e = store();
    append(e, [0], { text: "x".repeat(20_000) });
    append(e, [1]);
    expect(ask(e).reads).toEqual(["whole 2"]);
    expect(ask(e).reads).toEqual(["whole 2"]);
    expect(existsSync(memoryFile(e))).toBe(false);
  });

  test("a read that may record nothing writes no memory", () => {
    const e = store();
    append(e, [1]);
    withoutSeenRecording(() => ask(e));
    expect(existsSync(memoryFile(e))).toBe(false);
    expect(ask(e).reads).toEqual(["whole 1"]);
  });

  test("a memory that cannot be written costs a whole reading and nothing else", () => {
    const e = store();
    append(e, [1, 2]);
    ask(e);
    const file = memoryFile(e);
    rmSync(file);
    // A folder at its name: neither read nor replaced.
    fs.mkdirSync(join(file, "in-the-way"), { recursive: true });
    expect(ask(e)).toEqual({ numbers: [1, 2], reads: ["whole 2"] });
    expect(ask(e).reads).toEqual(["whole 2"]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a shard that cannot be opened is named, and the others answer",
    () => {
      const e = store();
      append(e, [1]);
      const closed = append(e, [2], { device: "dev-b" });
      ask(e);
      fs.chmodSync(closed, 0o000);
      const answer = askNumbers(e.storeRoot);
      fs.chmodSync(closed, 0o600);
      expect(answer.shards.flatMap((s) => s.yielded)).toEqual([1]);
      expect(answer.unreadable).toEqual([expect.stringContaining("shared/events/dev-b/")]);
      expect(ask(e).numbers).toEqual([1, 2]);
    },
  );

  test("a clock read once keeps its place before what this machine writes next", () => {
    const e = store();
    const ahead = Date.now() + 30_000;
    const path = appendRecords(
      openStore({ root: e.storeRoot, device: "dev-b" }),
      [{ partition: "shared", stream: "events", kind: "note", agent: "t", body: { n: 1 } }],
      { now: () => ahead },
    )[0]!.path;
    settle(path);
    ask(e);
    // Another process of this machine: the memory answers, and it writes.
    const child = Bun.spawnSync(
      [
        process.execPath,
        resolve(import.meta.dir, "fixtures", "prefix-yield-writer.ts"),
        e.storeRoot,
      ],
      { env: { ...process.env, O2B_DEVICE_ID: "dev-a" }, stderr: "pipe" },
    );
    expect(child.stderr.toString()).toBe("");
    const [read, wrote] = child.stdout.toString().trim().split("\n");
    expect(read).toBe("stat");
    const first = JSON.parse(readFileSync(path, "utf8").split("\n")[0]!) as { hlc: string };
    expect(wrote! > first.hlc).toBe(true);
  });

  test("two processes that ask at once leave a valid memory", async () => {
    const e = store();
    append(e, range(0, 50));
    append(e, range(50, 50), { device: "dev-b" });
    const reader = resolve(import.meta.dir, "fixtures", "prefix-yield-reader.ts");
    const children = [0, 1, 2].map(() =>
      Bun.spawn([process.execPath, reader, e.storeRoot, "12"], {
        env: { ...process.env },
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    for (let i = 0; i < 6; i++) append(e, [100 + i]);
    const outputs = await Promise.all(
      children.map(async (child) => ({
        code: await child.exited,
        out: await new Response(child.stdout).text(),
        err: await new Response(child.stderr).text(),
      })),
    );
    for (const { code, out, err } of outputs) {
      expect(err).toBe("");
      expect(code).toBe(0);
      expect(out.trim().split("\n")).toHaveLength(12);
    }
    expect(() => JSON.parse(readFileSync(memoryFile(e), "utf8"))).not.toThrow();
    ask(e);
    expect(ask(e).reads.every((read) => !read.startsWith("whole"))).toBe(true);
    expect(readdirSync(dirname(memoryFile(e))).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });
});
