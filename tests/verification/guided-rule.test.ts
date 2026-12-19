/**
 * The shared scanner of the guided rule: comments, strings and the scope of
 * an action, independent of any protocol's scheduled choice.
 */
import { describe, expect, test } from "bun:test";

import { makeGuidedProblems } from "./guided-rule.ts";

const guidedProblems = makeGuidedProblems(String.raw`SCHEDULE\[idx\]\.who`);
const FILE = "fragment.qnt";
const BRANCH = '      not(guided) or SCHEDULE[idx].act == "deliver",';

/** An action named `deliver` whose body holds `lines`. */
const deliverWith = (...lines: string[]): string =>
  ["  action deliver = {", "    all {", ...lines, "    }", "  }"].join("\n");

describe("the guided scanner", () => {
  test("a branch line with a trailing line comment or block comment is accepted", () => {
    for (const comment of ["// the scheduled step", "/* the scheduled step */"]) {
      expect(guidedProblems(FILE, deliverWith(`${BRANCH} ${comment}`))).toEqual([]);
    }
  });

  test("guided inside a line comment, a block comment or a comment spanning lines is not a use", () => {
    const text = deliverWith(
      "      // guided = true",
      "      /* guided */ x' = x,",
      "      /* a comment that opens",
      "         guided = true { and spans lines */",
      BRANCH,
    );
    expect(guidedProblems(FILE, text)).toEqual([]);
  });

  test("braces inside strings and comments leave the action scope as it is", () => {
    const text = [
      "  action deliver = {",
      '    val closed = "}"',
      "    // }",
      "    /* } */",
      "    all {",
      BRANCH,
      "    }",
      "  }",
    ].join("\n");
    expect(guidedProblems(FILE, text)).toEqual([]);
  });

  test("a branch-shaped use outside an action is refused", () => {
    const text = [
      "  action deliver = all { x' = x }",
      "",
      "  pure def outside = List(1).exists(x =>",
      '    not(guided) or SCHEDULE[idx].act == "deliver",',
      "  )",
    ].join("\n");
    const problems = guidedProblems(FILE, text);
    expect(problems.length).toBe(1);
    expect(problems[0]!.reason).toContain("no action");
  });

  test("a one-line action ends on its own line, before a later definition opens a brace", () => {
    const text = [
      "  action deliver = any { x' = x }",
      "  pure def helper = {",
      '    not(guided) or SCHEDULE[idx].act == "deliver",',
      "  }",
    ].join("\n");
    const problems = guidedProblems(FILE, text);
    expect(problems.length).toBe(1);
    expect(problems[0]!.line).toBe(3);
    expect(problems[0]!.reason).toContain("no action");
  });

  test("a multi-line action's scope closes before a later branch-shaped line", () => {
    const text = [
      deliverWith("      x' = x,"),
      "  pure def helper = {",
      '    not(guided) or SCHEDULE[idx].act == "deliver",',
      "  }",
    ].join("\n");
    const problems = guidedProblems(FILE, text);
    expect(problems.length).toBe(1);
    expect(problems[0]!.reason).toContain("no action");
  });
});
