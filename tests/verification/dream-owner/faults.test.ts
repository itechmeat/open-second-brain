/**
 * The fault gate of the dream owner: it names every patch of the folder,
 * each still applies to the source it changes, and it recognizes the wrong
 * result a fault reports from the test output alone.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { applyStrict } from "../rule-lifecycle/faults.ts";
import { applyHunks } from "../store-append/tree-patch.ts";
import { FAULTS, FAULTS_DIR, wrongResultMismatch } from "./faults.ts";

const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
const fault = FAULTS.find(({ patch }) => patch === "start-recheck.patch")!;
const RESULT = [
  `error: ${fault.at}`,
  "",
  "@@ -1,3 +1,3 @@",
  "  {",
  `-   ${fault.expected}`,
  `+   ${fault.received}`,
  "",
  "(fail) dream owner conformance replay > replay gate [1.00ms]",
].join("\n");

describe("the seeded faults of the dream owner", () => {
  test("the gate names every patch, and each applies to the source", () => {
    expect(FAULTS.map(({ patch }) => patch).toSorted()).toEqual(readdirSync(FAULTS_DIR).toSorted());
    for (const { patch } of FAULTS) {
      const files = applyStrict(readFileSync(join(FAULTS_DIR, patch), "utf8"), patch);
      expect([patch, files.length]).toEqual([patch, 1]);
      const source = readFileSync(join(REPO_ROOT, ...files[0]!.path.split("/")), "utf8");
      expect(applyHunks(source, files[0]!)).not.toBe(source);
    }
  });

  test("only the named wrong result counts", () => {
    expect(wrongResultMismatch(RESULT, fault)).toBeNull();
    expect(wrongResultMismatch(`::error title=x::error: again\n${RESULT}`, fault)).toBeNull();
    for (const line of [fault.at, fault.expected, fault.received, "replay gate"]) {
      expect(wrongResultMismatch(RESULT.replace(line, "another"), fault)).toContain("missing");
    }
    expect(wrongResultMismatch(`${RESULT}\nerror: second`, fault)).toBe("more than one error");
  });
});
