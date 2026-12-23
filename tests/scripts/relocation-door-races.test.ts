/**
 * The rule of `--by-load-points` for two imports on demand that are under
 * way at once, by itself. In a whole tree the rules for lost files speak
 * first, because every file such an import loads counts as one that is
 * loaded later. Here the list of later files is empty, so only this rule
 * can keep the statement.
 */
import { describe, expect, test } from "bun:test";

import { keepLoadChanges, type LoadImport } from "../../scripts/relocation/door-loads.ts";
import type { MovableStatement } from "../../scripts/relocation/door-statements.ts";
import { READS_TREE, WRITES_TREE } from "../../scripts/relocation/load-effects.ts";

const to = (...paths: ReadonlyArray<string>): LoadImport[] =>
  paths.map((path) => ({ to: path, external: false }));

/**
 * `main.ts` loads `reader.ts` through a forwarder that its statement is
 * to pass by, and then begins `left.ts` and `right.ts` at once.
 */
function judged(left: LoadImport[], right: LoadImport[], waiting: string[] = []): string | null {
  const names = [{ name: "boot", type: false }];
  const statement: MovableStatement = {
    importer: "main.ts",
    line: 1,
    oldTarget: "forward.ts",
    site: { specifier: "./forward.ts", start: 0, end: 0 } as unknown as MovableStatement["site"],
    kind: "value",
    names,
    pieces: [{ home: "own.ts", names, kept: null }],
  };
  const slots = new Map<string, ReadonlyArray<LoadImport | MovableStatement>>([
    ["main.ts", [statement]],
    ["forward.ts", to("own.ts", "reader.ts")],
    ["left.ts", left],
    ["right.ts", right],
  ]);
  const effects: Record<string, number> = { "reader.ts": READS_TREE, "writer.ts": WRITES_TREE };
  const begun = (target: string) => ({ importer: "main.ts", target });
  keepLoadChanges({
    slots,
    written: slots,
    loadedNames: new Map([[statement, new Set(names)]]),
    statements: [statement],
    points: ["main.ts"],
    hasEffect: () => false,
    onDemand: [],
    effectOf: (target) => effects[target.to] ?? 0,
    waiting,
    races: [{ from: "main.ts", first: begun("left.ts"), second: begun("right.ts") }],
  });
  const answer = statement.pieces[0]!.kept;
  return answer && `${answer.reason}: ${answer.detail}`;
}

const KEPT = "order: main.ts runs writer.ts and reader.ts in either order";

describe("a pair of imports at once that comes to matter by a rewrite", () => {
  test("a reader the start no longer runs meets a writer of the other graph", () => {
    expect(judged(to("reader.ts"), to("writer.ts"))).toBe(KEPT);
    expect(judged(to("reader.ts"), to("own.ts"))).toBeNull();
  });

  test("a file that waits lets the other graph run past a file both load", () => {
    const right = to("reader.ts", "writer.ts");
    expect(judged(to("reader.ts"), right)).toBeNull();
    expect(judged(to("reader.ts"), right, ["reader.ts"])).toBe(KEPT);
  });
});
