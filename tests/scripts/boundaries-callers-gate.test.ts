import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { symlinkSync } from "node:fs";
import { join } from "node:path";

import {
  callerGate,
  CALLERS_TREE,
  FLAT,
  FRESH,
  SERVED,
} from "../helpers/boundaries-callers-fixture.ts";
import { replaceLine } from "../helpers/boundaries-gate-fixture.ts";
import {
  boundariesOf,
  check,
  gateFixtures,
  read,
  remove,
  run,
  update,
  write,
} from "../helpers/boundaries-gate.ts";
import { shim } from "../helpers/boundaries-modules-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const fixtures = gateFixtures(tempDirs());
const { copyOf } = fixtures;

const RECORDED = "boundaries/recorded.txt";
const LOADS = "boundaries/callers/loads.jsonl";
const list = (caller: string): string => `boundaries/callers/${caller}.txt`;
const LINE = "callers flat-roots";
const UPDATE = "run bun run boundaries:update -- --base origin/main";
const RESTORE = "restore the file of the base";
const GROWN =
  "the base lacks this line; remove it; use the door of core/paths, its owner, or have the name added there";

const REMEDY = "use the door of core/paths, its owner, or have the name added there";
const refused = (caller: string, file: string, via = ""): string =>
  `new D7 ${file} -> ${FRESH}: the list of ${caller} does not hold this file${via}; ${REMEDY}`;

const { base: BASE, recorded, findingsWith } = callerGate(fixtures);

const takes = (path: string): string =>
  `import { fresh } from "${path}";\nexport const n = fresh;\n`;

describe("the first recording", () => {
  test("a tree without the line has one finding, and the update records what is taken", () => {
    const root = copyOf(BASE);
    replaceLine(root, RECORDED, LINE, null);
    for (const path of [list("cli"), list("hooks"), list("mcp")]) remove(root, path);
    expect(check(root).findings).toEqual([
      `unrecorded D7 ${RECORDED}: no line "${LINE}"; ${UPDATE}`,
    ]);
    expect(update(root).code).toBe(0);
    expect(boundariesOf(root)).toEqual(boundariesOf(BASE));
  });

  test("the lists hold the flat-root files by caller, and no file for a caller without one", () => {
    const files = Object.entries(boundariesOf(BASE)).filter(([path]) => path.includes("/callers/"));
    expect(Object.fromEntries(files)).toEqual({
      [list("cli")]: `${FLAT}\n`,
      [list("hooks")]: `${FLAT}\n`,
      [list("mcp")]: `${SERVED}\n`,
    });
    expect(read(BASE, RECORDED).startsWith(`${LINE}\n`)).toBe(true);
  });

  test("a second update changes no byte", () => {
    const root = copyOf(BASE);
    expect(update(root, BASE).stdout).toBe("boundaries: updated 0 files\n");
  });

  test("a base without the line accepts the first lists", () => {
    const base = copyOf(BASE);
    replaceLine(base, RECORDED, LINE, null);
    for (const path of [list("cli"), list("hooks"), list("mcp")]) remove(base, path);
    expect(check(copyOf(BASE), base).code).toBe(0);
  });
});

describe("a caller takes from the flat roots only what its list holds", () => {
  test("a new command that uses a listed file passes", () => {
    const command = `import { config } from "../core/config.ts";\nexport const n = config;\n`;
    expect(findingsWith({ "src/cli/new.ts": command })).toEqual([]);
  });

  for (const [caller, file, path] of [
    ["cli", "src/cli/new.ts", "../core/fresh.ts"],
    ["mcp", "src/mcp/new.ts", "../core/fresh.ts"],
    ["hooks", "hooks/lib/new.ts", "../../src/core/fresh.ts"],
    ["plugins", "plugins/host/new.ts", "../../src/core/fresh.ts"],
    // A directory under `src/` that did not exist is a caller with an empty list.
    ["panel", "src/panel/new.ts", "../core/fresh.ts"],
  ] as const) {
    test(`an unlisted file is refused for ${caller}`, () => {
      expect(findingsWith({ [file]: takes(path) })).toEqual([refused(caller, file)]);
    });
  }

  test("a type of an unlisted file is refused like a value", () => {
    const type = `import type { Fresh } from "../core/fresh.ts";\nexport type N = Fresh;\n`;
    expect(findingsWith({ "src/cli/new.ts": type })).toEqual([refused("cli", "src/cli/new.ts")]);
  });

  test("a file listed for another caller is refused", () => {
    const hook = `import { served } from "../src/core/brain/served.ts";\nexport const n = served;\n`;
    expect(findingsWith({ "hooks/new.ts": hook })).toEqual([
      `new D7 hooks/new.ts -> ${SERVED}: the list of hooks does not hold this file; no module of the catalogue owns it; have the name added to the door of the module that should`,
    ]);
  });

  test("a test and a script are not judged", () => {
    expect(
      findingsWith({
        "tests/b.test.ts": takes("../src/core/fresh.ts"),
        "scripts/c.ts": takes("../src/core/fresh.ts"),
      }),
    ).toEqual([]);
  });

  test("the update records no new target", () => {
    const root = copyOf(BASE);
    write(root, { "src/cli/new.ts": takes("../core/fresh.ts") });
    expect(update(root, BASE).code).toBe(0);
    expect(boundariesOf(root)).toEqual(boundariesOf(BASE));
  });
});

describe("ways round the rule", () => {
  test("a listed file that starts to forward a name of an unlisted one", () => {
    expect(
      findingsWith({
        [FLAT]: `${CALLERS_TREE[FLAT]}export { fresh } from "./fresh.ts";\n`,
        "src/cli/new.ts": takes("../core/config.ts"),
      }),
    ).toEqual([refused("cli", "src/cli/new.ts", `, reached through ${FLAT}`)]);
  });

  test("a forwarding file that goes changes no list", () => {
    const relayed = {
      "src/core/loose/relay.ts": `export { config } from "../config.ts";\n`,
      "src/cli/main.ts": `import { config } from "../core/loose/relay.ts";\nexport const main = config;\n`,
    };
    const base = recorded(relayed);
    const root = copyOf(base);
    write(root, {
      "src/cli/main.ts": `import { config } from "../core/config.ts";\nexport const main = config;\n`,
    });
    remove(root, "src/core/loose/relay.ts");
    expect(check(root, base).findings).toEqual([]);
  });

  test("a hook that borrows from a command", () => {
    expect(
      findingsWith({
        "src/cli/main.ts": `${CALLERS_TREE["src/cli/main.ts"]}export { config } from "../core/config.ts";\n`,
        "hooks/new.ts": `import { config } from "../src/cli/main.ts";\nexport const n = config;\n`,
      }),
    ).toEqual([
      "new D7 hooks/new.ts -> src/cli/main.ts: an import from another caller that is not recorded; move the shared code below the callers",
    ]);
  });

  test("a hook that takes an unlisted file through a command, with the edge recorded", () => {
    const hook = `import { main } from "../src/cli/main.ts";\nexport const n = main;\n`;
    const base = recorded({ "hooks/new.ts": hook });
    expect(read(base, LOADS)).toBe(`{"file":"hooks/new.ts","target":"src/cli/main.ts"}\n`);
    const served = `export { served } from "../core/brain/served.ts";\n`;
    const root = copyOf(base);
    write(root, {
      [list("cli")]: `${SERVED}\n${FLAT}\n`,
      "src/cli/main.ts": `${CALLERS_TREE["src/cli/main.ts"]}${served}`,
      "hooks/new.ts": `import { served } from "../src/cli/main.ts";\nexport const n = served;\n`,
    });
    expect(check(root).findings).toEqual([
      `new D7 hooks/new.ts -> ${SERVED}: the list of hooks does not hold this file, reached through src/cli/main.ts; no module of the catalogue owns it; have the name added to the door of the module that should`,
    ]);
  });

  test("a command that borrows from a hook", () => {
    expect(
      findingsWith({
        "src/cli/new.ts": `import { start } from "../../hooks/start.ts";\nexport const n = start;\n`,
      }),
    ).toEqual([
      "new D7 src/cli/new.ts -> hooks/start.ts: an import from another caller that is not recorded; move the shared code below the callers",
    ]);
  });

  for (const target of ["scripts/b.ts", "tests/a.test.ts", "plugins/host/plugin.ts"]) {
    test(`an import of ${target} is forbidden and never recorded`, () => {
      const root = copyOf(BASE);
      write(root, { "src/cli/new.ts": `import "../../${target}";\n` });
      const finding = `forbidden D7 src/cli/new.ts -> ${target}: a caller imports no code of this directory; move the shared code behind the door of a module`;
      expect(check(root, BASE).findings).toEqual([finding]);
      replaceLine(root, RECORDED, LINE, null);
      expect(update(root).code).toBe(0);
      expect(check(root).findings).toEqual([finding]);
    });
  }

  test("a data file outside src/ and a plugin's own file are allowed", () => {
    expect(
      findingsWith({
        "package.json": "{}\n",
        "src/cli/new.ts": `import data from "../../package.json";\nexport const n = data;\n`,
        "plugins/host/new.ts": `import { plugin } from "./plugin.ts";\nexport const n = plugin;\n`,
      }),
    ).toEqual([]);
  });

  test("an entry unit named like a caller outside src/ is refused", () => {
    expect(findingsWith({ "src/hooks/new.ts": `export const n = 1;\n` })).toEqual([
      "forbidden D7 src/hooks: the entry unit has the name of the caller hooks; name it otherwise",
    ]);
  });

  test("a require in a hook fails for the target and for the form", () => {
    expect(
      findingsWith({ "hooks/new.ts": `export const n = require("../src/core/fresh.ts");\n` }),
    ).toEqual([
      refused("hooks", "hooks/new.ts"),
      "new D7 hooks/new.ts: 1 loads by require, 0 recorded; use an import",
    ]);
  });

  test("a computed import() in a command fails and names the file", () => {
    expect(
      findingsWith({ "src/cli/new.ts": `export const n = (p: string) => import(p);\n` }),
    ).toEqual([
      "new D7 src/cli/new.ts: 1 import() of a path that is no string literal, 0 recorded; write the path as a string literal",
    ]);
  });
});

describe("recorded loads", () => {
  const LOADER = "hooks/loader.ts";
  const LOADING = `export const n = require("../src/core/config.ts");\n`;
  const LOAD_LINE = `{"file":"${LOADER}","form":"require","count":1}`;
  const base = recorded({ [LOADER]: LOADING });

  test("a recorded count passes and a higher one is refused", () => {
    expect(read(base, LOADS)).toBe(`${LOAD_LINE}\n`);
    expect(check(copyOf(base), base).findings).toEqual([]);
    expect(
      findingsWith({ [LOADER]: `${LOADING}require("../src/core/config.ts");\n` }, base),
    ).toEqual([`new D7 ${LOADER}: 2 loads by require, 1 recorded; use an import`]);
  });

  test("a load that goes is stale until the update removes the line and the file", () => {
    const root = copyOf(base);
    write(root, { [LOADER]: `export const n = 1;\n` });
    expect(check(root, base).findings).toEqual([
      `stale D7 ${LOADS}: the line ${LOAD_LINE} records 1, the tree holds 0; ${UPDATE}`,
    ]);
    expect(update(root, base).code).toBe(0);
    expect(Object.keys(boundariesOf(root))).not.toContain(LOADS);
    expect(check(root, base).findings).toEqual([]);
  });

  test("a line or a count written by hand is grown", () => {
    const twice = copyOf(base);
    write(twice, {
      [LOADER]: `${LOADING}require("../src/core/config.ts");\n`,
      [LOADS]: `${LOAD_LINE.replace("1}", "2}")}\n`,
    });
    expect(check(twice, base).findings).toEqual([
      `grown D7 ${LOADS}: the line ${LOAD_LINE.replace("1}", "2}")} records 2, the base allows 1; ${RESTORE}, and use an import`,
    ]);
    const edge = `{"file":"hooks/new.ts","target":"src/cli/main.ts"}`;
    const borrowed = copyOf(BASE);
    write(borrowed, {
      "hooks/new.ts": `import { main } from "../src/cli/main.ts";\nexport const n = main;\n`,
      [LOADS]: `${edge}\n`,
    });
    expect(check(borrowed, BASE).findings).toEqual([
      `grown D7 ${LOADS}: the line ${edge} records 1, the base allows 0; ${RESTORE}, and use an import`,
    ]);
  });
});

describe("the lists only shrink", () => {
  test("a line written by hand is grown", () => {
    const root = copyOf(BASE);
    write(root, {
      "src/cli/new.ts": takes("../core/fresh.ts"),
      [list("cli")]: `${FLAT}\n${FRESH}\n`,
    });
    expect(check(root).findings).toEqual([]);
    expect(check(root, BASE).findings).toEqual([`grown D7 ${list("cli")} -> ${FRESH}: ${GROWN}`]);
  });

  test("a second first recording does not pass", () => {
    const root = copyOf(BASE);
    write(root, { "src/cli/new.ts": takes("../core/fresh.ts") });
    replaceLine(root, RECORDED, LINE, null);
    for (const path of [list("cli"), list("hooks"), list("mcp")]) remove(root, path);
    expect(update(root).code).toBe(0);
    expect(check(root, BASE).findings).toEqual([`grown D7 ${list("cli")} -> ${FRESH}: ${GROWN}`]);
  });

  test("the line of a base may not leave, and an update with the base restores it alone", () => {
    const root = copyOf(BASE);
    write(root, { "src/cli/new.ts": takes("../core/fresh.ts") });
    replaceLine(root, RECORDED, LINE, null);
    expect(check(root, BASE).findings).toEqual([
      `grown D7 ${RECORDED}: the base holds the line "${LINE}"; ${UPDATE}`,
      `unrecorded D7 ${RECORDED}: no line "${LINE}"; ${UPDATE}`,
    ]);
    expect(update(root, BASE).code).toBe(0);
    expect(boundariesOf(root)).toEqual(boundariesOf(BASE));
  });

  test("the last import goes: the line is stale until the update removes it", () => {
    const root = copyOf(BASE);
    write(root, {
      "src/cli/main.ts": `import { read } from "../core/fs/index.ts";\nexport const main = read;\n`,
    });
    const stale = [`stale D7 ${list("cli")} -> ${FLAT}: cli takes no name of it; ${UPDATE}`];
    expect(check(root, BASE).findings).toEqual(stale);
    expect(update(root, BASE).code).toBe(0);
    expect(Object.keys(boundariesOf(root))).not.toContain(list("cli"));
    expect(check(root, BASE).findings).toEqual([]);
  });

  test("a flat file that moves into a unit is followed there", () => {
    const root = copyOf(BASE);
    remove(root, SERVED);
    write(root, {
      "src/core/loose/served.ts": CALLERS_TREE[SERVED]!,
      "src/mcp/tool.ts": `import { served } from "../core/loose/served.ts";\nexport const tool = served;\n`,
    });
    expect(check(root, BASE).findings.filter((line) => line.includes("D7"))).toEqual([
      `new D7 src/mcp/tool.ts -> src/core/loose/served.ts: the list of mcp does not hold this file; it follows ${SERVED}; ${UPDATE}`,
      `stale D7 ${list("mcp")} -> ${SERVED}: mcp takes no name of it; ${UPDATE}`,
    ]);
    expect(update(root, BASE).code).toBe(0);
    expect(read(root, list("mcp"))).toBe("src/core/loose/served.ts\n");
    expect(check(root, BASE).findings).toEqual([]);
  });

  test("a listed file that becomes a shim of a declared module leaves the list", () => {
    const root = copyOf(BASE);
    write(root, {
      [SERVED]: shim("../fs/served.ts"),
      "src/core/fs/served.ts": CALLERS_TREE[SERVED]!,
    });
    expect(update(root, BASE).code).toBe(0);
    expect(Object.keys(boundariesOf(root))).not.toContain(list("mcp"));
    expect(check(root, BASE).findings).toEqual([]);
  });
});

describe("the form of the files", () => {
  const good = `${SERVED}\n${FLAT}\n`;
  const base = recorded({
    "src/cli/main.ts": `import { config } from "../core/config.ts";\nimport { served } from "../core/brain/served.ts";\nexport const main = [config, served];\n`,
  });

  for (const [name, text, detail, readable] of [
    ["lines out of order", `${FLAT}\n${SERVED}\n`, "holds its lines out of order", true],
    ["a repeated line", `${SERVED}\n${FLAT}\n${FLAT}\n`, "holds a line twice", true],
    ["no final line feed", good.slice(0, -1), "has no final line feed", true],
    ["a blank line", `${good}\n`, "line 3 is blank", false],
    [
      "a path outside src/core",
      `${good}src/mcp/tool.ts\n`,
      "line 3 is no source file under src/core",
      false,
    ],
    ["a bare carriage return", `${SERVED}\r${FLAT}\n`, "holds a bare carriage return", false],
  ] as const) {
    test(`${name} is malformed, and the update ${readable ? "repairs" : "refuses"} it`, () => {
      const root = copyOf(base);
      write(root, { [list("cli")]: text });
      const finding = `malformed - ${list("cli")}: ${detail}; ${readable ? UPDATE : RESTORE}`;
      expect(check(root, base).findings).toContain(finding);
      const result = update(root, base);
      expect(result.code).toBe(readable ? 0 : 1);
      if (readable) expect(read(root, list("cli"))).toBe(good);
      else expect(result.findings).toEqual([finding]);
    });
  }

  test("an empty list is malformed", () => {
    expect(findingsWith({ [list("plugins")]: "" })).toEqual([
      `malformed - ${list("plugins")}: holds no line; ${UPDATE}`,
    ]);
  });

  test("a line feed written as two characters reads the same", () => {
    expect(findingsWith({ [list("cli")]: `${FLAT}\r\n` })).toEqual([]);
  });

  for (const line of [
    `{"file":"hooks/a.ts","form":"eval","count":1}`,
    `{"file":"hooks/a.ts","form":"require","count":0}`,
    `{"form":"require","file":"hooks/a.ts","count":1}`,
    `{"file":"hooks/a.ts", "target":"src/cli/main.ts"}`,
    `{"file":"hooks/a.ts"}`,
    "[]",
  ]) {
    test(`the line ${line} of loads.jsonl is malformed`, () => {
      expect(findingsWith({ [LOADS]: `${line}\n` })).toEqual([
        `malformed - ${LOADS}: line 1 is no entry; ${RESTORE}`,
      ]);
    });
  }

  test("a list of a directory that is no caller is named", () => {
    for (const name of ["core", "scripts", "gone"]) {
      expect(findingsWith({ [list(name)]: `${FLAT}\n` })).toEqual([
        `grown D7 ${list(name)} -> ${FLAT}: ${GROWN}`,
        `malformed - ${list(name)}: ${name} is no caller of the tree; ${UPDATE}`,
      ]);
    }
  });

  test("a file of another form is unknown, and the update refuses it", () => {
    for (const path of ["boundaries/callers/notes.md", "boundaries/callers/cli/a.txt"]) {
      const root = copyOf(BASE);
      write(root, { [path]: "x\n" });
      expect(check(root, BASE).findings).toEqual([
        `malformed - ${path}: is no file of boundaries/; remove it`,
      ]);
      expect(update(root, BASE).code).toBe(1);
    }
  });

  test.skipIf(process.platform === "win32")("a linked list is refused", () => {
    const root = copyOf(BASE);
    symlinkSync("cli.txt", join(root, "boundaries", "callers", "plugins.txt"));
    expect(check(root, BASE).findings).toEqual([
      `malformed - ${list("plugins")}: is no regular file or directory; remove it`,
    ]);
  });
});

describe("the index and a git base", () => {
  test("--staged reads the lists and the callers of the index", () => {
    const root = copyOf(BASE);
    const git = (...args: string[]): void => {
      const result = spawnSync(
        "git",
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.invalid",
          "-c",
          "core.hooksPath=",
          ...args,
        ],
        { cwd: root },
      );
      expect(result.status).toBe(0);
    };
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    const staged = ["--check", "--base", "HEAD", "--staged"];
    expect(run(root, staged).code).toBe(0);
    write(root, { "hooks/new.ts": takes("../src/core/fresh.ts") });
    expect(run(root, staged).code).toBe(0);
    git("add", "hooks/new.ts");
    expect(run(root, staged).findings).toEqual([refused("hooks", "hooks/new.ts")]);
    write(root, { [list("hooks")]: `${FLAT}\n${FRESH}\n` });
    git("add", "boundaries");
    expect(run(root, staged).findings).toEqual([`grown D7 ${list("hooks")} -> ${FRESH}: ${GROWN}`]);
  });
});
