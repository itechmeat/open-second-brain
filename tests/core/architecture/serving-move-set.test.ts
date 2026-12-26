/**
 * The files the next change moves below the entry units (OpenSpec change
 * `decouple-store-and-diagnostics`, Decision 1, "In-place preparation"):
 * the nine files of `src/core/serving/shared/` with the HTTP and stdio transports,
 * the drain register and the token source. Their transports receive the
 * server operations from their caller, so the set carries no dependency on
 * an entry file outside itself, type imports and re-exports included;
 * imports within the set are allowed. The profiles are not in the set:
 * their windows come from the MCP tool registrations, so they stay with
 * them.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import type ts from "typescript-api";

import { buildGraph } from "../../../scripts/boundaries/graph.ts";
import { loadReach } from "../../helpers/load-reach.ts";

const ROOT = resolve(import.meta.dir, "..", "..", "..");
const SHARED_DIR = "src/core/serving/shared";
const SOURCE_SUFFIX = ".ts";
const SHARED_FILES = 9;
/** Added to the directory after the move, beside the nine files of the move set. */
const LATER_SHARED_FILES: ReadonlyArray<string> = [
  "address.ts",
  "load-shared.ts",
  "turns.ts",
  "win32.ts",
];
/** The files the next change moves besides `src/core/serving/shared/`. */
const MOVED_BESIDE_SHARED: ReadonlyArray<string> = [
  "src/core/serving/http.ts",
  "src/core/serving/stdio.ts",
  "src/core/serving/drain.ts",
  "src/core/serving/token-source.ts",
];
const ENTRY_RE = /^src\/(cli|mcp|openclaw)\//;
const DOOR = "src/core/serving/index.ts";
/** What the door must never load (design, Decision 1, "In-place preparation"). */
const HEAVY_EXTERNALS: ReadonlyArray<string> = ["node:http", "node:net", "bun:ffi"];
/** The edges a module may evaluate at run time, lazy operations included. */
const RUNTIME_KINDS: ReadonlySet<string> = new Set(["value", "dynamic"]);

function moveSet(): ReadonlySet<string> {
  const shared = readdirSync(join(ROOT, SHARED_DIR))
    .filter((name) => name.endsWith(SOURCE_SUFFIX) && !LATER_SHARED_FILES.includes(name))
    .map((name) => `${SHARED_DIR}/${name}`);
  return new Set([...shared, ...MOVED_BESIDE_SHARED]);
}

describe("the projected move set", () => {
  const set = moveSet();
  const graph = buildGraph(ROOT);

  test("holds the nine shared files and the four named beside them", () => {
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

describe("the serving door", () => {
  const sources = new Map<string, ts.SourceFile>();
  const graph = buildGraph(ROOT, { visit: (path, source) => sources.set(path, source) });

  /**
   * Every file and external module the door reaches through edges of the
   * given kinds, followed transitively.
   */
  function reachThrough(kinds: ReadonlySet<string>): Set<string> {
    const seen = new Set<string>();
    const queue = [DOOR];
    while (queue.length > 0) {
      const next = queue.pop()!;
      for (const edge of graph.edges) {
        if (edge.from !== next || seen.has(edge.to)) continue;
        if (!edge.kinds.some((kind) => kinds.has(kind))) continue;
        seen.add(edge.to);
        if (!edge.external) queue.push(edge.to);
      }
    }
    return seen;
  }

  /*
   * Loading the door evaluates its static imports and the dynamic imports
   * that run when a reached file loads. The heavy parts of the unit sit
   * behind the literal dynamic imports of its lazy operations, which run
   * only when an operation is called, so the weight is held over that
   * load reach.
   */
  test("loads lightweight facts only: no entry file, no listener, no FFI", () => {
    const reach = loadReach(graph, DOOR, (path) => sources.get(path) ?? null);
    expect(reach.size).toBeGreaterThan(0);
    expect([...reach].filter((to) => ENTRY_RE.test(to))).toEqual([]);
    expect(HEAVY_EXTERNALS.filter((name) => reach.has(name))).toEqual([]);
  });

  test("reaches no entry file even through its lazy operations", () => {
    const reach = reachThrough(RUNTIME_KINDS);
    expect(reach.size).toBeGreaterThan(0);
    expect([...reach].filter((to) => ENTRY_RE.test(to))).toEqual([]);
  });
});
