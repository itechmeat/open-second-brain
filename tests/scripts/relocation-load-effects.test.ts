/**
 * What a file reads and writes as it loads, and which of its imports the
 * runtime loads at all: the two readings the option `--by-load-points`
 * and the command `verify-doors` share. A class of code that is let
 * through has a case here beside the nearest code that is not, and the
 * facts of this repository the proof rests on are held at the end.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript-api";

import {
  METHODS,
  READS_HOST,
  READS_PLATFORM,
  READS_TREE,
  SHARED_METHODS,
  TreeEffects,
  UNPROVED,
  WRITES_TREE,
} from "../../scripts/relocation/load-effects.ts";
import { loadFactsOf } from "../../scripts/relocation/load-facts.ts";

const NONE = 0;

function parsed(path: string, text: string): ts.SourceFile {
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
}

/** What `main.ts` does as it loads, with the functions it takes from `files`. */
function bitsOf(main: string, files: Record<string, string> = {}): number {
  const sources = new Map(
    Object.entries({ ...files, "main.ts": main }).map(([path, text]) => [path, parsed(path, text)]),
  );
  const tree = new TreeEffects(
    (path) => sources.get(path) ?? null,
    (_from, specifier, name) => {
      const path = specifier.replace(/^\.\//, "");
      return sources.has(path) ? { path, name } : null;
    },
  );
  return tree.total("main.ts", loadFactsOf(sources.get("main.ts")!).effect).bits;
}

describe("code that no other file can notice", () => {
  test.each([
    ["declarations", `export const a = { b: [1, -1, "c"] };\nexport function f() {\n  go();\n}`],
    ["a class with fields", `export class A {\n  b = go();\n  static c = 1;\n  d() {}\n}`],
    [
      "new tables",
      `export const a = new Map([["b", new Set([1])]]);\nexport const c = new WeakMap();`,
    ],
    ["a table filled where it is made", `const a = new Set<string>();\na.add("b");\nexport { a };`],
    ["a frozen object of its own", `export const a = Object.freeze({ b: Object.freeze([1]) });`],
    ["list methods", `const a = ["b", "c"];\nexport const d = a.map((e) => e.trim()).join("|");`],
    ["a pattern built from texts", `export const a = new RegExp(["b", "c"].join("|"), "u");`],
    [
      "an own function that computes",
      `const f = (a: string) => a.toUpperCase();\nexport const b = f("c");`,
    ],
    [
      "a hash of a text",
      `import { createHash } from "node:crypto";\nexport const a = createHash("sha256").update("b").digest("hex");`,
    ],
    ["a new pattern that is tried", `export const a = new RegExp("b", "g").exec("b");`],
    [
      "the text of an own function",
      `function f() {\n  go();\n}\nexport const a = f.toString().length;`,
    ],
    ["a frozen text", `export const a = Object.freeze("b" + "c");`],
    ["numbers", `export const a = Math.max(1, Number("2"));`],
    ["the instant of a calendar date", `export const a = Date.UTC(10_000, 0, 1);`],
    ["an enum", `export enum A {\n  B = 1,\n}`],
  ])("%s", (_name, code) => {
    expect(bitsOf(code)).toBe(NONE);
  });
});

describe("code that reads", () => {
  test.each([
    ["a name of another file", `import { b } from "./b.ts";\nexport const a = b;`, READS_TREE],
    [
      "a method on a name of another file",
      `import { b } from "./b.ts";\nexport const a = b.map((c) => c);`,
      READS_TREE,
    ],
    [
      "a list of another file that is frozen",
      `import { b } from "./b.ts";\nexport const a = Object.freeze(b);`,
      READS_TREE,
    ],
    [
      "a copy of such a list that is frozen",
      `import { b } from "./b.ts";\nexport const a = Object.freeze(b.filter((c) => c));`,
      READS_TREE,
    ],
    ["the platform", `export const a = process.platform === "win32";`, READS_PLATFORM],
    [
      "the constants of the file system",
      `import { constants } from "node:fs";\nexport const a = constants.O_RDONLY;`,
      READS_PLATFORM,
    ],
    ["the global object", `export const a = globalThis.b;`, READS_HOST],
    ["the process", `export const a = process.env["B"];`, READS_HOST],
    ["the clock", `export const a = new Date();`, READS_HOST],
    ["a calendar date from the process", `export const a = Date.UTC(process.pid, 0);`, READS_HOST],
    ["a random number", `export const a = Math.random();`, READS_HOST],
    [
      "the working folder",
      `import { resolve } from "node:path";\nexport const a = resolve("b");`,
      READS_HOST,
    ],
    [
      "a name of a package",
      `import { b } from "example-package";\nexport const a = b;`,
      READS_HOST,
    ],
  ])("%s", (_name, code, bits) => {
    expect(bitsOf(code, { "b.ts": `export const b = [1];\n` })).toBe(bits);
  });
});

describe("code of which nothing is proved", () => {
  test.each([
    ["a call of an unknown function", `go();`],
    ["an assignment to the global object", `globalThis.a = 1;`],
    ["an assignment into a value of another file", `import { b } from "./b.ts";\nb.c = 1;`],
    ["a table of another file that is filled", `import { b } from "./b.ts";\nb.set("c", 1);`],
    [
      "a value of another file that is assigned into",
      `import { b } from "./b.ts";\nObject.assign(b, { c: 1 });`,
    ],
    [
      "a list of another file that is changed through a frozen way",
      `import { b } from "./b.ts";\nObject.freeze(b).push(1);`,
    ],
    [
      "a question whether an object is frozen",
      `import { b } from "./b.ts";\nexport const a = Object.isFrozen(b);`,
    ],
    [
      "a list of another file that is changed after a copy was asked for",
      `import { b } from "./b.ts";\nb.filter((c) => c).push(1);`,
    ],
    [
      "a list a function of the file hands out",
      `import { b } from "./b.ts";\nconst all = () => b;\nall().push(1);`,
    ],
    [
      "a default inside a parameter that is taken apart",
      `const f = ({ a = go() } = {}) => a;\nexport const b = f();`,
    ],
    [
      "the text of an object of its own",
      `const a = { toString: go };\nexport const b = a.toString();`,
    ],
    ["a function of a package", `import { b } from "example-package";\nb();`],
    ["a method of a package", `import b from "example-package";\nb.map(1);`],
    [
      "a method of a package named as one of a list",
      `import b from "example-package";\nb.slice(1);`,
    ],
    [
      "a function of the runtime that is not listed",
      `import { readFileSync } from "node:fs";\nexport const a = readFileSync("b");`,
    ],
    ["a callback that writes", `[1].forEach(() => {\n  globalThis.a = 1;\n});`],
    ["a callback that is only named", `import { b } from "example-package";\n[1].map(b);`],
    ["a new list that is changed after a call filled it", `[go()].push(1);`],
    ["a new object that is changed after a call filled it", `({ a: go() }).b = 1;`],
    ["a delete", `delete globalThis.a;`],
    ["a wait", `await 1;`],
    ["a decorated class", `@go\nexport class A {}`],
    ["a static block", `export class A {\n  static {\n    go();\n  }\n}`],
    ["a base class that is made", `export class A extends go() {}`],
    ["a computed name of a method", `export class A {\n  [go()]() {}\n}`],
    ["a tagged template", "export const a = go`b`;"],
    ["a local name that hides a global", `const Object = go;\nexport const a = Object.keys({});`],
  ])("%s", (_name, code) => {
    expect(bitsOf(code, { "b.ts": `export const b = new Map();\n` })).toBe(UNPROVED);
  });
});

describe("a function of another file does what its body does", () => {
  test.each([
    ["it computes", `export const b = (c: number) => c + 1;`, READS_TREE],
    [
      "it reads the process",
      `export function b() {\n  return process.pid;\n}`,
      READS_TREE | READS_HOST,
    ],
    [
      "it assigns a variable of its file",
      `let c = 0;\nexport function b() {\n  c = 1;\n}`,
      READS_TREE | WRITES_TREE,
    ],
    ["it calls an unknown function", `export const b = () => go();`, UNPROVED],
    [
      "it fills a table of its file",
      `const c = new Map();\nexport const b = () => c.set(1, 1);`,
      UNPROVED,
    ],
    [
      "it calls itself",
      `export const b = (c: number): number => (c > 0 ? b(c - 1) : c);`,
      READS_TREE,
    ],
    ["it is no function the file declares", `export const b = go;`, UNPROVED],
    ["it runs in steps", `export async function b() {}`, UNPROVED],
  ])("%s", (_name, body, bits) => {
    const call = `import { b } from "./b.ts";\nexport const a = b(1);`;
    expect(bitsOf(call, { "b.ts": body }) | READS_TREE).toBe(bits);
  });

  test.each([
    [
      "fields and a constructor of its own",
      `export class B {\n  c = 1;\n  constructor() {\n    this.c = 2;\n  }\n}`,
      READS_TREE,
    ],
    [
      "a constructor that calls out",
      `export class B {\n  constructor() {\n    go();\n  }\n}`,
      UNPROVED,
    ],
    ["a field that calls out", `export class B {\n  c = go();\n}`, UNPROVED],
  ])("a class is read with %s", (_name, body, bits) => {
    const make = `import { B } from "./b.ts";\nexport const a = new B();`;
    expect(bitsOf(make, { "b.ts": body }) | READS_TREE).toBe(bits);
  });

  test("a shared method name counts as the list method only on a list", () => {
    const call = `import { b } from "./b.ts";\nexport const a = b.find((c) => c);`;
    expect(bitsOf(call, { "b.ts": `export const b = [1, 2];` })).toBe(READS_TREE);
    expect(bitsOf(call, { "b.ts": `export const b = { find: go };` })).toBe(UNPROVED);
  });
});

describe("the imports that load", () => {
  test.each([
    ["a name read as a value", `import { a } from "./x.ts";\nexport const b = a;`, true],
    ["a name used as a type only", `import { a } from "./x.ts";\nexport type B = typeof a;`, false],
    ["a class that only stands in a type", `import { A } from "./x.ts";\nexport let b: A;`, false],
    ["a name nobody uses", `import { a } from "./x.ts";`, false],
    ["an inline type", `import { type A } from "./x.ts";\nexport type B = A;`, false],
    ["a type import", `import type { A } from "./x.ts";\nexport type B = A;`, false],
    ["a namespace nobody uses", `import * as a from "./x.ts";`, false],
    [
      "a name of a member with the same spelling",
      `import { a } from "./x.ts";\nexport const b = { a: 1 }.a;`,
      false,
    ],
    ["a short property", `import { a } from "./x.ts";\nexport const b = { a };`, true],
    ["a name exported again", `import { a } from "./x.ts";\nexport { a };`, true],
    ["a base class", `import { A } from "./x.ts";\nexport class B extends A {}`, true],
    [
      "an interface a class keeps",
      `import { A } from "./x.ts";\nexport class B implements A {}`,
      false,
    ],
    ["an import without names", `import "./x.ts";`, true],
    ["an import with no name in its braces", `import {} from "./x.ts";`, true],
    ["a default import that is used", `import a from "./x.ts";\na();`, true],
    ["a forwarded name", `export { a } from "./x.ts";`, true],
    ["a forwarded type", `export type { A } from "./x.ts";`, false],
    ["a forwarded inline type", `export { type A } from "./x.ts";`, false],
    ["everything forwarded", `export * from "./x.ts";`, true],
  ])("%s", (_name, code, loads) => {
    expect(loadFactsOf(parsed("main.ts", code)).imports).toEqual(loads ? ["./x.ts"] : []);
  });

  test("only a wait of the top level holds a file up", () => {
    const waits = (code: string): boolean => loadFactsOf(parsed("main.ts", code)).waits;
    expect(waits(`await 1;`)).toBe(true);
    expect(waits(`for await (const a of go()) void a;`)).toBe(true);
    expect(waits(`export const f = async () => {\n  await 1;\n};`)).toBe(false);
  });
});

describe("the facts of the repository the proof rests on", () => {
  const ROOT = join(import.meta.dir, "..", "..");
  const CONVERSION =
    /^(toString|valueOf|toJSON|\[Symbol\.(iterator|asyncIterator|toPrimitive|hasInstance)\])$/;
  /** Each fills in a value it computes once, which gives every reader the same answer. */
  const REMEMBER = [
    "src/core/audit/log-days.ts dates",
    "src/core/topics/decide-operations.ts plan",
  ];

  const isAssignment = (node: ts.Node): boolean =>
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
  const writes = (node: ts.Node): boolean =>
    isAssignment(node) ||
    ts.isPostfixUnaryExpression(node) ||
    ts.isDeleteExpression(node) ||
    (ts.forEachChild(node, (child) => writes(child) || undefined) ?? false);
  /** A function, or a name that may hold one. */
  const isFunction = (node: ts.Node | undefined): boolean =>
    node !== undefined &&
    (ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node) ||
      ts.isIdentifier(node) ||
      ts.isPropertyAccessExpression(node));

  /** The accessors and conversions that write, and the methods named as a method of a list or a text. */
  function survey(): { writing: string[]; named: string[] } {
    const writing: string[] = [];
    const named: string[] = [];
    for (const path of new Bun.Glob("{src,hooks}/**/*.ts").scanSync({ cwd: ROOT })) {
      const source = parsed(path, readFileSync(join(ROOT, path), "utf8"));
      const visit = (node: ts.Node): void => {
        ts.forEachChild(node, visit);
        const isMethod =
          ts.isMethodDeclaration(node) ||
          ts.isShorthandPropertyAssignment(node) ||
          ((ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) &&
            isFunction(node.initializer));
        if (!isMethod && !ts.isGetAccessor(node)) return;
        const name = node.name.getText(source);
        const place = `${path.split("\\").join("/")} ${name}`;
        if ((ts.isGetAccessor(node) || CONVERSION.test(name)) && writes(node)) writing.push(place);
        if (isMethod && Object.hasOwn(METHODS, name)) named.push(place);
      };
      visit(source);
    }
    return { writing: writing.toSorted(), named };
  }
  const found = survey();
  /** The slice of the board is the name of a view, a text. */
  const DATA = [
    "src/core/board/show.ts slice",
    "src/core/board/slices.ts slice",
    "src/core/pages/html-state.ts slice",
  ];
  const HERE = "tests/scripts/relocation-load-effects.test.ts";
  const EFFECTS = "scripts/relocation/load-effects.ts";

  // A failure here reaches authors who never met the relocation tool, so it says what to do.

  /** What an author does about accessors and conversions that write. */
  const writingAdvice = (places: ReadonlyArray<string>): string[] =>
    places
      .filter((place) => !REMEMBER.includes(place))
      .map(
        (place) =>
          `${place}: an accessor or a conversion that writes. Make it a method with another name. ` +
          `If it only keeps a value it computes once, or its file has moved, put this place into REMEMBER in ${HERE}.`,
      );

  /** What an author does about functions named as a method of a list or a text. */
  const namedAdvice = (places: ReadonlyArray<string>): string[] =>
    places
      .filter((place) => !DATA.includes(place) && !SHARED_METHODS.has(place.split(" ")[1]!))
      .map((place) => {
        const name = place.split(" ")[1]!;
        return (
          `${place}: a member with the name of a method of a list or a text. ` +
          `If it is a function, rename it or add "${name}" to SHARED_METHODS in ${EFFECTS}. ` +
          `If it is data, or its file has moved, put this place into DATA in ${HERE}.`
        );
      });

  test("no accessor and no conversion changes what another file could read", () => {
    expect(writingAdvice(found.writing)).toEqual([]);
  });

  test("no function of the tree has the name of a method that is taken for a list's or a text's", () => {
    expect(namedAdvice(found.named)).toEqual([]);
  });

  test("the survey finds the places it lists, and a failure names the way out", () => {
    expect(found.writing).toEqual(expect.arrayContaining(REMEMBER));
    expect(found.named).toEqual(expect.arrayContaining(DATA));
    expect(writingAdvice(["src/a.ts b"])[0]).toContain("put this place into REMEMBER");
    expect(namedAdvice(["src/a.ts trim", "src/a.ts find"])).toEqual([
      expect.stringContaining(`add "trim" to SHARED_METHODS in ${EFFECTS}`),
    ]);
  });
});
