/**
 * Every use of `guided` in the rule lifecycle model is one of the
 * three forms of the guided export (`decisions.md`, "Guided export"), and a
 * domain narrowed any other way is refused.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { guidedProblems } from "./guided.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const PROTOCOL_DIR = join(REPO_ROOT, "verification", "rule-lifecycle");
const MODEL_EXTENSION = ".qnt";

/** Every model file of the protocol, as a path relative to the repository. */
function modelFiles(): string[] {
  return readdirSync(PROTOCOL_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(MODEL_EXTENSION))
    .map((entry) => relative(REPO_ROOT, join(entry.parentPath, entry.name)));
}

/** A machine fragment in the allowed forms, with `line` put in as its own line. */
const machineWith = (line: string): string =>
  [
    "  const guided: bool",
    "  action init = {",
    "    nondet picked = S.variants.filter(c => not(guided) or c == INITIAL).oneOf()",
    "    all { choice' = picked }",
    "  }",
    "  action deliver = {",
    "    nondet r = S.READERS.filter(c => not(guided) or c == SCHEDULE[idx].reader).oneOf()",
    "    all {",
    '      not(guided) or SCHEDULE[idx].act == "deliver",',
    "      idx' = if (guided) idx + 1 else idx,",
    line,
    "    }",
    "  }",
  ].join("\n");

describe("the guided forms", () => {
  test("every model file of the protocol uses guided in the allowed forms only", () => {
    const files = modelFiles();
    expect(files.length).toBeGreaterThan(0);
    const uses = files.flatMap((file) =>
      readFileSync(join(REPO_ROOT, file), "utf8")
        .split("\n")
        .filter((line) => /\bguided\b/.test(line)),
    );
    expect(uses.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(guidedProblems(file, readFileSync(join(REPO_ROOT, file), "utf8"))).toEqual([]);
    }
  });

  test("the allowed forms pass, with a binding inside a module instance", () => {
    const text = machineWith(
      "  " + 'import ROWMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*',
    );
    expect(text).toContain("guided = false");
    expect(guidedProblems("fragment.qnt", text)).toEqual([]);
  });

  test("a domain narrowed any other way, a guarded domain outside a choice, a foreign branch name and a second use are refused", () => {
    const refused = [
      "    nondet x = if (guided) Set(SCHEDULE[idx].reader) else S.alphabet",
      "    nondet x = S.alphabet.filter(c => not(guided) or c == FIXED).oneOf()",
      "      S.READERS.filter(c => not(guided) or c == INITIAL).size() == 0,",
      '      not(guided) or SCHEDULE[idx].act == "restart",',
      "      ok' = guided and not(guided),",
      "      val guarded = guided",
      "  val bound = { guided = true }",
      '  import ROWMachine(rule = NO_RULE, guided = false or true, INITIAL = "", SCHEDULE = []).*',
    ];
    for (const line of refused) {
      const problems = guidedProblems("fragment.qnt", machineWith(line));
      expect([line, problems.length]).toEqual([line, 1]);
      expect(problems[0]!.text).toBe(line.trim());
    }
  });

  test("a branch-shaped use outside an action is refused", () => {
    const text = [
      "  action deliver = all { x' = x }",
      "",
      "  pure def outside = List(1).exists(x =>",
      '    not(guided) or SCHEDULE[idx].act == "deliver",',
      "  )",
    ].join("\n");
    const problems = guidedProblems("fragment.qnt", text);
    expect(problems.length).toBe(1);
    expect(problems[0]!.reason).toContain("no action");
  });
});
