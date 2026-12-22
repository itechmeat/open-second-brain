/**
 * The sweep reads and the uncertainty stream of `core/integrity`
 * (OpenSpec change `decouple-storage-and-diagnostics`, task 4.5c), and the
 * record readers of `core/brain/notes/record-reads.ts` that report through
 * them: a read without a sweep sink throws as it always did, a read with
 * one names the skipped subtree; an absent root stays quiet and a
 * discovered path that went away does not; one entry per code and path,
 * its clauses merged, under a cap per code that an admitting stream
 * counts only over what it admitted; and listings come in name order.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  CLAUSE_SEP,
  pushUncertain,
  readSweptDir,
  SWEEP_ORIGIN,
  type SweptPath,
  UNCERTAIN_MAX_PER_CODE,
  type UncertainEntry,
  uncertainStream,
} from "../../../src/core/integrity/index.ts";
import {
  listRecordDir,
  readAllRetiredRecords,
} from "../../../src/core/brain/notes/record-reads.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";

const mkTemp = tempDirs();

const SKIPPED = "vault-walk-entry-skipped";

function swept(uncertain: UncertainEntry[] = []): SweptPath {
  return { site: "test.sweep", consequence: "nothing under it was checked", uncertain };
}

/** A vault whose `Brain/retired` is a regular file, so listing it fails. */
function vaultWithFileForRetired(): string {
  const vault = mkTemp("o2b-swept-read-");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeFileSync(join(vault, "Brain", "retired"), "not a directory\n");
  return vault;
}

describe("the sweep reads", () => {
  test("a read without a sweep sink throws, as before", () => {
    expect(() => readAllRetiredRecords(vaultWithFileForRetired(), testRulePolicy)).toThrow();
  });

  test("the same read with a sink names the subtree and goes on", () => {
    const sink = swept();
    expect(readAllRetiredRecords(vaultWithFileForRetired(), testRulePolicy, sink)).toEqual([]);
    expect(sink.uncertain.map((entry) => entry.code)).toEqual([SKIPPED]);
    expect(sink.uncertain[0]!.message).toEndWith(`${CLAUSE_SEP}${sink.consequence}`);
  });

  test("an absent root stays quiet", () => {
    const sink = swept();
    const root = join(mkTemp("o2b-swept-read-"), "absent");
    expect(readSweptDir(root, sink, SWEEP_ORIGIN.root)).toBeNull();
    expect(sink.uncertain).toEqual([]);
  });

  test("a discovered path removed during the walk is a skipped subtree, not an absence", () => {
    const sink = swept();
    const gone = join(mkTemp("o2b-swept-read-"), "listed-then-removed");
    expect(readSweptDir(gone, sink, SWEEP_ORIGIN.discovered)).toBeNull();
    expect(sink.uncertain.map(({ code, path }) => ({ code, path }))).toEqual([
      { code: SKIPPED, path: gone },
    ]);
  });

  test("a record listing comes in name order", () => {
    const dir = mkTemp("o2b-swept-read-");
    for (const name of ["ret-c.md", "ret-a.md", "ret-b.md"]) writeFileSync(join(dir, name), "");
    expect(listRecordDir(dir, swept())?.map((entry) => entry.name)).toEqual([
      "ret-a.md",
      "ret-b.md",
      "ret-c.md",
    ]);
  });
});

describe("the uncertainty stream", () => {
  test("one entry per code and path, its clauses merged once each", () => {
    const stream = uncertainStream();
    const entry = { code: SKIPPED, path: "/v/Brain/x", message: "listing failed" };
    pushUncertain(stream, entry, "the links were not checked");
    pushUncertain(stream, entry, "the symlinks were not checked");
    pushUncertain(stream, entry, "the links were not checked");
    expect(stream).toEqual([
      {
        ...entry,
        message: `listing failed${CLAUSE_SEP}the links were not checked${CLAUSE_SEP}the symlinks were not checked`,
      },
    ]);
  });

  test("a code holds at most its cap, and another code is not crowded out", () => {
    const stream = uncertainStream();
    for (let i = 0; i < UNCERTAIN_MAX_PER_CODE + 5; i += 1) {
      pushUncertain(stream, { code: SKIPPED, path: `/v/${i}`, message: "m" });
    }
    pushUncertain(stream, { code: "vault-marker-absent", message: "m" });
    expect(stream.filter((entry) => entry.code === SKIPPED)).toHaveLength(UNCERTAIN_MAX_PER_CODE);
    expect(stream.filter((entry) => entry.code === "vault-marker-absent")).toHaveLength(1);
  });

  test("an admitting stream turns an entry away before the cap counts it", () => {
    const stream = uncertainStream((entry) => !(entry.path ?? "").includes("withheld"));
    for (let i = 0; i < UNCERTAIN_MAX_PER_CODE + 5; i += 1) {
      pushUncertain(stream, { code: SKIPPED, path: `/v/withheld-${i}`, message: "m" });
    }
    pushUncertain(stream, { code: SKIPPED, path: "/v/visible", message: "m" });
    stream.push({ code: SKIPPED, path: "/v/withheld-direct", message: "m" });
    expect(stream.map((entry) => entry.path)).toEqual(["/v/visible"]);
    expect(stream.filter(() => true)).toEqual(stream.slice());
  });

  test("without an admission the stream is a plain array", () => {
    expect(Array.isArray(uncertainStream())).toBe(true);
    expect(Object.getPrototypeOf(uncertainStream())).toBe(Array.prototype);
  });
});
