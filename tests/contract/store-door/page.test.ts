/**
 * The contract page of the store engine says what the declaration and the
 * door say: every exported name stands in one group of operations, and the
 * page names exactly the exceptions the declaration still holds.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "..", "..", "..");
const read = (...parts: string[]): string => readFileSync(join(REPO, ...parts), "utf8");
const PAGE = read("docs", "modules", "core", "store-engine.md").replaceAll("\r\n", "\n");

/** The text of one `## ` section of the page. */
function section(heading: string): string {
  const start = PAGE.indexOf(`\n## ${heading}\n`);
  if (start === -1) return "";
  const next = PAGE.indexOf("\n## ", start + 1);
  return PAGE.slice(start, next === -1 ? undefined : next);
}

/** Every name the door exports, values and types, from its export statements. */
function doorNames(): string[] {
  const text = read("src", "core", "store-engine", "index.ts");
  return [...text.matchAll(/export (?:type )?\{([^}]*)\}/g)]
    .flatMap((match) => match[1]!.split(","))
    .map((name) => name.trim())
    .filter((name) => name !== "")
    .toSorted();
}

describe("the contract page of the store engine", () => {
  test("lists every name of the door in exactly one group", () => {
    const listed = section("Names of the door")
      .split("\n")
      .filter((line) => line.startsWith("| ") && !line.startsWith("| ---"))
      .slice(1)
      .flatMap((line) => [...line.matchAll(/`([^`]+)`/g)].map((match) => match[1]!));
    expect(listed.toSorted()).toEqual(doorNames());
  });

  test("names the level and exactly the exceptions of the declaration", () => {
    const declaration = JSON.parse(read("src", "core", "store-engine", "module.json")) as {
      readonly exceptions: ReadonlyArray<{ readonly imports: string }>;
    };
    const level = section("Level");
    expect(level).toContain("**declared**");
    const named = [...level.matchAll(/^\d+\. `([^`]+)`/gm)].map((match) => match[1]!);
    expect(named.toSorted()).toEqual(declaration.exceptions.map((e) => e.imports).toSorted());
  });
});
