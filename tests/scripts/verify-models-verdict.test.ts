import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { wordOf, type CheckerOutcome, type Word } from "../../scripts/verification/verdict.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

/** Output lines recorded from Quint 0.35.0 with Apalache 0.62.4 on the sample. */
const RECORDED = {
  pass: [
    "State 6: state invariant 0 holds.                                 I@13:52:01.185",
    "The outcome is: NoError                                           I@13:52:01.187",
    "[ok] No violation found (10011ms).",
    "You may increase --max-steps.",
  ],
  violation: [
    "An example execution:",
    "[State 0] { model::claim::holders: Set() }",
    '[State 1] { model::claim::holders: Set("a") }',
    "[violation] Found an issue (2924ms).",
    `  ${String.fromCodePoint(0x274c)} neverHeld`,
    "error: found a counterexample",
  ],
  unknown: [
    "error: [QNT404] Name 'neverHeld' not found (given with --invariant)",
    "error: Argument error",
  ],
} as const;

const ONE_STATE = `{"#meta":{"format":"ITF"},"vars":["holders"],"states":[{"holders":{"#set":["a"]}}]}`;

function traceFile(content: string | null): string {
  const path = join(mkTemp("o2b-verify-verdict-"), "trace.itf.json");
  if (content !== null) writeFileSync(path, content);
  return path;
}

function outcome(exitCode: number | null, stdout: string, stderr = ""): CheckerOutcome {
  return { exitCode, stdout, stderr };
}

const LF = (lines: ReadonlyArray<string>) => `${lines.join("\n")}\n`;
const CRLF = (lines: ReadonlyArray<string>) => `${lines.join("\r\n")}\r\n`;
const colour = (lines: ReadonlyArray<string>) =>
  lines.map((line) => `\u001b[32m${line.slice(0, 4)}\u001b[0m\u001b[1m${line.slice(4)}\u001b[22m`);

describe("the recorded outcomes, in order", () => {
  for (const [name, join_] of [
    ["LF", LF],
    ["CRLF", CRLF],
  ] as const) {
    for (const coloured of [false, true]) {
      test(`${name}${coloured ? ", coloured" : ""}`, () => {
        const shape = (lines: ReadonlyArray<string>) => join_(coloured ? colour(lines) : lines);
        expect(wordOf(outcome(0, shape(RECORDED.pass)), "atMostOneHolder", traceFile(null))).toBe(
          "PASS",
        );
        expect(
          wordOf(outcome(1, shape(RECORDED.violation)), "neverHeld", traceFile(ONE_STATE)),
        ).toBe("FAIL");
        expect(wordOf(outcome(1, shape(RECORDED.unknown)), "neverHeld", traceFile(null))).toBe(
          "INCONCLUSIVE",
        );
      });
    }
  }

  test("the marker and the definition on different streams", () => {
    const [head, tail] = [RECORDED.violation.slice(0, 4), RECORDED.violation.slice(4)];
    const split = outcome(1, LF(colour(tail)), CRLF(colour(head)));
    expect(wordOf(split, "neverHeld", traceFile(ONE_STATE))).toBe("FAIL");
  });
});

describe("the trace of a violation", () => {
  const violated = outcome(1, LF(RECORDED.violation));
  test.each<[string, string | null, Word]>([
    ["one state", ONE_STATE, "FAIL"],
    ["an empty states array", `{"states":[]}`, "INCONCLUSIVE"],
    ["no states array", `{"vars":[]}`, "INCONCLUSIVE"],
    ["states that are no array", `{"states":{"0":{}}}`, "INCONCLUSIVE"],
    ["broken JSON", `{"states":[`, "INCONCLUSIVE"],
    ["a JSON array", `[{"states":[1]}]`, "INCONCLUSIVE"],
    ["no file", null, "INCONCLUSIVE"],
  ])("%s", (_name, content, word) => {
    expect(wordOf(violated, "neverHeld", traceFile(content))).toBe(word);
  });
});

describe("evidence that does not establish a word", () => {
  const trace = () => traceFile(ONE_STATE);
  test("another definition, also one that ends in the checked name", () => {
    const other = RECORDED.violation.map((line) => line.replace("neverHeld", "other_neverHeld"));
    expect(wordOf(outcome(1, LF(other)), "neverHeld", trace())).toBe("INCONCLUSIVE");
    const prefix = RECORDED.violation.map((line) => line.replace("neverHeld", "neverHeldX"));
    expect(wordOf(outcome(1, LF(prefix)), "neverHeld", trace())).toBe("INCONCLUSIVE");
  });

  test("exit 0 without the success marker, and the success marker with a nonzero exit", () => {
    expect(wordOf(outcome(0, "done\n"), "neverHeld", trace())).toBe("INCONCLUSIVE");
    expect(wordOf(outcome(1, LF(RECORDED.pass)), "neverHeld", trace())).toBe("INCONCLUSIVE");
  });

  test("both markers, a violation with exit 0, a timeout and a failed start", () => {
    const both = LF([...RECORDED.pass, ...RECORDED.violation]);
    expect(wordOf(outcome(0, both), "neverHeld", trace())).toBe("INCONCLUSIVE");
    expect(wordOf(outcome(1, both), "neverHeld", trace())).toBe("INCONCLUSIVE");
    expect(wordOf(outcome(0, LF(RECORDED.violation)), "neverHeld", trace())).toBe("INCONCLUSIVE");
    expect(wordOf(outcome(null, LF(RECORDED.violation)), "neverHeld", trace())).toBe(
      "INCONCLUSIVE",
    );
    expect(wordOf(outcome(null, "", "ENOENT: no such file"), "neverHeld", trace())).toBe(
      "INCONCLUSIVE",
    );
  });
});
