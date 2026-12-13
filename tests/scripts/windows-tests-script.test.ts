/**
 * `.github/scripts/windows-tests.ts` refuses a call it cannot run, by name.
 * What it runs for a good call is proved by the workflow scenarios of
 * `tests/scripts/test-selection-workflow.test.ts`, which execute it.
 */

import { describe, expect, test } from "bun:test";

import { parseArgs } from "../../.github/scripts/windows-tests.ts";

describe("windows-tests.ts arguments", () => {
  test("a mode and a shard from 1 to 10 are accepted", () => {
    expect(parseArgs(["full", "10"])).toEqual({ mode: "full", index: 10 });
    expect(parseArgs(["affected", "1"])).toEqual({ mode: "affected", index: 1 });
  });

  test("an unknown mode, a missing shard or an extra word is refused with the usage", () => {
    for (const argv of [["recovery", "1"], ["full"], ["full", "1", "2"], []])
      expect(() => parseArgs(argv)).toThrow("usage: windows-tests.ts <full|affected> <shard>");
  });

  test("a shard outside 1 to 10 or not a whole number is refused, named", () => {
    for (const shard of ["0", "11", "1.5", "one"])
      expect(() => parseArgs(["full", shard])).toThrow(`not ${shard}`);
  });
});
