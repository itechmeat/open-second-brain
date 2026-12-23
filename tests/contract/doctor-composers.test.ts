/**
 * The two composers of what the doctor takes from other modules, the one of
 * the commands and the one of the tools: each member is the binding of the
 * module that declares it. The doctor refuses a missing member, but it
 * cannot tell a function of another meaning from the real one.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import * as commands from "../../src/cli/brain/helpers.ts";
import { openBoard } from "../../src/core/board/index.ts";
import { openLinkGraph } from "../../src/core/brain/link-graph/index.ts";
import { openNotes } from "../../src/core/brain/notes/index.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { openClaims } from "../../src/core/claims/index.ts";
import { resolveVault } from "../../src/core/config.ts";
import { openDecisionModel } from "../../src/core/decision-model/index.ts";
import { openDream } from "../../src/core/dream/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { openStoreMigration } from "../../src/core/store-migration/index.ts";
import { openTopics } from "../../src/core/topics/index.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";
import { openView } from "../../src/core/view/index.ts";
import * as tools from "../../src/mcp/rule-claims-operations.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

type Members = Readonly<object>;

const settings = openPolicy({ vault: null, configPath: "unused" });
const notes = await openNotes().groups("markers", "pageIds", "recordReads");

/** The binding of every member, by the module that declares it. */
const OWNERS: Readonly<Record<string, Members>> = {
  rules: await openRules().groups(
    "diagnosticReads",
    "diagnosticWork",
    "dreamScan",
    "pages",
    "pageRecords",
    "preferences",
    "signals",
  ),
  claims: await openClaims().diagnosticReads(),
  search: await openSearch().diagnostics(),
  upkeep: await openUpkeep().groups("payloads", "staleDependencies", "storageSizes"),
  storeMigration: await openStoreMigration().groups("diagnostics", "report", "sizes"),
  dream: await openDream().diagnostics(),
  topics: await openTopics().groups("titles", "viewWriter"),
  board: await openBoard().groups("names", "health"),
  view: await openView().writerFacts(),
  decisionModel: await openDecisionModel().groups("config", "egress"),
  links: await openLinkGraph().groups("backlinks", "sessionRefs"),
  notes: { ...notes, markerGrammar: notes.MARKDOWN_MARKER_GRAMMAR },
  settings: { ...(await settings.diagnosticSettings()), ...(await settings.diagnosticSignals()) },
  config: { resolveVault },
};

const COMPOSERS = {
  commands: {
    ...(await commands.doctorReadOperations()),
    ...(await commands.doctorRepairOperations()),
  },
  tools: { ...(await tools.doctorReadOperations()), ...(await tools.doctorRepairOperations()) },
} as const;

/**
 * Whether `value` is what `owner` declares as `name`. The settings handle
 * makes its functions anew for each opening, so two openings share the code
 * of a function and not the function.
 */
function declares(owner: string, name: string, value: unknown): boolean {
  const own = (OWNERS[owner] as Readonly<Record<string, unknown>>)[name];
  if (own === undefined) return false;
  if (owner !== "settings" || typeof own !== "function") return own === value;
  return typeof value === "function" && String(value) === String(own);
}

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

for (const [composer, operations] of Object.entries(COMPOSERS)) {
  test(`the ${composer} hand over the binding each module declares`, () => {
    const members = Object.entries(operations);
    expect(members.length).toBeGreaterThan(100);
    const foreign = members
      .filter(([name, value]) => !Object.keys(OWNERS).some((owner) => declares(owner, name, value)))
      .map(([name]) => name);
    expect(foreign).toEqual([]);
  });

  test(`the settings the ${composer} hand over are those of the vault`, () => {
    env = makeStoreEnv("o2b-doctor-composers-");
    mkdirSync(join(env.vault, "Brain"), { recursive: true });
    writeFileSync(
      join(env.vault, "Brain", "_brain.yaml"),
      "schema_version: 1\n\nhealth:\n  stale_claim_max_age_days: 7\n",
    );
    const { loadBrainConfig, loadBrainConfigDetailedAt, resolveHealth } = operations;
    const read = [
      loadBrainConfig(env.vault, env.configPath),
      loadBrainConfigDetailedAt(env.vault, env.configPath).config,
    ];
    for (const config of read) {
      expect(resolveHealth(config).stale_claim_max_age_days).toBe(7);
    }
  });
}
