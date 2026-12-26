/**
 * A source page carries the digest of the whole file the ingest read, of every
 * format and also when the file is too large for the archive. A source that a
 * remote reader may not read, whole or in part, leaves none: the digest covers
 * the whole file and would confirm a guess about the part that is kept.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { processDirsEnv, loadMarkdownNeutralizeMode } from "../../../../src/core/runtime/index.ts";
import { hashBytes } from "../../../../src/core/sources/ingest/content-manifest.ts";
import { ingestSource } from "../../../../src/core/sources/ingest/ingest.ts";
import {
  parseLanePage,
  readLaneText,
  writeLanePage,
} from "../../../../src/core/store/lane-pages.ts";
import { SOURCE_CONTENT_HASH_FRONTMATTER_KEY } from "../../../../src/core/text/index.ts";
import { openUpkeep } from "../../../../src/core/upkeep/index.ts";
import { SNAPSHOT_GATE } from "../../../helpers/destructive-effects.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { hygieneScanPort } from "../../../helpers/upkeep-ports.ts";
import { makeLaneEnv, type LaneEnv } from "../../lanes/fixtures/lane-env.ts";

const { runHygieneScan } = await openUpkeep().hygieneScan();
const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();

const NOW = new Date("2026-06-13T12:00:00Z");
const LATER = new Date("2026-06-14T12:00:00Z");
/** Above what the archive takes, below what an ingest reads. */
const LARGE = 2_000_000;
const REGION = "<private>kept here</private>";
const RESERVED = "---\nvisibility: private\n---\n";

describe.each(["legacy", "store"] as const)("the digest on a source page, %s machine", (mode) => {
  let lane: LaneEnv;
  let vault: string;
  let made = 0;

  beforeAll(() => {
    lane = makeLaneEnv(mode, "o2b-source-digest-");
    vault = lane.vault;
  });
  afterAll(() => lane.cleanup());

  const write = (doc: string, contents: string) => {
    mkdirSync(dirname(join(vault, doc)), { recursive: true });
    writeFileSync(join(vault, doc), contents);
    return doc;
  };
  const document = (contents: string, name = "a.md") =>
    write(`Articles ${(made += 1)}/${name}`, contents);
  const take = (sourcePath: string, now = NOW) =>
    ingestSource(
      vault,
      { sourcePath, summary: "A summary.", extraction: { entities: [] } },
      SNAPSHOT_GATE,
      {
        policy: testRulePolicy,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        agent: "claude",
        now,
        platformDirsEnv: processDirsEnv(),
      },
    );
  const digestOn = (page: string): unknown =>
    parseLanePage(vault, join(vault, page))[0][SOURCE_CONTENT_HASH_FRONTMATTER_KEY];
  const digestOf = (doc: string): string => hashBytes(readFileSync(join(vault, doc)));

  test.each([
    ["a note", "a.md", "Une idée.\r\n"],
    ["a text file", "a.txt", "A line.\n"],
    ["an empty file", "a.md", ""],
    ["an HTML file", "a.html", "<h1>One</h1><p>Text.</p>"],
    ["a CSV file", "a.csv", "name,size\none,1\n"],
    ["a TSV file", "a.tsv", "name\tsize\none\t1\n"],
  ])("%s", (_name, name, contents) => {
    const doc = document(contents, name);
    expect(digestOn(take(doc).summaryPath)).toBe(digestOf(doc));
  });

  test("a file too large for the archive", () => {
    const doc = document("A line.\n".repeat(LARGE / 8));
    const answer = take(doc);
    expect(answer.sourceArchiveHash).toBeUndefined();
    expect(answer.sourceArchiveRefusal).toBeDefined();
    expect(digestOn(answer.summaryPath)).toBe(digestOf(doc));
  });

  test.each([
    ["a private file", `${RESERVED}A line.\n`],
    ["a file with a private part", `A line.\n${REGION}\n`],
    ["a file whose private part has no end", "A line.\n<private>kept here\n"],
    ["a large file with a private part", `${"A line.\n".repeat(LARGE / 8)}${REGION}\n`],
  ])("none for %s", (_name, contents) => {
    expect(digestOn(take(document(contents)).summaryPath)).toBeUndefined();
  });

  test("none for an address and an absent file", () => {
    for (const source of ["https://example.org/a", "Articles/absent.md"]) {
      expect(digestOn(take(source).summaryPath)).toBeUndefined();
    }
  });

  test("a second ingest of an unchanged source changes the day of the update alone", () => {
    const doc = document("A line.\n");
    const page = join(vault, take(doc).summaryPath);
    const first = readLaneText(vault, page)!;
    take(doc, LATER);
    const day = (text: string) => text.replace(/^updated_at: .*$/m, "updated_at: DAY");
    expect(readLaneText(vault, page)).not.toBe(first);
    expect(day(readLaneText(vault, page)!)).toBe(day(first));
  });

  test("the digest goes when the source gets a private part", () => {
    const doc = document("A line.\n");
    const { summaryPath } = take(doc);
    expect(digestOn(summaryPath)).toBe(digestOf(doc));
    write(doc, `A line.\n${REGION}\n`);
    take(doc, LATER);
    expect(digestOn(summaryPath)).toBeUndefined();
  });

  test("the hygiene scan reads the digest: one ingest, one page less without it", () => {
    const findings = () =>
      runHygieneScan(vault, {
        now: LATER,
        configPath: lane.env.configPath,
        operations: hygieneScanPort,
        detectors: ["freshness"],
      }).findings;
    const without = () =>
      findings().find(({ severity }) => severity === "info")?.evidence["without_digest"] ?? 0;
    const docs = ["one\n", "two\n", "three\n"].map((text) => document(text));
    const pages = docs.map((doc) => take(doc).summaryPath);
    const before = Number(without());
    // The pages as an earlier version wrote them.
    for (const page of pages) {
      const [{ [SOURCE_CONTENT_HASH_FRONTMATTER_KEY]: _digest, ...meta }, body] = parseLanePage(
        vault,
        join(vault, page),
      );
      writeLanePage(vault, join(vault, page), meta, body, { overwrite: true });
    }
    expect(without()).toBe(before + 3);
    take(docs[0]!, LATER);
    expect(without()).toBe(before + 2);

    const about = () =>
      findings()
        .filter(({ targets }) => targets.includes(pages[0]!))
        .map(({ evidence }) => evidence);
    expect(about()).toEqual([]);
    const stamped = digestOf(docs[0]!);
    write(docs[0]!, "One\n");
    expect(about()).toEqual([
      { source: docs[0], page_digest: stamped, source_digest: digestOf(docs[0]!) },
    ]);
    rmSync(join(vault, docs[0]!));
    expect(about()).toEqual([{ source: docs[0], page_digest: stamped }]);
  });
});
