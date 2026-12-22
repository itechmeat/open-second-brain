/**
 * The load shape of the search door: its static closure is the door, the
 * opener and the two files of the load-time values; the opener has no static value import; every import of the
 * opener is a literal relative import of a module file, or of the storage
 * file that says where the index lies, inside a group method, and each group method imports exactly the files pinned for it,
 * so calling `openSearch()` resolves no file and a group loads only its
 * own files.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { join, resolve } from "node:path";

import { openSearch } from "../../src/core/search/index.ts";
import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { SEARCH_GROUP_FILES, SEARCH_READ_GROUPS } from "../helpers/search-groups.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";

/** Every group with its files, the read group for the checks of a brain included. */
const GROUP_FILES: Readonly<Record<string, ReadonlyArray<string>>> = {
  ...SEARCH_GROUP_FILES,
  ...Object.fromEntries(
    Object.entries(SEARCH_READ_GROUPS).map(([group, byFile]) => [group, Object.keys(byFile)]),
  ),
};

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = "src/core/search/index.ts";
const OPEN = join(REPO, "src", "core", "search", "open.ts");

/** The one file of a group outside the module: where the index lies is a fact of storage. */
const STORAGE_FACTS = "../store/index-location.ts";

describe("the load shape of the search door", () => {
  test("the static closure of the door is the door, the opener and the load-time values", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const door = measured.measurement.loads.get(DOOR);
    if (door === undefined) throw new Error("the door is no load point");
    expect(door.files.toSorted()).toEqual([
      DOOR,
      "src/core/search/open.ts",
      "src/core/search/search-error.ts",
      "src/core/search/vocabulary.ts",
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
        const inside = specifier.startsWith("./") && !specifier.includes("..");
        const storage = method === "storeRecords" && specifier === STORAGE_FACTS;
        expect([specifier, inside || storage]).toEqual([specifier, true]);
        expect(specifier).not.toBe("./index.ts");
        expect(specifier).not.toBe("./open.ts");
      }
    }
    expect([...importsByMethod.keys()].toSorted()).toEqual(Object.keys(GROUP_FILES).toSorted());
  });

  test("opening the handle returns one loader per group and the joint loader", () => {
    const handle = openSearch() as unknown as Record<string, unknown>;
    expect(Object.keys(handle).toSorted()).toEqual(
      [...Object.keys(GROUP_FILES), "groups"].toSorted(),
    );
    for (const loader of Object.values(handle)) expect(typeof loader).toBe("function");
  });
});
