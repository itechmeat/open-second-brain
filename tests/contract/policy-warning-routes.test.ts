/**
 * A permissions document with an unknown field is reported on stderr the
 * same way through every registered route that reads it on a write: once
 * per process, with the text the loader always wrote. Each case drives one
 * route over a fresh vault whose document allows every write and carries
 * one unknown field, and holds the warning lines it printed to exactly
 * one, the line the tree before the policy door printed for the same run.
 *
 * The routes are grouped by the read they reach: the write disposition of
 * a note create, the deny consult of a write batch update, the owner gate
 * of a write batch create, the deny consult of receipt compaction and of a
 * schema apply (on both surfaces), of a document retirement, of a source
 * removal, the disposition of an ingest, and the owner gate of a
 * preference write that names its owner.
 */
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { continuityLogDir } from "../../src/core/audit/continuity/store.ts";
import { metricsDir } from "../../src/core/audit/metrics.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { writePreferenceTxn } from "../../src/core/rules/preference-txn.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { permissionWarningSinkFor } from "../../src/core/runtime/permission-warnings.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness, type McpHarness } from "../helpers/in-process-mcp.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();

const DOCUMENT = "version: 1\ndefault_action: allow\nfuture_key: 1\n";
const WARNING = "future_key: unknown field ignored (forward-compat)";

const saved = process.env["OPEN_SECOND_BRAIN_CONFIG"];
afterEach(() => {
  if (saved === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = saved;
});

/** A server over a bootstrapped vault whose config names `tester`. */
function harness(brainYaml?: string): McpHarness {
  const h = mcpHarness(mkTemp, { config: "agent_name: tester\n" });
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = h.configPath;
  bootstrapBrain(h.vault, { configPath: h.configPath });
  if (brainYaml !== undefined) writeFileSync(join(h.vault, "Brain", "_brain.yaml"), brainYaml);
  return h;
}

function writeDocument(vault: string): string {
  const path = join(vault, "Brain", "_permissions.yaml");
  writeFileSync(path, DOCUMENT, "utf8");
  return path;
}

/** The warning lines `run` writes to this process's stderr. */
async function warningsOf(run: () => Promise<unknown> | unknown): Promise<string[]> {
  const chunks: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  }) as typeof process.stderr.write;
  try {
    await run();
  } finally {
    process.stderr.write = original;
  }
  return linesOf(chunks.join(""));
}

function linesOf(text: string): string[] {
  return text.split("\n").filter((line) => line.includes(WARNING));
}

function expectOneWarning(lines: ReadonlyArray<string>, documentPath: string): void {
  expect(lines).toEqual([`warning: ${documentPath}: ${WARNING}`]);
}

const SCHEMA_YAML = [
  "schema_version: 1",
  "schema:",
  "  preference_types: [research, decision]",
  "  signal_types: [observation]",
  "",
].join("\n");
const ADDED_TYPE = "strategy";

describe("the permissions document warning through the write routes", () => {
  test("the disposition of a note create", async () => {
    const h = harness();
    const doc = writeDocument(h.vault);
    const lines = await warningsOf(async () => {
      const res = await h.call("brain_create_note", { path: "Notes/one.md", content: "body" });
      expect([res.isError, res.text]).toEqual([false, expect.any(String)]);
    });
    expectOneWarning(lines, doc);
  });

  test("the disposition of a feedback signal through the tool", async () => {
    const h = harness();
    const doc = writeDocument(h.vault);
    const lines = await warningsOf(async () => {
      const res = await h.call("brain_feedback", {
        topic: "plain-words",
        signal: "positive",
        principle: "Use plain words in every answer.",
      });
      expect([res.isError, res.text]).toEqual([false, expect.any(String)]);
    });
    expectOneWarning(lines, doc);
  });

  test("the deny consult of a write batch update", async () => {
    const h = harness();
    mkdirSync(join(h.vault, "Notes"), { recursive: true });
    writeFileSync(join(h.vault, "Notes", "two.md"), "existing\n", "utf8");
    const doc = writeDocument(h.vault);
    const lines = await warningsOf(async () => {
      const res = await h.call("brain_write_batch", {
        operations: [{ op: "append_note", path: "Notes/two.md", content: "more" }],
      });
      expect([res.isError, res.text]).toEqual([false, expect.any(String)]);
    });
    expectOneWarning(lines, doc);
  });

  test("the owner gate of a write batch create that names another owner", async () => {
    const h = harness("schema_version: 1\nintegrity:\n  owner_scope_writes: fail\n");
    const doc = writeDocument(h.vault);
    const lines = await warningsOf(async () => {
      const res = await h.call("brain_write_batch", {
        operations: [
          {
            op: "create_note",
            path: "Notes/three.md",
            content: "body",
            frontmatter: { owner: "someone-else" },
          },
        ],
      });
      expect(res.isError).toBe(true);
      expect(res.text).toContain("owner");
    });
    expectOneWarning(lines, doc);
  });

  test("the deny consult of receipt compaction on both surfaces", async () => {
    for (const surface of ["mcp", "cli"] as const) {
      const h = harness();
      seedLedger(h.vault);
      const doc = writeDocument(h.vault);
      const shard = "continuity:2026-08.jsonl";
      // oxlint-disable-next-line no-await-in-loop -- one surface at a time
      const lines = await warningsOf(async () => {
        if (surface === "mcp") {
          const res = await h.call("brain_receipts", {
            mode: "compact",
            shards: [shard],
            apply: true,
            expect: 5,
          });
          expect([surface, res.isError]).toEqual([surface, false]);
          return;
        }
        const res = await runCli(
          ["brain", "receipts", "compact", "--shard", shard, "--apply", "--expect", "5"],
          { env: { OPEN_SECOND_BRAIN_CONFIG: h.configPath } },
        );
        expect([surface, res.returncode]).toEqual([surface, 0]);
        process.stderr.write(res.stderr);
      });
      expectOneWarning(lines, doc);
    }
  });

  test("the deny consult of a schema apply on both surfaces", async () => {
    for (const surface of ["mcp", "cli"] as const) {
      const h = harness(SCHEMA_YAML);
      const doc = writeDocument(h.vault);
      const mutation = { op: "add_type", category: "preference_types", token: ADDED_TYPE };
      // oxlint-disable-next-line no-await-in-loop -- one surface at a time
      const lines = await warningsOf(async () => {
        if (surface === "mcp") {
          const res = await h.call("schema_apply_mutations", { mutations: [mutation] });
          expect([surface, res.isError]).toEqual([surface, false]);
          return;
        }
        const res = await runCli(
          ["brain", "schema", "apply", "--mutation", JSON.stringify(mutation), "--json"],
          { env: { OPEN_SECOND_BRAIN_CONFIG: h.configPath } },
        );
        expect([surface, res.returncode]).toEqual([surface, 0]);
        process.stderr.write(res.stderr);
      });
      expectOneWarning(lines, doc);
    }
  });

  test("the deny consult of an ingest and of the removal of its source", async () => {
    const h = harness();
    mkdirSync(join(h.vault, "Articles"), { recursive: true });
    writeFileSync(join(h.vault, "Articles", "eth.md"), "bytes of the source\n", "utf8");
    const doc = writeDocument(h.vault);
    const ingested = await warningsOf(async () => {
      const res = await h.call("brain_ingest_source", {
        source_path: "Articles/eth.md",
        summary: "A scaling overview.",
        entities: [{ category: "concept", name: "Rollups" }],
      });
      expect([res.isError, res.text]).toEqual([false, expect.any(String)]);
    });
    expectOneWarning(ingested, doc);

    // A second vault, so the removal is the first read of its document.
    const r = harness();
    mkdirSync(join(r.vault, "Articles"), { recursive: true });
    writeFileSync(join(r.vault, "Articles", "eth.md"), "bytes of the source\n", "utf8");
    const first = await r.call("brain_ingest_source", {
      source_path: "Articles/eth.md",
      summary: "A scaling overview.",
      entities: [{ category: "concept", name: "Rollups" }],
    });
    expect(first.isError).toBe(false);
    const removalDoc = writeDocument(r.vault);
    const removed = await warningsOf(async () => {
      const res = await r.call("brain_delete_by_source", {
        source_file: "Articles/eth.md",
        confirm: true,
      });
      expect([res.isError, res.text]).toEqual([false, expect.any(String)]);
    });
    expectOneWarning(removed, removalDoc);
  });

  test("the deny consult of a document retirement", async () => {
    const h = harness();
    seedRetirePair(h.vault);
    const doc = writeDocument(h.vault);
    const scan = await h.call("brain_hygiene", { mode: "scan", detectors: ["document-dedup"] });
    const findings = (
      scan.structured as { findings: Array<{ id: string; proposed_action: string }> }
    ).findings;
    const finding = findings.find((f) => f.proposed_action === "retire");
    if (finding === undefined) throw new Error("the fixture produced no retire finding");
    const lines = await warningsOf(async () => {
      const res = await h.call("brain_hygiene", {
        mode: "apply",
        detectors: ["document-dedup"],
        ids: [finding.id],
      });
      expect(res.isError).toBe(false);
      expect((res.structured as { errors: unknown[] }).errors).toEqual([]);
    });
    expectOneWarning(lines, doc);
  });

  test("the owner gate of a preference write that names its owner", async () => {
    const h = harness();
    const doc = writeDocument(h.vault);
    const lines = await warningsOf(() => {
      writePreferenceTxn(
        h.vault,
        {
          slug: "named-owner",
          topic: "named-owner",
          principle: "Name the owner of a rule.",
          created_at: "2026-12-01T00:00:00Z",
          unconfirmed_until: "2026-12-08T00:00:00Z",
          status: "unconfirmed",
          evidenced_by: [],
          owner: "tester",
        },
        [],
        {
          policy: testRulePolicy,
          overwrite: false,
          platformDirsEnv: processDirsEnv(),
          configPath: h.configPath,
          warn: permissionWarningSinkFor(h.vault, h.configPath),
        },
      );
    });
    expectOneWarning(lines, doc);
  });
});

function seedLedger(vault: string): void {
  const lines: string[] = [];
  for (let i = 0; i < 5; i += 1) {
    const createdAt = `2026-08-0${i + 1}T12:00:0${i}Z`;
    lines.push(
      `${JSON.stringify({
        schema: "o2b.continuity.v1",
        id: `ctn_${createdAt.replace(/[^0-9]/g, "").slice(0, 14)}_recall_telemetry`,
        kind: "recall_telemetry",
        createdAt,
        sourceRefs: [],
        payload: {},
        private: false,
        redacted: false,
      })}\n`,
    );
  }
  mkdirSync(continuityLogDir(vault), { recursive: true });
  mkdirSync(metricsDir(vault), { recursive: true });
  writeFileSync(join(continuityLogDir(vault), "2026-08.jsonl"), lines.join(""), "utf8");
}

function seedRetirePair(vault: string): void {
  mkdirSync(join(vault, "Brain", "sources"), { recursive: true });
  mkdirSync(join(vault, "imports"), { recursive: true });
  const body =
    "Collect the latency metrics before optimizing the render loop and archive the traces";
  for (const [slug, tail, createdAt] of [
    ["a", "weekly", "2026-01-01T00:00:00Z"],
    ["b", "daily", "2026-02-01T00:00:00Z"],
  ] as const) {
    writeFileSync(join(vault, "imports", `${slug}.md`), `${slug} source bytes\n`, "utf8");
    writeFileSync(
      join(vault, "Brain", "sources", `src-${slug}.md`),
      [
        "---",
        "kind: brain-source",
        `source_path: imports/${slug}.md`,
        `source_hash: ${"a".repeat(64)}`,
        "tags: [brain, brain/source]",
        `created_at: ${createdAt}`,
        "---",
        "",
        `${body} ${tail}`,
        "",
      ].join("\n"),
      "utf8",
    );
  }
}
