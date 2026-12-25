/**
 * A read of the end of a stream (`readStreamRecords` with `tailBytes`,
 * change session-start-context): exactly the records of the last whole
 * lines inside the bound, in order, and the names of the shards it did not
 * read whole. What it did not read is no loss anybody is told of: it adds
 * nothing to the list of shards this machine has seen.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import * as fc from "fast-check";

import { bodyChecksum, parseHlc, partitionDir } from "../../../src/core/store-engine/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { checkProperty } from "../../helpers/check-property.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

const DEVICE = "dev-b";
const NOV = Date.UTC(2026, 10, 6, 9);
const OCT = Date.UTC(2026, 9, 6, 9);
const EVENTS = { stream: "events" } as const;
const shardRel = (month: string): string => `events/${DEVICE}/${month}.jsonl`;

function storeWith(texts: ReadonlyArray<string>, at: number = NOV): StoreEnv {
  const made = makeStoreEnv("o2b-stream-tail-", { legacyTree: false });
  append(made, texts, at);
  return made;
}

function append(to: StoreEnv, texts: ReadonlyArray<string>, at: number): void {
  const store = openStore({ root: to.storeRoot, device: DEVICE });
  for (const text of texts) {
    appendRecord(
      store,
      { partition: "shared", stream: "events", kind: "note", agent: "t", body: { text } },
      { now: () => at },
    );
  }
}

const shardPath = (of: StoreEnv, month = "2026-11"): string =>
  join(partitionDir(of.storeRoot, "shared"), ...shardRel(month).split("/"));

function tail(of: StoreEnv, tailBytes: number) {
  const read = readStreamRecords(of.storeRoot, "shared", EVENTS, { tailBytes });
  const cut = read.cut?.map(({ rel, begins }) => ({ rel, from: parseHlc(begins ?? "")?.physical }));
  return { texts: read.records.map((r) => r.body["text"]), cut, bad: read.unreadable };
}

/** The texts of the whole lines that start inside the last `bytes` bytes of `lines`. */
function lastWhole(lines: ReadonlyArray<Buffer>, bytes: number): ReadonlyArray<string> {
  const out: string[] = [];
  let used = 0;
  for (const line of lines.toReversed()) {
    used += line.length + 1;
    if (used > bytes) break;
    out.unshift((JSON.parse(line.toString("utf8")) as { body: { text: string } }).body.text);
  }
  return out;
}

const linesOf = (of: StoreEnv): ReadonlyArray<Buffer> =>
  readFileSync(shardPath(of), "utf8")
    .split("\n")
    .slice(0, -1)
    .map((line) => Buffer.from(line, "utf8"));

/** The line the store writes for `text`, as the `at`th of its shard. */
function lineText(text: string, at: number): string {
  const body = { text };
  return `${JSON.stringify({
    v: 1,
    id: newUlid(NOV + at),
    hlc: `${NOV + at}.0`,
    device: DEVICE,
    agent: "t",
    kind: "note",
    scope: null,
    topic: null,
    sum: bodyChecksum(body),
    body,
  })}\n`;
}

type Take = (of: StoreEnv, bytes: number) => ReadonlyArray<unknown>;

/**
 * One store serves every run and its shard is written in one piece: a store
 * syncs what it sets up and appends, and hundreds of runs would take a slow
 * disk most of a minute.
 */
const law = (take: Take, made: StoreEnv) =>
  fc.property(
    fc.array(fc.string({ unit: "binary", maxLength: 60 }), { minLength: 1, maxLength: 6 }),
    fc.nat(6),
    fc.integer({ min: -2, max: 2 }),
    (texts, from, off) => {
      mkdirSync(dirname(shardPath(made)), { recursive: true });
      writeFileSync(shardPath(made), texts.map(lineText).join(""));
      const lines = linesOf(made);
      const sizes = lines.map((line) => line.length + 1);
      // A bound at the start of a line, and one byte to each side, is where it can go wrong.
      const bytes = Math.max(1, sizes.slice(from).reduce((sum, size) => sum + size, 0) + off);
      expect(take(made, bytes)).toEqual(lastWhole(lines, bytes));
    },
  );

describe("the end of a stream", () => {
  test("a read of a bound returns exactly the records of the last whole lines inside it, in order", async () => {
    env = storeWith([]);
    const run = await checkProperty(
      law((of, bytes) => tail(of, bytes).texts, env),
      { numRuns: 60 },
    );
    expect({ counterexample: run.counterexample, error: run.errorInstance }).toEqual({
      counterexample: null,
      error: null,
    });
  });

  test("the law catches a read that drops a line which starts at the bound", async () => {
    const naive: Take = (of, bytes) => {
      const buffer = readFileSync(shardPath(of));
      const window = buffer.subarray(Math.max(0, buffer.length - bytes));
      const whole = buffer.length <= bytes ? window : window.subarray(window.indexOf(10) + 1);
      return whole
        .toString("utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => (JSON.parse(line) as { body: { text: string } }).body.text);
    };
    env = storeWith([]);
    const run = await checkProperty(law(naive, env), { numRuns: 200, endOnFailure: true });
    expect(run.failed).toBe(true);
  });

  test("names the shards it did not read whole and where the read of each begins, and no other", () => {
    env = storeWith(["one"], OCT);
    append(env, ["two"], OCT + 60_000);
    append(env, ["six"], NOV);
    // The three lines are of one length.
    const whole = linesOf(env)[0]!.length + 1;
    expect(tail(env, whole)).toEqual({
      texts: ["two", "six"],
      cut: [{ rel: shardRel("2026-10"), from: OCT + 60_000 }],
      bad: [],
    });
    expect(tail(env, 1 << 20)).toEqual({ texts: ["one", "two", "six"], cut: [], bad: [] });
  });

  test("a line longer than the bound gives nothing and is named", () => {
    env = storeWith(["short", "x".repeat(5000)]);
    expect(tail(env, 1000)).toEqual({
      texts: [],
      cut: [{ rel: shardRel("2026-11"), from: undefined }],
      bad: [],
    });
  });

  test("a compacted shard is named by its own file, with where the read of it begins", () => {
    env = storeWith(["one", "two"]);
    const rel = `events/${DEVICE}/2026-11.c1.jsonl`;
    const bytes = linesOf(env)[1]!.length + 1;
    renameSync(shardPath(env), join(partitionDir(env.storeRoot, "shared"), ...rel.split("/")));
    expect(tail(env, bytes)).toEqual({ texts: ["two"], cut: [{ rel, from: NOV }], bad: [] });
  });

  test("a line still being written is left out, as in a whole read", () => {
    env = storeWith(["first", "second"]);
    appendFileSync(shardPath(env), '{"v":1,"id":"half');
    expect(tail(env, 1 << 20).texts).toEqual(["first", "second"]);
  });

  test("a damaged line inside the bound names the shard unreadable; one before it is not looked at", () => {
    env = storeWith(["first", "second", "third"]);
    const path = shardPath(env);
    const [a, b, c] = readFileSync(path, "utf8").split("\n") as [string, string, string];
    writeFileSync(path, `${a.replace("first", "fir5t")}\n${b}\n${c}\n`);
    expect(tail(env, Buffer.byteLength(`${b}\n${c}\n`)).bad).toEqual([]);
    expect(tail(env, 1 << 20).bad).toEqual([shardRel("2026-11")]);
  });

  test("records no shard as seen", () => {
    env = storeWith(["first"]);
    const state = join(env.parent, "state");
    const ledgers = (): ReadonlyArray<string> =>
      existsSync(state)
        ? readdirSync(state, { recursive: true })
            .map(String)
            .filter((name) => name.includes("seen-shards"))
        : [];
    tail(env, 1 << 20);
    expect(ledgers()).toEqual([]);
    readStreamRecords(env.storeRoot, "shared", EVENTS);
    expect(ledgers()).toHaveLength(1);
  });
});
