/**
 * Every file that lies directly in `src/core` or `src/core/brain` has an
 * owner: the first row of `docs/module-catalogue.json` with a group that
 * matches it.
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..", "..", "..");

interface Row {
  readonly name: string;
  readonly groups: ReadonlyArray<string>;
}

const ROWS = (
  JSON.parse(readFileSync(join(ROOT, "docs", "module-catalogue.json"), "utf8")) as {
    readonly modules: ReadonlyArray<Row>;
  }
).modules;

/** The TypeScript files that lie directly in the flat root `dir`, relative to `src/`. */
function filesOf(dir: string): string[] {
  return readdirSync(join(ROOT, "src", ...dir.split("/")), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => `${dir}/${entry.name}`);
}

const FILES = [...filesOf("core"), ...filesOf("core/brain")].toSorted();

/** The files no group of `rows` matches. */
function withoutOwner(files: ReadonlyArray<string>, rows: ReadonlyArray<Row>): string[] {
  const patterns = rows.flatMap((row) => row.groups.map((group) => new Bun.Glob(group)));
  return files.filter((file) => !patterns.some((pattern) => pattern.match(file)));
}

describe("the owners of the flat-root files", () => {
  test("every file has an owner", () => {
    expect(FILES.length).toBeGreaterThan(0);
    expect(withoutOwner(FILES, ROWS)).toEqual([]);
  });

  test("a file no group matches is named", () => {
    expect(withoutOwner([...FILES, "core/brain/no-owner.ts"], ROWS)).toContain(
      "core/brain/no-owner.ts",
    );
  });

  test("the shared answer rules have a row of their own directly after policy", () => {
    const names = ROWS.map((row) => row.name);
    expect(names.indexOf("core/answers")).toBe(names.indexOf("core/brain/policy") + 1);
  });
});
