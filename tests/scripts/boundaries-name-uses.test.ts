/**
 * Where a caller uses a name of an inner file: the facts the reasons
 * `at-load` and `sync` are checked by.
 */
import { describe, expect, test } from "bun:test";
import ts from "typescript-api";

import { staticNameUses, type NameUse } from "../../scripts/boundaries/name-uses.ts";

const HEAD = `import { read, type Shape } from "./inner.ts";\n`;
const LOAD: NameUse = { atLoad: true, sync: false };
const SYNC: NameUse = { atLoad: false, sync: true };
const NEITHER: NameUse = { atLoad: false, sync: false };

function usesOf(text: string): NameUse | undefined {
  const file = ts.createSourceFile("caller.ts", text, ts.ScriptTarget.Latest, true);
  return staticNameUses(file).get("./inner.ts");
}

describe("where the names of a static import are used", () => {
  const cases: ReadonlyArray<readonly [string, string, NameUse]> = [
    ["a constant of the file", `${HEAD}export const taken = read();\n`, LOAD],
    ["a table of the file", `${HEAD}const TABLE = [{ run: read }];\n`, LOAD],
    ["a shorthand member of a table", `${HEAD}const TABLE = { read };\n`, LOAD],
    ["a class it extends", `${HEAD}class Own extends read {}\n`, LOAD],
    ["a static member of a class", `${HEAD}class Own { static taken = read; }\n`, LOAD],
    ["an export of the name", `${HEAD}export { read };\n`, LOAD],
    ["a re-export of the file", `export { read } from "./inner.ts";\n`, LOAD],
    ["an import without a name", `import "./inner.ts";\n`, LOAD],
    [
      "a dynamic import nothing is taken from",
      `async function run() { await import("./inner.ts"); }\n`,
      LOAD,
    ],
    ["a function called where it is written", `${HEAD}(() => { read(); })();\n`, LOAD],
    ["a synchronous function", `${HEAD}export function run() { return read(); }\n`, SYNC],
    ["a method and a constructor", `${HEAD}class Own { constructor() { read(); } }\n`, SYNC],
    ["a member set for each instance", `${HEAD}class Own { taken = read(); }\n`, SYNC],
    ["a synchronous callback of the file", `${HEAD}const run = () => read();\n`, SYNC],
    [
      "an asynchronous function",
      `${HEAD}export async function run() { return read(); }\n`,
      NEITHER,
    ],
    [
      "a callback inside an asynchronous function",
      `${HEAD}export async function run() { return [1].map(() => read()); }\n`,
      NEITHER,
    ],
    [
      "an asynchronous callback inside a synchronous function",
      `${HEAD}export function run() { return async () => read(); }\n`,
      NEITHER,
    ],
  ];
  for (const [label, text, expected] of cases) {
    test(label, () => {
      expect([label, usesOf(text)]).toEqual([label, expected]);
    });
  }

  test("both places are told", () => {
    expect(usesOf(`${HEAD}const taken = read;\nfunction run() { read(); }\n`)).toEqual({
      atLoad: true,
      sync: true,
    });
  });

  test("a type, a member of the same name and a declaration are no use", () => {
    for (const text of [
      `${HEAD}export const shape: Shape = null;\n`,
      `${HEAD}export function run(box: { read(): void }) { box.read(); }\n`,
      `${HEAD}export const box = { read: 1 };\n`,
      `import type { read } from "./inner.ts";\nexport const taken: typeof read = null;\n`,
      `export type { read } from "./inner.ts";\n`,
      `async function run() { const { read } = await import("./inner.ts"); return read(); }\n`,
    ]) {
      expect([text, usesOf(text) ?? NEITHER]).toEqual([text, NEITHER]);
    }
  });
});
