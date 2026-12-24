/**
 * Rule D7 over the files of the undeclared units: their recording, what
 * a list refuses, and what succeeds a listed file.
 */

import { describe, expect, test } from "bun:test";

import { CALLERS_TREE, callerGate, FLAT, FRESH } from "../helpers/boundaries-callers-fixture.ts";
import { replaceLine } from "../helpers/boundaries-gate-fixture.ts";
import {
  boundariesOf,
  check,
  gateFixtures,
  read,
  remove,
  update,
  write,
} from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const fixtures = gateFixtures(tempDirs());
const { copyOf } = fixtures;
const { recorded } = callerGate(fixtures);

const RECORDED = "boundaries/recorded.txt";
const LINE = "callers units";
const LOOSE = "src/core/loose/a.ts";
const OTHER = "src/core/loose/other.ts";
const list = (caller: string): string => `boundaries/callers/${caller}.txt`;
const UPDATE = "run bun run boundaries:update -- --base origin/main";
const NO_OWNER =
  "no module of the catalogue owns it; have the name added to the door of the module that should";

/** A command that takes `names` from `target`, a path under `src/core`. */
const takes = (target: string, names: string): string =>
  `import { ${names} } from "../${target.slice("src/".length)}";\nexport const taken = [${names}];\n`;

const COMMAND = "src/cli/loose.ts";
const BASE = recorded({
  [COMMAND]: takes(LOOSE, "loose"),
  [OTHER]: `export const other = 1;\n`,
});

/** A copy of `base` with `gone` removed and `files` written. */
const changed = (
  files: Record<string, string>,
  gone: ReadonlyArray<string> = [],
  base = BASE,
): string => {
  const root = copyOf(base);
  for (const path of gone) remove(root, path);
  write(root, files);
  return root;
};

describe("the recording of the units", () => {
  /** The recorded tree as it was before the units were recorded. */
  const before = (): string => {
    const root = copyOf(BASE);
    replaceLine(root, RECORDED, LINE, null);
    write(root, { [list("cli")]: `${FLAT}\n` });
    return root;
  };

  test("the first update adds the files of units and the line", () => {
    const base = before();
    const root = copyOf(base);
    expect(check(root, base).findings).toEqual([
      `unrecorded D7 ${RECORDED}: no line "${LINE}"; ${UPDATE}`,
    ]);
    expect(update(root, base).code).toBe(0);
    expect(boundariesOf(root)).toEqual(boundariesOf(BASE));
    expect(read(root, list("cli"))).toBe(`${FLAT}\n${LOOSE}\n`);
    expect(check(root, base).findings).toEqual([]);
    expect(update(root, base).stdout).toBe("boundaries: updated 0 files\n");
  });

  test("a flat file does not slip into it", () => {
    const base = before();
    const root = copyOf(base);
    write(root, { "src/cli/new.ts": takes(FRESH, "fresh") });
    expect(update(root, base).code).toBe(0);
    expect(read(root, list("cli"))).toBe(`${FLAT}\n${LOOSE}\n`);
    const remedy = "use the door of core/paths, its owner, or have the name added there";
    expect(check(root, base).findings).toEqual([
      `new D7 src/cli/new.ts -> ${FRESH}: the list of cli does not hold this file; ${remedy}`,
    ]);
    write(root, { [list("cli")]: `${FLAT}\n${FRESH}\n${LOOSE}\n` });
    expect(check(root, base).findings).toEqual([
      `grown D7 ${list("cli")} -> ${FRESH}: the base lacks this line; remove it; ${remedy}`,
    ]);
  });

  test("the line never leaves, and an update with the base restores it alone", () => {
    const root = changed({ "src/cli/new.ts": takes(OTHER, "other") });
    replaceLine(root, RECORDED, LINE, null);
    expect(check(root, BASE).findings).toEqual([
      `grown D7 ${RECORDED}: the base holds the line "${LINE}"; ${UPDATE}`,
      `unrecorded D7 ${RECORDED}: no line "${LINE}"; ${UPDATE}`,
    ]);
    expect(update(root, BASE).code).toBe(0);
    expect(boundariesOf(root)).toEqual(boundariesOf(BASE));
  });
});

describe("a caller takes from the units only what its list holds", () => {
  for (const [caller, file, up] of [
    ["cli", "src/cli/new.ts", "../"],
    ["mcp", "src/mcp/new.ts", "../"],
    ["hooks", "hooks/new.ts", "../src/"],
    ["panel", "src/panel/new.ts", "../"],
  ] as const) {
    test(`an unlisted file is refused for ${caller}, and the update does not add it`, () => {
      const text = `import { other } from "${up}core/loose/other.ts";\nexport const n = other;\n`;
      const root = changed({ [file]: text });
      const refused = [
        `new D7 ${file} -> ${OTHER}: the list of ${caller} does not hold this file; ${NO_OWNER}`,
      ];
      expect(check(root, BASE).findings).toEqual(refused);
      expect(check(root).findings).toEqual(refused);
      expect(update(root, BASE).code).toBe(0);
      expect(boundariesOf(root)).toEqual(boundariesOf(BASE));
    });
  }

  test("a new command that uses a listed file passes", () => {
    const root = changed({ "src/cli/new.ts": takes(LOOSE, "loose") });
    expect(check(root, BASE).findings).toEqual([]);
  });

  test("a line written by hand is grown", () => {
    const root = changed({
      "src/cli/new.ts": takes(OTHER, "other"),
      [list("cli")]: `${FLAT}\n${LOOSE}\n${OTHER}\n`,
    });
    expect(check(root, BASE).findings).toEqual([
      `grown D7 ${list("cli")} -> ${OTHER}: the base lacks this line; remove it; ${NO_OWNER}`,
    ]);
  });
});

describe("a listed file is succeeded by names", () => {
  const OLD = "src/core/brain/diff-old.ts";
  const PARTS = "src/core/sources/diff-parts.ts";
  const DIFF = `export const diff = 1;\nexport const patch = 2;\n`;
  const USER = "src/cli/diff.ts";
  const base = recorded({ [OLD]: DIFF, [USER]: takes(OLD, "diff, patch") });

  /** The change passes after the update, and the list of `cli` holds exactly `held`. */
  const follows = (root: string, held: ReadonlyArray<string>, from = base): void => {
    expect(update(root, from).code).toBe(0);
    const lines = [...held, FLAT].toSorted().map((path) => `${path}\n`);
    expect(read(root, list("cli"))).toBe(lines.join(""));
    expect(check(root, from).findings).toEqual([]);
    expect(update(root, from).stdout).toBe("boundaries: updated 0 files\n");
  };
  /** The update adds no line for `target`, and the gate refuses it, also with a line by hand. */
  const refused = (root: string, target: string, why: string, from = base): void => {
    expect(update(root, from).code).toBe(0);
    expect(read(root, list("cli"))).not.toContain(`${target}\n`);
    const found = check(root, from).findings.filter((line) => line.includes(" D7 "));
    expect(found).toHaveLength(1);
    expect(found[0]).toStartWith(`new D7 ${USER} -> ${target}: the list of cli does not hold`);
    expect(found[0]).toContain(why);
    const held = read(root, list("cli")).split("\n").slice(0, -1);
    write(root, { [list("cli")]: `${[...held, target].toSorted().join("\n")}\n` });
    const grown = check(root, from).findings.filter((line) => line.startsWith("grown"));
    expect(grown).toHaveLength(1);
    expect(grown[0]).toStartWith(`grown D7 ${list("cli")} -> ${target}: the base lacks this line`);
    expect(grown[0]).toContain(why);
  };

  test("a move under another file name is accepted, and the gate names the update first", () => {
    const root = changed({ [PARTS]: DIFF, [USER]: takes(PARTS, "diff, patch") }, [OLD], base);
    expect(check(root, base).findings).toContain(
      `new D7 ${USER} -> ${PARTS}: the list of cli does not hold this file; it follows ${OLD}; ${UPDATE}`,
    );
    follows(root, [PARTS]);
  });

  test("a move that leaves a forwarding file is accepted", () => {
    const forward = `export { diff, patch } from "../sources/diff-parts.ts";\n`;
    follows(changed({ [PARTS]: DIFF, [OLD]: forward }, [], base), [PARTS]);
  });

  test("a file is cut into a file of another unit", () => {
    const root = changed(
      {
        [OLD]: `export const diff = 1;\n`,
        [PARTS]: `export const patch = 2;\n`,
        [USER]: `${takes(OLD, "diff")}${takes(PARTS, "patch").replace("taken", "more")}`,
      },
      [],
      base,
    );
    follows(root, [OLD, PARTS]);
  });

  test("two listed files are joined in a new one", () => {
    const second = "src/core/loose/second.ts";
    const from = recorded({
      [OLD]: DIFF,
      [second]: `export const second = 1;\n`,
      [USER]: `${takes(OLD, "diff")}${takes(second, "second").replace("taken", "more")}`,
    });
    const root = changed(
      { [PARTS]: `${DIFF}export const second = 1;\n`, [USER]: takes(PARTS, "diff, second") },
      [OLD, second],
      from,
    );
    follows(root, [PARTS], from);
  });

  test("a deleted file does not pay for an unrelated new one", () => {
    const unrelated = "src/core/sources/unrelated-new.ts";
    const root = changed(
      { [unrelated]: `export const unrelated = 1;\n`, [USER]: takes(unrelated, "unrelated") },
      [OLD],
      base,
    );
    refused(root, unrelated, "the name unrelated has no origin in the base");
  });

  test("a new name beside the old ones is refused and named", () => {
    const root = changed(
      { [PARTS]: `${DIFF}export const added = 3;\n`, [USER]: takes(PARTS, "diff, added") },
      [OLD],
      base,
    );
    refused(root, PARTS, "the name added has no origin in the base");
  });

  test("a name that is renamed in the same change is refused", () => {
    const root = changed(
      { [PARTS]: `export const changes = 1;\n`, [USER]: takes(PARTS, "changes") },
      [OLD],
      base,
    );
    refused(root, PARTS, "the name changes has no origin in the base");
  });

  test("a copy beside the old file is refused", () => {
    const root = changed({ [PARTS]: DIFF, [USER]: takes(PARTS, "diff") }, [], base);
    refused(root, PARTS, "the name diff has no origin in the base");
  });

  test("a name that moves into a file the base held is refused", () => {
    const root = changed({ [LOOSE]: DIFF, [USER]: takes(LOOSE, "diff") }, [OLD], base);
    refused(root, LOOSE, NO_OWNER);
  });

  test("a file on the list of another caller is no origin", () => {
    const served = "src/core/brain/served.ts";
    const root = changed(
      {
        [PARTS]: CALLERS_TREE[served]!,
        [USER]: takes(PARTS, "served"),
        "src/mcp/tool.ts": `export const tool = 1;\n`,
      },
      [served],
      base,
    );
    refused(root, PARTS, "the name served has no origin in the base");
  });

  test("a listed file that only forwarded the name is no origin of it", () => {
    const from = recorded({
      [OTHER]: `export const other = 1;\n`,
      [OLD]: `${DIFF}export { other } from "../loose/other.ts";\n`,
      [USER]: takes(OLD, "diff"),
    });
    const root = changed(
      { [PARTS]: `export const other = 1;\n`, [USER]: takes(PARTS, "other") },
      [OLD],
      from,
    );
    refused(root, PARTS, "the name other has no origin in the base", from);
  });

  test("a file that forwards a name of a door is followed like one that declares it", () => {
    const relay = "src/core/loose/relay.ts";
    const text = `export { read } from "../fs/index.ts";\n`;
    const from = recorded({ [relay]: text, [USER]: takes(relay, "read") });
    const root = changed({ [PARTS]: text, [USER]: takes(PARTS, "read") }, [relay], from);
    follows(root, [PARTS], from);
  });

  describe("an import of the whole new file", () => {
    const path = "../core/sources/diff-parts.ts";
    for (const [form, text] of [
      ["a namespace", `import * as parts from "${path}";\nexport const n = parts;\n`],
      ["an import() that is not taken apart", `export const n = import("${path}");\n`],
    ] as const) {
      test(`${form} is accepted with old names alone`, () => {
        follows(changed({ [PARTS]: DIFF, [USER]: text }, [OLD], base), [PARTS]);
      });

      test(`${form} is refused with one new name in the file`, () => {
        const parts = `${DIFF}export const added = 3;\n`;
        const root = changed({ [PARTS]: parts, [USER]: text }, [OLD], base);
        refused(root, PARTS, "the name added has no origin in the base");
      });
    }

    test("a require in a hook is accepted with old names alone", () => {
      const hook = "hooks/loader.ts";
      const load = (target: string): string => `export const n = require("../${target}");\n`;
      const from = recorded({ [OLD]: DIFF, [hook]: load(OLD) });
      const root = changed({ [PARTS]: DIFF, [hook]: load(PARTS) }, [OLD], from);
      expect(update(root, from).code).toBe(0);
      expect(check(root, from).findings).toEqual([]);
      write(root, { [PARTS]: `${DIFF}export const added = 3;\n` });
      const [finding, ...others] = check(root, from).findings;
      expect(others).toEqual([]);
      expect(finding).toContain("the name added has no origin in the base");
    });

    test("a file that declares no name shows no origin", () => {
      const root = changed(
        { [PARTS]: `globalThis.name = "x";\n`, [USER]: `import "${path}";\n` },
        [OLD],
        base,
      );
      refused(root, PARTS, "it declares no name, so nothing shows its origin");
    });
  });
});
