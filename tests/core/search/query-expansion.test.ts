/**
 * Deterministic query expansion producer (link-recall-intelligence,
 * Task 5 / t_2fa95db1): a bare query becomes a structured lex/vec/hyde
 * document for the EXISTING structured-query consumer - no model, no
 * paid call. Lex keeps every query token for the implicit-AND FTS lane
 * (no stopword list - language-agnostic), vec adds an entity-context
 * line when registry entities match, hyde is one template passage.
 * Opt-in via `search(config, {expand: true})`.
 */

import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expandQuery } from "../../../src/core/search/query-expansion.ts";
import { indexVault } from "../../../src/core/search/indexer.ts";
import { search } from "../../../src/core/search/search.ts";
import { upsertEntity } from "../../../src/core/claims/entities/registry.ts";
import { makeConfig } from "../../helpers/search-fixtures.ts";
import type { ResolvedSearchConfig } from "../../../src/core/search/types.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { searchReads } from "../../helpers/search-ports.ts";

const NOW = new Date("2026-06-05T10:00:00Z");

let vault: string;
let config: ResolvedSearchConfig;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-expand-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
  config = makeConfig({ vault, dbPath: join(vault, "index.sqlite") });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

describe("expandQuery", () => {
  test("produces deterministic lex/vec/hyde lanes from a bare query", () => {
    const first = expandQuery(vault, "the canary rollout plan", searchReads);
    const second = expandQuery(vault, "the canary rollout plan", searchReads);
    expect(first).toEqual(second);
    // No stopword list: every token is kept (deduped, capped), in any
    // language. Common words are deprioritised by ranking, not dropped here.
    expect(first.lex.include).toEqual(["the", "canary", "rollout", "plan"]);
    expect(first.lex.exclude).toEqual([]);
    expect(first.vec[0]).toBe("the canary rollout plan");
    expect(first.hyde).toHaveLength(1);
    expect(first.hyde[0]).toContain("canary");
    expect(first.intent).toBeNull();
  });

  test("keeps every token - there is no stopword list to strip", () => {
    const doc = expandQuery(vault, "the and of", searchReads);
    expect(doc.lex.include).toEqual(["the", "and", "of"]);
  });

  test("adds one entity-context vec line when a registry entity matches", () => {
    upsertEntity(vault, {
      name: "Canary Deploy",
      category: "concept",
      agent: "tester",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
    });
    upsertEntity(vault, {
      name: "Unrelated Thing",
      category: "concept",
      agent: "tester",
      now: NOW,
      platformDirsEnv: processDirsEnv(),
    });
    const doc = expandQuery(vault, "canary rollout", searchReads);
    expect(doc.vec).toHaveLength(2);
    expect(doc.vec[1]).toContain("Canary Deploy");
    expect(doc.vec[1]).not.toContain("Unrelated Thing");
    expect(doc.hyde[0]).toContain("Canary Deploy");
  });

  test("caps lex terms and entity context deterministically", () => {
    const long = Array.from({ length: 20 }, (_, i) => `term${i}`).join(" ");
    const doc = expandQuery(vault, long, searchReads, { maxLexTerms: 5 });
    expect(doc.lex.include).toHaveLength(5);
    expect(doc.lex.include[0]).toBe("term0");
  });

  test("a vault without an entity registry expands without entity context", () => {
    const doc = expandQuery(vault, "canary rollout", searchReads);
    expect(doc.vec).toEqual(["canary rollout"]);
  });
});

describe("search --expand", () => {
  test("--expand annotates the lex lane and preserves real hits", async () => {
    // Language-agnostic: expansion no longer strips a hardcoded English
    // stopword list (that recovery only ever worked for English). A query
    // whose own terms match is still found, with the lex lane annotated.
    writeFileSync(
      join(vault, "canary.md"),
      "# Canary rollout\n\nShip one instance first, observe, expand gradually.\n",
    );
    writeFileSync(join(vault, "other.md"), "# Other\n\nNothing relevant here at all.\n");
    await indexVault(config);

    const expanded = await search(config, {
      query: "canary rollout",
      expand: true,
      backgroundBuild: hostReindexStartInput(),
    });
    expect(expanded.results.some((r) => r.path === "canary.md")).toBe(true);
    expect(
      expanded.results
        .find((r) => r.path === "canary.md")!
        .reasons.some((reason) => reason.startsWith("lane:lex")),
    ).toBe(true);
  });

  test("an explicit structuredQuery wins over expand", async () => {
    writeFileSync(join(vault, "canary.md"), "# Canary\n\nCanary body.\n");
    writeFileSync(join(vault, "zebra.md"), "# Zebra\n\nZebra body.\n");
    await indexVault(config);
    const outcome = await search(config, {
      query: "canary",
      expand: true,
      structuredQuery: {
        intent: null,
        lex: { include: ["zebra"], exclude: [] },
        vec: [],
        hyde: [],
      },
      backgroundBuild: hostReindexStartInput(),
    });
    expect(outcome.results.some((r) => r.path === "zebra.md")).toBe(true);
    expect(outcome.results.some((r) => r.path === "canary.md")).toBe(false);
  });
});
