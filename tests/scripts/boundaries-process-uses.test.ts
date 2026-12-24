import { describe, expect, test } from "bun:test";
import ts from "typescript-api";

import { collectProcessUses, type ProcessFacts } from "../../scripts/boundaries/process-uses.ts";
import type { ProcessUse } from "../../scripts/boundaries/types.ts";

const FIXTURE_PATH = "src/core/fs/a.ts";

function parse(text: string): ts.SourceFile {
  return ts.createSourceFile(FIXTURE_PATH, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function use(rule: ProcessUse["rule"], form: string, count = 1): ProcessUse {
  return { rule, form, count };
}

function facts(uses: ReadonlyArray<ProcessUse>, aliased = false): ProcessFacts {
  return { uses, aliased };
}

const NOTHING = facts([]);

function handed(uses: ReadonlyArray<ProcessUse>): ProcessFacts {
  return facts(uses, true);
}

function check(source: string, expected: ProcessFacts): void {
  expect(collectProcessUses(parse(source))).toEqual(expected);
}

describe("collectProcessUses: one case per form", () => {
  const rows: ReadonlyArray<readonly [string, string, ProcessFacts]> = [
    [
      "listed member accesses of the global process",
      `process.env; const b = process.env.X; process?.env; process["env"];
       (process).exit(1); process.argv; process.cwd(); process.chdir("/");`,
      facts([
        use("C2", "process.argv"),
        use("C2", "process.chdir"),
        use("C2", "process.cwd"),
        use("C2", "process.env", 4),
        use("C2", "process.exit"),
      ]),
    ],
    [
      "listed member accesses of a name bound to the process module",
      `import p from "node:process"; p.env; import * as proc from "process"; proc.exit(1);
       import { default as q } from "node:process"; q.cwd();`,
      facts([
        use("C2", "import:process", 3),
        use("C2", "process.cwd"),
        use("C2", "process.env"),
        use("C2", "process.exit"),
      ]),
    ],
    [
      "env of the global Bun and of a name bound to the bun module",
      `Bun.env; Bun["env"]; import b from "bun"; b.env; import * as c from "bun"; c.env;`,
      facts([use("C2", "Bun.env", 4)]),
    ],
    [
      "member accesses the rules do not list",
      `process.platform; process["platform"]; process.stdout.write(x); Bun.file(p);`,
      NOTHING,
    ],
    [
      "every other reference to the globals",
      `const p = process; f(process); const g = (proc = process) => 1; const t = typeof Bun;
       const u = process as unknown; const o = { process }; process[name]; const { env } = process;`,
      facts([use("C2", "Bun:other"), use("C2", "process:other", 7)], true),
    ],
    [
      "the globals reached through globalThis",
      `globalThis.process; globalThis["Bun"];`,
      facts([use("C2", "Bun:other"), use("C2", "process:other")], true),
    ],
    [
      "a name that resolves to a local binding",
      `function f(process: { env: string }) { return process.env; }
       function g() { const process = { env: 1 }; return process.env; }
       try { } catch (process) { process.exit; }`,
      NOTHING,
    ],
    [
      "the same body with the parameter renamed",
      `function f(p: { env: string }) { return process.env; }`,
      facts([use("C2", "process.env")]),
    ],
    [
      "named members imported or re-exported from the process module",
      `import { env } from "node:process"; import type { exit } from "process"; export { cwd } from "node:process";`,
      facts(
        [
          use("C2", "import:process", 3),
          use("C2", "process.cwd"),
          use("C2", "process.env"),
          use("C2", "process.exit"),
        ],
        true,
      ),
    ],
    [
      "env imported or re-exported from bun",
      `import { env } from "bun"; import { env as e2 } from "bun"; export { env } from "bun"; import type { env as e3 } from "bun";`,
      facts([use("C2", "import:bun.env", 4)]),
    ],
    [
      "homedir imported or re-exported from the os module",
      `import { homedir } from "node:os"; import { homedir as h } from "os"; export { homedir } from "node:os";`,
      facts([use("C2", "os.homedir", 3)]),
    ],
    [
      "homedir of a name bound to the os module",
      `import os from "node:os"; os.homedir(); import * as o from "os"; o["homedir"];
       import { default as os2 } from "node:os"; os2.homedir(); const o3 = await import("node:os"); o3.homedir();`,
      facts([use("C2", "os.homedir", 4)]),
    ],
    [
      "homedir of a dynamic import of the os module",
      `async function f() { (await import("node:os")).homedir(); (await import("os"))["homedir"]; }`,
      facts([use("C2", "os.homedir", 2)]),
    ],
    [
      "homedir destructured from the os module",
      `async function f() { const { homedir } = await import("node:os"); }
       const { homedir: h } = require("node:os");`,
      facts([use("C2", "os.homedir", 2)]),
    ],
    ["homedir of anything else", `x.homedir();`, NOTHING],
    [
      "import edges of the process module of every kind and form",
      `import "node:process"; import type { X } from "process"; export * from "node:process";
       async function f() { await import("process"); } let y: import("node:process").Z;`,
      facts([use("C2", "import:process", 5)]),
    ],
    [
      "run-time import edges of the child process module",
      `import { spawn } from "node:child_process"; export { exec } from "child_process"; import "child_process";
       async function f() { await import("node:child_process"); }`,
      facts([use("C3", "import:child_process", 4)]),
    ],
    [
      "type-only import edges of the child process module",
      `import type { ChildProcess } from "node:child_process"; export type { ChildProcess } from "node:child_process";`,
      NOTHING,
    ],
    [
      "spawn members of the global Bun and of a name bound to bun",
      'Bun.spawn(c); Bun.spawnSync(c); Bun.$`ls`; Bun["spawn"]; import b from "bun"; b.spawn(c);',
      facts([use("C3", "Bun.$"), use("C3", "Bun.spawn", 3), use("C3", "Bun.spawnSync")]),
    ],
    [
      "spawn imported or re-exported from bun, of any kind",
      `import { spawn } from "bun"; import type { spawn as s2 } from "bun"; export { $ } from "bun"; export type { spawnSync } from "bun";`,
      facts([
        use("C3", "import:bun.$"),
        use("C3", "import:bun.spawn", 2),
        use("C3", "import:bun.spawnSync"),
      ]),
    ],
    [
      "positions that are no reference",
      `x.process; interface A { process: string } interface W { process(x: string): void }
       class C { get process() { return 1; } } let v: typeof process; type process = number;
       enum E { process } process: for (;;) { break process; }`,
      NOTHING,
    ],
  ];
  for (const [title, source, expected] of rows) {
    test(title, () => check(source, expected));
  }
});

describe("collectProcessUses: counts and bindings", () => {
  test("occurrences of one form add up", () => {
    check(
      `process.env.A; process.env.B; process.exit(1);`,
      facts([use("C2", "process.env", 2), use("C2", "process.exit")]),
    );
  });

  test("replacing a shadowed use by a global one raises the count from 0 to 1", () => {
    check(`function f(process: { env: string }) { return process.env; }`, NOTHING);
    check(
      `function f(p: { env: string }) { return process.env; }`,
      facts([use("C2", "process.env")]),
    );
  });

  test("the order of the import and its use does not change the count", () => {
    const expected = facts([use("C2", "os.homedir")]);
    check(`function f() { return os.homedir(); }\nimport os from "node:os";`, expected);
    check(`import os from "node:os";\nfunction f() { return os.homedir(); }`, expected);
  });

  test("a type-only import of spawn from bun is counted", () => {
    check(`import type { spawn } from "bun";`, facts([use("C3", "import:bun.spawn")]));
  });

  test("a var in a nested block of the function shadows the global", () => {
    check(`function f(x: boolean) { if (x) { var process = 1; } return process.env; }`, NOTHING);
  });

  test("a const in a sibling block does not shadow the global", () => {
    check(`{ const process = 1; } process.env;`, facts([use("C2", "process.env")]));
  });

  test("a loop variable and a case-block declaration shadow the global", () => {
    check(
      `for (const process of []) { process.env; }
       switch (1) { case 1: const process = { exit() {} }; process.exit(); }`,
      NOTHING,
    );
  });

  test("a listed member handed to another name is counted and marks the file", () => {
    check(`const env = process.env; env.X;`, handed([use("C2", "process.env")]));
    check(`const spawn = Bun.spawn; spawn(c);`, handed([use("C3", "Bun.spawn")]));
    check(`let e; e = (process.env as Env);`, handed([use("C2", "process.env")]));
    check(`function f(e = process.env) { return e; }`, handed([use("C2", "process.env")]));
  });

  test("a value read through a listed member marks nothing", () => {
    check(
      `const home = process.env.HOME; const { PATH } = process.env; f(process.env);`,
      facts([use("C2", "process.env", 3)]),
    );
  });

  test("a function-local name bound to a dynamic import of the os module counts", () => {
    check(
      `async function f() { const os = await import("node:os"); return os.homedir(); }`,
      facts([use("C2", "os.homedir")]),
    );
  });

  test("a function-local os binding does not reach another function", () => {
    check(
      `async function f() { const o = await import("node:os"); }
       function g(o: { homedir(): string }) { return o.homedir(); }`,
      NOTHING,
    );
  });

  test("a parameter default does not see a var of the function body", () => {
    check(
      `function f(x = process.env.HOME) { var process = { env: 1 }; return process.env; }`,
      facts([use("C2", "process.env")]),
    );
  });

  test("an enum member shadows the global inside the enum", () => {
    check(`enum E { process = 1, other = process }`, NOTHING);
    check(`enum E { size = process.argv.length }`, facts([use("C2", "process.argv")]));
  });

  test("a parameter shadows a name bound to the os module", () => {
    check(
      `import os from "node:os"; function f(os: { homedir(): string }) { return os.homedir(); }`,
      NOTHING,
    );
  });
});
