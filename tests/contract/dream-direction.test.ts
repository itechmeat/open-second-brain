/**
 * The direction of the dream module: every import of the unit that passes
 * a door, points at a relocation shim, or takes a host file or a module
 * that comes later in the catalogue. The list is exact both ways, so a new
 * edge fails and a removed one leaves the list in the same change. It only
 * shrinks: each port the unit took instead of a file removed rows, and none is left.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { resolve } from "node:path";

import { moduleListing } from "../../scripts/boundaries/measure-module.ts";
import { measureTree } from "../../scripts/boundaries/measure-save.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");

/** The recorded edges by kind, each the path the unit imports. */
const EDGES: Readonly<Record<string, ReadonlyArray<string>>> = {};

describe("the direction of the dream module", () => {
  test("the edges to inner files, shims, host files and later modules are exactly the recorded ones", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    const result = moduleListing(measured.measurement.inputs, "core/dream");
    if (!("listing" in result)) throw new Error("core/dream has no listing");
    const found: Record<string, string[]> = {};
    for (const { marker, path } of result.listing.markers) (found[marker] ??= []).push(path);
    expect(found).toEqual(
      Object.fromEntries(Object.entries(EDGES).map(([marker, paths]) => [marker, [...paths]])),
    );
  });
});
