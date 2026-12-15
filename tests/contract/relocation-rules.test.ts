/**
 * The relocation rules of `docs/module-conventions.md` and the two
 * templates of `docs/module-graduation.md` (relocation-rules Decision 1
 * and Decision 2): direct relocation is the procedure of rule R3, the
 * shim procedure is confined to three cases, and no rule sizes a part.
 * The test reads the two pages and holds the sentences the decisions
 * fix, so a copy that restores the three steps or the part size fails.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "..", "..");
const CONVENTIONS = readFileSync(join(REPO, "docs/module-conventions.md"), "utf8");
const GRADUATION = readFileSync(join(REPO, "docs/module-graduation.md"), "utf8");

/** Every rule id of the revision before direct relocation. */
const RULE_IDS = [
  "B1",
  "L1",
  "L2",
  "L3",
  "L4",
  "L5",
  "D1",
  "D2",
  "D3",
  "D4",
  "D5",
  "D6",
  "M1",
  "M2",
  "M3",
  "C1",
  "C2",
  "C3",
  "S1",
  "S2",
  "Y1",
  "Y2",
  "Y3",
  "T1",
  "T2",
  "T3",
  "T4",
  "R1",
  "R2",
  "R3",
  "R4",
  "R5",
  "G1",
  "G2",
];

function expectPhrases(text: string, phrases: ReadonlyArray<string>): void {
  for (const phrase of phrases) expect(text).toContain(phrase);
}

function expectInOrder(text: string, phrases: ReadonlyArray<string>): void {
  const lowered = text.toLowerCase();
  let at = -1;
  for (const phrase of phrases) {
    const next = lowered.indexOf(phrase.toLowerCase(), at + 1);
    expect(next).toBeGreaterThan(at);
    at = next;
  }
}

describe("the conventions keep every rule id", () => {
  test("every id of the earlier revision is present with its kind mark", () => {
    for (const id of RULE_IDS) expect(CONVENTIONS).toContain(`**${id}.**`);
    expect(CONVENTIONS).not.toContain("Life of a shim, three steps");
  });
});

describe("R1 lists the edits of a direct relocation and sizes nothing", () => {
  test("the mechanical list and the sentence that sets no limit", () => {
    expectPhrases(CONVENTIONS, [
      "A relocation and a behaviour change never share a pull request, without exception",
      "in all five forms of an import edge",
      "no lazy load becomes static, no type-only import becomes a value import, and no new loading form appears",
      "packaged resources that a moved file reads beside its own location, moved with it byte for byte",
      "the equivalence report of R3",
      "under the shim procedure only: the shim (R2)",
      "No rule limits the number of files a relocation pull request moves or changes; its acceptance is the equivalence of R3.",
      "The door of a module, an entry file and a file whose behaviour depends on its own location move by direct relocation like any other file, the last with the resources it reads.",
      "Rewriting an importer to a door is not on the list: D6 governs it, so it is a pull request of its own.",
      "each file at its new path, with its own relative specifiers adjusted so that they resolve as before and its whole-path references of R5 rewritten to the final paths, and nothing else changed in it;",
    ]);
    expect(CONVENTIONS).not.toContain(
      "a whole-path reference inside the moved file is rewritten like one in any other file of the reference set",
    );
    expect(CONVENTIONS).not.toContain(
      "when a string literal, a template literal part or a comment names the mapped path where the earlier file named its old path",
    );
    expect(CONVENTIONS).not.toContain("verify` counts the file as unchanged");
  });
});

describe("R2 and R3 confine the shim", () => {
  test("a shim is created only under the shim procedure", () => {
    expect(CONVENTIONS).toContain("A shim is created only under the shim procedure of R3.");
  });

  test("direct relocation holds its five conditions", () => {
    expectPhrases(CONVENTIONS, [
      "every importer of an old path, static and dynamic, tests, hooks, scripts and plugins included, is rewritten to the final path in the same pull request",
      "no file remains at an old path",
      "no shim is created",
      "the import graph of the later tree equals the graph of the earlier tree with the mapping applied to both ends of every edge, in kind and form",
      "every move plan of an open change is reconciled with the mapping",
      "A file moves once: a plan names its final place, and a later plan does not move it again.",
      "is not claimed into that module by direct relocation: it is claimed before the module is declared, or after those imports are gone",
    ]);
  });

  test("the shim procedure remains for exactly three cases", () => {
    expectPhrases(CONVENTIONS, [
      "remain for exactly three cases",
      "the rewrite and removal of a shim that exists in the tree on the date of this revision",
      "a shim created by a change that was open on that date and names it in its design",
      "states, as an exception to R3 with the condition under which it ends, why an importer must keep the old path",
      "an importer outside a declared destination keeps its edge to the shim until a later pull request moves it to the door under D6",
      "step three never shares one with step one",
    ]);
  });
});

describe("B1, D5, D6 and R5 follow a direct move", () => {
  test("a tolerance follows only its mapped file", () => {
    expectPhrases(CONVENTIONS, [
      "A direct relocation adds no entry; a relocation under the shim procedure adds only those recorded when its shim is created.",
      "Under a direct relocation an entry follows a file only to the path the plan maps it to, never to another path that happens to appear in the same change, and the L4 entry of a flat-root file that moved away ends.",
    ]);
  });

  test("test specifiers are rewritten like any importer", () => {
    expect(CONVENTIONS).toContain(
      "A relocation rewrites the specifiers of existing tests to the final paths like those of any importer; the recorded edge is the same edge.",
    );
  });

  test("a relocation is held to equality of load sets", () => {
    expectPhrases(CONVENTIONS, [
      "A relocation is held to equality, not to admission",
      "every load point has the same set, no point is added or removed, and no accepted load is stated",
      "Growth of a load set in a relocation shows a changed import and is a defect of the move.",
    ]);
  });

  test("references that are not imports cover every loading form", () => {
    expectPhrases(CONVENTIONS, [
      "A relocation also updates every reference to the old path that is not an import edge",
      "the literal specifiers of the alternate loading forms of L1",
      "packaged resources and the files that list them",
      "a census that locates files by a directory or a path prefix, whose population is equal after the mapping",
      "patches and mapping pages under `verification/`",
      "paths in workflow files under `.github/`",
    ]);
  });

  test("claims come before the declaration and the revision states its reason", () => {
    expectPhrases(CONVENTIONS, [
      "The files of a row are claimed into its root by direct relocation before the row is declared.",
      "a shim per file would have added a recorded edge per importer and a removal pass per module",
    ]);
  });
});

describe("the graduation template holds two templates and sizes no part", () => {
  test("the mechanical wave reads its eight steps in order", () => {
    const wave = GRADUATION.slice(
      GRADUATION.indexOf("## Mechanical wave"),
      GRADUATION.indexOf("## Substantive batch"),
    );
    expect(wave).toContain("eight");
    expectInOrder(wave, [
      "Inventory and ownership",
      "Reservation",
      "merged base",
      "Prerequisite cuts",
      "Direct relocation",
      "References, catalogue and records",
      "proof of graph",
      "path map",
    ]);
    for (let step = 1; step <= 8; step += 1) expect(wave).toContain(`\n${step}.`);
  });

  test("the substantive batch reads its ten steps in order", () => {
    const batch = GRADUATION.slice(GRADUATION.indexOf("## Substantive batch"));
    const end = batch.indexOf("## Measurement");
    const body = end < 0 ? batch : batch.slice(0, end);
    expectInOrder(body, [
      "Measure the modules",
      "confirm tier",
      "dependencies",
      "explicit context",
      "doors and own imports",
      "Declare bottom-up",
      "handlers and eligible outside importers",
      "contract page and tier tests",
      "tier 2 evidence",
      "Records, loads",
    ]);
    for (let step = 1; step <= 10; step += 1) expect(body).toContain(`\n${step}.`);
  });

  test("no sentence sizes a part and the cut is by kind of work", () => {
    expect(GRADUATION).not.toContain("70 to 90");
    expect(GRADUATION).not.toContain("A part holds");
    expectPhrases(GRADUATION, [
      "A pull request of the phase holds one kind of work.",
      "A mechanical change is one pull request of any size.",
      "one pull request per group that a review can hold as one dependency transition or one protocol boundary",
      "the fewest pull requests the dependencies allow",
    ]);
  });

  test("claims come first and a violation is made in the place its command needs", () => {
    expectPhrases(GRADUATION, [
      "claimed into its root by direct relocation before the row is declared",
      "A violation that needs no history is made in a disposable copy of the tracked and untracked files.",
      "is made in a detached worktree of the head, or of the base where the control says so, under the temporary directory",
    ]);
  });
});
