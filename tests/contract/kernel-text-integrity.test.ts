/**
 * The text door `core/text` and the integrity door `core/integrity`.
 * Every import of product code goes through a door; the one file the
 * digest reads lies in a temporary directory.
 */
import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  DEGRADATION_CODE,
  DIGEST_ALGORITHM,
  DegradationNoticeError,
  GATE_MODE,
  GATE_MODES,
  STAMP_VERDICT,
  canonicalJson,
  checkStamp,
  compareStamps,
  computeContentHash,
  degradationNotice,
  digestVerifies,
  emitDegradationNotice,
  formatDegradationNotice,
  formatStampMismatch,
  isGateMode,
  sealWithDigest,
  sha256Hex,
  sha256HexOfFile,
  verifyContentHash,
} from "../../src/core/integrity/index.ts";
import type { DegradationNotice } from "../../src/core/integrity/index.ts";
import { nearestName, normalizeForDedup } from "../../src/core/text/index.ts";
import { codePointsWhere } from "../helpers/unicode-samples.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

/** The SHA-256 test vector of FIPS 180-2 for the message "abc". */
const ABC_SHA256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const LOWERCASE_ASCII_WORD = /^[a-z]{2,}$/;

describe("text door", () => {
  test("normalisation folds case without trimming", () => {
    expect(normalizeForDedup("  Été Brûlant  ")).toBe("  été brûlant  ");
  });

  test("normalisation folds a compatibility ligature to its letters", () => {
    const [ligature] = codePointsWhere(
      (ch) => LOWERCASE_ASCII_WORD.test(ch.normalize("NFKC")),
      1,
      0x80,
      "kernel-text-ligature",
    );
    const letters = ligature!.normalize("NFKC");
    expect(normalizeForDedup(`X${ligature}`)).toBe(`x${letters}`);
  });

  test("an adjacent transposition is near and a distant name has no suggestion", () => {
    expect(nearestName("qeury", ["query", "limit"])).toBe("query");
    expect(nearestName("zzzzzz", ["query", "limit"])).toBeUndefined();
  });

  test("a tie goes to the lexically first candidate in any order", () => {
    expect(nearestName("abd", ["abe", "abc"])).toBe("abc");
    expect(nearestName("abd", ["abc", "abe"])).toBe("abc");
  });
});

describe("integrity door: digests and seals", () => {
  test("the known SHA-256 vector holds in memory and from a file", () => {
    const file = join(mkTemp("o2b-kernel-integrity-"), "abc.txt");
    writeFileSync(file, "abc");
    expect(DIGEST_ALGORITHM).toBe("sha256");
    expect(sha256Hex("abc")).toBe(ABC_SHA256);
    expect(sha256Hex(new TextEncoder().encode("abc"))).toBe(ABC_SHA256);
    expect(sha256HexOfFile(file)).toBe(ABC_SHA256);
  });

  test("reordered object keys verify against the same seal, reordered arrays do not", () => {
    const sealed = sealWithDigest({ beta: 1, alpha: [1, 2] });
    expect(canonicalJson({ alpha: [1, 2], beta: 1 })).toBe(
      canonicalJson({ beta: 1, alpha: [1, 2] }),
    );
    expect(digestVerifies({ alpha: [1, 2], beta: 1 }, sealed.digest)).toBe(true);
    expect(digestVerifies({ alpha: [2, 1], beta: 1 }, sealed.digest)).toBe(false);
  });

  test("principle and scope hash trimmed with a line feed between them", () => {
    expect(computeContentHash("  keep it short  ", " writing ")).toBe(
      sha256Hex("keep it short\nwriting"),
    );
    expect(computeContentHash("keep it short")).toBe(sha256Hex("keep it short\n"));
  });

  test("a changed scope mismatches and a missing legacy hash passes without evidence", () => {
    const sealed = computeContentHash("keep it short", "writing");
    expect(
      verifyContentHash({ principle: "keep it short", scope: "code", content_hash: sealed }),
    ).toEqual({
      ok: false,
      expected: computeContentHash("keep it short", "code"),
      observed: sealed,
    });
    expect(verifyContentHash({ principle: "keep it short", scope: "writing" })).toEqual({
      ok: true,
    });
  });
});

describe("integrity door: gated stamps and degradation notices", () => {
  const expected = { schema: "1", source: "a" };
  const actual = { schema: "2", source: "a" };

  test("one mismatch gives the verdict and evidence of each mode", () => {
    const mismatch = { field: "schema", expected: "1", actual: "2" };
    expect(compareStamps(expected, actual)).toEqual([mismatch]);
    expect(checkStamp(expected, actual, GATE_MODE.off)).toEqual({
      mode: GATE_MODE.off,
      verdict: STAMP_VERDICT.pass,
      mismatches: [],
    });
    expect(checkStamp(expected, actual, GATE_MODE.warn)).toEqual({
      mode: GATE_MODE.warn,
      verdict: STAMP_VERDICT.warn,
      mismatches: [mismatch],
    });
    expect(checkStamp(expected, actual, GATE_MODE.fail)).toEqual({
      mode: GATE_MODE.fail,
      verdict: STAMP_VERDICT.fail,
      mismatches: [mismatch],
    });
    expect(formatStampMismatch({ field: "schema", expected: "1", actual: null })).toBe(
      'schema: expected "1", actual <unrecorded>',
    );
  });

  test("the gate modes are closed", () => {
    expect(GATE_MODES).toEqual([GATE_MODE.off, GATE_MODE.warn, GATE_MODE.fail]);
    expect(isGateMode("warn")).toBe(true);
    expect(isGateMode("loud")).toBe(false);
  });

  test("a blank diagnostic throws the exported error before anything is appended", () => {
    const sink: DegradationNotice[] = [];
    const blank = () =>
      emitDegradationNotice(sink, {
        code: DEGRADATION_CODE.frontmatterUnreadable,
        site: "scan",
        detail: "   ",
      });
    expect(blank).toThrow(DegradationNoticeError);
    expect(sink).toEqual([]);
  });

  test("a valid multiline detail formats on one line", () => {
    const notice = degradationNotice({
      code: DEGRADATION_CODE.frontmatterUnreadable,
      site: "scan",
      path: "notes/a.md",
      detail: "read failed\n  permission denied",
    });
    expect(formatDegradationNotice(notice)).toBe(
      `${DEGRADATION_CODE.frontmatterUnreadable} at scan (notes/a.md): read failed permission denied`,
    );
  });
});
