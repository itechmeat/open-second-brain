/**
 * The one identity of a source. A document of the vault keeps it however its
 * path is written; an address, and a path the product does not take for a
 * place in the vault, keep the identity they were given.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  classifySourceTrust,
  normalizeSourceIdentity,
  sourceIdentity,
} from "../../../../src/core/sources/intake/source-trust.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-source-identity-"));
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

describe("sourceIdentity", () => {
  test.each([
    ["Articles/a.md", "Articles/a.md"],
    ["./Articles/a.md", "Articles/a.md"],
    ["Articles/./a.md", "Articles/a.md"],
    ["Articles/../Articles/a.md", "Articles/a.md"],
    ["[[Articles/a.md]]", "Articles/a.md"],
    ["[[./Articles/a.md#Part|Title]]", "Articles/a.md"],
    ["a.md", "a.md"],
    ["./a.md", "a.md"],
    ["Articles/../a.md", "a.md"],
  ])("%s names the document %s", (spelling, identity) => {
    expect(sourceIdentity(vault, spelling)).toBe(identity);
  });

  test("an identity is its own identity", () => {
    for (const spelling of ["./Articles/a.md", "https://example.org/a", "[[a.md]]"]) {
      const identity = sourceIdentity(vault, spelling);
      expect(sourceIdentity(vault, identity)).toBe(identity);
    }
  });

  test.each([
    "https://example.org/a",
    "https://example.org/a/",
    "https://example.org/a#part",
    "https://example.org/b/../a",
    "//Articles/a.md",
    "Articles//a.md",
    "../outside.md",
    "Articles/..",
    "Articles/../notes.txt",
    "example.org",
  ])("%s keeps the identity it was given", (source) => {
    expect(sourceIdentity(vault, source)).toBe(normalizeSourceIdentity(source));
  });

  test("the identity of a file that is there gets the verdict of its spelling", () => {
    mkdirSync(join(vault, "Articles"));
    for (const file of ["Articles/a.md", "a.md", "notes.txt"])
      writeFileSync(join(vault, file), "x");
    for (const spelling of ["./Articles/a.md", "Articles/../a.md", "Articles/../notes.txt"]) {
      expect(classifySourceTrust(vault, sourceIdentity(vault, spelling))).toBe(
        classifySourceTrust(vault, spelling),
      );
    }
  });
});
