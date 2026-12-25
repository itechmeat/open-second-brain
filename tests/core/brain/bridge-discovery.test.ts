import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Bridge discovery (link-recall-intelligence, t_ab540afe): an
 * orphan-first pass over the vec index proposing links between
 * embedding-near notes that share NO existing edge - reviewable
 * proposal artifact, persistent dismissals, operator-initiated accept
 * that writes one `related:` wikilink into the source frontmatter.
 * Read-only against note bodies; fail-soft without a vec layer.
 */

import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openLinkGraph } from "../../../src/core/brain/link-graph/index.ts";
import { indexVault } from "../../../src/core/search/indexer.ts";
import { Store } from "../../../src/core/search/store.ts";
import { parseFrontmatter } from "../../../src/core/vault.ts";
import { makeConfig } from "../../helpers/search-fixtures.ts";
import { bridgeAcceptContext } from "../../helpers/policy-capabilities.ts";
import type { ResolvedSearchConfig } from "../../../src/core/search/types.ts";

const {
  acceptBridge,
  bridgePairKey,
  discoverBridges,
  dismissBridge,
  readDismissedBridges,
  writeBridgeProposals,
} = await openLinkGraph().bridges();

const NOW = new Date("2026-06-05T12:00:00Z");

let vault: string;
let config: ResolvedSearchConfig;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-bridge-"));
  // An unswitched vault: its Brain/ tree is the legacy layout under test.
  mkdirSync(join(vault, "Brain"), { recursive: true });
  config = makeConfig({
    vault,
    dbPath: join(vault, "index.sqlite"),
    semantic: { enabled: true, provider: "local", dimension: 256 },
  });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

/** Two notes about the same topic that never name each other. */
function writeTwinNotes(): void {
  writeFileSync(
    join(vault, "alpha-deploy.md"),
    "# Canary deployment runbook\n\nShip the canary release to one production instance, watch error rates, expand the deployment gradually, roll back on regression.\n",
  );
  writeFileSync(
    join(vault, "beta-deploy.md"),
    "# Deployment safety checklist\n\nCanary release first: one production instance, watch error rates, expand deployment gradually, roll back the release on regression.\n",
  );
  writeFileSync(
    join(vault, "borscht.md"),
    "# Borscht\n\nBeets, cabbage, carrots, dill, sour cream. Simmer slowly until tender.\n",
  );
}

async function withStore<T>(fn: (store: Store) => T | Promise<T>): Promise<T> {
  const store = await Store.open(config, { mode: "read" });
  try {
    return await fn(store);
  } finally {
    await store.close();
  }
}

describe("discoverBridges", () => {
  test("proposes the embedding-near unlinked pair and skips the distractor", async () => {
    writeTwinNotes();
    await indexVault(config, { embeddings: true });
    const report = await withStore((store) => discoverBridges(store, { minSimilarity: 0.5 }));
    expect(report.vecAvailable).toBe(true);
    expect(report.proposals.length).toBeGreaterThanOrEqual(1);
    const pair = report.proposals[0]!;
    expect([pair.source, pair.target].toSorted()).toEqual(["alpha-deploy.md", "beta-deploy.md"]);
    expect(pair.similarity).toBeGreaterThan(0.5);
    expect(
      report.proposals.some((p) => p.source === "borscht.md" || p.target === "borscht.md"),
    ).toBe(false);
  });

  test("an existing edge in either direction suppresses the pair", async () => {
    writeTwinNotes();
    writeFileSync(
      join(vault, "alpha-deploy.md"),
      "# Canary deployment runbook\n\nSee [[beta-deploy]]. Ship the canary release to one production instance, watch error rates, expand the deployment gradually, roll back on regression.\n",
    );
    await indexVault(config, { embeddings: true });
    const report = await withStore((store) => discoverBridges(store, { minSimilarity: 0.5 }));
    expect(
      report.proposals.some(
        (p) =>
          bridgePairKey(p.source, p.target) === bridgePairKey("alpha-deploy.md", "beta-deploy.md"),
      ),
    ).toBe(false);
  });

  test("dismissed pairs stay out of the report", async () => {
    writeTwinNotes();
    await indexVault(config, { embeddings: true });
    const dismissed = new Set([bridgePairKey("alpha-deploy.md", "beta-deploy.md")]);
    const report = await withStore((store) =>
      discoverBridges(store, { minSimilarity: 0.5, dismissed }),
    );
    expect(
      report.proposals.some(
        (p) =>
          bridgePairKey(p.source, p.target) === bridgePairKey("alpha-deploy.md", "beta-deploy.md"),
      ),
    ).toBe(false);
  });

  test("a vault indexed without embeddings fails soft with a reason", async () => {
    writeTwinNotes();
    await indexVault(config);
    const report = await withStore((store) => discoverBridges(store, {}));
    expect(report.vecAvailable).toBe(false);
    expect(report.proposals).toEqual([]);
    expect(report.reason).toMatch(/embedding|vec/i);
  });

  test("the similarity threshold filters weak pairs", async () => {
    writeTwinNotes();
    await indexVault(config, { embeddings: true });
    const strict = await withStore((store) => discoverBridges(store, { minSimilarity: 0.999 }));
    expect(strict.proposals).toEqual([]);
  });
});

describe("proposal artifact + dismiss state", () => {
  test("writeBridgeProposals regenerates a marked markdown artifact", async () => {
    writeTwinNotes();
    await indexVault(config, { embeddings: true });
    const report = await withStore((store) => discoverBridges(store, { minSimilarity: 0.5 }));
    const path = writeBridgeProposals(vault, report, { now: NOW });
    expect(path).toBe(join(vault, "Brain", "proposals", "bridges.md"));
    const [fm, body] = parseFrontmatter(path);
    expect(fm["kind"]).toBe("brain-bridge-proposals");
    expect(fm["generated_at"]).toBe("2026-06-05T12:00:00Z");
    expect(body).toContain("alpha-deploy.md");
    expect(body).toContain("beta-deploy.md");

    const empty = writeBridgeProposals(
      vault,
      { proposals: [], scannedCandidates: 0, vecAvailable: true },
      { now: NOW },
    );
    expect(readFileSync(empty, "utf8")).toContain("No bridge proposals");
  });

  test("dismissBridge persists across runs and readDismissedBridges round-trips", () => {
    expect(readDismissedBridges(vault).size).toBe(0);
    dismissBridge(vault, "a.md", "b.md");
    dismissBridge(vault, "b.md", "a.md"); // unordered - same pair
    const dismissed = readDismissedBridges(vault);
    expect(dismissed.size).toBe(1);
    expect(dismissed.has(bridgePairKey("a.md", "b.md"))).toBe(true);
  });
});

describe("acceptBridge", () => {
  test("writes one related wikilink into the source frontmatter, idempotently", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    writeTwinNotes();
    await indexVault(config, { embeddings: true });
    const first = acceptBridge(vault, "alpha-deploy.md", "beta-deploy.md", accept);
    expect(first.changed).toBe(true);
    const [fm, body] = parseFrontmatter(join(vault, "alpha-deploy.md"));
    expect(fm["related"]).toEqual("[[beta-deploy]]");
    expect(body).toContain("Canary deployment runbook");

    const again = acceptBridge(vault, "alpha-deploy.md", "beta-deploy.md", accept);
    expect(again.changed).toBe(false);
  });

  test("a source that cannot take the link is named, and stays as it is", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    const page = "---\nrelated: # none yet\n---\nBody.\n";
    writeFileSync(join(vault, "src.md"), page);
    writeFileSync(join(vault, "tgt.md"), "# Tgt\n\nBody.\n");
    expect(() => acceptBridge(vault, "src.md", "tgt.md", accept)).toThrow(
      "src.md was left as it is",
    );
    expect(readFileSync(join(vault, "src.md"), "utf8")).toBe(page);
  });

  test("refuses a private target on an open page, and takes it on a private one", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    const open = "# Src\n\nBody.\n";
    writeFileSync(join(vault, "src.md"), open);
    writeFileSync(join(vault, "tgt.md"), "---\nvisibility: private\n---\nBody.\n");
    expect(() => acceptBridge(vault, "src.md", "tgt.md", accept)).toThrow(
      "nothing was linked, because tgt.md is private and src.md is not",
    );
    expect(readFileSync(join(vault, "src.md"), "utf8")).toBe(open);
    writeFileSync(join(vault, "src.md"), `---\nvisibility: private\n---\n${open}`);
    expect(acceptBridge(vault, "src.md", "tgt.md", accept).changed).toBe(true);
  });

  test("changes no page in a key folder, named or reached through a link", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    mkdirSync(join(vault, ".ssh"));
    mkdirSync(join(vault, "notes"));
    symlinkSync(join(vault, ".ssh"), join(vault, "notes", "keys"), "junction");
    writeFileSync(join(vault, ".ssh", "a.md"), "# A\n");
    writeFileSync(join(vault, "tgt.md"), "# Tgt\n");
    for (const source of [".ssh/a.md", "notes/keys/a.md"]) {
      expect(() => acceptBridge(vault, source, "tgt.md", accept)).toThrow(
        `${source} lies in a version control or key folder`,
      );
    }
    const named = join(vault, "notes", "keys", "a.md");
    expect(() => acceptBridge(vault, named, "tgt.md", accept)).toThrow(
      "nothing was linked, because",
    );
    expect(readFileSync(join(vault, ".ssh", "a.md"), "utf8")).toBe("# A\n");
  });

  test("links a page named absolutely in a vault that lies below a key folder", async () => {
    const inner = join(vault, ".docker", "inner");
    mkdirSync(join(inner, "Brain"), { recursive: true });
    const accept = await bridgeAcceptContext(inner, defaultConfigPath());
    writeFileSync(join(inner, "src.md"), "# Src\n");
    writeFileSync(join(inner, "tgt.md"), "# Tgt\n");
    expect(acceptBridge(inner, join(inner, "src.md"), "tgt.md", accept).changed).toBe(true);
  });

  test("a page the caller may not read is answered as one that is not there", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    writeFileSync(join(vault, "src.md"), "# Src\n");
    writeFileSync(join(vault, "tgt.md"), "# Tgt\n");
    for (const hidden of ["src.md", "tgt.md"]) {
      const readable = (rel: string) => rel !== hidden;
      expect(() => acceptBridge(vault, "src.md", "tgt.md", { ...accept, readable })).toThrow(
        `note does not exist: ${hidden}`,
      );
    }
    expect(readFileSync(join(vault, "src.md"), "utf8")).toBe("# Src\n");
  });

  test("keeps every other byte of the source page", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    const head = "---\n# mine\nplace:\n  city: Lyon\nnote: |\n  one\n";
    writeFileSync(join(vault, "src.md"), `${head}---\nBody.\n\n`);
    writeFileSync(join(vault, "tgt.md"), "# Tgt\n\nBody.\n");
    acceptBridge(vault, "src.md", "tgt.md", accept);
    expect(readFileSync(join(vault, "src.md"), "utf8")).toBe(
      `${head}related: "[[tgt]]"\n---\nBody.\n\n`,
    );
  });

  test("appends to an existing related list without clobbering", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    writeFileSync(join(vault, "src.md"), '---\nrelated: "[[existing]]"\n---\n\n# Src\n\nBody.\n');
    writeFileSync(join(vault, "tgt.md"), "# Tgt\n\nBody.\n");
    const result = acceptBridge(vault, "src.md", "tgt.md", accept);
    expect(result.changed).toBe(true);
    const [fm] = parseFrontmatter(join(vault, "src.md"));
    expect(fm["related"]).toEqual(["[[existing]]", "[[tgt]]"]);
  });

  test("an ambiguous target basename keeps the full path in the wikilink", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    mkdirSync(join(vault, "a-dir"), { recursive: true });
    mkdirSync(join(vault, "b-dir"), { recursive: true });
    writeFileSync(join(vault, "a-dir", "topic.md"), "# Topic A\n\nBody.\n");
    writeFileSync(join(vault, "b-dir", "topic.md"), "# Topic B\n\nBody.\n");
    writeFileSync(join(vault, "src.md"), "# Src\n\nBody.\n");
    const result = acceptBridge(vault, "src.md", "a-dir/topic.md", accept);
    expect(result.changed).toBe(true);
    const [fm] = parseFrontmatter(join(vault, "src.md"));
    expect(fm["related"]).toEqual("[[a-dir/topic]]");
    // Re-accept of the same pair stays idempotent on the full form.
    expect(acceptBridge(vault, "src.md", "a-dir/topic.md", accept).changed).toBe(false);
  });

  /** One in-scope target, one twin under `dir`, and the link they earn. */
  function seedTwinUnder(dir: string): void {
    mkdirSync(join(vault, "a-dir"), { recursive: true });
    mkdirSync(join(vault, dir), { recursive: true });
    writeFileSync(join(vault, "a-dir", "topic.md"), "# Topic A\n\nBody.\n");
    writeFileSync(join(vault, dir, "topic.md"), "# Topic Twin\n\nBody.\n");
    writeFileSync(join(vault, "src.md"), "# Src\n\nBody.\n");
  }

  test.each(["node_modules", join("Brain", ".snapshots"), ".open-second-brain"])(
    "a twin under the default-ignored %s does not make the target ambiguous",
    async (dir) => {
      const accept = await bridgeAcceptContext(vault, defaultConfigPath());
      seedTwinUnder(dir);
      const result = acceptBridge(vault, "src.md", "a-dir/topic.md", accept);
      expect(result.changed).toBe(true);
      const [fm] = parseFrontmatter(join(vault, "src.md"));
      expect(fm["related"]).toEqual("[[topic]]");
    },
  );

  test("a twin under an operator-ignored directory does not make the target ambiguous", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    seedTwinUnder("Archive");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\nvault:\n  ignore_paths:\n    - Archive\n",
    );
    const result = acceptBridge(vault, "src.md", "a-dir/topic.md", accept);
    expect(result.changed).toBe(true);
    const [fm] = parseFrontmatter(join(vault, "src.md"));
    expect(fm["related"]).toEqual("[[topic]]");
  });

  test("an out-of-scope target is counted itself, so an in-scope twin cannot take the bare basename", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    seedTwinUnder("Archive");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\nvault:\n  ignore_paths:\n    - Archive\n",
    );
    const result = acceptBridge(vault, "src.md", "Archive/topic.md", accept);
    expect(result.changed).toBe(true);
    const [fm] = parseFrontmatter(join(vault, "src.md"));
    expect(fm["related"]).toEqual("[[Archive/topic]]");
    // Re-accept of the same pair stays idempotent on the full form.
    expect(acceptBridge(vault, "src.md", "Archive/topic.md", accept).changed).toBe(false);
  });

  test("a twin outside the include_paths allowlist does not make the target ambiguous", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    seedTwinUnder("b-dir");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\nvault:\n  include_paths:\n    - a-dir\n",
    );
    const result = acceptBridge(vault, "src.md", "a-dir/topic.md", accept);
    expect(result.changed).toBe(true);
    const [fm] = parseFrontmatter(join(vault, "src.md"));
    expect(fm["related"]).toEqual("[[topic]]");
  });

  test("refuses paths outside the vault and missing notes", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    expect(() => acceptBridge(vault, "../escape.md", "x.md", accept)).toThrow(/outside the vault/);
    expect(() => acceptBridge(vault, "ghost.md", "also-ghost.md", accept)).toThrow(
      /does not exist/,
    );
  });

  test.skipIf(process.platform === "win32")(
    "refuses a target linked out of the vault and writes nothing",
    async () => {
      const accept = await bridgeAcceptContext(vault, defaultConfigPath());
      const outside = mkdtempSync(join(tmpdir(), "o2b-bridge-outside-"));
      try {
        writeFileSync(join(outside, "elsewhere.md"), "# Elsewhere\n\nBody.\n");
        symlinkSync(join(outside, "elsewhere.md"), join(vault, "escape.md"));
        const sourceText = "# Src\n\nBody.\n";
        writeFileSync(join(vault, "src.md"), sourceText);
        expect(() => acceptBridge(vault, "src.md", "escape.md", accept)).toThrow(
          /outside the vault/,
        );
        expect(() => acceptBridge(vault, "escape.md", "src.md", accept)).toThrow(
          /outside the vault/,
        );
        expect(readFileSync(join(vault, "src.md"), "utf8")).toBe(sourceText);
        expect(readFileSync(join(outside, "elsewhere.md"), "utf8")).toBe("# Elsewhere\n\nBody.\n");
      } finally {
        rmSync(outside, { recursive: true, force: true });
      }
    },
  );

  test("a port without one of its operations refuses before anything is read or written", async () => {
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    const sourceText = "# Src\n\nBody.\n";
    writeFileSync(join(vault, "src.md"), sourceText);
    writeFileSync(join(vault, "tgt.md"), "# Tgt\n\nBody.\n");
    for (const name of [
      "matchScope",
      "resolveScopeRules",
      "linkConstraintAllows",
      "vaultPageInStatusScope",
      "ENTITY_STATUS_SCOPE",
    ] as const) {
      const partial = { ...accept, [name]: undefined } as unknown as typeof accept;
      expect(() => acceptBridge(vault, "src.md", "tgt.md", partial)).toThrow(
        new RegExp(`acceptBridge requires ${name} from its caller`),
      );
    }
    expect(readFileSync(join(vault, "src.md"), "utf8")).toBe(sourceText);
  });

  test("a link the schema pack forbids is refused through the composed port", async () => {
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      [
        "schema_version: 1",
        "schema:",
        "  page_types: [paper, person]",
        "  link_types:",
        "    - related",
        "  link_constraints:",
        "    - related=paper->paper",
      ].join("\n") + "\n",
    );
    const sourceText = "---\ntype: paper\n---\n\n# Src\n\nBody.\n";
    writeFileSync(join(vault, "src.md"), sourceText);
    writeFileSync(join(vault, "tgt.md"), "---\ntype: person\n---\n\n# Tgt\n\nBody.\n");
    const { loadSchemaPack } = await (
      await import("../../../src/core/claims/index.ts")
    )
      .openClaims()
      .groups("schemaPack");
    const accept = await bridgeAcceptContext(vault, defaultConfigPath());
    expect(() =>
      acceptBridge(vault, "src.md", "tgt.md", { ...accept, pack: loadSchemaPack(vault) }),
    ).toThrow(/link constraint violation: related paper->person is not allowed/);
    expect(readFileSync(join(vault, "src.md"), "utf8")).toBe(sourceText);
  });

  test.skipIf(process.platform !== "win32")(
    "refuses a drive-relative source or target with the context refusal",
    async () => {
      const accept = await bridgeAcceptContext(vault, defaultConfigPath());
      writeFileSync(join(vault, "src.md"), "# Src\n\nBody.\n");
      writeFileSync(join(vault, "tgt.md"), "# Tgt\n\nBody.\n");
      expect(() => acceptBridge(vault, "C:note.md", "tgt.md", accept)).toThrow(
        /drive-relative note path/,
      );
      expect(() => acceptBridge(vault, "src.md", "C:note.md", accept)).toThrow(
        /drive-relative note path/,
      );
    },
  );
});
