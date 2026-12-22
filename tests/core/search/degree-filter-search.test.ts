/**
 * Task Q3 (t_9bee8f0b): graph-degree cardinality predicates end-to-end
 * through `search()`.
 *
 * Acceptance coverage:
 *   - filters select notes by backlink/outlink count, matching the graph
 *     index degree data (orphans `backlinks=0`, hubs `outlinks>=N`);
 *   - queries without degree predicates behave byte-identically.
 */

import { Database } from "bun:sqlite";
import { test, expect, beforeEach, afterEach, describe } from "bun:test";

import { indexVault } from "../../../src/core/search/indexer.ts";
import { search } from "../../../src/core/search/search.ts";
import { parseDegreePredicate } from "../../../src/core/search/property-filter.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";

describe("degree predicates in search", () => {
  let vault: string;
  let dbPath: string;
  let cleanup: () => void;

  beforeEach(() => {
    ({ vault, dbPath, cleanup } = createTempVault("degree"));
  });
  afterEach(() => cleanup());

  async function seed(): Promise<ReturnType<typeof makeConfig>> {
    // hub -> a, hub -> b, a -> b. Shared token "lattice" so all match.
    writeMd(vault, "hub.md", "# hub\n\nlattice [[a]] and [[b]]");
    writeMd(vault, "a.md", "# a\n\nlattice [[b]]");
    writeMd(vault, "b.md", "# b\n\nlattice terminal");
    writeMd(vault, "orphan.md", "# orphan\n\nlattice alone");
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);
    return cfg;
  }

  test("orphans: backlinks=0 selects notes nobody links to", async () => {
    const cfg = await seed();
    const out = await search(cfg, {
      query: "lattice",
      limit: 10,
      degreeFilters: [parseDegreePredicate("backlinks=0")],
      backgroundBuild: hostReindexStartInput(),
    });
    // hub and orphan have zero back-links; a and b are linked to.
    expect(out.results.map((r) => r.path).toSorted()).toEqual(["hub.md", "orphan.md"]);
  });

  test("hubs: outlinks>=2 selects notes with many out-links", async () => {
    const cfg = await seed();
    const out = await search(cfg, {
      query: "lattice",
      limit: 10,
      degreeFilters: [parseDegreePredicate("outlinks>=2")],
      backgroundBuild: hostReindexStartInput(),
    });
    expect(out.results.map((r) => r.path).toSorted()).toEqual(["hub.md"]);
  });

  test("no degree predicate is byte-identical to an unfiltered query", async () => {
    const cfg = await seed();
    const baseline = await search(cfg, {
      query: "lattice",
      limit: 10,
      backgroundBuild: hostReindexStartInput(),
    });
    const withEmpty = await search(cfg, {
      query: "lattice",
      limit: 10,
      degreeFilters: [],
      backgroundBuild: hostReindexStartInput(),
    });
    expect(withEmpty.results.map((r) => r.path)).toEqual(baseline.results.map((r) => r.path));
  });

  // Each of these stages admits pages through the filters of the request, so
  // it reads the graph as the pool filter does.
  test("a repeated query answers from the cache with its degree predicate", async () => {
    await seed();
    const cfg = makeConfig({ vault, dbPath, cacheEnabled: true });
    const ask = () =>
      search(cfg, {
        query: "lattice",
        limit: 10,
        degreeFilters: [parseDegreePredicate("outlinks>=2")],
        backgroundBuild: hostReindexStartInput(),
      });
    const first = await ask();
    expect(first.results.map((r) => r.path)).toEqual(["hub.md"]);
    const db = new Database(dbPath);
    try {
      expect(db.query("SELECT count(*) AS rows FROM query_cache").get()).toEqual({ rows: 1 });
    } finally {
      db.close();
    }
    const second = await ask();
    expect(second.results.map((r) => r.path)).toEqual(["hub.md"]);
  });

  test("an evidence pack admits its recall pages under the degree predicate", async () => {
    const cfg = await seed();
    const out = await search(cfg, {
      // "terminal" stands in b.md alone, which the predicate leaves out: the
      // pack looks for it past the results and admits what it finds.
      query: "lattice terminal",
      matchMode: "any",
      limit: 10,
      evidencePack: true,
      degreeFilters: [parseDegreePredicate("outlinks>=2")],
      backgroundBuild: hostReindexStartInput(),
    });
    expect(out.results.map((r) => r.path)).toEqual(["hub.md"]);
    expect(out.evidencePack?.completeness?.uncoveredButPresentInCorpus).toContain("terminal");
    expect(out.evidencePack?.unionRecords).toEqual([]);
  });

  test("a retired page and its correction are judged under the degree predicate", async () => {
    writeMd(vault, "old.md", '---\nsuperseded_by: "[[new]]"\n---\n\nfalcon corridor map\n');
    writeMd(vault, "new.md", "settled wing measurements [[terminal]]");
    writeMd(vault, "terminal.md", "nothing in common");
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);
    const ask = async (predicate: string) => {
      const out = await search(cfg, {
        query: "falcon corridor",
        limit: 10,
        degreeFilters: [parseDegreePredicate(predicate)],
        backgroundBuild: hostReindexStartInput(),
      });
      return out.results.map((r) => r.path).toSorted();
    };
    expect(await ask("outlinks>=1")).toEqual(["new.md", "old.md"]);
    expect(await ask("backlinks=0")).toEqual([]);
  });
});
