/**
 * An ingest that says how many lines of its source were read is held to the
 * number the product counts: a count below it is refused before anything is
 * written, a complete one is stated on the page, and a count for a source
 * whose lines cannot be counted is refused in words that do not tell an absent
 * file from one the caller may not read.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as fc from "fast-check";

import { processDirsEnv, loadMarkdownNeutralizeMode } from "../../../../src/core/runtime/index.ts";
import { planBatches } from "../../../../src/core/sources/ingest/batch-plan.ts";
import { readCheckpoint } from "../../../../src/core/sources/ingest/checkpoint.ts";
import { hashBytes, readManifest } from "../../../../src/core/sources/ingest/content-manifest.ts";
import {
  ingestSource,
  SOURCE_READ_COUNT_CODE,
  SourceReadCountError,
  type IngestSourceOptions,
  type IngestSourceResult,
} from "../../../../src/core/sources/ingest/ingest.ts";
import { SOURCE_HASH_MAX_BYTES } from "../../../../src/core/sources/intake/source-trust.ts";
import { withPrivateWithheld } from "../../../../src/core/store/caller-reach.ts";
import { parseLanePage } from "../../../../src/core/store/lane-pages.ts";
import { checkProperty } from "../../../helpers/check-property.ts";
import { SNAPSHOT_GATE } from "../../../helpers/destructive-effects.ts";
import { CHMOD_CANNOT_DENY } from "../../../helpers/platform.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { treeSnapshot } from "../../../helpers/vault-digest.ts";
import { makeLaneEnv, type LaneEnv } from "../../lanes/fixtures/lane-env.ts";

/** Every drawn file is taken in for real: more than a slow machine does in the default limit. */
const TEST_LIMIT_MS = 60_000;
setDefaultTimeout(TEST_LIMIT_MS);

const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();

/** A machine that keeps its pages as files, and one that keeps them in the store. */
const MACHINES = ["legacy", "store"] as const;
const NOW = new Date("2026-06-13T12:00:00Z");
const { short: SHORT, notCountable: NOT_COUNTABLE } = SOURCE_READ_COUNT_CODE;

let lane: LaneEnv;
let vault: string;
let made = 0;

function oneMachine(mode: (typeof MACHINES)[number]): void {
  beforeAll(() => {
    lane = makeLaneEnv(mode, "o2b-read-count-");
    vault = lane.vault;
  });
  afterAll(() => lane.cleanup());
}

const freshPath = (name = "a.md"): string => `Articles ${(made += 1)}/${name}`;

/** A document of its own holding `contents`. */
function document(contents: string | Uint8Array, name?: string): string {
  const rel = freshPath(name);
  mkdirSync(dirname(join(vault, rel)), { recursive: true });
  writeFileSync(join(vault, rel), contents);
  return rel;
}

const lines = (count: number, eol = "\n"): string => `A line.${eol}`.repeat(count);

function take(
  sourcePath: string,
  linesRead?: number,
  opts: Partial<IngestSourceOptions> = {},
  names: ReadonlyArray<string> = [],
) {
  return ingestSource(
    vault,
    {
      sourcePath,
      summary: "A summary.",
      extraction: { entities: names.map((name) => ({ category: "concept", name })) },
      ...(linesRead !== undefined ? { linesRead } : {}),
    },
    SNAPSHOT_GATE,
    {
      policy: testRulePolicy,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      agent: "claude",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      ...opts,
    },
  );
}

/** Below local reach, where the caller gets no private part. */
const takeRemotely = (doc: string, linesRead: number, readable = (_rel: string) => true) =>
  withPrivateWithheld(true, () => take(doc, linesRead, { readable }));

const everyFile = (): string[] => [...treeSnapshot(vault), ...treeSnapshot(lane.env.storeRoot)];

/** The refusal of `run`, which has to leave every file of the vault and the store as it was. */
function refusalOf(run: () => unknown): SourceReadCountError {
  const before = everyFile();
  let thrown: unknown;
  try {
    run();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(SourceReadCountError);
  expect(everyFile()).toEqual(before);
  return thrown as SourceReadCountError;
}

const statedOn = (answer: IngestSourceResult): unknown =>
  parseLanePage(vault, join(vault, answer.summaryPath))[0]["source_lines_read"];
const planOf = (doc: string) =>
  planBatches(vault, dirname(doc), { maxBatchBytes: 100_000_000, maxBatchFiles: 10 });

describe.each(MACHINES)("the count of a read on a %s machine", (mode) => {
  oneMachine(mode);

  test("a source read in full is stored, recorded and states the count", () => {
    const doc = document(lines(400));
    const { planId } = planOf(doc);
    const answer = take(doc, 400, { planId });
    expect(answer.sourceLinesRead).toBe(400);
    expect(Number(statedOn(answer))).toBe(400);
    expect(planOf(doc)).toMatchObject({ totalFiles: 0, skipped: [doc] });
    expect(readCheckpoint(vault, planId)?.completed).toEqual([doc]);
  });

  test("a source read in part is refused with both numbers and stays in the next plan", () => {
    const doc = document(lines(400));
    const refusal = refusalOf(() => take(doc, 250, {}, ["Restaking"]));
    expect(refusal).toMatchObject({ code: SHORT, linesRead: 250, lines: 400 });
    expect(refusal.message).toMatch(/250\b.*\b400\b.*nothing was stored/i);
    expect(readManifest(vault).entries[doc]).toBeUndefined();
    expect(planOf(doc)).toMatchObject({ totalFiles: 1, skipped: [] });
  });

  test("a later ingest without a count takes the statement away", () => {
    const doc = document(lines(3));
    expect(Number(statedOn(take(doc, 3)))).toBe(3);
    const again = take(doc);
    expect([again.created, statedOn(again), "sourceLinesRead" in again]).toEqual([
      false,
      undefined,
      false,
    ]);
  });
});

describe("the length that is counted", () => {
  oneMachine("legacy");

  test.each([
    ["a line feed at the end", lines(3), 3],
    ["a last line without one", `${lines(2)}The last.`, 3],
    ["carriage returns before the line feeds", lines(3, "\r\n"), 3],
    ["carriage returns and a last line without", `${lines(2, "\r\n")}The last.`, 3],
    ["one line without an end", "The only line", 1],
    ["a blank line at the end", `${lines(2)}\n`, 3],
    ["letters of several bytes", "Été\nIdée\n", 2],
  ])("%s", (_name, contents, length) => {
    const refused = document(contents);
    for (const count of [0, length - 1]) {
      expect(refusalOf(() => take(refused, count))).toMatchObject({ code: SHORT, lines: length });
    }
    for (const count of [length, length + 1]) {
      expect(Number(statedOn(take(document(contents), count)))).toBe(count);
    }
  });

  test.each([
    ["a.html", "<h1>Un titre</h1>\n<p>Le texte.</p>\n"],
    ["a.csv", "name,size\none,1\n"],
    ["a.tsv", "name\tsize\none\t1\n"],
  ])("the lines of %s are those of the file", (name, contents) => {
    const doc = document(contents, name);
    expect(refusalOf(() => take(doc, 1))).toMatchObject({ code: SHORT, lines: 2 });
    expect(Number(statedOn(take(doc, 2)))).toBe(2);
    expect(planOf(doc)).toMatchObject({ totalFiles: 0, skipped: [doc] });
  });

  test("an empty file is read in full with a count of zero", () => {
    expect(Number(statedOn(take(document(""), 0)))).toBe(0);
  });

  test.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])(
    "a count of %p is no whole number",
    (count) => {
      const doc = document(lines(1));
      const before = everyFile();
      expect(() => take(doc, count)).toThrow(RangeError);
      expect(everyFile()).toEqual(before);
    },
  );

  test("below local reach the private parts and their lines are left out", () => {
    const contents = `${lines(2)}<private>\none\ntwo\n</private>\n${lines(1)}`;
    const doc = document(contents);
    expect(refusalOf(() => take(doc, 4))).toMatchObject({ code: SHORT, lines: 7 });
    expect(refusalOf(() => takeRemotely(doc, 3))).toMatchObject({ code: SHORT, lines: 4 });
    const answer = takeRemotely(doc, 4);
    expect([answer.sourceLinesRead, Number(statedOn(answer))]).toEqual([4, 4]);
  });

  test.each([
    ["", 5],
    ["---\nvisibility: private\n---\n", 8],
  ])("a page does not state the length with a private part (%p)", (head, length) => {
    const doc = document(`${head}${lines(2)}<private>\none\n</private>\n`);
    const answer = take(doc, length);
    expect([answer.sourceLinesRead, statedOn(answer)]).toEqual([length, undefined]);
    expect(planOf(doc)).toMatchObject({ totalFiles: 0, skipped: [doc] });
  });
});

describe("a source whose lines cannot be counted", () => {
  oneMachine("legacy");

  /** What a refusal says, without the path the caller gave. */
  const wordsOf = (path: string, run: () => unknown): string => {
    const refusal = refusalOf(run);
    expect(refusal).toMatchObject({ code: NOT_COUNTABLE, lines: undefined });
    expect(refusal.message).toContain(path);
    return refusal.message.replace(path, "PATH");
  };

  test("an address, an absent file, a folder and a file out of reach get the same words", () => {
    const hidden = document(lines(4));
    const absent = freshPath();
    const folder = dirname(document(lines(1)));
    const cases: ReadonlyArray<readonly [string, () => unknown]> = [
      ["https://example.org/a", () => take("https://example.org/a", 4)],
      ["../outside.md", () => take("../outside.md", 4)],
      [absent, () => take(absent, 4)],
      [folder, () => take(folder, 4)],
      [hidden, () => take(hidden, 4, { readable: (rel) => rel !== hidden })],
      [absent, () => takeRemotely(absent, 4)],
      [hidden, () => takeRemotely(hidden, 4, (rel) => rel !== hidden)],
      [`./${hidden}`, () => takeRemotely(`./${hidden}`, 4, (rel) => rel !== hidden)],
    ];
    expect(new Set(cases.map(([path, run]) => wordsOf(path, run))).size).toBe(1);
  });

  test("a file without lines or over the limit is named so at local reach only", () => {
    const zero = document(new Uint8Array([65, 0, 66, 10]), "a.pdf");
    const notText = document(new Uint8Array([65, 0xff, 0xfe, 10]));
    const large = document(new Uint8Array(SOURCE_HASH_MAX_BYTES + 1).fill(10));
    const absent = freshPath();
    const plain = wordsOf(absent, () => take(absent, 1));
    for (const [doc, reason] of [
      [zero, /not UTF-8 text/],
      [notText, /not UTF-8 text/],
      [large, /larger than/],
    ] as const) {
      expect(wordsOf(doc, () => take(doc, 1))).toMatch(reason);
      expect(wordsOf(doc, () => takeRemotely(doc, 1))).toBe(plain);
    }
  });

  test.skipIf(CHMOD_CANNOT_DENY)("a file that cannot be opened is named so at local reach", () => {
    const doc = document(lines(1));
    const absent = freshPath();
    const plain = wordsOf(absent, () => take(absent, 1));
    chmodSync(join(vault, doc), 0o000);
    try {
      // The bytes of the vault cannot be compared while one file is closed.
      const messageOf = (run: () => unknown): string => {
        try {
          run();
        } catch (error) {
          return (error as Error).message.replace(doc, "PATH");
        }
        throw new Error("not refused");
      };
      expect(messageOf(() => take(doc, 1))).toContain("EACCES");
      expect(messageOf(() => takeRemotely(doc, 1))).toBe(plain);
    } finally {
      chmodSync(join(vault, doc), 0o600);
    }
  });
});

/** A clock that says when it is read. */
class Clock extends Date {
  constructor(private readonly read: () => void) {
    super(NOW);
  }
  override getTime(): number {
    this.read();
    return super.getTime();
  }
}

describe("a file that grows during the ingest", () => {
  oneMachine("legacy");

  // The file grows at one of the moments the ingest comes back to its caller:
  // it asks for the time, and whether a page may be read. It asks that of the
  // source before the count and again after it.
  test.each([
    ["taken in first", false],
    ["taken in before", true],
  ])("never leaves a page that vouches for the longer file (%s)", (_name, before) => {
    const seen = { stated: 0, unstated: 0 };
    for (let at = 1; ; at += 1) {
      const doc = document(lines(3));
      if (before) {
        take(doc, 3);
        writeFileSync(join(vault, doc), lines(4));
      }
      const counted = before ? 4 : 3;
      const old = hashBytes(readFileSync(join(vault, doc)));
      const { planId } = planOf(doc);
      let moments = 0;
      const moment = (): void => {
        if ((moments += 1) === at) writeFileSync(join(vault, doc), lines(9));
      };
      const now = new Clock(moment);
      const readable = (): boolean => {
        moment();
        return true;
      };
      let answer: IngestSourceResult;
      try {
        answer = take(doc, counted, { now, planId, readable }, [`Idea ${made}`]);
      } catch (error) {
        // It grew before it was counted, so the count is short.
        expect(error).toMatchObject({ code: SHORT, lines: 9 });
        continue;
      }
      if (moments < at) break;
      expect(planOf(doc).totalFiles).toBe(1);
      const row = readManifest(vault).entries[doc]?.sha256;
      if (statedOn(answer) === undefined) {
        seen.unstated += 1;
        expect(answer.sourceLinesRead).toBeNull();
        // Nor does the plan pass over it when it is taken up again.
        expect(readCheckpoint(vault, planId)?.completed ?? []).toEqual([]);
        if (!before) expect(row).toBeUndefined();
      } else {
        seen.stated += 1;
        expect([Number(statedOn(answer)), answer.sourceLinesRead]).toEqual([counted, counted]);
        expect([undefined, old]).toContain(row);
      }
    }
    // Both hold only while the ingest comes back to its caller after the count
    // and after the page; when it no longer does, name another moment here.
    expect(seen.stated).toBeGreaterThan(0);
    expect(seen.unstated).toBeGreaterThan(0);
  });

  test("a source kept from remote readers is held to the same", () => {
    const whole = `---\nvisibility: private\n---\n${lines(3)}`;
    const read = document(whole);
    expect(take(read, 6).sourceLinesRead).toBe(6);
    expect(readManifest(vault).entries[read]).toBeDefined();
    const doc = document(whole);
    let grown = false;
    const answer = take(doc, 6, {
      // Asked first for the count, and again for the intake after it.
      readable: (rel) => {
        if (rel !== doc) return true;
        if (grown) writeFileSync(join(vault, doc), lines(9));
        grown = true;
        return true;
      },
    });
    expect([statedOn(answer), answer.sourceLinesRead]).toEqual([undefined, null]);
    expect(readManifest(vault).entries[doc]).toBeUndefined();
  });
});

/** One drawn file, who reads it, and how far the count is from its length. */
interface Read {
  /** The lines of the file: a text, or the number of lines a private part takes. */
  readonly parts: ReadonlyArray<string | number>;
  readonly eol: string;
  readonly ends: boolean;
  readonly remote: boolean;
  readonly off: number;
}

const reads = fc.record<Read>({
  parts: fc.array(
    fc.oneof(fc.constantFrom("A line.", "", "Une idée."), fc.integer({ min: 2, max: 4 })),
    {
      maxLength: 6,
    },
  ),
  eol: fc.constantFrom("\n", "\r\n"),
  ends: fc.boolean(),
  remote: fc.boolean(),
  off: fc.integer({ min: -2, max: 2 }),
});

interface Seen {
  refused: number;
  accepted: number;
  oneBelow: number;
  oneAbove: number;
  keptOff: number;
}

/**
 * A count is accepted exactly when it is not below the length the reader was
 * given, and stands on the page unless it tells the length of a private part.
 */
function law(ingest: typeof take, seen: Seen) {
  return fc.property(reads, ({ parts, eol, ends, remote, off }) => {
    const texts = parts.map((part) =>
      typeof part === "string"
        ? part
        : ["<private>", ...Array<string>(part - 2).fill("kept"), "</private>"].join(eol),
    );
    // A last line that is blank and has no line feed is no line.
    if (!ends && texts.length > 0) texts.push("The last.");
    const spans = [...parts, ...(texts.length > parts.length ? ["The last."] : [])];
    const length = remote
      ? spans.length
      : spans.reduce<number>((sum, part) => sum + (typeof part === "string" ? 1 : part), 0);
    const count = Math.max(0, length + off);
    const doc = document(texts.join(eol) + (ends && texts.length > 0 ? eol : ""));
    const run = () => withPrivateWithheld(remote, () => ingest(doc, count));
    if (count < length) {
      expect(refusalOf(run)).toMatchObject({ code: SHORT, linesRead: count, lines: length });
      seen.refused += 1;
      if (count === length - 1) seen.oneBelow += 1;
    } else {
      const answer = run();
      // A count that took in the lines of a private part stays off the page.
      const whole = !remote && parts.some((part) => typeof part === "number");
      const stated = statedOn(answer);
      expect(stated === undefined ? stated : Number(stated)).toBe(whole ? undefined : count);
      expect(answer.sourceLinesRead).toBe(count);
      if (whole) seen.keptOff += 1;
      expect(readManifest(vault).entries[doc]).toBeDefined();
      seen.accepted += 1;
      if (count === length + 1) seen.oneAbove += 1;
    }
  });
}

const RUNS = { seed: 20261225, numRuns: 16 };
const nothingSeen = (): Seen => ({
  refused: 0,
  accepted: 0,
  oneBelow: 0,
  oneAbove: 0,
  keptOff: 0,
});

describe.each(MACHINES)("the law of the count on a %s machine", (mode) => {
  oneMachine(mode);

  test("holds for every file and count", async () => {
    const seen = nothingSeen();
    const run = await checkProperty(law(take, seen), RUNS);
    expect(run.errorInstance ?? null).toBeNull();
    expect(run.failed).toBe(false);
    expect(Object.values(seen).every((times) => times > 0)).toBe(true);
  });
});

describe("the law of the count", () => {
  oneMachine("legacy");

  test("is broken by an ingest that takes the total from the caller", async () => {
    const trusting: typeof take = (doc, count) => {
      writeFileSync(join(vault, doc), lines(count ?? 0));
      return take(doc, count);
    };
    const run = await checkProperty(law(trusting, nothingSeen()), { ...RUNS, endOnFailure: true });
    expect(run.failed).toBe(true);
  });
});
