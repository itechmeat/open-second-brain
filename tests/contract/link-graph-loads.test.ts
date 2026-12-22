/**
 * The load shape of the link graph door: its static closure is the door and
 * the opener; the opener has no static value import; every import of the
 * opener is a literal relative import of a module file inside a group
 * method, and each group method imports exactly the files pinned for it,
 * so calling `openLinkGraph()` resolves no file and a group loads only its
 * own files.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { join, resolve } from "node:path";

import { openLinkGraph } from "../../src/core/brain/link-graph/index.ts";
import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { LINK_GRAPH_GROUP_FILES as GROUP_FILES } from "../helpers/link-graph-groups.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const DOOR = "src/core/brain/link-graph/index.ts";
const OPEN = join(REPO, "src", "core", "brain", "link-graph", "open.ts");

describe("the load shape of the link graph door", () => {
  test("the static closure of the door is the door and the opener", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const door = measured.measurement.loads.get(DOOR);
    if (door === undefined) throw new Error("the door is no load point");
    expect(door.files.toSorted()).toEqual([DOOR, "src/core/brain/link-graph/open.ts"]);
  });

  test("no entry, hook or other load point holds the door in its static closure", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const holders = [...measured.measurement.loads]
      .filter(([, load]) => [...load.files].includes(DOOR))
      .map(([point]) => point);
    expect(holders).toEqual([DOOR]);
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
    const handle = openLinkGraph() as unknown as Record<string, unknown>;
    expect(Object.keys(handle).toSorted()).toEqual(
      [...Object.keys(GROUP_FILES), "groups"].toSorted(),
    );
    for (const loader of Object.values(handle)) expect(typeof loader).toBe("function");
  });
});
