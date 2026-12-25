/**
 * What a distillation cites of its source and what it leaves out: the marked
 * blocks of the source counted against the blocks the claims name. A source
 * without marked blocks, one whose bytes the caller did not get and an excerpt
 * have no such figure, which is not the same as none cited.
 */

import { heapStats } from "bun:jsc";
import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { BRAIN_DISTILLATIONS_REL } from "../../../../src/core/brain/path-constants.ts";
import { openInstall } from "../../../../src/core/install/index.ts";
import { loadMarkdownNeutralizeMode } from "../../../../src/core/runtime/index.ts";
import { indexBlocks, lookupBlock } from "../../../../src/core/sources/distill/block-resolve.ts";
import type { DistillClaim } from "../../../../src/core/sources/distill/claim.ts";
import {
  COVERAGE_UNCITED_MAX,
  DISTILL_CLAIMS_MAX,
  DistillValidationError,
  distillSource,
  type DistillSourceResult,
} from "../../../../src/core/sources/distill/distill-source.ts";
import { hashFile } from "../../../../src/core/sources/ingest/content-manifest.ts";
import { CAPTURE_SCOPE } from "../../../../src/core/sources/provenance/capture-scope.ts";
import { withPrivateWithheld } from "../../../../src/core/store/caller-reach.ts";
import { testMarkerGrammar } from "../../../helpers/rule-policy.ts";
import { tempDirs } from "../../../helpers/temp-dir.ts";

const { bootstrapBrain } = await openInstall().brain();
const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();

const SOURCE = "Articles/marked.md";
const ADDRESS = "https://example.test/marked";
const NOW = new Date("2026-07-10T08:00:00Z");

const makeTemp = tempDirs();
let vault: string;

beforeEach(() => {
  vault = makeTemp("o2b-distill-coverage-");
  bootstrapBrain(vault);
  mkdirSync(join(vault, "Articles"), { recursive: true });
});

const seed = (content: string | Uint8Array): void => writeFileSync(join(vault, SOURCE), content);

/** `b1` to `b<count>`. */
const ids = (count: number): string[] => Array.from({ length: count }, (_, at) => `b${at + 1}`);

/** One marked paragraph for each id. */
const marked = (blocks: ReadonlyArray<string>): string =>
  blocks.map((id) => `The words of ${id}. ^${id}\n`).join("\n");

const citing = (...blocks: string[]): DistillClaim[] =>
  blocks.map((block) => ({ text: `A claim about ${block}.`, block }));

/** The reach of a caller who may read everything but the source. */
const allButSource = (rel: string): boolean => rel !== SOURCE;

const UNCITING: DistillClaim = { text: "A claim about the whole." };

function distill(
  claims: ReadonlyArray<DistillClaim>,
  more: {
    readonly sourcePath?: string;
    readonly excerpt?: string;
    readonly readable?: (rel: string) => boolean;
  } = {},
): DistillSourceResult {
  const { sourcePath = SOURCE, excerpt, readable } = more;
  return distillSource(
    vault,
    { sourcePath, claims, ...(excerpt !== undefined ? { excerpt } : {}) },
    {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      agent: "claude",
      now: NOW,
      ...(readable !== undefined ? { readable } : {}),
    },
  );
}

describe("a source with marked blocks", () => {
  const FOUR = citing("b1", "b3", "b3", "b7", "b10", "nowhere");

  test("four of ten blocks, one cited twice, and one that does not exist", () => {
    seed(marked(ids(10)));
    expect(distill(FOUR).coverage).toStrictEqual({
      blocks: 10,
      cited: 4,
      percent: 40,
      uncited: ["b2", "b4", "b5", "b6", "b8", "b9"],
      uncitedTotal: 6,
      unknown: ["nowhere"],
    });
  });

  test("a fifth block cited raises the share and shortens the list", () => {
    seed(marked(ids(10)));
    expect(distill([...FOUR, ...citing("b2")]).coverage).toStrictEqual({
      blocks: 10,
      cited: 5,
      percent: 50,
      uncited: ["b4", "b5", "b6", "b8", "b9"],
      uncitedTotal: 5,
      unknown: ["nowhere"],
    });
  });

  test("the share is rounded down, so only all of them are a hundred", () => {
    seed(marked(ids(3)));
    expect(distill(citing("b1", "b2")).coverage?.percent).toBe(66);
    expect(distill(citing("b1", "b2", "b3")).coverage?.percent).toBe(100);
    seed(marked(ids(200)));
    expect(distill(citing(...ids(199))).coverage?.percent).toBe(99);
  });

  test("claims that name no block cite none of them", () => {
    seed(marked(ids(2)));
    expect(distill([UNCITING]).coverage).toStrictEqual({
      blocks: 2,
      cited: 0,
      percent: 0,
      uncited: ["b1", "b2"],
      uncitedTotal: 2,
      unknown: [],
    });
  });

  test("blocks left out stand in the order of the source, unknown ones in that of the claims", () => {
    seed(marked(["zebra", "alpha", "mike"]));
    const { coverage } = distill(citing("second", "alpha", "first", "second"));
    expect(coverage?.uncited).toEqual(["zebra", "mike"]);
    expect(coverage?.unknown).toEqual(["second", "first"]);
  });

  test("the list of blocks left out ends at its limit, beside the full number", () => {
    const more = COVERAGE_UNCITED_MAX + 1;
    seed(marked(ids(more)));
    const { coverage } = distill([UNCITING]);
    expect(COVERAGE_UNCITED_MAX).toBe(50);
    expect(coverage?.uncited).toEqual(ids(COVERAGE_UNCITED_MAX));
    expect(coverage?.uncitedTotal).toBe(more);

    const atLimit = distill(citing("b1")).coverage;
    expect(atLimit?.uncited).toHaveLength(COVERAGE_UNCITED_MAX);
    expect(atLimit?.uncitedTotal).toBe(COVERAGE_UNCITED_MAX);
  });

  test("every unknown block a call can name is named", () => {
    seed(marked(["only"]));
    const unknown = Array.from({ length: DISTILL_CLAIMS_MAX }, (_, at) => `none-${at}`);
    expect(distill(citing(...unknown)).coverage?.unknown).toEqual(unknown);
  });

  test("a block marked twice is one block", () => {
    seed(`${marked(["twice", "once"])}\n${marked(["twice"])}`);
    const coverage = distill(citing("twice")).coverage;
    expect(coverage).toMatchObject({ blocks: 2, cited: 1, percent: 50, uncited: ["once"] });
  });

  test("a mark inside a code fence marks nothing", () => {
    seed(`${marked(["open"])}\n\`\`\`\nlet x = 1; ^fenced\n\`\`\`\n`);
    const { coverage } = distill(citing("fenced"));
    expect(coverage).toMatchObject({ blocks: 1, cited: 0, uncited: ["open"], unknown: ["fenced"] });
  });

  test("a mark alone on its line, below a list, counts", () => {
    seed(`- one\n- two\n\n^list\n\n${marked(["after"])}`);
    expect(distill(citing("list")).coverage).toMatchObject({ cited: 1, uncited: ["after"] });
  });

  test("a long run of marks costs memory with its length", () => {
    const names = ids(16_000);
    const text = `Words.\n${names.map((id) => `^${id}`).join("\n")}\n`;
    Bun.gc(true);
    const before = heapStats().heapSize;
    const index = indexBlocks(text);
    Bun.gc(true);
    // One copy of the lines above for every mark was a gigabyte.
    expect(heapStats().heapSize - before).toBeLessThan(64 * 1024 * 1024);
    expect(index.size).toBe(names.length);
    expect(lookupBlock(index, "b3")).toEqual({ kind: "found", text: "Words.\n^b1\n^b2" });
  });

  test("CRLF gives the figure of LF", () => {
    const text = marked(ids(10));
    seed(text);
    const { coverage } = distill(FOUR);
    seed(text.replaceAll("\n", "\r\n"));
    expect(coverage?.percent).toBe(40);
    expect(distill(FOUR).coverage).toStrictEqual(coverage!);
  });

  test("the page and an inert second run know nothing of the figure", () => {
    seed(marked(ids(10)));
    const first = distill(FOUR);
    const page = join(vault, first.distillationPath);
    const before = readFileSync(page, "utf8");
    expect(before).not.toContain("coverage");
    const second = distill(FOUR);
    expect(readFileSync(page, "utf8")).toBe(before);
    expect(first.coverage?.percent).toBe(40);
    expect(second.coverage).toStrictEqual(first.coverage!);
  });

  test("a list without claims is refused as before, and nothing is written", () => {
    seed(marked(ids(2)));
    expect(() => distill([])).toThrow(DistillValidationError);
    const dir = join(vault, BRAIN_DISTILLATIONS_REL);
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  });
});

describe("no figure", () => {
  test("a source without marked blocks is answered as before, key for key", () => {
    seed("# Plain\n\nWords without a mark.\n");
    const res = distill(citing("b1"));
    expect(res).toStrictEqual({
      distillationPath: res.distillationPath,
      created: true,
      claimCount: 1,
      sourceHash: hashFile(join(vault, SOURCE)),
      trust: "trusted",
      captureScope: CAPTURE_SCOPE.fullLocal,
    });
    expect("coverage" in res).toBe(false);
  });

  test("a source whose only mark stands in a code fence", () => {
    seed("```\nlet x = 1; ^fenced\n```\n");
    expect("coverage" in distill(citing("fenced"))).toBe(false);
  });

  test("an empty source and one that is not text", () => {
    seed("");
    expect("coverage" in distill([UNCITING])).toBe(false);
    seed(Buffer.concat([Buffer.from("Words. ^b1\n"), Buffer.from([0xff, 0xfe])]));
    expect("coverage" in distill(citing("b1"))).toBe(false);
  });

  test("an address, a file that is not there and an excerpt with a mark", () => {
    const excerpt = marked(ids(2));
    for (const sourcePath of [ADDRESS, "Articles/absent.md"]) {
      expect("coverage" in distill(citing("b1"), { sourcePath })).toBe(false);
      const quoted = distill(citing("b1"), { sourcePath, excerpt });
      expect(quoted.captureScope).toBe(CAPTURE_SCOPE.boundedLocal);
      expect("coverage" in quoted).toBe(false);
    }
  });

  test("a source the caller may not read is answered like one that is not there", () => {
    seed(marked(ids(2)));
    const absent = "Articles/absent.md";
    const { distillationPath: _, ...hidden } = distill(citing("b1"), { readable: allButSource });
    const { distillationPath: __, ...missing } = distill(citing("b1"), {
      sourcePath: absent,
      readable: allButSource,
    });
    expect(hidden).toStrictEqual(missing);
  });
});

/** The same source, with its kept paragraph where the caller is shown a placeholder. */
describe("a block in a part marked private", () => {
  const CLAIMS = citing("open", "kept", "nowhere");
  const PARTS: ReadonlyArray<readonly [string, string, string]> = [
    ["a closed part", `<private>\n${marked(["kept", "other"])}</private>\n`, marked(["last"])],
    ["a part that is never closed", `<private>\n${marked(["kept", "other"])}`, ""],
  ];
  const WAYS = PARTS.flatMap(([name, part, rest]) => {
    const text = `${marked(["open", "shown"])}\n${part}\n${rest}`;
    const after = rest === "" ? [] : ["last"];
    return [
      { name, text, after },
      { name: `${name}, CRLF`, text: text.replaceAll("\n", "\r\n"), after },
    ];
  });

  test.each(WAYS)("below local reach $name holds no block", ({ text, after }) => {
    seed(text);
    const res = withPrivateWithheld(true, () => distill(CLAIMS));
    const blocks = 2 + after.length;
    expect(res.coverage).toStrictEqual({
      blocks,
      cited: 1,
      percent: Math.floor(100 / blocks),
      uncited: ["shown", ...after],
      uncitedTotal: 1 + after.length,
      // Both are names the caller sent, and nothing sets the first apart.
      unknown: ["kept", "nowhere"],
    });
    expect(JSON.stringify(res)).not.toContain("other");
  });

  test.each(WAYS)("at local reach $name is counted", ({ text, after }) => {
    seed(text);
    const blocks = 4 + after.length;
    expect(distill(CLAIMS).coverage).toStrictEqual({
      blocks,
      cited: 2,
      percent: Math.floor(200 / blocks),
      uncited: ["shown", "other", ...after],
      uncitedTotal: 2 + after.length,
      unknown: ["nowhere"],
    });
  });

  test("a source whose marks all stand in the part has none for a caller below local reach", () => {
    seed(`Shown words.\n\n<private>\n${marked(["kept"])}</private>\n`);
    expect("coverage" in withPrivateWithheld(true, () => distill(CLAIMS))).toBe(false);
    expect(distill(CLAIMS).coverage).toMatchObject({ blocks: 1, cited: 1 });
  });
});
