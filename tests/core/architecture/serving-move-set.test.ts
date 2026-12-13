/**
 * The files the next change moves below the entry units (OpenSpec change
 * `decouple-store-and-diagnostics`, Decision 1, "In-place preparation"):
 * the nine files of `src/mcp/shared/` with the HTTP and stdio transports,
 * the profiles, the drain register and the token source. Their transports
 * receive the server operations from their caller, so the set carries no
 * dependency on an entry file outside itself, type imports and re-exports
 * included; imports within the set are allowed.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { buildGraph } from "../../../scripts/boundaries/graph.ts";

const ROOT = resolve(import.meta.dir, "..", "..", "..");
const SHARED_DIR = "src/mcp/shared";
const SOURCE_SUFFIX = ".ts";
const SHARED_FILES = 9;
/** The files the next change moves besides `src/mcp/shared/`. */
const MOVED_BESIDE_SHARED: ReadonlyArray<string> = [
  "src/mcp/http.ts",
  "src/mcp/stdio.ts",
  "src/mcp/profiles.ts",
  "src/mcp/drain.ts",
  "src/mcp/token-source.ts",
];
const ENTRY_RE = /^src\/(cli|mcp|openclaw)\//;

function moveSet(): ReadonlySet<string> {
  const shared = readdirSync(join(ROOT, SHARED_DIR))
    .filter((name) => name.endsWith(SOURCE_SUFFIX))
    .map((name) => `${SHARED_DIR}/${name}`);
  return new Set([...shared, ...MOVED_BESIDE_SHARED]);
}

describe("the projected move set", () => {
  const set = moveSet();
  const graph = buildGraph(ROOT);

  test("holds the nine shared files and the five named beside them", () => {
    expect(set.size).toBe(SHARED_FILES + MOVED_BESIDE_SHARED.length);
  });

  test("imports no entry file outside the set, in any form", () => {
    const leaving = graph.edges
      .filter((edge) => set.has(edge.from) && !edge.external)
      .filter((edge) => ENTRY_RE.test(edge.to) && !set.has(edge.to))
      .map(({ from, to, kinds }) => ({ from, to, kinds }));
    expect(leaving).toEqual([]);
  });
});
