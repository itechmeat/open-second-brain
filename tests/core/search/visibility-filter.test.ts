/**
 * Content visibility scoping (typed graph semantics, unit 3).
 *
 * A page tagged with a non-default `visibility:` is hidden from a
 * default search and reachable only when the caller requests that
 * visibility. Untagged pages are unaffected (zero regression).
 */

import { test, expect, beforeEach, afterEach, describe } from "bun:test";

import {
  REMOTE_DENY_VISIBILITY_TOKEN,
  isVisible,
  normalizeVisibilityScope,
  pageVisibility,
} from "../../../src/core/graph/visibility.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { indexVault } from "../../../src/core/search/indexer.ts";
import { search } from "../../../src/core/search/search.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";

describe("visibility rule (pure)", () => {
  test("a page with no visibility tag is always reachable", () => {
    expect(pageVisibility({ title: "x" })).toEqual([]);
    expect(isVisible([], normalizeVisibilityScope([]))).toBe(true);
    expect(isVisible([], normalizeVisibilityScope(["private"]))).toBe(true);
  });

  test("a tagged page is reachable only when its tag is in scope", () => {
    const tags = pageVisibility({ visibility: ["Private"] });
    expect(tags).toEqual(["private"]); // normalised
    expect(isVisible(tags, normalizeVisibilityScope([]))).toBe(false);
    expect(isVisible(tags, normalizeVisibilityScope(["private"]))).toBe(true);
    expect(isVisible(tags, normalizeVisibilityScope(["team"]))).toBe(false);
  });

  test("the reserved token dominates a co-tag: asking for the co-tag does not lift it", () => {
    const tags = pageVisibility({ visibility: ["team", "private"] });
    expect(isVisible(tags, normalizeVisibilityScope(["team"]))).toBe(false);
    expect(isVisible(tags, normalizeVisibilityScope(["team", "private"]))).toBe(true);
    // A co-tag without the reserved token keeps any-tag semantics.
    const shared = pageVisibility({ visibility: ["team", "ops"] });
    expect(isVisible(shared, normalizeVisibilityScope(["ops"]))).toBe(true);
  });
});

describe("visibility scoping in search", () => {
  let vault: string;
  let dbPath: string;
  let cleanup: () => void;

  beforeEach(() => {
    ({ vault, dbPath, cleanup } = createTempVault("visibility"));
  });
  afterEach(() => cleanup());

  test("a private page is excluded by default and included when requested", async () => {
    writeMd(vault, "public.md", "# Public\n\nshared lattice notes about widgets");
    writeMd(
      vault,
      "secret.md",
      "---\nvisibility: [private]\n---\n# Secret\n\nclassified lattice notes about widgets",
    );
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);

    const def = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widgets",
      limit: 10,
    });
    const defPaths = def.results.map((r) => r.path).toSorted();
    expect(defPaths).toEqual(["public.md"]);

    // The caller argument still lifts the page for a caller this server
    // established local access for - the operator's own CLI, unchanged.
    const scoped = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widgets",
      limit: 10,
      visibility: [REMOTE_DENY_VISIBILITY_TOKEN],
      transportReach: TRANSPORT_REACH.local,
    });
    const scopedPaths = scoped.results.map((r) => r.path).toSorted();
    expect(scopedPaths).toEqual(["public.md", "secret.md"]);
  });

  test("a co-tagged private page is not lifted by asking for its other tag", async () => {
    writeMd(vault, "public.md", "# Public\n\nshared lattice notes about widgets");
    writeMd(
      vault,
      "team.md",
      "---\nvisibility: [team]\n---\n# Team\n\nteam lattice notes about widgets",
    );
    writeMd(
      vault,
      "secret.md",
      "---\nvisibility: [private, team]\n---\n# Secret\n\nclassified lattice notes about widgets",
    );
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);

    const asked = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widgets",
      limit: 10,
      visibility: ["team"],
      transportReach: TRANSPORT_REACH.local,
    });
    expect(asked.results.map((r) => r.path).toSorted()).toEqual(["public.md", "team.md"]);
  });

  test("the caller argument narrows only: it cannot lift the reserved token", async () => {
    writeMd(vault, "public.md", "# Public\n\nshared lattice notes about widgets");
    writeMd(
      vault,
      "secret.md",
      "---\nvisibility: [private]\n---\n# Secret\n\nclassified lattice notes about widgets",
    );
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);

    const asked = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widgets",
      limit: 10,
      visibility: [REMOTE_DENY_VISIBILITY_TOKEN],
      transportReach: TRANSPORT_REACH.remote,
    });
    expect(asked.results.map((r) => r.path).toSorted()).toEqual(["public.md"]);
  });

  test("an unmeasurable page is withheld at remote reach and kept at local", async () => {
    // A document still in the index whose file was deleted since the last
    // run has an UNREADABLE visibility claim, and an unreadable claim is
    // not the absence of one. Fail closed at remote reach; the local
    // caller, who could read the file directly anyway, keeps the row.
    writeMd(vault, "gone.md", "# Gone\n\nlattice widget vanishing");
    writeMd(vault, "here.md", "# Here\n\nlattice widget staying");
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);
    rmSync(join(vault, "gone.md"));

    const remote = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widget",
      limit: 10,
      transportReach: TRANSPORT_REACH.remote,
    });
    expect(remote.results.map((r) => r.path).toSorted()).toEqual(["here.md"]);

    const local = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widget",
      limit: 10,
      transportReach: TRANSPORT_REACH.local,
    });
    expect(local.results.map((r) => r.path).toSorted()).toEqual(["gone.md", "here.md"]);
  });

  test("default scope backfills untagged matches when tagged pages crowd a narrow pool", async () => {
    // Recall layers off (mmrLambda=1, maxHops=0) -> the narrow rank cap
    // would otherwise let tagged pages truncate the window below `limit`.
    // The backfill must still surface `limit` untagged matches.
    for (let i = 0; i < 6; i++) {
      writeMd(
        vault,
        `secret-${i}.md`,
        "---\nvisibility: [private]\n---\nlattice widget secret " + i,
      );
    }
    for (let i = 0; i < 4; i++) {
      writeMd(vault, `public-${i}.md`, "# Public " + i + "\n\nlattice widget public " + i);
    }
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);

    const out = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widget",
      limit: 4,
      mmrLambda: 1,
      maxHops: 0,
    });
    const paths = out.results.map((r) => r.path).toSorted();
    expect(paths).toEqual(["public-0.md", "public-1.md", "public-2.md", "public-3.md"]);
    expect(out.results.every((r) => r.path.startsWith("public-"))).toBe(true);
  });

  test("the retrieval trail never counts what the reserved-token rule withheld", async () => {
    // The trail answers "did MY scope remove my results". The reach rule
    // is not a scope the caller requested, so a count of its drops would
    // tell this caller that pages it may not read matched its query -
    // the existence oracle a withheld page is supposed to be free of.
    writeMd(vault, "reserved.md", "---\nvisibility: [private]\n---\nlattice widget reserved");
    writeMd(vault, "open.md", "# Open\n\nlattice widget open");
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);

    const remote = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widget",
      limit: 10,
    });
    expect(remote.results.map((r) => r.path)).toEqual(["open.md"]);
    const codes = (remote.retrievalTrail?.degraded ?? []).map((d) => d.code);
    expect(codes).not.toContain("scope-filters-dropped-rows");

    // The local half is the control: the same corpus reaches both pages
    // once the caller's own scope names the token too - the reach rule
    // and the caller-scope rule are independent, and BOTH have to admit
    // the page. Still nothing to report as narrowing.
    const local = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widget",
      limit: 10,
      visibility: [REMOTE_DENY_VISIBILITY_TOKEN],
      transportReach: TRANSPORT_REACH.local,
    });
    expect(local.results.map((r) => r.path).toSorted()).toEqual(["open.md", "reserved.md"]);
    expect((local.retrievalTrail?.degraded ?? []).map((d) => d.code)).not.toContain(
      "scope-filters-dropped-rows",
    );
  });

  test("a scope the caller DID request is still reported as narrowing", async () => {
    // The counterweight to the test above: removing the reach drop from
    // the trail must not silence the narrowing the trail exists for.
    writeMd(vault, "team.md", "---\nvisibility: [team]\n---\nlattice widget team");
    writeMd(vault, "open.md", "# Open\n\nlattice widget open");
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);

    const out = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widget",
      limit: 10,
      visibility: ["some-other-token"],
    });
    expect(out.results.map((r) => r.path)).toEqual(["open.md"]);
    expect((out.retrievalTrail?.degraded ?? []).map((d) => d.code)).toContain(
      "scope-filters-dropped-rows",
    );
  });

  test("an all-untagged vault is unaffected by the default scope", async () => {
    writeMd(vault, "a.md", "# A\n\nlattice alpha");
    writeMd(vault, "b.md", "# B\n\nlattice beta");
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);

    const out = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice",
      limit: 10,
    });
    expect(out.results.map((r) => r.path).toSorted()).toEqual(["a.md", "b.md"]);
  });
});

// --- Informal privacy markers (write-honesty, F1) ----------------------------
//
// A page saying `access: private` used to resolve to default visibility and
// be served to a remote caller. The read roots now union the reserved token
// into the measured tokens, and the indexer stamps that union into the
// column, so the snippet is withheld even after the file changes.

describe("informal privacy markers in search", () => {
  let vault: string;
  let dbPath: string;
  let cleanup: () => void;

  beforeEach(() => {
    ({ vault, dbPath, cleanup } = createTempVault("privacy-markers"));
  });
  afterEach(() => cleanup());

  test("a marker-only page is remote-denied and locally readable", async () => {
    writeMd(vault, "open.md", "# Open\n\nlattice widget open");
    writeMd(vault, "access.md", "---\naccess: private\n---\n# Access\n\nlattice widget marked");
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);

    const remote = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widget",
      limit: 10,
      transportReach: TRANSPORT_REACH.remote,
    });
    expect(remote.results.map((r) => r.path).toSorted()).toEqual(["open.md"]);

    const local = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widget",
      limit: 10,
      transportReach: TRANSPORT_REACH.local,
    });
    expect(local.results.map((r) => r.path).toSorted()).toEqual(["access.md", "open.md"]);
  });

  test("asking for the reserved scope does not lift an informal marker", async () => {
    writeMd(vault, "open.md", "# Open\n\nlattice widget open");
    writeMd(
      vault,
      "confidential.md",
      "---\nconfidentiality: Secret\n---\n# Confidential\n\nlattice widget marked",
    );
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);

    const asked = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widget",
      limit: 10,
      visibility: [REMOTE_DENY_VISIBILITY_TOKEN],
      transportReach: TRANSPORT_REACH.remote,
    });
    expect(asked.results.map((r) => r.path).toSorted()).toEqual(["open.md"]);
  });

  test("a marker beside visibility: team is still remote-denied", async () => {
    writeMd(vault, "open.md", "# Open\n\nlattice widget open");
    writeMd(
      vault,
      "team.md",
      "---\nsensitivity: confidential\nvisibility: [team]\n---\n# Team\n\nlattice widget marked",
    );
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);

    const remote = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widget",
      limit: 10,
      transportReach: TRANSPORT_REACH.remote,
    });
    expect(remote.results.map((r) => r.path).toSorted()).toEqual(["open.md"]);
  });

  test("the indexed union keeps the snippet reserved after the file is rewritten", async () => {
    // The page was reserved when its bytes were captured. A later rewrite
    // that drops the marker must not make the indexed snippet readable.
    writeMd(vault, "marked.md", "---\naccess: private\n---\n\nlattice widget captured");
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);

    writeMd(vault, "marked.md", "# Rewritten\n\nlattice widget captured");
    const remote = await search(cfg, {
      backgroundBuild: hostReindexStartInput(),
      query: "lattice widget",
      limit: 10,
      transportReach: TRANSPORT_REACH.remote,
    });
    expect(remote.results.map((r) => r.path)).toEqual([]);
  });

  test("a local-reach corpus without markers is byte-identical in ranking", async () => {
    // The control for the whole feature: the marker rule adds no row, no
    // score and no order on vaults that never wrote a marker key.
    writeMd(vault, "a.md", "# A\n\nlattice widget alpha");
    writeMd(vault, "b.md", "# B\n\nlattice widget beta");
    const cfg = makeConfig({ vault, dbPath });
    await indexVault(cfg);

    for (const reach of [TRANSPORT_REACH.local, TRANSPORT_REACH.remote] as const) {
      const out = await search(cfg, {
        backgroundBuild: hostReindexStartInput(),
        query: "lattice widget",
        limit: 10,
        transportReach: reach,
      });
      expect(out.results.map((r) => r.path).toSorted()).toEqual(["a.md", "b.md"]);
    }
  });
});
