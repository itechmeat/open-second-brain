/**
 * What a declaration records for a caller, what a revert may bring back,
 * and what the gate reads of the base to decide it (rule D7).
 */

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";

import { baseFromDirectory, type BaseSnapshot } from "../../scripts/boundaries/base.ts";
import { checkFindings, gateInputs, renderFinding } from "../../scripts/boundaries/gate.ts";
import { CALLERS_TREE, callerGate } from "../helpers/boundaries-callers-fixture.ts";
import {
  check,
  gateFixtures,
  read,
  remove,
  run,
  update,
  write,
} from "../helpers/boundaries-gate.ts";
import { catalogue, declaration, FS_ROW, shim } from "../helpers/boundaries-modules-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const fixtures = gateFixtures(tempDirs());
const { copyOf } = fixtures;
const { recorded } = callerGate(fixtures);

const LIST = "boundaries/callers/cli.txt";
const DOOR = "src/core/notes/index.ts";
const STORE = "src/core/notes/store.ts";
const PARTS = "src/core/notes/parts.ts";
const LOOSE = "src/core/loose/a.ts";
const OWN = "src/cli/notes.ts";
const PEER = "src/cli/peer.ts";
const TEXT = `export const save = 1;\nexport const load = 2;\n`;
const UPDATE = "run bun run boundaries:update -- --base origin/main";
const CATALOGUE = {
  "docs/module-catalogue.json": catalogue(
    FS_ROW,
    { name: "core/paths", layer: "domain", groups: ["core/config.ts", "core/fresh.ts"] },
    { name: "core/notes", layer: "domain" },
  ),
};
const SESSIONS_MODULE = {
  "docs/module-catalogue.json": catalogue(FS_ROW, { name: "core/sessions", layer: "domain" }),
  "src/core/sessions/module.json": declaration("domain"),
  "src/core/sessions/index.ts": `export { open } from "./open.ts";\n`,
  "src/core/sessions/open.ts": `export const open = 1;\n`,
};

const takes = (target: string, names: string): string =>
  `import { ${names} } from "../${target.slice("src/".length)}";\nexport const taken = [${names}];\n`;

/** A recorded tree with the undeclared unit `core/notes` and `files`. */
const undeclared = (files: Record<string, string>): string =>
  recorded({
    ...CATALOGUE,
    [DOOR]: `export { save } from "./store.ts";\n`,
    [STORE]: TEXT,
    ...files,
  });

const BASE = undeclared({
  [OWN]: takes(STORE, "save, load"),
  [PEER]: `export const peer = 1;\n`,
});

/** A copy of `base` that declares `core/notes`, with `gone` removed and `files` written. */
const declaring = (
  files: Record<string, string> = {},
  gone: ReadonlyArray<string> = [],
  base = BASE,
): string => {
  const root = copyOf(base);
  for (const path of gone) remove(root, path);
  write(root, { "src/core/notes/module.json": declaration("domain"), ...files });
  return root;
};
const refusal = (file: string, target: string, why: string): string =>
  `new D1 ${file} -> ${target}: the declaration of core/notes records for a caller only what it took before; ${why}; import ${DOOR} instead`;

describe("a declaration records only what a caller took before", () => {
  const passes = (root: string, base = BASE): void => {
    expect(update(root, base).code).toBe(0);
    expect(check(root, base).findings).toEqual([]);
  };
  const refused = (root: string, findings: ReadonlyArray<string>, base = BASE): void => {
    expect(update(root, base).code).toBe(0);
    expect(check(root, base).findings).toEqual(findings);
  };

  test("the old imports become entries, and the line of the file ends", () => {
    const root = declaring();
    passes(root);
    expect(read(BASE, LIST)).toContain(`${STORE}\n`);
    expect(read(root, LIST)).not.toContain(STORE);
    expect(read(root, "boundaries/baseline/cli.jsonl")).toContain(
      `{"rule":"D1","file":"${OWN}","target":"${STORE}"}`,
    );
  });

  test("an old import passes when the caller file changed elsewhere", () => {
    passes(declaring({ [OWN]: `${takes(STORE, "save, load")}export const more = 1;\n` }));
  });

  test("a command that starts to import an inner file no list held is refused", () => {
    const fresh = "src/core/notes/fresh.ts";
    const files = { [fresh]: `export const fresh = 1;\n`, [PEER]: takes(fresh, "fresh") };
    refused(declaring(files), [refusal(PEER, fresh, "the name fresh has no origin in the base")]);
  });

  test("a command that starts to import a file its list held through another command is refused", () => {
    refused(declaring({ [PEER]: takes(STORE, "save") }), [
      refusal(PEER, STORE, "the name save has no origin in the base"),
    ]);
  });

  test("a new command file is refused", () => {
    const file = "src/cli/new.ts";
    refused(declaring({ [file]: takes(STORE, "save") }), [
      refusal(file, STORE, "the caller file is new in this change; move it in a change of its own"),
    ]);
  });

  test("a second name of the same file is refused", () => {
    const base = undeclared({ [OWN]: takes(STORE, "save") });
    const root = declaring({ [OWN]: takes(STORE, "save, load") }, [], base);
    refused(root, [refusal(OWN, STORE, "the name load has no origin in the base")], base);
  });

  test("a name another listed file still declares is no origin", () => {
    const base = undeclared({
      [LOOSE]: `export const save = 1;\n`,
      [OWN]: takes(LOOSE, "save"),
    });
    const root = declaring({ [OWN]: takes(STORE, "save") }, [], base);
    refused(root, [refusal(OWN, STORE, "the name save has no origin in the base")], base);
  });

  test("a caller that follows a cut is accepted", () => {
    passes(
      declaring({
        [STORE]: `export const save = 1;\n`,
        [PARTS]: `export const load = 2;\n`,
        [OWN]: `${takes(STORE, "save")}${takes(PARTS, "load").replace("taken", "more")}`,
      }),
    );
  });

  test("a caller that follows a moved file is accepted", () => {
    const base = undeclared({ [OWN]: takes(LOOSE, "loose") });
    const files = { [PARTS]: CALLERS_TREE[LOOSE]!, [OWN]: takes(PARTS, "loose") };
    passes(declaring(files, [LOOSE], base), base);
  });

  test("a caller that follows a moved file with a star over a declared module is accepted", () => {
    const relay = "src/core/loose/relay.ts";
    const moved = "src/core/loose/moved-relay.ts";
    const base = recorded({
      [relay]: `export * from "../fs/index.ts";\n`,
      [OWN]: `import * as relay from "../core/loose/relay.ts";\nexport const taken = relay;\n`,
    });
    const root = copyOf(base);
    remove(root, relay);
    write(root, {
      [moved]: `export * from "../fs/index.ts";\n`,
      [OWN]: `import * as relay from "../core/loose/moved-relay.ts";\nexport const taken = relay;\n`,
    });
    expect(update(root, base).code).toBe(0);
    expect(read(root, LIST)).toContain(`${moved}\n`);
    expect(check(root, base).findings).toEqual([]);
  });

  test("a moved file that stars over another declared module is refused", () => {
    const relay = "src/core/loose/relay.ts";
    const moved = "src/core/loose/moved-relay.ts";
    const base = recorded({
      ...SESSIONS_MODULE,
      [relay]: `export * from "../fs/index.ts";\n`,
      [OWN]: `import * as relay from "../core/loose/relay.ts";\nexport const taken = relay;\n`,
    });
    const root = copyOf(base);
    remove(root, relay);
    write(root, {
      [moved]: `export * from "../sessions/index.ts";\n`,
      [OWN]: `import * as relay from "../core/loose/moved-relay.ts";\nexport const taken = relay;\n`,
    });
    expect(update(root, base).code).toBe(0);
    expect(read(root, LIST)).not.toContain(`${moved}\n`);
    const findings = check(root, base).findings.filter((line) =>
      line.startsWith(`new D7 ${OWN} -> ${moved}:`),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("the name of the whole file has no origin in the base");
  });

  test("a merged file with one star that has no origin is refused", () => {
    const left = "src/core/loose/left.ts";
    const merged = "src/core/loose/merged.ts";
    const base = recorded({
      ...SESSIONS_MODULE,
      [left]: `export * from "../fs/index.ts";\n`,
      [OWN]: `import * as left from "../core/loose/left.ts";\nexport const taken = left;\n`,
    });
    const root = copyOf(base);
    remove(root, left);
    write(root, {
      [merged]: `export * from "../fs/index.ts";\nexport * from "../sessions/index.ts";\n`,
      [OWN]: `import * as merged from "../core/loose/merged.ts";\nexport const taken = merged;\n`,
    });
    expect(update(root, base).code).toBe(0);
    expect(read(root, LIST)).not.toContain(`${merged}\n`);
    const findings = check(root, base).findings.filter((line) =>
      line.startsWith(`new D7 ${OWN} -> ${merged}:`),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("the name of the whole file has no origin in the base");
  });

  test("a caller that follows two whole files merged into one is accepted", () => {
    const left = "src/core/loose/left.ts";
    const right = "src/core/loose/right.ts";
    const merged = "src/core/loose/merged.ts";
    const base = recorded({
      ...SESSIONS_MODULE,
      [left]: `export * from "../fs/index.ts";\n`,
      [right]: `export * from "../sessions/index.ts";\n`,
      [OWN]: `import * as left from "../core/loose/left.ts";\nimport * as right from "../core/loose/right.ts";\nexport const taken = [left, right];\n`,
    });
    const root = copyOf(base);
    remove(root, left);
    remove(root, right);
    write(root, {
      [merged]: `export * from "../fs/index.ts";\nexport * from "../sessions/index.ts";\n`,
      [OWN]: `import * as merged from "../core/loose/merged.ts";\nexport const taken = merged;\n`,
    });
    expect(update(root, base).code).toBe(0);
    expect(read(root, LIST)).toContain(`${merged}\n`);
    expect(check(root, base).findings).toEqual([]);
  });

  test("a moved file whose star crosses a module the base did not declare is refused", () => {
    const relay = "src/core/loose/relay.ts";
    const moved = "src/core/loose/moved-relay.ts";
    const base = undeclared({
      [relay]: `export * from "../notes/store.ts";\n`,
      [OWN]: `import * as relay from "../core/loose/relay.ts";\nexport const taken = relay;\n`,
    });
    const root = declaring(
      {
        [moved]: `export * from "../notes/store.ts";\n`,
        [OWN]: `import * as relay from "../core/loose/moved-relay.ts";\nexport const taken = relay;\n`,
      },
      [relay],
      base,
    );
    expect(update(root, base).code).toBe(0);
    const findings = check(root, base).findings;
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("the name of the whole file has no origin in the base");
  });

  test("a caller that turns from a shim to the inner file is accepted", () => {
    const old = "src/core/loose/old.ts";
    const base = undeclared({
      [old]: shim("../notes/store.ts"),
      [OWN]: takes(old, "save, load"),
    });
    expect(read(base, "boundaries/recorded.txt")).toContain(`shim ${old}\n`);
    passes(declaring({ [OWN]: takes(STORE, "save, load") }, [], base), base);
  });

  test("an entry of an inner file that moves on into a new module is accepted", () => {
    const inner = "src/core/fs/read.ts";
    const base = undeclared({ [OWN]: takes(inner, "read") });
    const files = {
      "src/core/fs/index.ts": `export { other } from "./other.ts";\n`,
      "src/core/fs/other.ts": `export const other = 1;\n`,
      "src/cli/main.ts": `export const main = 1;\n`,
      [PARTS]: CALLERS_TREE[inner]!,
      [OWN]: takes(PARTS, "read"),
    };
    passes(declaring(files, [inner], base), base);
  });

  test("an import of the whole inner file needs every name of it", () => {
    const whole = `import * as store from "../core/notes/store.ts";\nexport const taken = store;\n`;
    passes(declaring({ [OWN]: whole }));
    refused(declaring({ [OWN]: whole, [STORE]: `${TEXT}export const added = 3;\n` }), [
      refusal(OWN, STORE, "the name added has no origin in the base"),
    ]);
  });
});

test("a declaration takes no import of a file without a name for that of another", () => {
  const effect = "src/core/loose/effect.ts";
  const boot = "src/core/notes/boot.ts";
  const base = undeclared({ [effect]: `void 1;\n`, [OWN]: `import "../core/loose/effect.ts";\n` });
  const root = declaring(
    {
      [boot]: `void 2;\n`,
      [OWN]: `import "../core/loose/effect.ts";\nimport "../core/notes/boot.ts";\n`,
    },
    [],
    base,
  );
  expect(update(root, base).code).toBe(0);
  const { findings } = check(root, base);
  expect(findings).toHaveLength(1);
  expect(findings[0]).toStartWith(`new D1 ${OWN} -> ${boot}: `);
  expect(findings[0]).toContain("it declares no name, so nothing shows its origin");
});

test("a file without a name moves once an earlier change gave it one", () => {
  const [old, moved] = ["src/core/loose/effect.ts", "src/core/loose/moved.ts"];
  const base = undeclared({
    [old]: `export const effect = 1;\n`,
    [OWN]: `import "../core/loose/effect.ts";\n`,
  });
  const root = copyOf(base);
  remove(root, old);
  write(root, {
    [moved]: `export const effect = 1;\n`,
    [OWN]: `import "../core/loose/moved.ts";\n`,
  });
  expect(update(root, base).code).toBe(0);
  expect(check(root, base).findings).toEqual([]);
});

describe("a revert", () => {
  const declared = declaring();
  update(declared, BASE);

  test("of a declaration returns the targets to the lists", () => {
    const root = copyOf(declared);
    remove(root, "src/core/notes/module.json");
    expect(check(root, declared).findings).toContain(
      `new D7 ${OWN} -> ${STORE}: the list of cli does not hold this file; the base recorded an import of it past a door; ${UPDATE}`,
    );
    expect(update(root, declared).code).toBe(0);
    expect(read(root, LIST)).toBe(read(BASE, LIST));
    expect(check(root, declared).findings).toEqual([]);
  });

  /** The declared tree whose callers `files` go through the door, and that tree without the declaration. */
  const throughDoor = (files: Record<string, string>): { from: string; back: string } => {
    const from = declaring(files);
    expect(update(from, BASE).code).toBe(0);
    expect(check(from, BASE).findings).toEqual([]);
    expect(read(from, LIST)).not.toContain(STORE);
    const back = copyOf(from);
    remove(back, "src/core/notes/module.json");
    return { from, back };
  };
  const whole = `import * as notes from "../core/notes/index.ts";\nexport const taken = [notes];\n`;

  test.each([
    ["by name", takes(DOOR, "save"), takes(DOOR, "save")],
    ["as a whole", whole, whole],
    ["and turns back to the inner file", takes(DOOR, "save"), takes(STORE, "save")],
  ])("of a declaration returns what a caller took from the door %s", (_, before, after) => {
    const { from, back } = throughDoor({ [OWN]: before });
    write(back, { [OWN]: after });
    expect(update(back, from).code).toBe(0);
    expect(read(back, LIST)).toContain(`${STORE}\n`);
    expect(check(back, from).findings).toEqual([]);
  });

  test("of a declaration that also moved a file in returns the line of the old path", () => {
    const [old, inner] = ["src/core/loose/joined.ts", "src/core/notes/joined.ts"];
    const text = `export const joined = 1;\n`;
    const base = undeclared({ [old]: text, [OWN]: takes(old, "joined") });
    const from = declaring({ [inner]: text, [OWN]: takes(inner, "joined") }, [old], base);
    expect(update(from, base).code).toBe(0);
    expect(check(from, base).findings).toEqual([]);
    const back = copyOf(base);
    write(back, { [LIST]: read(from, LIST) });
    expect(update(back, from).code).toBe(0);
    expect(read(back, LIST)).toBe(read(base, LIST));
    expect(check(back, from).findings).toEqual([]);
  });

  test("of a declaration returns a file of another unit its files forward", () => {
    const other = "src/core/loose/other.ts";
    const forwarding = {
      [other]: `export const other = 1;\n`,
      [DOOR]: `export { save } from "./store.ts";\nexport { other } from "./parts.ts";\n`,
      [PARTS]: `export { other } from "../loose/other.ts";\n`,
    };
    const base = undeclared({ ...forwarding, [OWN]: takes(DOOR, "other") });
    const from = copyOf(base);
    // The door hides where the name comes from, so the line of the other unit ends.
    write(from, {
      "src/core/notes/module.json": declaration("domain"),
      [PARTS]: `import { other as value } from "../loose/other.ts";\nexport const other = value;\n`,
    });
    expect(update(from, base).code).toBe(0);
    expect(read(from, LIST)).not.toContain(other);
    const back = copyOf(from);
    remove(back, "src/core/notes/module.json");
    write(back, { [PARTS]: forwarding[PARTS]! });
    write(from, { [PARTS]: forwarding[PARTS]! });
    expect(update(back, from).code).toBe(0);
    expect(read(back, LIST)).toContain(`${other}\n`);
    expect(check(back, from).findings.filter((line) => line.includes(" D7 "))).toEqual([]);
  });

  test("of a declaration lets no caller take more than it did", () => {
    const fresh = "src/core/notes/fresh.ts";
    const { from, back } = throughDoor({
      [OWN]: takes(DOOR, "save"),
      [fresh]: `export const fresh = 1;\n`,
    });
    write(back, { [OWN]: takes(STORE, "save, load"), [PEER]: takes(fresh, "fresh") });
    expect(update(back, from).code).toBe(0);
    const refusedLine = (file: string, target: string, name: string): string =>
      `new D7 ${file} -> ${target}: the list of cli does not hold this file; the name ${name} has no origin in the base; ` +
      "use the door of core/notes, its owner, or have the name added there";
    expect(check(back, from).findings).toEqual([
      refusedLine(OWN, STORE, "load"),
      refusedLine(PEER, fresh, "fresh"),
    ]);
  });

  describe("lets a name follow no other file than a new one", () => {
    const HELD = "src/core/loose/held.ts";
    const EFFECT = "src/core/loose/effect.ts";
    const BOOT = "src/core/loose/boot.ts";
    const base = undeclared({
      [LOOSE]: `export const loose = 1;\n`,
      [HELD]: `export const held = 1;\n`,
      [EFFECT]: `void 1;\n`,
      [BOOT]: `void 2;\n`,
      [OWN]: `${takes(DOOR, "save")}import { loose } from "../core/loose/a.ts";\nimport "../core/loose/effect.ts";\nvoid loose;\n`,
    });
    const from = declaring({}, [], base);
    update(from, base);
    const intoHeld = {
      [LOOSE]: `export const rest = 1;\n`,
      [HELD]: `export const held = 1;\nexport const loose = 1;\n`,
      [OWN]: takes(HELD, "loose"),
    };
    /** The change without the declaration of `core/notes`, or with the module at another path. */
    const without = (moved: boolean, files: Record<string, string>): string => {
      const root = copyOf(from);
      remove(root, "src/core/notes/module.json");
      if (moved) {
        for (const path of [DOOR, STORE]) {
          write(root, { [path.replace("/notes/", "/memo/")]: read(root, path) });
          remove(root, path);
        }
        write(root, {
          "src/core/memo/module.json": declaration("domain"),
          "docs/module-catalogue.json": catalogue(
            FS_ROW,
            { name: "core/paths", layer: "domain", groups: ["core/config.ts", "core/fresh.ts"] },
            { name: "core/memo", layer: "domain" },
          ),
        });
      }
      write(root, files);
      expect(update(root, from).code).toBe(0);
      return root;
    };

    test.each([
      ["a declaration is taken back", false],
      ["a module gets another path", true],
    ])("when %s", (_, moved) => {
      const root = without(moved, intoHeld);
      expect(read(root, LIST)).not.toContain(HELD);
      const { findings } = check(root, from);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toStartWith(`new D7 ${OWN} -> ${HELD}: `);
    });

    test("and none out of a module that only gets another path", () => {
      const out = "src/core/loose/out.ts";
      const root = without(true, {
        "src/core/memo/index.ts": `export { load } from "./store.ts";\n`,
        "src/core/memo/store.ts": `export const load = 2;\n`,
        [out]: `export const save = 1;\n`,
        [OWN]: takes(out, "save"),
      });
      const { findings } = check(root, from);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toStartWith(`new D7 ${OWN} -> ${out}: `);
    });

    test("and no file without a name stand for another", () => {
      const root = without(false, { [OWN]: `import "../core/loose/boot.ts";\n` });
      expect(read(root, LIST)).not.toContain(BOOT);
      const { findings } = check(root, from);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toContain(
        `${OWN} -> ${BOOT}: the list of cli does not hold this file; it declares no name`,
      );
    });
  });

  test("of a declaration rests on no text that does not parse", () => {
    const { from, back } = throughDoor({ [OWN]: takes(DOOR, "save") });
    write(from, { [OWN]: `${read(from, OWN)}export const = ;\n` });
    expect(update(back, from).code).toBe(0);
    const { findings } = check(back, from);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(`the base text of ${OWN} cannot be read or parsed`);
  });

  test("of a move and of a cut follows the names back", () => {
    const moved = "src/core/loose/moved.ts";
    const from = copyOf(BASE);
    remove(from, STORE);
    write(from, {
      [DOOR]: `export { save } from "../loose/moved.ts";\n`,
      [moved]: `export const save = 1;\n`,
      [PARTS]: `export const load = 2;\n`,
      [OWN]: `${takes(moved, "save")}${takes(PARTS, "load").replace("taken", "more")}`,
    });
    expect(update(from, BASE).code).toBe(0);
    expect(check(from, BASE).findings).toEqual([]);
    const back = copyOf(BASE);
    write(back, { [LIST]: read(from, LIST) });
    expect(update(back, from).code).toBe(0);
    expect(read(back, LIST)).toBe(read(BASE, LIST));
    expect(check(back, from).findings).toEqual([]);
  });

  test("that brings back the last import of a file is refused", () => {
    const from = copyOf(BASE);
    write(from, { [OWN]: `export const taken = 1;\n` });
    expect(update(from, BASE).code).toBe(0);
    const back = copyOf(from);
    write(back, { [OWN]: takes(STORE, "save, load") });
    expect(update(back, from).code).toBe(0);
    expect(check(back, from).findings).toEqual([
      `new D7 ${OWN} -> ${STORE}: the list of cli does not hold this file; use the door of core/notes, its owner, or have the name added there`,
    ]);
  });
});

describe("the texts of the base", () => {
  const MOVED = "src/core/loose/moved.ts";
  /** Move the inner file to `MOVED`, with its importers. */
  const move = (root: string): string => {
    remove(root, STORE);
    write(root, {
      [DOOR]: `export { save } from "../loose/moved.ts";\n`,
      [MOVED]: TEXT,
      [OWN]: takes(MOVED, "save, load"),
    });
    return root;
  };
  /** The snapshot of `dir` and every file whose text is read of it. */
  const watched = (dir: string): { snapshot: BaseSnapshot; texts: string[] } => {
    const snapshot = baseFromDirectory(dir);
    const texts: string[] = [];
    const sources: BaseSnapshot["sources"] = {
      differs: (path, bytes) => snapshot.sources.differs(path, bytes),
      read: (paths) => {
        texts.push(...paths);
        return snapshot.sources.read(paths);
      },
    };
    return { snapshot: { ...snapshot, sources }, texts };
  };

  test("none is read for a change without a new target", () => {
    const root = copyOf(BASE);
    write(root, { [PEER]: takes(STORE, "save"), [STORE]: `${TEXT}export const added = 3;\n` });
    const { snapshot, texts } = watched(BASE);
    expect(checkFindings(gateInputs(root, snapshot)).map(renderFinding)).toEqual([]);
    expect(texts).toEqual([]);
  });

  test("only a listed file that is gone or changed is read, once", () => {
    const { snapshot, texts } = watched(BASE);
    expect(checkFindings(gateInputs(move(copyOf(BASE)), snapshot)).length).toBeGreaterThan(0);
    expect(texts).toEqual([STORE]);
  });

  test("an origin that does not parse is named and accepts nothing", () => {
    const base = copyOf(BASE);
    write(base, { [STORE]: `${TEXT}export const = ;\n` });
    const root = move(copyOf(base));
    expect(update(root, base).code).toBe(0);
    expect(read(root, LIST)).not.toContain(MOVED);
    const findings = check(root, base).findings;
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(
      `the names load, save have no origin in the base; the base text of ${STORE} cannot be read or parsed`,
    );
  });

  test("a base source that cannot be read is left out and named", () => {
    const base = copyOf(BASE);
    const snapshot = baseFromDirectory(base);
    remove(base, STORE);
    expect(snapshot.sources.read([STORE]).has(STORE)).toBe(false);
    expect(snapshot.sources.differs(STORE, new TextEncoder().encode(TEXT))).toBe(true);
    const root = move(copyOf(BASE));
    write(root, { [LIST]: read(root, LIST).replace(`${STORE}\n`, "") });
    const findings = checkFindings(gateInputs(root, snapshot)).map(renderFinding);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(
      `the names load, save have no origin in the base; the base text of ${STORE} cannot be read or parsed`,
    );
  });

  test("a declaration accepts nothing that rests on a text that does not parse", () => {
    for (const broken of [STORE, OWN]) {
      const base = copyOf(BASE);
      write(base, { [broken]: `${read(base, broken)}export const = ;\n` });
      const root = declaring(
        { [OWN]: `${takes(STORE, "save")}export const more = 1;\n` },
        [],
        base,
      );
      write(root, { [STORE]: TEXT });
      expect(update(root, base).code).toBe(0);
      expect(check(root, base).findings).toEqual([
        refusal(
          OWN,
          STORE,
          `the name save has no origin in the base; the base text of ${broken} cannot be read or parsed`,
        ),
      ]);
    }
  });

  test("a git base gives the same answer as a directory", () => {
    const root = copyOf(BASE);
    const git = (...args: string[]): void => {
      const settings = [
        "user.name=t",
        "user.email=t@example.invalid",
        "core.hooksPath=",
        "commit.gpgsign=false",
      ];
      const all = [...settings.flatMap((setting) => ["-c", setting]), ...args];
      expect(spawnSync("git", all, { cwd: root }).status).toBe(0);
    };
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    move(root);
    expect(run(root, ["--update", "--base", "HEAD"]).code).toBe(0);
    expect(read(root, LIST)).toContain(`${MOVED}\n`);
    expect(run(root, ["--check", "--base", "HEAD"]).findings).toEqual([]);
    git("add", "-A");
    expect(run(root, ["--check", "--base", "HEAD", "--staged"]).findings).toEqual([]);
  });
});
