import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Link-type endpoint constraints (t_15453235): the schema pack's
 * `link_constraints` field declares allowed (source_type, target_type)
 * pairs per link type; the indexer's materialization post-pass marks
 * violating typed edges blocked - they fall back to plain untyped
 * links instead of participating in typed-relation recall - and the
 * flags recompute from the current pack on every index run, so
 * removing a constraint restores the edges without touching files.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { buildSchemaLint } from "../../../src/core/claims/schema-admin.ts";
import { readBlockedRelationRows } from "../../../src/core/search/link-constraints.ts";
import { indexVault } from "../../../src/core/search/indexer.ts";
import { Store } from "../../../src/core/search/store.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { SEARCH_DB_ENV } from "../../../src/core/store/index-location.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { buildToolTable, findTool } from "../../../src/mcp/tools.ts";
import type { ServerContext } from "../../../src/mcp/tool-contract.ts";
import { signalPageRaw, storePagesIn } from "../../../src/core/rules/memory-pages.ts";
import {
  parsePreference,
  parsePreferenceMeta,
  parseRetired,
  parseRetiredMeta,
} from "../../../src/core/rules/preference.ts";
import { parseSignal, parseStoreSignal } from "../../../src/core/rules/signal.ts";
import type { FrontmatterMap } from "../../../src/core/types.ts";
import { loadBrainConfig } from "../../helpers/policy-capabilities.ts";
import { openClaims } from "../../../src/core/claims/index.ts";

const { linkConstraintAllows } = await openClaims().schemaPack();

// The memory page reads and parsers the schema command supplies (`SchemaReportReads`).
const SCHEMA_REPORT_READS = {
  storePagesIn,
  signalPageRaw,
  parsePreference: (path: string) => parsePreference(path),
  parsePreferenceMeta: (meta: FrontmatterMap, path: string) => parsePreferenceMeta(meta, path),
  parseRetired: (path: string) => parseRetired(path),
  parseRetiredMeta: (meta: FrontmatterMap, path: string) => parseRetiredMeta(meta, path),
  parseSignal: (path: string) => parseSignal(path),
  parseStoreSignal: (
    path: string,
    frontmatter: Readonly<Record<string, unknown>>,
    raw: string | null,
  ) => parseStoreSignal(path, frontmatter, raw),
  loadBrainConfig,
};

const CONSTRAINTS = Object.freeze({
  depends_on: Object.freeze(["preference->preference"]),
});

describe("linkConstraintAllows (pure)", () => {
  test("a relation without declared constraints is always allowed", () => {
    expect(linkConstraintAllows(CONSTRAINTS, "related", "preference", "receipt")).toBe(true);
  });

  test("a declared pair allows; an undeclared pair blocks", () => {
    expect(linkConstraintAllows(CONSTRAINTS, "depends_on", "preference", "preference")).toBe(true);
    expect(linkConstraintAllows(CONSTRAINTS, "depends_on", "preference", "receipt")).toBe(false);
  });

  test("a missing endpoint type cannot be evaluated - allowed", () => {
    expect(linkConstraintAllows(CONSTRAINTS, "depends_on", null, "receipt")).toBe(true);
    expect(linkConstraintAllows(CONSTRAINTS, "depends_on", "preference", null)).toBe(true);
  });
});

describe("indexer materialization post-pass", () => {
  let vault: string;
  let dbPath: string;
  let cleanup: () => void;

  beforeEach(() => {
    ({ vault, dbPath, cleanup } = createTempVault("link-constraints"));
    mkdirSync(join(vault, "Brain"), { recursive: true });
  });

  afterEach(() => {
    cleanup();
  });

  function writeSchema(withConstraint: boolean): void {
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      [
        "schema_version: 1",
        "schema:",
        "  page_types: [preference, receipt]",
        "  link_types:",
        "    - depends_on",
        ...(withConstraint
          ? ["  link_constraints:", "    - depends_on=preference->preference"]
          : []),
      ].join("\n") + "\n",
    );
  }

  function writeNotes(): void {
    writeMd(
      vault,
      "notes/pref-a.md",
      '---\ntype: preference\ndepends_on: "[[notes/receipt-b]]"\nrelated: "[[notes/pref-c]]"\n---\n\n# A\n\nbody\n',
    );
    writeMd(vault, "notes/receipt-b.md", "---\ntype: receipt\n---\n\n# B\n\nbody\n");
    writeMd(vault, "notes/pref-c.md", "---\ntype: preference\n---\n\n# C\n\nbody\n");
  }

  test("a violating edge is blocked, a conforming edge stays typed", async () => {
    writeSchema(true);
    writeNotes();
    const config = makeConfig({ vault, dbPath });
    const stats = await indexVault(config);
    expect(stats.relationViolations).toHaveLength(1);
    expect(stats.relationViolations[0]).toMatchObject({
      relation: "depends_on",
      sourcePath: "notes/pref-a.md",
      sourceType: "preference",
      targetType: "receipt",
    });

    const store = await Store.open(config, { mode: "read" });
    try {
      const docId = store.getDocumentIdByPath("notes/pref-a.md")!;
      const typed = store.typedRelationsForDocuments([docId]).get(docId) ?? [];
      const relations = typed.map((t) => t.relation);
      expect(relations).not.toContain("depends_on");
      expect(relations).toContain("related");
    } finally {
      store.close();
    }
  });

  test("without constraints the typed edges are identical to today", async () => {
    writeSchema(false);
    writeNotes();
    const config = makeConfig({ vault, dbPath });
    const stats = await indexVault(config);
    expect(stats.relationViolations).toHaveLength(0);
    const store = await Store.open(config, { mode: "read" });
    try {
      const docId = store.getDocumentIdByPath("notes/pref-a.md")!;
      const typed = store.typedRelationsForDocuments([docId]).get(docId) ?? [];
      expect(typed.map((t) => t.relation).toSorted()).toEqual(["depends_on", "related"]);
    } finally {
      store.close();
    }
  });

  test("removing the constraint restores the edge on the next index run", async () => {
    writeSchema(true);
    writeNotes();
    const config = makeConfig({ vault, dbPath });
    await indexVault(config);

    writeSchema(false);
    const stats = await indexVault(config);
    expect(stats.relationViolations).toHaveLength(0);
    const store = await Store.open(config, { mode: "read" });
    try {
      const docId = store.getDocumentIdByPath("notes/pref-a.md")!;
      const typed = store.typedRelationsForDocuments([docId]).get(docId) ?? [];
      expect(typed.map((t) => t.relation).toSorted()).toEqual(["depends_on", "related"]);
    } finally {
      store.close();
    }
  });

  test("schema lint surfaces blocked edges with the declared pairs", async () => {
    writeSchema(true);
    writeNotes();
    const config = makeConfig({ vault, dbPath });
    await indexVault(config);

    const lint = buildSchemaLint(
      vault,
      {
        reportReads: SCHEMA_REPORT_READS,
        dbPath,
        readBlockedRelationRows,
      },
      defaultConfigPath(),
    );
    const violation = lint.findings.find((f) => f.kind === "link-constraint-violation");
    expect(violation).toBeDefined();
    expect(violation).toMatchObject({
      relation: "depends_on",
      source: "notes/pref-a.md",
      source_type: "preference",
      target_type: "receipt",
    });
  });

  test("the schema lint command and the schema_inspect tool read the index's blocked edges", async () => {
    // Both entries supply the read of the index's blocked edges to the lint.
    writeSchema(true);
    writeNotes();
    await indexVault(makeConfig({ vault, dbPath }));
    const previous = process.env[SEARCH_DB_ENV];
    process.env[SEARCH_DB_ENV] = dbPath;
    try {
      const cli = await runCli(["brain", "schema", "lint", "--vault", vault, "--json"], {
        env: { [SEARCH_DB_ENV]: dbPath },
      });
      expect(cli.returncode).toBe(0);
      const cliFindings = (JSON.parse(cli.stdout) as { findings: Array<{ kind: string }> })
        .findings;
      expect(cliFindings.some((f) => f.kind === "link-constraint-violation")).toBe(true);
      const ctx: ServerContext = {
        protectToOwner: restrictToOwner,
        vault,
        configPath: null,
        repoRoot: null,
        reach: TRANSPORT_REACH.local,
      };
      const tool = findTool(buildToolTable("full"), "schema_inspect");
      const mcp = (await tool.handler(ctx, { view: "lint" })) as {
        findings: Array<{ kind: string }>;
      };
      expect(mcp.findings.some((f) => f.kind === "link-constraint-violation")).toBe(true);
    } finally {
      if (previous === undefined) delete process.env[SEARCH_DB_ENV];
      else process.env[SEARCH_DB_ENV] = previous;
    }
  });

  test("lint without an index file stays silent on constraints", () => {
    writeSchema(true);
    const lint = buildSchemaLint(
      vault,
      {
        reportReads: SCHEMA_REPORT_READS,
        dbPath: join(vault, "missing.sqlite"),
        readBlockedRelationRows,
      },
      defaultConfigPath(),
    );
    expect(lint.findings.filter((f) => f.kind === "link-constraint-violation")).toHaveLength(0);
  });
});
