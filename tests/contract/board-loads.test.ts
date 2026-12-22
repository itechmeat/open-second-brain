/**
 * The load shape of the board door: its static closure is the door, the
 * opener and the constants; the opener has no static value import; every
 * import of the opener is a literal relative import of a module file
 * inside a group method, and each group method imports exactly the files
 * pinned for it, so calling `openBoard()` resolves no file and a group
 * loads only its own files.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { join, resolve } from "node:path";

import { openBoard } from "../../src/core/board/index.ts";
import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { BOARD_GROUP_MEMBERS } from "../helpers/board-groups.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
/** The files of each group, by its name. */
const GROUP_FILES: Readonly<Record<string, ReadonlyArray<string>>> = Object.fromEntries(
  Object.entries(BOARD_GROUP_MEMBERS).map(([group, files]) => [group, Object.keys(files)]),
);
const DOOR = "src/core/board/index.ts";
const OPEN = join(REPO, "src", "core", "board", "open.ts");

describe("the load shape of the board door", () => {
  test("the static closure of the door is the door, the opener and the constants", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const door = measured.measurement.loads.get(DOOR);
    if (door === undefined) throw new Error("the door is no load point");
    expect(door.files.toSorted()).toEqual([
      "src/core/board/constants.ts",
      DOOR,
      "src/core/board/open.ts",
    ]);
  });

  test("the opener has no static value import", () => {
    expect(openerFacts(OPEN).staticValueImports).toEqual([]);
  });

  test("each group method imports exactly its files, literally, so opening the handle resolves no file", () => {
    const { importsByMethod, methods } = openerFacts(OPEN);
    expect(importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(methods.toSorted()).toEqual([...Object.keys(GROUP_FILES), "groups"].toSorted());
    expect(importsByMethod.has("groups")).toBe(false);
    for (const [method, specifiers] of importsByMethod) {
      expect([method, [...specifiers].toSorted()]).toEqual([
        method,
        [...(GROUP_FILES[method] ?? [])].toSorted(),
      ]);
      for (const specifier of specifiers) {
        expect([specifier, specifier.startsWith("./") && !specifier.includes("..")]).toEqual([
          specifier,
          true,
        ]);
        expect(specifier).not.toBe("./index.ts");
        expect(specifier).not.toBe("./open.ts");
      }
    }
    expect([...importsByMethod.keys()].toSorted()).toEqual(Object.keys(GROUP_FILES).toSorted());
  });

  test("opening the handle returns one loader per group and the joint loader", () => {
    const handle = openBoard() as unknown as Record<string, unknown>;
    expect(Object.keys(handle).toSorted()).toEqual(
      [...Object.keys(GROUP_FILES), "groups"].toSorted(),
    );
    for (const loader of Object.values(handle)) expect(typeof loader).toBe("function");
  });
});
