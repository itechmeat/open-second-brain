/**
 * Every portability operation that takes operations of other modules names
 * a missing one before its first read or write, outside its fail-soft
 * parts: a missing reader is never an unreadable page, an empty folder or
 * a shorter plan. The restore has a file of its own
 * (`restore-policy-required.test.ts`).
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { brainDirs } from "../../../../src/core/brain/paths.ts";
import {
  exportBankBundle,
  importBankBundle,
} from "../../../../src/core/brain/portability/bundle.ts";
import {
  collectPreferenceRows,
  exportPreferencesJson,
  exportPreferencesLlmsTxt,
} from "../../../../src/core/brain/portability/export.ts";
import { importVaultGraph } from "../../../../src/core/brain/portability/graph.ts";
import {
  installKnowledgePack,
  listInstalledKnowledgePacks,
  previewKnowledgePack,
  selectKnowledgePack,
  uninstallKnowledgePack,
} from "../../../../src/core/brain/portability/knowledge-pack.ts";
import { openPortability } from "../../../../src/core/brain/portability/index.ts";
import { PREFERENCE_RESTORE_MEMBERS } from "../../../../src/core/brain/portability/preference-restore.ts";
import { aggregateSources } from "../../../../src/core/brain/portability/sources.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { SNAPSHOT_GATE } from "../../../helpers/destructive-effects.ts";
import { testPortabilityPolicy } from "../../../helpers/portability-policy.ts";
import { tempDirs } from "../../../helpers/temp-dir.ts";
import { digestVaultTree } from "../../../helpers/vault-digest.ts";

const { importOkfBundle } = await openPortability().okf();
const mkTemp = tempDirs();
type Policy = typeof testPortabilityPolicy;

const ROWS = ["legacyMemoryPage", "storeMemoryPages", "parsePreferenceMeta"];
const SOURCES = ["memoryFolderPages", "parseSignalPage"];
const VIEW = ["viewFolderRefusalWith"];
const GRAPH = [
  "loadVaultMap",
  "resolveTokens",
  "getBrainSettingAt",
  "carryOverBrainSetting",
  ...VIEW,
];
const PACK = { preferences: [], okf: { pages: [] } } as never;

const CASES: ReadonlyArray<{
  readonly name: string;
  readonly members: ReadonlyArray<string>;
  readonly run: (vault: string, policy: Policy) => unknown;
}> = [
  { name: "collectPreferenceRows", members: ROWS, run: collectPreferenceRows },
  { name: "exportPreferencesJson", members: ROWS, run: exportPreferencesJson },
  { name: "exportPreferencesLlmsTxt", members: ROWS, run: exportPreferencesLlmsTxt },
  { name: "aggregateSources", members: SOURCES, run: aggregateSources },
  {
    name: "exportBankBundle",
    members: [...ROWS, ...SOURCES],
    run: (vault, policy) => exportBankBundle(vault, { policy }),
  },
  {
    name: "importVaultGraph",
    members: GRAPH,
    run: (vault, policy) =>
      importVaultGraph(
        vault,
        { nodes: [] },
        { policy, platformDirsEnv: processDirsEnv(), configPath: join(vault, "config.yaml") },
      ),
  },
  {
    name: "importBankBundle",
    members: [...GRAPH, ...PREFERENCE_RESTORE_MEMBERS],
    run: (vault, policy) =>
      importBankBundle(
        vault,
        { schema: "1", graph: { nodes: [{ path: "Notes/New.md", title: "New" }] } },
        { policy, platformDirsEnv: processDirsEnv() },
        join(vault, "config.yaml"),
      ),
  },
  {
    name: "selectKnowledgePack",
    members: [...ROWS, "memoryPageNamed"],
    run: (vault, policy) => selectKnowledgePack(vault, ["topic:x"], { policy }),
  },
  {
    name: "previewKnowledgePack",
    members: [...ROWS, "memoryPageNamed"],
    run: (vault, policy) => previewKnowledgePack(vault, PACK, policy),
  },
  {
    name: "installKnowledgePack",
    members: ["memoryPageNamed", ...PREFERENCE_RESTORE_MEMBERS, ...VIEW],
    run: (vault, policy) =>
      installKnowledgePack(
        vault,
        PACK,
        { policy, platformDirsEnv: processDirsEnv() },
        join(vault, "config.yaml"),
      ),
  },
  {
    name: "listInstalledKnowledgePacks",
    members: ["memoryFolderPages"],
    run: listInstalledKnowledgePacks,
  },
  {
    name: "uninstallKnowledgePack",
    members: ["memoryFolderPages", ...VIEW],
    run: (vault, policy) =>
      uninstallKnowledgePack(vault, "some-pack", SNAPSHOT_GATE, {
        policy,
        platformDirsEnv: processDirsEnv(),
        configPath: join(vault, "config.yaml"),
        confirm: true,
      }),
  },
  {
    name: "importOkfBundle",
    members: VIEW,
    run: (vault, policy) =>
      importOkfBundle(vault, { pages: [] } as never, {
        policy,
        platformDirsEnv: processDirsEnv(),
        configPath: join(vault, "config.yaml"),
      }),
  },
];

function freshVault(): string {
  const vault = join(mkTemp("o2b-portability-required-"), "vault");
  mkdirSync(brainDirs(vault).preferences, { recursive: true });
  // A page no parser reads: a check inside the per-page loop would report
  // it as a failure instead of naming the missing operation.
  writeFileSync(join(brainDirs(vault).preferences, "pref-broken.md"), "no frontmatter\n");
  return vault;
}

for (const { name, members, run } of CASES) {
  describe(name, () => {
    test("refuses a missing value before any write", () => {
      const vault = freshVault();
      const before = digestVaultTree(vault);
      expect(() => run(vault, undefined as never)).toThrow("missing the policy value");
      expect(digestVaultTree(vault)).toEqual(before);
    });

    test.each([...members])("refuses a value without %s by name", (member) => {
      const vault = freshVault();
      const before = digestVaultTree(vault);
      const lacking: Record<string, unknown> = { ...testPortabilityPolicy };
      delete lacking[member];
      const call = (): unknown => run(vault, lacking as never);
      expect(call).toThrow(TypeError);
      expect(call).toThrow(`requires the policy operation ${member} from the caller`);
      expect(digestVaultTree(vault)).toEqual(before);
    });
  });
}
