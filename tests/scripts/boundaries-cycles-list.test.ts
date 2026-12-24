import { describe, expect, test } from "bun:test";

import type { ModuleReport } from "../../scripts/boundaries/report.ts";
import {
  A_RING,
  C_RING,
  ROW_A,
  ROW_B,
  ROW_C,
  T,
  T_CUTS,
  T_PROPOSALS,
  TWO,
} from "../helpers/boundaries-cycles-fixture.ts";
import { replaceLine } from "../helpers/boundaries-gate-fixture.ts";
import {
  boundariesOf,
  check,
  findingsOf,
  gateFixtures,
  read,
  remove,
  run,
  update,
  write,
} from "../helpers/boundaries-gate.ts";
import { catalogue, shim } from "../helpers/boundaries-modules-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { treeOf, copyOf } = gateFixtures(tempDirs());

const CUTS = "boundaries/cycle-cuts.jsonl";
const RECORDED_TXT = "boundaries/recorded.txt";
const lines = T_CUTS.split("\n").slice(0, -1);

/** The tree of case 4: T after its first update. */
const LISTED = (() => {
  const root = treeOf(T);
  expect(update(root).code).toBe(0);
  return root;
})();

function variant(files: Record<string, string> = {}): string {
  const root = copyOf(LISTED);
  write(root, files);
  return root;
}

function cutLine(proposal: { level: string; set: string; from: string; to: string }): string {
  return JSON.stringify({
    level: proposal.level,
    set: proposal.set,
    from: proposal.from,
    to: proposal.to,
  });
}

function unlisted(root: string): number {
  const result = run(root, ["--cycles", "--json"]);
  expect(result.code).toBe(0);
  return (JSON.parse(result.stdout) as { unlisted: number }).unlisted;
}

const A_EXTRA = {
  "src/core/a/extra.ts": `import { b } from "../b/ring.ts";\nexport const extra = b;\n`,
};
const A_EXTRA_LINE = cutLine({
  level: "module",
  set: "value",
  from: "src/core/a/extra.ts",
  to: "src/core/b/ring.ts",
});

/** Write a line into the cut list by hand, in its sorted place. */
function listByHand(root: string, line: string): void {
  const current = read(root, CUTS)
    .split("\n")
    .filter((text) => text !== "");
  write(root, { [CUTS]: `${[...current, line].toSorted().join("\n")}\n` });
}

describe("the cut list is made once", () => {
  test("case 4: before the update the line is unrecorded; after it the list holds every proposal", () => {
    expect(findingsOf(check(treeOf(T)), "unrecorded", "-")).toEqual([
      `unrecorded - boundaries/recorded.txt: no line "cuts"`,
    ]);
    const files = boundariesOf(LISTED);
    expect(files[CUTS]).toBe(T_CUTS);
    expect(files[RECORDED_TXT]).toStartWith("callers flat-roots\ncallers units\ncuts\n");
    expect(check(LISTED).code).toBe(0);
    expect(update(copyOf(LISTED)).stdout).toBe("boundaries: updated 0 files\n");
  });

  test("case 5: a removed type-only import leaves a stale entry the update removes", () => {
    const root = variant({
      "src/core/a/ring.ts": `import { b } from "../b/ring.ts";\nimport { claimed } from "../claimed.ts";\nexport const a = b + claimed;\n`,
    });
    expect(check(root).findings).toEqual([
      `stale - ${CUTS}: the module cut src/core/a/ring.ts -> src/core/c/types.ts is no proposal`,
    ]);
    update(root);
    expect(read(root, CUTS)).toBe(
      `${lines.filter((line) => !line.includes("c/types.ts")).join("\n")}\n`,
    );
    expect(check(root).code).toBe(0);
  });

  test("case 6: when no module cycle is left every module entry is stale", () => {
    const root = variant({ "src/core/c/ring.ts": `export const c = (): number => 1;\n` });
    const stale = findingsOf(check(root), "stale");
    expect(stale).toHaveLength(4);
    expect(stale.every((line) => line.includes("the module cut"))).toBe(true);
  });

  test("case 7: a new import against the order is unlisted, not gated, and not added", () => {
    const root = variant(A_EXTRA);
    expect(check(root).code).toBe(0);
    expect(unlisted(root)).toBe(1);
    update(root);
    expect(read(root, CUTS)).toBe(T_CUTS);
  });

  test("case 8: a line written by hand is grown against the base", () => {
    const root = variant(A_EXTRA);
    listByHand(root, A_EXTRA_LINE);
    expect(check(root).code).toBe(0);
    expect(check(root, LISTED).findings).toEqual([
      `grown - ${CUTS}: the module cut src/core/a/extra.ts -> src/core/b/ring.ts has no entry in the base it follows from`,
    ]);
  });

  test("case 9: an entry follows a file moved within its unit", () => {
    const root = copyOf(LISTED);
    write(root, {
      "src/core/b/ring2.ts": read(root, "src/core/b/ring.ts"),
      "src/core/a/ring.ts": A_RING.replace("../b/ring.ts", "../b/ring2.ts"),
    });
    remove(root, "src/core/b/ring.ts");
    expect(update(root, LISTED).code).toBe(0);
    expect(check(root, LISTED).findings).toEqual([]);
    expect(read(root, CUTS)).toBe(T_CUTS.split("src/core/b/ring.ts").join("src/core/b/ring2.ts"));
  });

  test("case 10: a type-only edge turned value is relabelled; a dynamic edge turned value is removed", () => {
    const relabelled = variant({
      "src/core/a/ring.ts": A_RING.replace(
        "import type { C }",
        "import { type C, cValue }",
      ).replace("b + claimed", "b + claimed + cValue"),
      "src/core/c/types.ts": `export type C = number;\nexport const cValue = 1;\n`,
    });
    expect(check(relabelled).findings).toEqual([
      `stale - ${CUTS}: the module cut src/core/a/ring.ts -> src/core/c/types.ts is labelled all, its edge set is value`,
    ]);
    update(relabelled);
    expect(read(relabelled, CUTS)).toContain(
      cutLine({
        level: "module",
        set: "value",
        from: "src/core/a/ring.ts",
        to: "src/core/c/types.ts",
      }),
    );
    expect(check(relabelled).code).toBe(0);

    const valued = variant({
      "src/core/c/two.ts": `import { one } from "./one.ts";\n${TWO}export const viaOne = one;\n`,
    });
    expect(check(valued).findings).toEqual([
      `stale - ${CUTS}: the file cut src/core/c/two.ts -> src/core/c/one.ts is no proposal`,
    ]);
    update(valued);
    expect(read(valued, CUTS)).not.toContain(`"level":"file"`);
  });
});

describe("a list that is not in the written form", () => {
  const defects: ReadonlyArray<readonly [string, string, boolean]> = [
    ["lines out of order", `${lines.toReversed().join("\n")}\n`, true],
    ["a repeated identity", `${[lines[0], ...lines].join("\n")}\n`, true],
    [
      "an unknown key",
      `${T_CUTS}{"level":"file","set":"runTime","from":"a","to":"b","why":"x"}\n`,
      false,
    ],
    ["an empty file", "", true],
    ["no final line feed", T_CUTS.slice(0, -1), true],
    ["an invalid level", `{"level":"unit","set":"all","from":"a","to":"b"}\n`, false],
    ["an invalid set", `{"level":"file","set":"type","from":"a","to":"b"}\n`, false],
    ["a bare carriage return", T_CUTS.replace(",", ",\r"), false],
    ["a conflict marker", `<<<<<<< HEAD\n${T_CUTS}=======\n>>>>>>> other\n`, false],
  ];
  for (const [name, text, repaired] of defects) {
    test(`case 11: ${name} is malformed`, () => {
      const root = variant({ [CUTS]: text });
      const result = check(root);
      expect(result.code).toBe(1);
      expect(findingsOf(result, "malformed").length).toBeGreaterThan(0);
      expect(
        findingsOf(result, "malformed").every((line) => line.startsWith(`malformed - ${CUTS}: `)),
      ).toBe(true);
      const before = boundariesOf(root);
      const updated = update(root);
      if (repaired) {
        expect(updated.code).toBe(0);
        if (name === "an empty file") expect(boundariesOf(root)[CUTS]).toBeUndefined();
        else expect(read(root, CUTS)).toBe(T_CUTS);
        expect(check(root).code).toBe(0);
      } else {
        expect(updated.code).toBe(1);
        expect(boundariesOf(root)).toEqual(before);
      }
    });
  }

  test("case 11: carriage returns before line feeds read like line feeds, and the update writes LF", () => {
    const root = variant({ [CUTS]: T_CUTS.split("\n").join("\r\n") });
    expect(check(root).code).toBe(0);
    update(root);
    expect(read(root, CUTS)).toBe(T_CUTS);
  });
});

describe("the report", () => {
  test("case 12: the report of the listed tree counts the cuts by hand", () => {
    const result = run(LISTED, ["--report", "--json"]);
    expect(result.code).toBe(0);
    const report = JSON.parse(result.stdout) as ModuleReport;
    expect(report.schema).toBe(7);
    expect(report.cuts).toEqual({ listed: 5, module: 4, file: 1, unlisted: 0 });
  });

  test("a cut that is made lowers the listed total by one", () => {
    const root = variant({
      "src/core/a/ring.ts": `import { b } from "../b/ring.ts";\nimport { claimed } from "../claimed.ts";\nexport const a = b + claimed;\n`,
    });
    update(root);
    const report = JSON.parse(run(root, ["--report", "--json"]).stdout) as ModuleReport;
    expect(report.cuts).toEqual({ listed: 4, module: 3, file: 1, unlisted: 0 });
  });
});

describe("growth and moves against a base", () => {
  test("case 17: the cuts line may not leave, and a second listing is grown", () => {
    const root = copyOf(LISTED);
    replaceLine(root, RECORDED_TXT, "cuts", null);
    const result = check(root, LISTED);
    expect(findingsOf(result, "grown")).toEqual([
      `grown - boundaries/recorded.txt: the base holds the line "cuts"`,
    ]);
    expect(findingsOf(result, "unrecorded")).toEqual([
      `unrecorded - boundaries/recorded.txt: no line "cuts"`,
    ]);
    write(root, A_EXTRA);
    update(root);
    expect(read(root, CUTS)).toContain(A_EXTRA_LINE);
    expect(check(root, LISTED).findings).toEqual([
      `grown - ${CUTS}: the module cut src/core/a/extra.ts -> src/core/b/ring.ts has no entry in the base it follows from`,
    ]);
  });

  test("case 17: an update against a base that holds the cuts line lists no new proposal", () => {
    const root = copyOf(LISTED);
    replaceLine(root, RECORDED_TXT, "cuts", null);
    write(root, A_EXTRA);
    expect(update(root, LISTED).code).toBe(0);
    expect(read(root, CUTS)).toBe(read(LISTED, CUTS));
    expect(findingsOf(check(root, LISTED), "grown")).toEqual([]);
  });

  test("case 18: when both cycles end the list goes and the line stays", () => {
    const root = variant({
      "src/core/c/ring.ts": `export const c = (): number => 1;\n`,
      "src/core/c/two.ts": `export const two = 2;\n`,
    });
    update(root);
    const files = boundariesOf(root);
    expect(files[CUTS]).toBeUndefined();
    expect(files[RECORDED_TXT]).toStartWith("callers flat-roots\ncallers units\ncuts\n");
    expect(check(root).code).toBe(0);
    write(root, { "src/core/c/ring.ts": C_RING });
    update(root);
    expect(boundariesOf(root)[CUTS]).toBeUndefined();
    expect(unlisted(root)).toBe(4);
  });

  test("case 14: an endpoint moved from a feeding unit into a planned root keeps its entry", () => {
    const fed = {
      ...T,
      "docs/module-catalogue.json": catalogue(ROW_A, { ...ROW_B, units: ["core/bfeed"] }, ROW_C),
      "src/core/a/ring.ts": A_RING.replace("../b/ring.ts", "../bfeed/ring.ts"),
      "src/core/bfeed/ring.ts": T["src/core/b/ring.ts"]!,
    };
    delete (fed as Record<string, string>)["src/core/b/ring.ts"];
    const base = treeOf(fed);
    update(base);
    const root = copyOf(base);
    write(root, {
      "docs/module-catalogue.json": catalogue(ROW_A, { ...ROW_B, units: [] }, ROW_C),
      "src/core/b/ring.ts": read(root, "src/core/bfeed/ring.ts"),
      "src/core/a/ring.ts": A_RING,
    });
    remove(root, "src/core/bfeed/ring.ts");
    update(root, base);
    expect(check(root, base).findings).toEqual([]);
    expect(read(root, CUTS)).toBe(T_CUTS);
  });

  test("case 19: two importing files moved within their units, one with a shim, keep their entries", () => {
    const root = copyOf(LISTED);
    write(root, {
      "src/core/a/moved/ring.ts": A_RING.split("../").join("../../"),
      "src/core/b/sub/ring.ts": read(root, "src/core/b/ring.ts").replace(
        "../c/ring.ts",
        "../../c/ring.ts",
      ),
      "src/core/b/ring.ts": shim("./sub/ring.ts"),
      "src/core/c/ring.ts": C_RING.replace("../a/ring.ts", "../a/moved/ring.ts"),
    });
    remove(root, "src/core/a/ring.ts");
    expect(update(root, LISTED).code).toBe(0);
    expect(check(root, LISTED).findings).toEqual([]);
    const listed = read(root, CUTS);
    expect(listed).toContain(
      cutLine({
        level: "module",
        set: "value",
        from: "src/core/b/sub/ring.ts",
        to: "src/core/c/ring.ts",
      }),
    );
    expect(
      listed.split("\n").filter((line) => line.includes("src/core/a/moved/ring.ts")),
    ).toHaveLength(3);

    // The third proposal has no eligible predecessor: the base still holds src/core/b/ring.ts.
    write(root, {
      "src/core/b/other.ts": `import { c } from "../c/ring.ts";\nexport const o = c;\n`,
    });
    expect(unlisted(root)).toBe(1);
    listByHand(
      root,
      cutLine({
        level: "module",
        set: "value",
        from: "src/core/b/other.ts",
        to: "src/core/c/ring.ts",
      }),
    );
    expect(findingsOf(check(root, LISTED), "grown")).toEqual([
      `grown - ${CUTS}: the module cut src/core/b/other.ts -> src/core/c/ring.ts has no entry in the base it follows from`,
    ]);
  });

  test("case 20: a reordered catalogue makes the reversed entries stale and leaves new proposals unlisted", () => {
    const root = variant({ "docs/module-catalogue.json": catalogue(ROW_B, ROW_C, ROW_A) });
    const stale = findingsOf(check(root), "stale");
    expect(stale).toEqual([
      `stale - ${CUTS}: the module cut src/core/a/ring.ts -> src/core/b/ring.ts is no proposal`,
      `stale - ${CUTS}: the module cut src/core/a/ring.ts -> src/core/c/types.ts is no proposal`,
      `stale - ${CUTS}: the module cut src/core/a/ring.ts -> src/core/claimed.ts is no proposal`,
    ]);
    update(root);
    expect(check(root).code).toBe(0);
    expect(read(root, CUTS)).toBe(
      `${[T_PROPOSALS[0], T_PROPOSALS[4]].map((proposal) => JSON.stringify(proposal)).join("\n")}\n`,
    );
    expect(unlisted(root)).toBe(1);
  });
});
