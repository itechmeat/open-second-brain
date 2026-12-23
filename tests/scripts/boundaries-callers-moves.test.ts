import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { callerGate } from "../helpers/boundaries-callers-fixture.ts";
import { check, gateFixtures, read, remove, update, write } from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const fixtures = gateFixtures(tempDirs());
const { copyOf } = fixtures;
const { recorded } = callerGate(fixtures);

const LOADS = "boundaries/callers/loads.jsonl";
const OLD = "hooks/loader.ts";
const NEW = "hooks/lib/loader.ts";
const OTHER = "hooks/lib/other.ts";
const UPDATE = "run bun run boundaries:update -- --base origin/main";

const once = `export const a = require("node:fs");\n`;
const twice = `${once}export const b = require("node:os");\n`;
const line = (file: string, count: number, form = "require"): string =>
  `{"file":"${file}","form":"${form}","count":${count}}\n`;

const BASE = recorded({ [OLD]: twice });

/** The base with `OLD` gone and `files` written. */
const movedTo = (files: Record<string, string>, base = BASE): string => {
  const root = copyOf(base);
  remove(root, OLD);
  write(root, files);
  return root;
};
const stale = (file: string, count: number, now = 0): string =>
  `stale D7 ${LOADS}: the line ${line(file, count).trim()} records ${count}, the tree holds ${now}; ${UPDATE}`;
const bound = (file: string, count: number, held = 0): string =>
  `new D7 ${file}: ${count} loads by require, ${held} recorded; the count of ${OLD} is bound to the recorded path and moves only with the whole file; keep the load there, or use an import`;

/** The update with the base records nothing for the new files, and the gate still refuses them. */
const expectNoGain = (root: string, base: string, refused: ReadonlyArray<string>): void => {
  const before = read(base, LOADS);
  expect(update(root, base).code).toBe(0);
  const after = existsSync(join(root, LOADS)) ? read(root, LOADS) : "";
  for (const kept of after.split("\n").filter((text) => text !== "")) {
    expect(before).toContain(kept);
  }
  expect(check(root, base).findings).toEqual(refused);
};

describe("a count of loads follows a file that moved whole", () => {
  test("the gate names the update, the update moves the line, and the gate passes", () => {
    const root = movedTo({ [NEW]: twice });
    expect(check(root, BASE).findings).toEqual([
      `new D7 ${NEW}: 2 loads by require, 0 recorded; the count of ${OLD} moves here; ${UPDATE}`,
      stale(OLD, 2),
    ]);
    expect(update(root, BASE).code).toBe(0);
    expect(read(root, LOADS)).toBe(line(NEW, 2));
    expect(check(root, BASE).findings).toEqual([]);
    expect(check(root).findings).toEqual([]);
    expect(update(root, BASE).stdout).toContain("updated 0 files");
  });

  test("a computed import() of a command moves as well", () => {
    const text = `export const n = import(process.argv[2]!);\n`;
    const base = recorded({ "src/cli/boot.ts": text });
    const root = copyOf(base);
    remove(root, "src/cli/boot.ts");
    write(root, { "src/cli/start/boot.ts": text });
    expect(update(root, base).code).toBe(0);
    expect(read(root, LOADS)).toBe(line("src/cli/start/boot.ts", 1, "import()"));
    expect(check(root, base).findings).toEqual([]);
  });

  test("a new file with another count beside it does not stop the move and gets nothing", () => {
    const root = movedTo({ [NEW]: twice, [OTHER]: once });
    expect(update(root, BASE).code).toBe(0);
    expect(read(root, LOADS)).toBe(line(NEW, 2));
    expect(check(root, BASE).findings).toEqual([bound(OTHER, 1)]);
  });

  test("two files that become one keep the count of one", () => {
    const base = recorded({ [OLD]: once, [OTHER]: once });
    const root = movedTo({ [NEW]: once }, base);
    remove(root, OTHER);
    expect(update(root, base).code).toBe(0);
    expect(read(root, LOADS)).toBe(line(NEW, 1));
    expect(check(root, base).findings).toEqual([]);
  });
});

describe("the update cannot be used to gain a load", () => {
  test("a split is refused", () => {
    const root = movedTo({ [NEW]: once, [OTHER]: once });
    expect(check(root, BASE).findings).toEqual(
      [bound(NEW, 1), bound(OTHER, 1), stale(OLD, 2)].toSorted(),
    );
    expectNoGain(root, BASE, [bound(NEW, 1), bound(OTHER, 1)].toSorted());
  });

  test("a load that leaves a file that stays is refused", () => {
    const root = copyOf(BASE);
    write(root, { [OLD]: once, [NEW]: once });
    expect(check(root, BASE).findings).toEqual([bound(NEW, 1), stale(OLD, 2, 1)]);
    expect(update(root, BASE).code).toBe(0);
    expect(read(root, LOADS)).toBe(line(OLD, 1));
    expect(check(root, BASE).findings).toEqual([bound(NEW, 1)]);
  });

  test("a copy beside the old file is refused", () => {
    const root = copyOf(BASE);
    write(root, { [NEW]: twice });
    expectNoGain(root, BASE, [`new D7 ${NEW}: 2 loads by require, 0 recorded; use an import`]);
  });

  test("two new files that both hold the count are refused", () => {
    const root = movedTo({ [NEW]: twice, [OTHER]: twice });
    expectNoGain(root, BASE, [bound(NEW, 2), bound(OTHER, 2)].toSorted());
  });

  test("a higher count at the new path is refused", () => {
    const root = movedTo({ [NEW]: `${twice}export const c = require("node:tty");\n` });
    expectNoGain(root, BASE, [bound(NEW, 3)]);
  });

  test("a file the base holds already is no moved file", () => {
    const base = recorded({ [OLD]: twice, [OTHER]: "export const other = 1;\n" });
    expectNoGain(movedTo({ [OTHER]: twice }, base), base, [bound(OTHER, 2)]);
  });

  test("a file of another caller is refused", () => {
    const file = "plugins/host/loader.ts";
    expectNoGain(movedTo({ [file]: twice }), BASE, [
      `new D7 ${file}: 2 loads by require, 0 recorded; use an import`,
    ]);
  });

  test("another form is refused", () => {
    const text = `export const n = [module.require("node:fs"), module.require("node:os")];\n`;
    expectNoGain(movedTo({ [NEW]: text }), BASE, [
      `new D7 ${NEW}: 2 loads by module.require, 0 recorded; use an import`,
    ]);
  });

  test("without a base no line moves", () => {
    const root = movedTo({ [NEW]: twice });
    expect(update(root).code).toBe(0);
    expect(existsSync(join(root, LOADS))).toBe(false);
  });

  test("a line written by hand for one half of a split is grown", () => {
    const root = movedTo({ [NEW]: once, [OTHER]: once, [LOADS]: line(NEW, 1) });
    expect(check(root, BASE).findings).toContain(
      `grown D7 ${LOADS}: the line ${line(NEW, 1).trim()} records 1, the base allows 0; restore the file of the base, and use an import`,
    );
  });

  test("an edge to another caller follows no moved file", () => {
    const text = `import { main } from "../src/cli/main.ts";\nexport const n = main;\n`;
    const base = recorded({ [OLD]: text });
    const root = movedTo({ "hooks/loader2.ts": text }, base);
    expectNoGain(root, base, [
      `new D7 hooks/loader2.ts -> src/cli/main.ts: an import from another caller that is not recorded; move the shared code below the callers`,
    ]);
  });
});
