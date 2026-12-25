/**
 * The quote check inside `distillSource`: a quoted span in a claim is
 * compared with the source bytes the page's digest covers. A failed span is
 * unquoted on the page and named in the result; `strictQuotes` refuses the
 * whole write instead.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../../../src/core/install/init.ts";
import {
  distillSource,
  type DistillSourceResult,
} from "../../../../src/core/sources/distill/distill-source.ts";
import type { DistillClaim } from "../../../../src/core/sources/distill/claim.ts";
import {
  QUOTE_CHECK_OUTCOME,
  QUOTE_UNVERIFIED_CODE,
  QUOTES_UNQUOTED_KEY,
  QUOTES_VERIFIED_KEY,
  QuoteCheckError,
} from "../../../../src/core/sources/distill/quote-verdict.ts";
import { hashFile } from "../../../../src/core/sources/ingest/content-manifest.ts";
import { withPrivateWithheld } from "../../../../src/core/store/caller-reach.ts";
import { BRAIN_DISTILLATIONS_REL } from "../../../../src/core/brain/path-constants.ts";
import { parseFrontmatter } from "../../../../src/core/vault.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../../src/core/runtime/markdown-neutralize-mode.ts";
import { testMarkerGrammar } from "../../../helpers/rule-policy.ts";

let vault: string;
const NOW = new Date("2026-07-10T08:00:00Z");
const LATER = new Date("2026-07-11T09:00:00Z");
const SOURCE = "Articles/restaking.md";
const SOURCE_BYTES =
  "# Restaking\n\nRestaking reuses staked capital to secure more services. ^abc\n";

const VERBATIM: DistillClaim = { text: "It “reuses staked capital” for more.", block: "abc" };
const PARAPHRASE: DistillClaim = { text: "It “recycles staked capital” for more.", block: "abc" };

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-distill-quotes-"));
  bootstrapBrain(vault);
  mkdirSync(join(vault, "Articles"), { recursive: true });
  writeFileSync(join(vault, SOURCE), SOURCE_BYTES, "utf8");
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function distill(
  claims: ReadonlyArray<DistillClaim>,
  opts: { now?: Date; strictQuotes?: boolean } = {},
): DistillSourceResult {
  return distillSource(
    vault,
    { sourcePath: SOURCE, claims },
    {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      agent: "claude",
      now: opts.now ?? NOW,
      ...(opts.strictQuotes !== undefined ? { strictQuotes: opts.strictQuotes } : {}),
    },
  );
}

function page(res: DistillSourceResult): string {
  return readFileSync(join(vault, res.distillationPath), "utf8");
}

function meta(res: DistillSourceResult): Record<string, unknown> {
  return parseFrontmatter(join(vault, res.distillationPath))[0];
}

describe("distillSource - quote check", () => {
  test("a block-cited verbatim quote keeps its marks and is counted as verified", () => {
    const res = distill([VERBATIM, { text: "No quote here." }]);
    expect(page(res)).toContain(
      "- It “reuses staked capital” for more. ([[Articles/restaking.md#^abc]])",
    );
    expect(page(res)).toContain(`${QUOTES_VERIFIED_KEY}: 1\n`);
    expect(page(res)).toContain(`${QUOTES_UNQUOTED_KEY}: 0\n`);
    expect(res.quotes?.verified_in_block).toBe(1);
    expect(res.quotes?.unquoted).toBe(0);
  });

  test("a paraphrase in quotation marks is written without the marks and named", () => {
    const res = distill([PARAPHRASE]);
    const md = page(res);
    expect(md).toContain("- It recycles staked capital for more. ([[Articles/restaking.md#^abc]])");
    expect(md).not.toContain("“recycles");
    expect(page(res)).toContain(`${QUOTES_VERIFIED_KEY}: 0\n`);
    expect(page(res)).toContain(`${QUOTES_UNQUOTED_KEY}: 1\n`);
    expect(res.quotes?.findings).toEqual([
      { claim: 0, outcome: QUOTE_CHECK_OUTCOME.notInBlock, span: "recycles staked capital" },
    ]);
  });

  test("strictQuotes refuses a paraphrase with QuoteCheckError and writes nothing", () => {
    const dir = join(vault, BRAIN_DISTILLATIONS_REL);
    const dirBefore = existsSync(dir);
    let thrown: unknown;
    try {
      distill([PARAPHRASE], { strictQuotes: true });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(QuoteCheckError);
    expect((thrown as QuoteCheckError).code).toBe(QUOTE_UNVERIFIED_CODE);
    expect((thrown as Error).message).toContain("claim 0: not-in-block");
    expect(existsSync(dir)).toBe(dirBefore);
    if (dirBefore) expect(readdirSync(dir)).toEqual([]);
  });

  test("strictQuotes lets a fully verified page through", () => {
    const res = distill([VERBATIM], { strictQuotes: true });
    expect(res.quotes?.verified_in_block).toBe(1);
  });

  test("re-running the same input is inert, unquoted page included", () => {
    const first = distill([PARAPHRASE]);
    const before = page(first);
    expect(before).toContain("- It recycles staked capital for more.");
    const second = distill([PARAPHRASE], { now: LATER });
    expect(second.quotes?.unquoted).toBe(1);
    expect(second.created).toBe(false);
    expect(page(second)).toBe(before);
  });

  test("a page with no quoted spans carries no quote keys and no quotes result", () => {
    const res = distill([{ text: "Plain claim.", block: "abc" }]);
    expect(res.quotes).toBeUndefined();
    expect(meta(res)[QUOTES_VERIFIED_KEY]).toBeUndefined();
    expect(meta(res)[QUOTES_UNQUOTED_KEY]).toBeUndefined();
  });

  test("the verdict follows the bytes whose digest is on the page", () => {
    const first = distill([VERBATIM]);
    expect(first.quotes?.verified_in_block).toBe(1);

    writeFileSync(join(vault, SOURCE), "# Restaking\n\nSomething else entirely. ^abc\n", "utf8");
    const second = distill([VERBATIM], { now: LATER });
    expect(second.quotes?.unquoted).toBe(1);
    expect(second.sourceHash).toBe(hashFile(join(vault, SOURCE)));
    expect(meta(second)["source_hash"]).toBe(second.sourceHash);
    expect(page(second)).toContain("- It reuses staked capital for more.");
  });

  test("a source that is not valid UTF-8 gives every span source-not-text", () => {
    writeFileSync(join(vault, SOURCE), Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]));
    const res = distill([VERBATIM]);
    expect(res.quotes?.findings.map((f) => f.outcome)).toEqual([QUOTE_CHECK_OUTCOME.sourceNotText]);
  });
});

/** How many of the recorded fs calls named the source file, on any platform's separators. */
const touches = (calls: ReadonlyArray<ReadonlyArray<unknown>>): number =>
  calls.filter((args) => String(args[0]).replaceAll("\\", "/").endsWith(SOURCE)).length;

describe("distillSource - one read of the source", () => {
  test("the source file is opened or read exactly once per call", () => {
    const open = spyOn(fs, "openSync");
    const read = spyOn(fs, "readFileSync");
    const bunRead = spyOn(Bun, "file");
    try {
      distill([VERBATIM]);
      expect(
        touches(open.mock.calls) + touches(read.mock.calls) + touches(bunRead.mock.calls),
      ).toBe(1);
    } finally {
      open.mockRestore();
      read.mockRestore();
      bunRead.mockRestore();
    }
  });
});

/** One distillation of the source with a predicate that refuses it. */
const hidden = (claims: ReadonlyArray<DistillClaim>, strictQuotes = false): DistillSourceResult =>
  distillSource(
    vault,
    { sourcePath: SOURCE, claims },
    {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      agent: "claude",
      now: NOW,
      strictQuotes,
      readable: (rel) => rel !== SOURCE,
    },
  );

/**
 * The caller's reach decides whether the source's bytes may answer the
 * check. A source the predicate refuses is checked as one with no local
 * bytes, and its digest is neither returned nor recorded.
 */
describe("distillSource - a source the caller may not read", () => {
  test("every span settles url-only and no digest is returned or written", () => {
    const res = hidden([VERBATIM, PARAPHRASE]);
    expect(res.quotes?.findings.map((f) => f.outcome)).toEqual([
      QUOTE_CHECK_OUTCOME.urlOnly,
      QUOTE_CHECK_OUTCOME.urlOnly,
    ]);
    expect(res.sourceHash).toBeUndefined();
    expect(meta(res)["source_hash"]).toBeUndefined();
    expect(meta(res)["source_content_hash"]).toBeUndefined();
  });

  test("strict mode refuses a verbatim span and a paraphrase alike", () => {
    let thrown: unknown;
    try {
      hidden([VERBATIM, PARAPHRASE], true);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(QuoteCheckError);
    expect((thrown as QuoteCheckError).findings.map((f) => f.outcome)).toEqual([
      QUOTE_CHECK_OUTCOME.urlOnly,
      QUOTE_CHECK_OUTCOME.urlOnly,
    ]);
  });

  test("a predicate that admits the source changes nothing", () => {
    const res = distillSource(
      vault,
      { sourcePath: SOURCE, claims: [VERBATIM] },
      {
        ...testMarkerGrammar,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        agent: "claude",
        now: NOW,
        readable: () => true,
      },
    );
    expect(res.quotes?.verified_in_block).toBe(1);
    expect(res.sourceHash).toBe(hashFile(join(vault, SOURCE)));
  });
});

const seed = (text: string): void => writeFileSync(join(vault, SOURCE), text, "utf8");

/** Each failed span as the index of its claim and its outcome. */
const outcomes = (res: DistillSourceResult): ReadonlyArray<string> =>
  res.quotes?.findings.map((f) => `${f.claim} ${f.outcome}`) ?? [];

/** The message strict mode refuses `claim` with below local reach. */
function refusal(claim: DistillClaim): string {
  try {
    withPrivateWithheld(true, () => distill([claim], { strictQuotes: true }));
  } catch (err) {
    expect(err).toBeInstanceOf(QuoteCheckError);
    return (err as Error).message;
  }
  throw new Error("the claim was not refused");
}

/**
 * A page the caller may read can hold a part it is not shown. The check reads
 * the text the caller is shown, so what stands in such a part is answered like
 * what stands nowhere, while a local caller is answered from all of it.
 */
describe("distillSource - a part of the source marked private", () => {
  const SHOWN = "Shown words settle slowly.";
  const KEPT = "Kept words settle quickly.";
  const { notInSource, blockNotFound } = QUOTE_CHECK_OUTCOME;
  const CLAIMS: ReadonlyArray<DistillClaim> = [
    { text: "It says “Shown words settle slowly”.", block: "open" },
    { text: "It says “Kept words settle quickly”." },
    { text: "It says “Kept words settle quickly”.", block: "kept" },
    { text: "It says “words that stand nowhere”." },
    { text: "It says “words that stand nowhere”.", block: "nowhere" },
  ];

  const PLACES: ReadonlyArray<readonly [string, string]> = [
    ["a closed part", `${SHOWN} ^open\n\n<private>\n${KEPT} ^kept\n</private>\n\nLast.\n`],
    ["a part inside a line", `${SHOWN} ^open\n\nThen <private>${KEPT} ^kept\n</private> last.\n`],
    ["a part that is never closed", `${SHOWN} ^open\n\n<private>\n${KEPT} ^kept\n\nLast.\n`],
  ];
  const BOTH_LINE_ENDS = PLACES.flatMap(([where, text]) => [
    [where, text] as const,
    [`${where}, CRLF`, text.replaceAll("\n", "\r\n")] as const,
  ]);

  test.each(BOTH_LINE_ENDS)("below local reach %s answers as what is not there", (_, text) => {
    seed(text);
    const res = withPrivateWithheld(true, () => distill(CLAIMS));
    expect(outcomes(res)).toEqual([
      `1 ${notInSource}`,
      `2 ${blockNotFound}`,
      `3 ${notInSource}`,
      `4 ${blockNotFound}`,
    ]);
    expect(res.quotes?.verified_in_block).toBe(1);
    expect(page(res)).toContain("- It says Kept words settle quickly.\n");
    // The digest names the file, whoever asks.
    expect(res.sourceHash).toBe(hashFile(join(vault, SOURCE)));
  });

  test.each(BOTH_LINE_ENDS)("at local reach %s is checked like the rest", (_, text) => {
    seed(text);
    const res = distill(CLAIMS);
    expect(outcomes(res)).toEqual([`3 ${notInSource}`, `4 ${blockNotFound}`]);
    expect(res.quotes?.verified_in_block).toBe(2);
    expect(res.quotes?.verified_in_source).toBe(1);
    expect(res.sourceHash).toBe(hashFile(join(vault, SOURCE)));
  });

  test("strict mode refuses a kept sentence as it refuses one that is nowhere", () => {
    seed(PLACES[0]![1]);
    expect(refusal(CLAIMS[1]!)).toBe(refusal(CLAIMS[3]!));
    expect(refusal(CLAIMS[2]!)).toBe(refusal(CLAIMS[4]!));
  });

  test("a second definition of a block inside the part does not make the shown one ambiguous", () => {
    seed(`${SHOWN} ^open\n\n<private>\n${KEPT} ^open\n</private>\n`);
    const claims = [CLAIMS[0]!];
    expect(withPrivateWithheld(true, () => distill(claims)).quotes?.findings).toEqual([]);
    expect(outcomes(distill(claims))).toEqual([`0 ${QUOTE_CHECK_OUTCOME.blockAmbiguous}`]);
  });
});
