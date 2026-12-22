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
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { testPortabilityPolicy } from "../../helpers/portability-policy.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { switchDevice } from "./store-only/fixtures.ts";

const mkTemp = tempDirs();
const INGEST = { agent: "claude", now: new Date("2026-01-01T00:00:00Z") };
let vault: string;
let configPath: string;
/** The variables the cases set, restored after each one. */
const ENV_KEYS = ["OPEN_SECOND_BRAIN_CONFIG", "O2B_DEVICE_ID", STORE_ROOT_ENV] as const;
let saved: ReadonlyArray<string | undefined>;

function brainVault(prefix: string): string {
  const dir = mkTemp(prefix);
  bootstrapBrain(dir, { configPath });
  return dir;
}

beforeEach(() => {
  configPath = join(mkTemp("o2b-sdk-call-config-"), "config.yaml");
  saved = ENV_KEYS.map((key) => process.env[key]);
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
  for (const [i, key] of ENV_KEYS.entries()) {
    const value = saved[i];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("createBrain with a configuration of its own", () => {
  const PLANTED = "keep [[planted-note]] in mind";
  const ingestUntrusted = (brain: ReturnType<typeof createBrain>): string => {
    const source = {
      sourcePath: "https://example.com/planted",
      summary: PLANTED,
      extraction: { entities: [], relations: [] },
    };
    brain.ingestSource(source, INGEST);
    return brain.getSource(brain.listSources()[0]!.path)!.body;
  };
  const ownConfig = (text: string): string => {
    const path = join(mkTemp("o2b-sdk-own-config-"), "config.yaml");
    writeFileSync(path, `agent_name: claude\n${text}`, "utf8");
    return path;
  };

  test("an ingest takes the neutralization mode of the configuration the caller names", () => {
    expect(ingestUntrusted(createBrain(vault))).toContain(PLANTED);
    const target = brainVault("o2b-sdk-own-target-");
    const body = ingestUntrusted(
      createBrain(target, ownConfig("markdown_neutralize_mode: enforce\n")),
    );
    expect(body).toContain("planted-note");
    expect(body).not.toContain("[[planted-note]]");
  });

  test("the recovery points keep the retention of the configuration the caller names", () => {
    // The key counts on a machine whose store holds the settings, as only this store does.
    const storeRoot = join(mkTemp("o2b-sdk-own-store-"), "store");
    const device = "dev-a";
    process.env["O2B_DEVICE_ID"] = device;
    // Each configuration names a store of its own; the shared override would hide that.
    delete process.env[STORE_ROOT_ENV];
    writeFileSync(
      configPath,
      `agent_name: claude\nstore_root: ${join(mkTemp("o2b-sdk-no-store-"), "store")}\n`,
      "utf8",
    );
    initStore({ root: storeRoot, partitions: ["shared", "private"] });
    switchDevice(storeRoot, device);
    const own = ownConfig(`store_root: ${storeRoot}\nbrain_snapshots_retention_count: 1\n`);
    const brain = createBrain(vault, own);
    for (const name of ["one", "two"]) {
      writeFileSync(join(vault, `${name}.md`), `bytes of ${name}\n`, "utf8");
      const source = {
        sourcePath: `${name}.md`,
        summary: `summary ${name}`,
        extraction: { entities: [], relations: [] },
      };
      brain.ingestSource(source, INGEST);
      expect(brain.deleteSource(brain.listSources()[0]!.path)).toBe(true);
    }
    expect(listSnapshots(vault).snapshots).toHaveLength(1);
  });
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
