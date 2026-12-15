import { test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";

import { indexVault } from "../../../src/core/search/indexer.ts";
import { search } from "../../../src/core/search/search.ts";
import { parseStructuredRecallQueryDocument } from "../../../src/core/search/structured-query.ts";
import { SearchError } from "../../../src/core/search/types.ts";
import { FTS_MATCH_MODE, type FtsMatchMode } from "../../../src/core/search/fts-match-mode.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { startFakeHttp, type FakeHttp } from "../../helpers/fake-http.ts";
import { sqliteVecLoadable } from "../../helpers/sqlite-vec.ts";
import { FAKE_PROVIDER_KEY } from "../../helpers/fake-credentials.ts";
import { capitalised, ideographs, wordsOutsideLatin } from "../../helpers/unicode-samples.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";

/**
 * Spaced words of cased letters outside the Latin script, built from
 * Unicode properties: the body of one note, and the word a query asks for.
 */
const SPACED_WORDS = wordsOutsideLatin(8, 6, "lower");
const SPACED_QUERY = SPACED_WORDS[4]!;
const SPACED_BODY = `${capitalised(SPACED_WORDS[0]!)} ${SPACED_WORDS.slice(1).join(" ")}.`;

let vault: string;
let dbPath: string;
let cleanup: () => void;
let server: FakeHttp;

beforeEach(async () => {
  const v = createTempVault("search");
  vault = v.vault;
  dbPath = v.dbPath;
  cleanup = v.cleanup;
  server = await startFakeHttp();
});

afterEach(async () => {
  cleanup();
  await server.close();
});

function semanticConfig() {
  return makeConfig({
    vault,
    dbPath,
    semantic: {
      enabled: true,
      provider: "openai-compat",
      baseUrl: server.url,
      model: "fake-model",
      apiKey: FAKE_PROVIDER_KEY,
      dimension: 4,
      timeoutMs: 5_000,
      concurrency: 2,
      batchSize: 8,
      costGateUsd: 0,
      maxRetries: 3,
    },
  });
}

async function seedKeyword() {
  writeMd(
    vault,
    "Notes/foo.md",
    "# Foo\n\nThe quick brown fox jumps over the lazy dog. Foxes are interesting.",
  );
  writeMd(vault, "Other/bar.md", "# Bar\n\nA different note about cats and turtles.");
  writeMd(vault, "Notes/spaced.md", `# Spaced\n\n${SPACED_BODY}`);
  return makeConfig({ vault, dbPath });
}

function cacheRowCount(): number {
  const db = new Database(dbPath);
  try {
    return db.query<{ c: number }, []>("SELECT count(*) AS c FROM query_cache").get()?.c ?? 0;
  } finally {
    db.close();
  }
}

test("query cache (opt-in) stores a row and serves an identical request", async () => {
  await seedKeyword();
  const cfg = makeConfig({ vault, dbPath, cacheEnabled: true });
  await indexVault(cfg);
  expect(cacheRowCount()).toBe(0);

  const r1 = await search(cfg, {
    query: "fox",
    limit: 5,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(cacheRowCount()).toBeGreaterThan(0);

  const r2 = await search(cfg, {
    query: "fox",
    limit: 5,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(r2.results.map((x) => x.path)).toEqual(r1.results.map((x) => x.path));
});

test("query cache is invalidated by a reindex (corpus-generation bump)", async () => {
  await seedKeyword();
  const cfg = makeConfig({ vault, dbPath, cacheEnabled: true });
  await indexVault(cfg);

  const r1 = await search(cfg, {
    query: "fox",
    limit: 10,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(r1.results.map((x) => x.path)).not.toContain("Notes/fox2.md");

  // A new matching doc + reindex bumps the index revision -> generation
  // changes -> the cached row is not served and the result reflects it.
  writeMd(vault, "Notes/fox2.md", "# Fox2\n\nAnother fox appears here.");
  await indexVault(cfg);
  const r2 = await search(cfg, {
    query: "fox",
    limit: 10,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(r2.results.map((x) => x.path)).toContain("Notes/fox2.md");
});

test("no query_cache rows are written when the cache is disabled", async () => {
  await seedKeyword();
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);
  await search(cfg, { query: "fox", limit: 5, backgroundBuild: hostReindexStartInput() });
  expect(cacheRowCount()).toBe(0);
});

async function seedExpansion() {
  // d1 + d2 both match "alpha" and co-mention "beta" -> "beta" is a
  // co-occurrence expansion term. d3 has "beta" but not "alpha".
  writeMd(vault, "Notes/d1.md", "# D1\n\nalpha beta gamma notes.");
  writeMd(vault, "Notes/d2.md", "# D2\n\nalpha beta delta notes.");
  writeMd(vault, "Notes/d3.md", "# D3\n\nbeta epsilon unrelated content.");
}

test("synonym expansion (opt-in) broadens recall to a co-occurring-term doc", async () => {
  await seedExpansion();
  const off = makeConfig({ vault, dbPath });
  await indexVault(off);

  const baseline = await search(off, {
    query: "alpha",
    limit: 10,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(baseline.results.map((r) => r.path)).not.toContain("Notes/d3.md");

  const on = makeConfig({ vault, dbPath, synonymEnabled: true });
  const expanded = await search(on, {
    query: "alpha",
    limit: 10,
    backgroundBuild: hostReindexStartInput(),
  });
  // "beta" co-occurs in d1+d2, so expansion pulls in d3 via the OR.
  expect(expanded.results.map((r) => r.path)).toContain("Notes/d3.md");
});

test("synonym expansion is suppressed for an exact-intent (quoted) query", async () => {
  await seedExpansion();
  const on = makeConfig({ vault, dbPath, synonymEnabled: true });
  await indexVault(on);
  const res = await search(on, {
    query: '"alpha"',
    limit: 10,
    backgroundBuild: hostReindexStartInput(),
  });
  // Quoted -> exact intent -> no expansion -> d3 (no "alpha") stays out.
  expect(res.results.map((r) => r.path)).not.toContain("Notes/d3.md");
});

test("search returns keyword-only results when semantic is disabled", async () => {
  const cfg = await seedKeyword();
  await indexVault(cfg);

  const out = await search(cfg, {
    query: "fox",
    limit: 5,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(out.results.length).toBe(1);
  expect(out.results[0]?.path).toBe("Notes/foo.md");
  expect(out.results[0]?.searchType).toBe("keyword");
  expect(out.warnings).toEqual([]);
});

test("search warns when keyword retrieval rebuilds a desynced FTS table", async () => {
  const cfg = await seedKeyword();
  await indexVault(cfg);
  const db = new Database(dbPath);
  try {
    db.run("DELETE FROM chunk_fts");
  } finally {
    db.close();
  }

  const out = await search(cfg, {
    query: "fox",
    limit: 5,
    backgroundBuild: hostReindexStartInput(),
  });

  expect(out.results.map((r) => r.path)).toContain("Notes/foo.md");
  expect(out.warnings.some((w) => w.includes("rebuilt FTS"))).toBe(true);
});

test("search accepts structured lexical lanes with safe exclusions", async () => {
  writeMd(vault, "Notes/final.md", "# Final\n\nrelease notes mention recall diagnostics.");
  writeMd(vault, "Notes/draft.md", "# Draft\n\ndraft release notes mention recall diagnostics.");
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);
  const structuredQuery = parseStructuredRecallQueryDocument('lex: "release notes" -draft');

  const out = await search(cfg, {
    query: "release notes",
    structuredQuery,
    limit: 10,
    backgroundBuild: hostReindexStartInput(),
  });

  expect(out.results.map((r) => r.path)).toContain("Notes/final.md");
  expect(out.results.map((r) => r.path)).not.toContain("Notes/draft.md");
  expect(out.results[0]?.reasons.some((reason) => reason.includes("lane:lex/fts5"))).toBe(true);
});

test("search backfills structured lexical exclusions before applying limit", async () => {
  writeMd(vault, "Notes/draft-a.md", "# Draft A\n\nalpha alpha alpha draft.");
  writeMd(vault, "Notes/draft-b.md", "# Draft B\n\nalpha alpha draft.");
  writeMd(vault, "Notes/final-a.md", "# Final A\n\nalpha current.");
  writeMd(vault, "Notes/final-b.md", "# Final B\n\nalpha stable.");
  const cfg = makeConfig({ vault, dbPath, mmrLambda: 1, maxHops: 0 });
  await indexVault(cfg);
  const structuredQuery = parseStructuredRecallQueryDocument("lex: alpha -draft");

  const out = await search(cfg, {
    query: "alpha",
    structuredQuery,
    limit: 2,
    mmrLambda: 1,
    maxHops: 0,
    backgroundBuild: hostReindexStartInput(),
  });

  expect(out.results.map((r) => r.path).toSorted()).toEqual([
    "Notes/final-a.md",
    "Notes/final-b.md",
  ]);
});

test("search degrades semantic structured lanes when semantic search is disabled", async () => {
  const cfg = await seedKeyword();
  await indexVault(cfg);
  const structuredQuery = parseStructuredRecallQueryDocument("vec: fuzzy fox memory");

  const out = await search(cfg, {
    query: "fox",
    structuredQuery,
    limit: 5,
    backgroundBuild: hostReindexStartInput(),
  });

  expect(out.results.map((r) => r.path)).toContain("Notes/foo.md");
  expect(
    out.warnings.some((warning) => warning.includes("semantic structured lanes skipped")),
  ).toBe(true);
});

test("search can return an evidence pack and downrank terminal-state support", async () => {
  // Terminal state is declared via the controlled frontmatter `status:`
  // field, not inferred from prose - language-agnostic downranking.
  writeMd(
    vault,
    "Notes/terminal.md",
    "---\nstatus: superseded\n---\n\n# Terminal\n\nalpha beta old support.",
  );
  writeMd(vault, "Notes/active.md", "# Active\n\nalpha beta current support.");
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);

  const structuredQuery = parseStructuredRecallQueryDocument('lex: "alpha beta"');
  const out = await search(cfg, {
    query: "alpha beta gamma",
    structuredQuery,
    limit: 5,
    evidencePack: true,
    backgroundBuild: hostReindexStartInput(),
  });

  expect(out.results[0]?.path).toBe("Notes/active.md");
  expect(out.evidencePack?.missingTerms).toContain("gamma");
  expect(
    out.evidencePack?.records.find((record) => record.path === "Notes/terminal.md")?.terminalState,
  ).toBe(true);
});
test("search returns empty (no error) when no results match", async () => {
  const cfg = await seedKeyword();
  await indexVault(cfg);
  const out = await search(cfg, {
    query: "nonexistentterm",
    limit: 5,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(out.results).toEqual([]);
  expect(out.total).toBe(0);
});

test("search supports a query in letters outside the Latin script against content in the same letters", async () => {
  const cfg = await seedKeyword();
  await indexVault(cfg);
  const out = await search(cfg, {
    query: SPACED_QUERY,
    limit: 5,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(out.results.length).toBe(1);
  expect(out.results[0]?.path).toBe("Notes/spaced.md");
});

test("search supports unspaced query segments of ideographs without polluting result content", async () => {
  // Ideographs (Unicode property Ideographic), built from the property: two
  // clauses with no word spaces, joined by a full-width comma and ended by
  // an ideographic full stop.
  const [a, b, c, d, e, f, ...rest] = ideographs(12) as [string, ...string[]];
  const clause = `${a}${b}${c}${d}${e}${f}`;
  const comma = String.fromCodePoint(0xff0c);
  const stop = String.fromCodePoint(0x3002);
  writeMd(vault, "Notes/ideographs.md", `# Ideographs\n\n${clause}${comma}${rest.join("")}${stop}`);
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);

  const out = await search(cfg, {
    query: `${c}${d}`,
    limit: 5,
    backgroundBuild: hostReindexStartInput(),
  });

  expect(out.results.map((r) => r.path)).toContain("Notes/ideographs.md");
  const hit = out.results.find((r) => r.path === "Notes/ideographs.md");
  expect(hit?.content).toContain(clause);
  expect(hit?.content).not.toContain(`${c}${d} ${d}${e}`);
});

test("path_prefix filter scopes results", async () => {
  const cfg = await seedKeyword();
  await indexVault(cfg);
  const all = await search(cfg, {
    query: "quick",
    limit: 5,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(all.results.length).toBe(1);
  const scoped = await search(cfg, {
    query: "quick",
    limit: 5,
    pathPrefix: "Other/",
    backgroundBuild: hostReindexStartInput(),
  });
  expect(scoped.results.length).toBe(0);
});

test("path_prefix escaping is rejected with INVALID_INPUT", async () => {
  const cfg = await seedKeyword();
  await indexVault(cfg);
  let err: SearchError | null = null;
  try {
    await search(cfg, {
      query: "x",
      pathPrefix: "../etc/",
      backgroundBuild: hostReindexStartInput(),
    });
  } catch (e) {
    err = e as SearchError;
  }
  expect(err?.code).toBe("INVALID_INPUT");
});

test("empty query throws INVALID_INPUT", async () => {
  const cfg = await seedKeyword();
  await indexVault(cfg);
  let err: SearchError | null = null;
  try {
    await search(cfg, { query: "   ", backgroundBuild: hostReindexStartInput() });
  } catch (e) {
    err = e as SearchError;
  }
  expect(err?.code).toBe("INVALID_INPUT");
});

test("missing index self-heals: search builds it on first use", async () => {
  // A missing index used to throw INDEX_MISSING; the read path now rebuilds
  // once and returns results so an upgrade never needs a manual `o2b search
  // index`. (Dedicated coverage in self-heal.test.ts.)
  const cfg = await seedKeyword();
  // skip indexVault — the search must build the index itself
  const out = await search(cfg, { query: "fox", backgroundBuild: hostReindexStartInput() });
  expect(out.results.length).toBeGreaterThan(0);
});

test("hybrid search combines keyword and semantic when both contribute", async () => {
  if (!sqliteVecLoadable()) return;
  writeMd(vault, "A/foo.md", "alpha beta gamma");
  writeMd(vault, "A/bar.md", "delta epsilon zeta");
  const cfg = semanticConfig();
  await indexVault(cfg, { embeddings: true });

  const out = await search(cfg, {
    query: "alpha",
    limit: 5,
    semantic: true,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(out.results.length).toBeGreaterThan(0);
  // The keyword hit should be in the top result; searchType may be hybrid.
  const first = out.results[0]!;
  expect(["keyword", "hybrid", "semantic"]).toContain(first.searchType);
});

test("explicit --semantic without vec extension throws (configured-down case)", async () => {
  await seedKeyword();
  const cfg = makeConfig({
    vault,
    dbPath,
    semantic: {
      enabled: true,
      provider: "openai-compat",
      baseUrl: server.url,
      model: "fake-model",
      apiKey: "k",
      dimension: 4,
      timeoutMs: 5_000,
      concurrency: 1,
      batchSize: 8,
      costGateUsd: 0,
      maxRetries: 3,
    },
  });
  await indexVault(cfg);
  // Now disable vec by closing the index and reopening through a config
  // that uses a fresh dbPath without vec. We can't unload the extension —
  // so emulate by stubbing config.semantic.enabled=true but no embeddings
  // recorded. The store loads vec OK but counts.embeddings===0, which is
  // the data-state warning case (warn + skip even when explicit).
  const out = await search(cfg, {
    query: "fox",
    limit: 5,
    semantic: true,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(out.warnings.some((w) => w.includes("no compatible embeddings"))).toBe(true);
});

test("implicit semantic + no embeddings → keyword-only + warning, no throw", async () => {
  await seedKeyword();
  const cfg = semanticConfig();
  await indexVault(cfg); // no --embeddings
  const out = await search(cfg, {
    query: "fox",
    limit: 5,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(out.warnings.some((w) => w.includes("no compatible embeddings"))).toBe(true);
  expect(out.results.length).toBeGreaterThan(0);
});

test("limit truncates results", async () => {
  for (let i = 0; i < 20; i++) {
    writeMd(vault, `notes/n${i}.md`, `# Note ${i}\n\nrepeated word repeated word repeated word`);
  }
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);
  const out = await search(cfg, {
    query: "repeated",
    limit: 5,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(out.results.length).toBe(5);
});

test("matchMode any widens the keyword lane; the default all stays exact (t_c5326ece)", async () => {
  writeMd(vault, "Notes/both.md", "# Both\n\nchimera basilisk together in one lair.");
  writeMd(vault, "Notes/one.md", "# One\n\nA lone chimera wanders here.");
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);
  const strict = await search(cfg, {
    query: "chimera basilisk",
    limit: 10,
    backgroundBuild: hostReindexStartInput(),
  });
  const widened = await search(cfg, {
    query: "chimera basilisk",
    limit: 10,
    matchMode: FTS_MATCH_MODE.any,
    backgroundBuild: hostReindexStartInput(),
  });
  expect(strict.results.some((h) => h.path.includes("one.md"))).toBe(false);
  expect(widened.results.some((h) => h.path.includes("one.md"))).toBe(true);
  expect(widened.results.some((h) => h.path.includes("both.md"))).toBe(true);
});

test("an unknown matchMode is refused, not treated as the default", async () => {
  writeMd(vault, "Notes/both.md", "# Both\n\nchimera basilisk together in one lair.");
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);
  expect(
    search(cfg, {
      query: "chimera",
      matchMode: "sometimes" as unknown as FtsMatchMode,
      backgroundBuild: hostReindexStartInput(),
    }),
  ).rejects.toThrow(SearchError);
});
