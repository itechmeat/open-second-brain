/**
 * Two readings of one file that the option `--by-load-points` and the
 * command `verify-doors` share: which imports on demand may be under way
 * at the same time, and which names its code reads as values of its own
 * top level.
 */
import { describe, expect, test } from "bun:test";
import ts from "typescript-api";

import { racesOf, startFactsOf } from "../../scripts/relocation/load-starts.ts";
import { valueUses } from "../../scripts/relocation/value-uses.ts";

const parsed = (path: string, text: string): ts.SourceFile =>
  ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);

/** The pairs of `main.ts` that may be under way at once, as `a+b`, with the functions of `files`. */
function races(main: string, files: Record<string, string> = {}): string[] {
  const facts = new Map(
    Object.entries({ ...files, "main.ts": main }).map(([path, text]) => [
      path,
      startFactsOf(parsed(path, text)),
    ]),
  );
  const local = (specifier: string): string => specifier.replace(/^\.\//, "");
  const found = racesOf(
    {
      factsOf: (path) => facts.get(path),
      fileOf: (_from, specifier) => local(specifier),
      follow: (_from, specifier, name) => ({ path: local(specifier), name }),
    },
    "main.ts",
  );
  return [
    ...new Set(
      found
        .filter(({ first, second }) => first.target !== second.target)
        .map(({ first, second }) => [first.target, second.target].toSorted().join("+")),
    ),
  ].toSorted();
}

const inside = (...lines: ReadonlyArray<string>): string =>
  `export async function run(go) {\n${lines.join("\n")}\n}`;

describe("imports on demand that may be under way at once", () => {
  test.each([
    ["one group", inside(`await Promise.all([import("a"), import("b"), import("c")]);`)],
    [
      "a group that settles",
      inside(`await Promise.allSettled([import("a"), import("b"), import("c")]);`),
    ],
    [
      "imports that are awaited after all began",
      inside(`const a = import("a");`, `const b = import("b");`, `await import("c");`, `await a;`),
    ],
    [
      "imports that nobody awaits",
      inside(`void import("a");`, `void import("b").then(go);`, `import("c").catch(go);`),
    ],
  ])("%s", (_name, code) => {
    expect(races(code)).toEqual(["a+b", "a+c", "b+c"]);
  });

  test.each([
    ["one after the other", inside(`await import("a");`, `await import("b");`)],
    [
      "one or the other",
      inside(
        `if (go) await import("a");`,
        `else await import("b");`,
        `go ? import("c") : import("d");`,
      ),
    ],
    ["two functions", `const a = () => import("a");\nconst b = () => import("b");`],
    [
      "one test after the other",
      `import { test } from "bun:test";\ntest("a", async () => {\n  void import("a");\n});\ntest.each([1])("b", async () => {\n  await import("b");\n});`,
    ],
  ])("not so: %s", (_name, code) => {
    expect(races(code)).toEqual([]);
  });

  test("a race goes on while the slower ones still load", () => {
    const code = inside(`await Promise.race([import("a"), go()]);`, `await import("b");`);
    expect(races(code)).toEqual(["a+b"]);
  });

  test("a branch leaves its imports under way", () => {
    const code = inside(
      `if (go) void import("a");`,
      `else void import("b");`,
      `await import("c");`,
    );
    expect(races(code)).toEqual(["a+c", "b+c"]);
  });

  test("the turns of a loop and the calls for each element overlap", () => {
    const loop = `for (const x of go) {\n  void import("a");\n  await import("b");\n}`;
    const next = `for (const x of go) {\n  await import("a");\n  void import("b");\n}`;
    const each = `await Promise.all(go.map(async () => {\n  await import("a");\n  await import("b");\n}));`;
    expect(races(inside(loop))).toEqual(["a+b"]);
    expect(races(inside(next))).toEqual(["a+b"]);
    expect(races(inside(each))).toEqual(["a+b"]);
  });

  test("tests that the runner starts together", () => {
    const one = (name: string): string =>
      `test.concurrent("${name}", async () => {\n  await import("${name}");\n});`;
    expect(races(`import { test } from "bun:test";\n${one("a")}\n${one("b")}`)).toEqual(["a+b"]);
  });

  test("a function is followed into its file", () => {
    const code = `import { load } from "./x.ts";\nimport * as all from "./x.ts";\n${inside(
      `await Promise.all([load(), import("b")]);`,
      `await Promise.all([all.other(), import("d")]);`,
    )}`;
    const files = {
      "x.ts": `export const load = () => inner();\nconst inner = () => import("a");\nexport const other = () => import("c");`,
    };
    expect(races(code, files)).toEqual(["a+b", "c+d"]);
    expect(races(code, { "x.ts": `export const load = () => 1;` })).toEqual([]);
  });

  test("a method that is chosen by a name may be any method of the file", () => {
    const code = `const handle = {\n  a: async () => import("a"),\n  async b() {\n    return import("b");\n  },\n  all: (...names) => Promise.all(names.map((name) => handle[name]())),\n};`;
    expect(races(code)).toEqual(["a+b"]);
  });

  test("a call beside an import that nothing is known of is listed", () => {
    const unread = (call: string): ReadonlyArray<string> =>
      startFactsOf(parsed("main.ts", inside(`await Promise.all([import("a"), ${call}]);`))).unread;
    expect(unread(`go()`)).toEqual([`2: go()`]);
    expect(unread(`import("b")`)).toEqual([]);
  });

  test("a rewrite of the specifiers leaves the pairs and their sequence as they are", () => {
    const code = (from: string, target: string): string =>
      `import { load } from "${from}";\n${inside(
        `await Promise.all([load(), import("${target}"), import("b")]);`,
      )}`;
    const kinds = (text: string): string[] =>
      startFactsOf(parsed("main.ts", text)).together.map((pair) =>
        pair.map(({ kind, name }) => `${kind} ${name}`).join("+"),
      );
    expect(kinds(code("./longer/way/x.ts", "a"))).toEqual(kinds(code("./x.ts", "b")));
    expect(kinds(code("./x.ts", "a"))).toHaveLength(3);
  });
});

describe("the names a file reads as values of its top level", () => {
  const reads = (code: string): boolean => valueUses(parsed("main.ts", code)).has("a");

  test.each([
    ["a parameter", `const f = (a) => a;`],
    ["a parameter that is taken apart", `const f = ({ b: [a] }) => a;`],
    ["a block", `{\n  const a = 1;\n  go(a);\n}`],
    ["a function declared in the block", `{\n  go(a);\n  function a() {}\n}`],
    [
      "a var deeper in the function",
      `function f() {\n  go(a);\n  if (go) {\n    var a = 1;\n  }\n}`,
    ],
    ["the error of a catch", `try {\n  go();\n} catch (a) {\n  go(a);\n}`],
    ["the variable of a loop", `for (const a of go) go(a);`],
    ["the clauses of a switch", `switch (go) {\n  case 1:\n    let a = 1;\n    go(a);\n}`],
    ["the own name of a function", `go(function a() {\n  a();\n});`],
    ["the own name of a class", `go(class a {\n  b = a;\n});`],
    ["a label", `a: for (;;) break a;`],
    ["a type", `let b: typeof a;`],
    ["a member", `go.a;\ngo({ a: 1 });`],
  ])("not a read: %s", (_name, code) => {
    expect(reads(code)).toBe(false);
  });

  test.each([
    ["beside a function that binds it", `const f = (a) => a;\ngo(a);`],
    ["after the block that binds it", `{\n  const a = 1;\n}\ngo(a);`],
    ["a var stays in its function", `function f() {\n  var a = 1;\n}\ngo(a);`],
    ["a default of another parameter", `const f = (b = a) => b;`],
    ["a computed name", `go({ [a]: 1 });`],
    ["a short property", `go({ a });`],
    ["a name exported again", `export { a as b };`],
    ["inside a type assertion", `go(a as string);`],
  ])("a read: %s", (_name, code) => {
    expect(reads(code)).toBe(true);
  });
});
