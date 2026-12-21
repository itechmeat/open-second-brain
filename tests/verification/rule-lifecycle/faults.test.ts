/**
 * The fault gate recognizes the named wrong result of a seeded fault from
 * the test output alone, whether the runner prints it plainly or wraps it in
 * the workflow command a CI runner reads.
 */
import { describe, expect, test } from "bun:test";

import { FAULTS, wrongResultMismatch, type Fault } from "./faults.ts";

const fault: Fault = FAULTS[0]!;

const RESULT = [
  "error: expect(received).toEqual(expected)",
  "",
  "  {",
  '    "trace": "retireKeeps-left",',
  '    "value": {',
  '-     "exists": true,',
  '+     "exists": false,',
  "    },",
  "  }",
  "",
  "(fail) rule lifecycle conformance replay > replay retireKeeps [1.00ms]",
].join("\n");

const ANNOTATION =
  "::error file=tests/verification/rule-lifecycle/replay.test.ts,line=53,col=13," +
  `title=error: expect(received).toEqual(expected)::  {%0A-     "exists": true,`;

describe("the seeded fault gate", () => {
  test("accepts a single named wrong result printed plainly", () => {
    expect(wrongResultMismatch(RESULT, fault)).toBeNull();
  });

  test("accepts the same result when a CI runner repeats it as an annotation", () => {
    expect(wrongResultMismatch(`${RESULT}\n${ANNOTATION}\n`, fault)).toBeNull();
  });

  test("refuses a failure with two assertion diffs", () => {
    expect(wrongResultMismatch(`${RESULT}\n${RESULT}`, fault)).toBe(
      "more than one failed assertion",
    );
  });

  test("refuses a failure that lacks the named diff line", () => {
    expect(wrongResultMismatch(RESULT.replace('"exists": false,', '"exists": true,'), fault)).toBe(
      `missing ${JSON.stringify('+ "exists": false,')}`,
    );
  });
});
