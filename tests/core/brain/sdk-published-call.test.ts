/**
 * The published call of the in-process SDK, `createBrain(vault)`: the
 * package ships the file, so code written against a released version names
 * the vault and nothing else. Every method answers through the product's
 * own operations and the configuration the process discovers.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createBrain } from "../../../src/core/brain/sdk.ts";
import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { listSnapshots } from "../../../src/core/snapshots/snapshot.ts";
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { testPortabilityPolicy } from "../../helpers/portability-policy.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const INGEST = { agent: "claude", now: new Date("2026-01-01T00:00:00Z") };
let vault: string;
let configPath: string;
let saved: string | undefined;

function brainVault(prefix: string): string {
  const dir = mkTemp(prefix);
  bootstrapBrain(dir, { configPath });
  return dir;
}

beforeEach(() => {
  configPath = join(mkTemp("o2b-sdk-call-config-"), "config.yaml");
  saved = process.env["OPEN_SECOND_BRAIN_CONFIG"];
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
  writeFileSync(configPath, "agent_name: claude\n", "utf8");
  vault = brainVault("o2b-sdk-call-");
  writeFileSync(join(vault, "Note.md"), "---\ntitle: Note\n---\nlinks [[Other]].\n", "utf8");
  writeFileSync(
    join(vault, "Brain", "preferences", "pref-tabs.md"),
    [
      "---",
      "kind: brain-preference",
      "id: pref-tabs",
      "created_at: 2026-01-01T00:00:00Z",
      "unconfirmed_until: 2026-01-15T00:00:00Z",
      "_confirmed_at: 2026-01-10T00:00:00Z",
      "_evidenced_by: []",
      "tags: [brain, brain/preference, brain/topic/tabs]",
      "topic: tabs",
      "principle: Use tabs",
      "_status: confirmed",
      "---",
      "",
      "Use tabs",
      "",
    ].join("\n"),
    "utf8",
  );
});

afterEach(() => {
  if (saved === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = saved;
});

describe("createBrain with the vault alone", () => {
  test("the exports carry the rules, as with operations the caller passes", () => {
    const brain = createBrain(vault);
    const passed = createBrain(vault, configPath, () => SNAPSHOT_GATE, testPortabilityPolicy);
    const json = brain.exportPreferencesJson();
    expect(json.preferences.map((row) => row.id)).toEqual(["pref-tabs"]);
    expect(json.preferences).toEqual(passed.exportPreferencesJson().preferences);
    expect(brain.exportPreferencesLlmsTxt()).toContain("pref-tabs");
    expect(brain.exportPreferencesLlmsTxtDetailed().omitted).toEqual([]);
    expect(brain.exportBank().preferences).toEqual(passed.exportBank().preferences);
    expect(brain.exportGraph()).toEqual(passed.exportGraph());
    expect(brain.buildOkfBundle().files.length).toBeGreaterThan(0);
  });

  test("the imports run without options and restore a rule as a fresh trial", () => {
    const bundle = createBrain(vault).exportBank();
    const target = brainVault("o2b-sdk-call-target-");
    const result = createBrain(target).importBank(bundle);
    expect(result.graph.created).toContain("Note.md");
    expect(result.preferences.demotedToUnconfirmed).toEqual(["pref-tabs"]);
    const graphOnly = brainVault("o2b-sdk-call-graph-");
    expect(createBrain(graphOnly).importGraph(bundle.graph).created).toContain("Note.md");
  });

  test("a source and a note are written with the released options, and a deletion takes a snapshot", () => {
    const brain = createBrain(vault);
    mkdirSync(join(vault, "Articles"), { recursive: true });
    writeFileSync(join(vault, "Articles", "x.md"), "bytes of x\n", "utf8");
    const source = {
      sourcePath: "Articles/x.md",
      summary: "summary x",
      extraction: { entities: [], relations: [] },
    };
    expect(brain.ingestSource(source, INGEST).created).toBe(true);
    const id = brain.listSources()[0]!.path;
    expect(brain.getSource(id)!.body).toContain("summary x");
    const before = listSnapshots(vault).snapshots.length;
    expect(brain.deleteSource(id)).toBe(true);
    expect(listSnapshots(vault).snapshots.length - before).toBe(1);
    expect(brain.createNote({ path: "Notes/Sdk.md", content: "via sdk" }).created).toBe(true);
    expect(existsSync(join(vault, "Notes/Sdk.md"))).toBe(true);
    expect(readFileSync(join(vault, "Notes/Sdk.md"), "utf8")).toContain("via sdk");
  });

  test("an operation named with no value is refused by name, not replaced", () => {
    const policy = { storeMemoryPages: undefined } as never;
    const brain = createBrain(vault, configPath, () => SNAPSHOT_GATE, policy);
    expect(() => brain.exportPreferencesJson()).toThrow(/storeMemoryPages/);
  });

  for (const member of [
    "assertStagedTargetsAtReach",
    "listPendingPages",
    "stageForReview",
    "markerGrammar",
  ]) {
    test(`an ingest without ${member} is refused by name and writes no source`, () => {
      writeFileSync(join(vault, "x.md"), "bytes of x\n", "utf8");
      const policy = { [member]: undefined } as never;
      const brain = createBrain(vault, configPath, () => SNAPSHOT_GATE, policy);
      const source = {
        sourcePath: "x.md",
        summary: "summary x",
        extraction: { entities: [], relations: [] },
      };
      let refusal: unknown;
      try {
        brain.ingestSource(source, INGEST);
      } catch (err) {
        refusal = err;
      }
      expect(refusal).toBeInstanceOf(TypeError);
      expect((refusal as Error).message).toContain(member);
      expect(brain.listSources()).toEqual([]);
    });
  }
});
