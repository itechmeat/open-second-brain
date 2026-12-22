import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * In-process SDK (Brain Portability & Interop suite, Unit C).
 *
 * `createBrain(vault)` is a thin façade: every method delegates to an
 * existing core function. These tests assert the façade returns the core
 * result and that the source CRUD lifecycle works end to end through it.
 */

import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { createBrain } from "../../../src/core/brain/sdk.ts";
import { oneRecoveryPointGate } from "../../../src/core/snapshots/snapshot-gate.ts";
import { listSnapshots } from "../../../src/core/snapshots/snapshot.ts";
import { BANK_BUNDLE_SCHEMA_VERSION } from "../../../src/core/brain/portability/bundle.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { testPortabilityPolicy } from "../../helpers/portability-policy.ts";

let vault: string;
let configHome: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-sdk-vault-"));
  configHome = mkdtempSync(join(tmpdir(), "o2b-sdk-cfg-"));
  const configPath = join(configHome, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\nagent_name: claude\n`);
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configHome, { recursive: true, force: true });
});

describe("createBrain", () => {
  test("exposes the bound vault", () => {
    expect(
      createBrain(vault, defaultConfigPath(), () => SNAPSHOT_GATE, testPortabilityPolicy).vault,
    ).toBe(vault);
  });

  test("exportBank delegates to the bank exporter", () => {
    writeFileSync(join(vault, "Note.md"), "---\ntitle: Note\n---\nlinks [[Other]].\n");
    const bundle = createBrain(
      vault,
      defaultConfigPath(),
      () => SNAPSHOT_GATE,
      testPortabilityPolicy,
    ).exportBank();
    expect(bundle.schema).toBe(BANK_BUNDLE_SCHEMA_VERSION);
    expect(bundle.graph.nodes.some((n) => n.id === "Note")).toBe(true);
  });

  test("exportGraph / importGraph round-trip through the façade", () => {
    writeFileSync(join(vault, "Note.md"), "---\ntitle: Note\n---\nlinks [[Other]].\n");
    const brain = createBrain(
      vault,
      defaultConfigPath(),
      () => SNAPSHOT_GATE,
      testPortabilityPolicy,
    );
    const graph = brain.exportGraph();
    const dest = mkdtempSync(join(tmpdir(), "o2b-sdk-dest-"));
    try {
      const result = createBrain(
        dest,
        defaultConfigPath(),
        () => SNAPSHOT_GATE,
        testPortabilityPolicy,
      ).importGraph(graph, {
        platformDirsEnv: processDirsEnv(),
        mode: "skip",
      });
      expect(result.created).toContain("Note.md");
    } finally {
      rmSync(dest, { recursive: true, force: true });
    }
  });

  test("exportPreferencesJson returns the schema-versioned export", () => {
    const out = createBrain(
      vault,
      defaultConfigPath(),
      () => SNAPSHOT_GATE,
      testPortabilityPolicy,
    ).exportPreferencesJson();
    expect(out.schema).toBeDefined();
    expect(Array.isArray(out.preferences)).toBe(true);
  });

  test("each gated call builds its own gate: two deletions take two recovery points", () => {
    // The facade outlives its calls; a gate it kept would run the second
    // deletion behind the point the first one took.
    const configPath = join(configHome, "config.yaml");
    const brain = createBrain(
      vault,
      configPath,
      () => oneRecoveryPointGate(() => ({ configPath })),
      testPortabilityPolicy,
    );
    mkdirSync(join(vault, "Articles"), { recursive: true });
    for (const name of ["a", "b"]) {
      writeFileSync(join(vault, "Articles", `${name}.md`), `bytes of ${name}\n`, "utf8");
      brain.ingestSource(
        {
          sourcePath: `Articles/${name}.md`,
          summary: `summary ${name}`,
          extraction: { entities: [], relations: [] },
        },
        {
          policy: testRulePolicy,
          readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          platformDirsEnv: processDirsEnv(),
          agent: "claude",
          now: new Date("2026-01-01T00:00:00Z"),
        },
      );
    }
    const ids = brain.listSources().map((source) => source.path);
    expect(ids).toHaveLength(2);
    const before = listSnapshots(vault).snapshots.length;
    for (const id of ids) expect(brain.deleteSource(id)).toBe(true);
    expect(listSnapshots(vault).snapshots.length - before).toBe(2);
  });

  test("an ingest without options refuses by the platform directories it lacks", () => {
    const brain = createBrain(
      vault,
      defaultConfigPath(),
      () => SNAPSHOT_GATE,
      testPortabilityPolicy,
    );
    const input = { sourcePath: "Articles/x.md", summary: "summary x" };
    expect(() =>
      brain.ingestSource(
        input as never,
        undefined as unknown as Parameters<typeof brain.ingestSource>[1],
      ),
    ).toThrow("ingestSource requires the platform directories from host or entry code");
  });

  test("source CRUD lifecycle: ingest -> list -> get -> delete", () => {
    const brain = createBrain(
      vault,
      defaultConfigPath(),
      () => SNAPSHOT_GATE,
      testPortabilityPolicy,
    );
    // The source file must exist for the ingest to read as trusted
    // (GitHub #160); an absent one quarantines the entities it introduces.
    mkdirSync(join(vault, "Articles"), { recursive: true });
    writeFileSync(join(vault, "Articles", "x.md"), "bytes of x\n", "utf8");
    const res = brain.ingestSource(
      {
        sourcePath: "Articles/x.md",
        summary: "summary x",
        extraction: { entities: [{ category: "concept", name: "Topic" }], relations: [] },
      },
      {
        policy: testRulePolicy,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        platformDirsEnv: processDirsEnv(),
        agent: "claude",
        now: new Date("2026-01-01T00:00:00Z"),
      },
    );
    expect(res.created).toBe(true);

    const listed = brain.listSources();
    expect(listed.length).toBe(1);
    const id = listed[0]!.path;

    const detail = brain.getSource(id);
    expect(detail!.body).toContain("summary x");

    expect(brain.deleteSource(id)).toBe(true);
    expect(brain.listSources().length).toBe(0);
  });

  test("createNote writes a vault note through the façade", () => {
    const res = createBrain(
      vault,
      defaultConfigPath(),
      () => SNAPSHOT_GATE,
      testPortabilityPolicy,
    ).createNote({
      policy: testRulePolicy,
      path: "Notes/Sdk.md",
      platformDirsEnv: processDirsEnv(),
      frontmatter: { title: "Sdk" },
      content: "via sdk",
      configPath: defaultConfigPath(),
    });
    expect(res.created).toBe(true);
    expect(existsSync(join(vault, "Notes/Sdk.md"))).toBe(true);
  });
});
