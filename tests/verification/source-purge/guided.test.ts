/**
 * Every use of `guided` in the folder forget model is one of the forms of
 * the guided export (`decisions.md`, "Guided export"), and any other use is
 * refused.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { guidedProblems } from "./guided.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const PROTOCOL_DIR = join(REPO_ROOT, "verification", "source-purge");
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
    "    all { idx' = 0 }",
    "  }",
    "  action deliver = {",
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
      "  " + "import machine(rule = NO_RULE, guided = false, SCHEDULE = []).*",
    );
    expect(text).toContain("guided = false");
    expect(guidedProblems("fragment.qnt", text)).toEqual([]);
  });

  test("a narrowed domain, a guarded domain outside a choice, a foreign branch name and a second use are refused", () => {
    const refused = [
      "    nondet x = if (guided) Set(SCHEDULE[idx].source) else S.alphabet",
      "    nondet x = S.alphabet.filter(c => not(guided) or c == FIXED).oneOf()",
      "      S.SOURCES.filter(c => not(guided) or c == THERE).size() == 0,",
      '      not(guided) or SCHEDULE[idx].act == "restart",',
      "      ok' = guided and not(guided),",
      "      val guarded = guided",
      "  val bound = { guided = true }",
      "  import machine(rule = NO_RULE, guided = false or true, SCHEDULE = []).*",
    ];
    for (const line of refused) {
      const problems = guidedProblems("fragment.qnt", machineWith(line));
      expect([line, problems.length]).toEqual([line, 1]);
      expect(problems[0]!.text).toBe(line.trim());
    }
  });
});
