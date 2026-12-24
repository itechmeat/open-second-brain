/**
 * Every use that hands page text to a reranker or a decision model, asked with
 * a page whose visibility cannot be told: an endpoint on another machine gets
 * nothing of it, one on this machine gets what it always got.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openDoctor } from "../../../src/core/brain/doctor/index.ts";
import { openNotes } from "../../../src/core/brain/notes/index.ts";
import { resolveNamedSecret } from "../../../src/core/brain/secrets/index.ts";
import { openClaims } from "../../../src/core/claims/index.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import {
  openDecisionModel,
  type DecisionModelUse,
  type ResolvedDecisionModelConfig,
} from "../../../src/core/decision-model/index.ts";
import { createRecallInjectDecisionFilter } from "../../../src/core/delivery/recall-inject-decision.ts";
import {
  loadMarkdownNeutralizeMode,
  processDirsEnv,
  restrictToOwner,
} from "../../../src/core/runtime/index.ts";
import { openSearch, type ResolvedRerankConfig } from "../../../src/core/search/index.ts";
import { buildSkillAttachmentWithDecision } from "../../../src/core/surface/skill-attach-decision.ts";
import { discoverSkills } from "../../../src/core/surface/skills.ts";
import { withOperationPrivacy } from "../../../src/core/store/operation-scope.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { openUpkeep } from "../../../src/core/upkeep/index.ts";
import { diagnosticHost } from "../../helpers/diagnostic-host.ts";
import { doctorRulePolicy } from "../../helpers/doctor-policy.ts";
import { FAKE_PROVIDER_KEY } from "../../helpers/fake-credentials.ts";
import { FakeChoiceProvider } from "../../helpers/fake-choice-decision.ts";
import { activeDecisionConfig } from "../../helpers/fake-decision-provider.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { pageSendVisibility } from "../../../src/core/sources/reach-view.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv } from "../store/fixtures/store-env.ts";
import { aliasVerdictPort, dedupVerdictPort, hygieneScanPort } from "../../helpers/upkeep-ports.ts";

const { indexVault, search, rerankFitCheck } = await openSearch().groups(
  "index",
  "search",
  "bench",
);
const { decisionThresholdsPathFor, pageEgressFacts } = await openDecisionModel().groups(
  "config",
  "advisory",
);
const { listTensions, loadSchemaPack, suggestNoteLabels, upsertEntity, verifyTensions } =
  await openClaims().groups(
    "entities",
    "labelSuggest",
    "schemaPack",
    "tensions",
    "tensionVerdicts",
  );
const { annotateEntityAliasIssues, runDoctor } = await openDoctor().groups("pass", "aliasVerdicts");
const { annotateDedupFindings, runHygieneScan } = await openUpkeep().groups(
  "hygieneScan",
  "hygieneVerdicts",
);
const { writePreference: storePreference } = await openRules().preferences();
const { tensionNoteWalk } = await openNotes().groups("walk");
const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();

const HOSTED = "https://model.invalid/v1";
const LOOPBACK = "http://127.0.0.1:9/v1";
const ENTITY_DEDUP = "OPEN_SECOND_BRAIN_ENTITY_SEMANTIC_DEDUP_ENABLED";
const ENTITY_THRESHOLD = "OPEN_SECOND_BRAIN_ENTITY_SEMANTIC_DEDUP_LEXICAL_THRESHOLD";
const UNCLEAR = '"visibility": private';

let made: ReturnType<typeof createTempVault>;
let vault: string;
let bodies: string[];
let fetchDouble: Mock<typeof fetch>;
let provider: FakeChoiceProvider;

beforeEach(() => {
  made = createTempVault("priv-senders");
  vault = made.vault;
  mkdirSync(join(vault, "Brain", "log"), { recursive: true });
  provider = new FakeChoiceProvider((_id, options) => ({ choice: options[0]!, p: 0.9 }));
  bodies = [];
  fetchDouble = spyOn(globalThis, "fetch").mockImplementation((async (
    _url: unknown,
    init?: RequestInit,
  ) => {
    bodies.push(String(init?.body));
    return new Response("busy", { status: 400 });
  }) as unknown as typeof fetch);
});

afterEach(() => {
  fetchDouble.mockRestore();
  made.cleanup();
});

/** Everything that was handed to a model or an endpoint. */
const handedOver = (): string => JSON.stringify(provider.requests) + bodies.join("\n");

function modelAt(baseUrl: string, use: DecisionModelUse): ResolvedDecisionModelConfig {
  const uses = { ...activeDecisionConfig().uses, rerank: "off", [use]: "enforce" };
  return activeDecisionConfig({ vault, baseUrl, uses, configuredUses: uses } as never);
}

/** What every advisory use is called with. */
function advisory(baseUrl: string, use: DecisionModelUse) {
  return {
    configPath: defaultConfigPath(),
    markSource: processDirsEnv(),
    protectToOwner: restrictToOwner,
    config: modelAt(baseUrl, use),
    provider,
    env: process.env,
    resolveSecret: resolveNamedSecret,
    thresholdsPath: decisionThresholdsPathFor(process.env, defaultConfigPath()),
  };
}

function writePreference(slug: string, principle: string, extra: string[] = []): void {
  writeMd(
    vault,
    `Brain/preferences/pref-${slug}.md`,
    [
      "---",
      "kind: brain-preference",
      `id: pref-${slug}`,
      "tags: [brain, brain/preference]",
      "topic: indent",
      "_status: confirmed",
      `principle: ${principle}`,
      "created_at: 2026-01-01T00:00:00Z",
      "unconfirmed_until: 2026-01-15T00:00:00Z",
      ...extra,
      "---",
      "",
    ].join("\n"),
  );
}

async function searchWith(rerank: Partial<ResolvedRerankConfig>): Promise<void> {
  writeMd(vault, "open.md", "# Open\n\nzzfox open.\n");
  writeMd(vault, "other.md", "# Other\n\nzzfox and zzfox other.\n");
  writeMd(vault, "unclear.md", `---\n${UNCLEAR}\n---\n\nzzfox unclearmark.\n`);
  const cfg = makeConfig({
    vault,
    dbPath: made.dbPath,
    rerank: { enabled: true, model: "rerank-1", apiKey: FAKE_PROVIDER_KEY, ...rerank },
  });
  await indexVault(cfg);
  // The owner searches: a remote reader is not shown such a page at all.
  await search(cfg, {
    query: "zzfox",
    limit: 10,
    transportReach: "local",
    backgroundBuild: hostReindexStartInput(),
  });
  expect(handedOver()).toContain("zzfox open.");
}

/** Each sender, asked with an unclear page that holds `unclearmark`. */
const SENDERS: Readonly<Record<string, (baseUrl: string) => Promise<unknown>>> = {
  "the reranker": (baseUrl) => searchWith({ kind: "openai-compat", baseUrl }),

  "the decision-model reranker": async (baseUrl) => {
    const key = "PRIVATE_SENDERS_TEST_KEY";
    process.env[key] = FAKE_PROVIDER_KEY;
    try {
      const uses = { ...activeDecisionConfig().uses, rerank: "enforce" };
      const decisionModel = activeDecisionConfig({ vault, baseUrl, envKey: key, uses } as never);
      await searchWith({ kind: "decision-model", baseUrl: null, decisionModel });
    } finally {
      delete process.env[key];
    }
  },

  "the rerank-fit probe": async (baseUrl) => {
    writeMd(vault, "open.md", "# Open\n\nzzfox open.\n");
    writeMd(vault, "other.md", "# Other\n\nzzfox and zzfox other.\n");
    writeMd(vault, "unclear.md", `---\n${UNCLEAR}\n---\n\nzzfox unclearmark.\n`);
    const cfg = makeConfig({
      vault,
      dbPath: made.dbPath,
      rerank: {
        enabled: true,
        kind: "openai-compat",
        baseUrl,
        model: "rerank-1",
        apiKey: FAKE_PROVIDER_KEY,
      },
    });
    await indexVault(cfg);
    await rerankFitCheck(cfg, { queries: ["zzfox"], topK: 50 });
    expect(handedOver()).toContain("zzfox open.");
  },

  "the recall filter": async (baseUrl) => {
    writeMd(vault, "notes/unclear.md", `---\n${UNCLEAR}\n---\nunclearmark\n`);
    writeMd(vault, "notes/open.md", "openmark\n");
    const candidate = (name: string, content: string) => ({
      path: `notes/${name}.md`,
      title: name,
      score: 1,
      searchType: "keyword" as const,
      startLine: 1,
      endLine: 2,
      content,
    });
    const filter = createRecallInjectDecisionFilter({
      config: modelAt(baseUrl, "recall_inject"),
      vault,
      provider,
      protectToOwner: restrictToOwner,
      env: process.env,
      resolveSecret: resolveNamedSecret,
    })!;
    await filter.run({
      query: "which mark",
      notes: [candidate("open", "openmark"), candidate("unclear", "unclearmark")],
      remainingMs: 5000,
    } as unknown as Parameters<typeof filter.run>[0]);
    expect(handedOver()).toContain("openmark");
  },

  "label suggestions": (baseUrl) => suggestLabels(baseUrl, "notes/unclear.md"),

  "label suggestions of a page that repeats it": async (baseUrl) => {
    writeMd(
      vault,
      "notes/copy.md",
      "---\nkind: brain-distillation\nsource_path: notes/unclear.md\n---\nunclearmark\n",
    );
    await suggestLabels(baseUrl, "notes/copy.md");
  },

  "duplicate verdicts": async (baseUrl) => {
    writePreference("tabs-a", "always indent code with tabs not spaces in every unclearmark file", [
      UNCLEAR,
    ]);
    writePreference("tabs-b", "always indent code with tabs not spaces in every unclearmark file");
    const report = runHygieneScan(vault, {
      operations: hygieneScanPort,
      now: new Date(),
      configPath: defaultConfigPath(),
    });
    expect(report.findings.length).toBeGreaterThan(0);
    await annotateDedupFindings(
      vault,
      report.findings,
      advisory(baseUrl, "dedup"),
      defaultConfigPath(),
      dedupVerdictPort,
    );
  },

  "entity alias verdicts": async (baseUrl) => {
    process.env[ENTITY_DEDUP] = "1";
    process.env[ENTITY_THRESHOLD] = "0.3";
    try {
      const paths = ["Unclearmark LLC", "Unclearmark Inc"].map(
        (name) =>
          upsertEntity(vault, {
            category: "org",
            name,
            agent: "a",
            now: new Date("2026-06-01T00:00:00Z"),
            platformDirsEnv: processDirsEnv(),
          }).entity.path,
      );
      for (const path of paths) {
        writeFileSync(path, readFileSync(path, "utf8").replace("---\n", `---\n${UNCLEAR}\n`));
      }
      const { warnings } = runDoctor(
        vault,
        {
          searchOperations,
          policy: doctorRulePolicy,
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          readIndexStamp: attestationIndexStamp,
          host: diagnosticHost,
          configPath: defaultConfigPath(),
          env: process.env,
          readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        },
        defaultConfigPath(),
      );
      const found = warnings.filter((w) => w.code === "entity-alias-candidate");
      expect(found).toHaveLength(1);
      await annotateEntityAliasIssues(
        vault,
        found,
        advisory(baseUrl, "dedup"),
        defaultConfigPath(),
        aliasVerdictPort,
      );
    } finally {
      delete process.env[ENTITY_DEDUP];
      delete process.env[ENTITY_THRESHOLD];
    }
  },

  "tension verdicts": async (baseUrl) => {
    writeMd(vault, "notes/unclear.md", `---\n${UNCLEAR}\n---\nNever use unclearmark.\n`);
    writeMd(vault, "notes/open.md", "Always use tabs.\n");
    await verifyQuote(baseUrl);
  },

  "tension verdicts of a note with a private region": async (baseUrl) => {
    writeMd(vault, "notes/unclear.md", "shell\n\n<private>something else</private>\n");
    writeMd(vault, "notes/open.md", "Always use tabs.\n");
    await verifyQuote(baseUrl);
  },

  "the choice of skills": (baseUrl) => chooseSkills(baseUrl, UNCLEAR),

  "the choice of skills, one with a privacy marker": (baseUrl) =>
    chooseSkills(baseUrl, "access: private"),

  "tension verdicts of a page with a mark of its own": async (baseUrl) => {
    writeMd(vault, "notes/unclear.md", "Never use unclearmark.\n");
    writeMd(vault, "notes/open.md", "Always use tabs.\n");
    await verifyQuote(baseUrl, UNCLEAR);
  },
};

async function suggestLabels(baseUrl: string, rel: string): Promise<void> {
  writeMd(vault, "notes/unclear.md", `---\n${UNCLEAR}\n---\nunclearmark\n`);
  const labels = "schema_version: 1\nschema:\n  labels:\n    - a=x\n    - a=y\n";
  writeMd(vault, "Brain/_brain.yaml", labels);
  await suggestNoteLabels(
    vault,
    rel,
    {
      ...advisory(baseUrl, "labels"),
      pack: loadSchemaPack(vault),
      noteVisibility: pageSendVisibility(vault),
    },
    defaultConfigPath(),
  ).catch((error: unknown) => {
    expect(String(error)).toContain("private visibility, or one that cannot be read");
  });
}

async function chooseSkills(baseUrl: string, mark: string): Promise<void> {
  const root = join(vault, "..", `${made.vault.split(/[\\/]/u).at(-1)}-skills`);
  try {
    for (const [name, about, extra] of [
      ["release-cut", "Cut a release with openmark.", ""],
      ["release-notes", "Draft the notes of a release with unclearmark.", `${mark}\n`],
      ["vault-health", "Check the health of an Obsidian vault.", ""],
      ["schema-author", "Author schema tokens and aliases.", ""],
      ["codegraph", "Answer structural code questions.", ""],
    ]) {
      const text = `---\nname: ${name}\ndescription: ${about}\n${extra}---\n\nBody.\n`;
      writeMd(root, `${name}/SKILL.md`, text);
    }
    await buildSkillAttachmentWithDecision({
      query: "cut a release and write the notes",
      skills: discoverSkills([root]),
      config: modelAt(baseUrl, "skills"),
      provider,
      protectToOwner: restrictToOwner,
      env: process.env,
      resolveSecret: resolveNamedSecret,
    });
    expect(handedOver()).toContain("openmark");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function verifyQuote(baseUrl: string, mark?: string): Promise<void> {
  writeMd(
    vault,
    "Brain/tensions/tension-tabs.md",
    [
      "---",
      "type: tension",
      ...(mark === undefined ? [] : [mark]),
      "id: tension-tabs",
      "status: open",
      "subject_a: notes/open.md",
      "subject_b: notes/unclear.md",
      'subject: "tabs use"',
      "stance_a: positive",
      "stance_b: negative",
      "jaccard: 0.6",
      'dedup_key: "tabs"',
      "detected_count: 1",
      "created_at: 2026-06-01T00:00:00Z",
      "detected_at: 2026-06-01T00:00:00Z",
      'agent: "tester"',
      "---",
      "",
      "- notes/open.md: Always use tabs.",
      "- notes/unclear.md: Never use unclearmark.",
      "",
    ].join("\n"),
  );
  await verifyTensions(vault, listTensions(vault), {
    ...advisory(baseUrl, "tension"),
    policy: testRulePolicy,
    noteWalk: tensionNoteWalk(testRulePolicy),
  } as Parameters<typeof verifyTensions>[2]);
}

describe("a page whose visibility cannot be told", () => {
  for (const [name, ask] of Object.entries(SENDERS)) {
    test(`${name}: nothing of it goes to another machine`, async () => {
      await ask(HOSTED);
      expect(handedOver().toLowerCase()).not.toContain("unclearmark");
    });

    test(`${name}: an endpoint on this machine gets it as before`, async () => {
      await ask(LOOPBACK);
      expect(handedOver().toLowerCase()).toContain("unclearmark");
    });
  }

  test("a preference from the private part of the store goes to no other machine", async () => {
    const env = makeStoreEnv("o2b-private-senders-", { legacyTree: false });
    try {
      switchDevice(env.storeRoot);
      const write = (slug: string, isPrivate: boolean) =>
        withOperationPrivacy(isPrivate, () =>
          storePreference(
            env.vault,
            {
              slug,
              topic: "indent",
              principle: `always indent code with tabs not spaces in every ${slug} file`,
              created_at: "2026-01-01T00:00:00Z",
              unconfirmed_until: "2026-01-15T00:00:00Z",
              status: "confirmed",
              evidenced_by: [],
            },
            {
              policy: testRulePolicy,
              platformDirsEnv: processDirsEnv(),
              configPath: env.configPath,
            },
          ),
        );
      write("storemark", true);
      write("openmark", false);
      write("plainmark", false);
      // The page says nothing of it: only the part of the store it lies in does.
      const stored = dedupVerdictPort.storePagesIn(
        env.vault,
        join(env.vault, "Brain", "preferences"),
      );
      expect(stored.map((page) => [page.id, page.private, page.meta["visibility"]])).toEqual([
        ["pref-openmark", false, undefined],
        ["pref-plainmark", false, undefined],
        ["pref-storemark", true, undefined],
      ]);
      const { findings } = runHygieneScan(env.vault, {
        operations: hygieneScanPort,
        now: new Date(),
        configPath: env.configPath,
      });
      expect(JSON.stringify(findings)).toContain("pref-storemark");
      const options = { ...advisory(HOSTED, "dedup"), configPath: env.configPath };
      await annotateDedupFindings(env.vault, findings, options, env.configPath, dedupVerdictPort);
      expect(handedOver()).toContain("openmark");
      expect(handedOver()).toContain("plainmark");
      expect(handedOver()).not.toContain("storemark");
    } finally {
      env.cleanup();
    }
  });

  const sentTo = (config: ResolvedDecisionModelConfig) => ({ config, env: {} });

  test("one hosted entry in the provider chain is enough", () => {
    const path = writeMd(vault, "notes/unclear.md", `---\n${UNCLEAR}\n---\nunclearmark\n`);
    const local = modelAt(LOOPBACK, "tension");
    const entry = (baseUrl: string) => ({ ...local, baseUrl });
    const chain = (...urls: string[]) =>
      ({ ...local, providers: urls.map(entry) }) as unknown as ResolvedDecisionModelConfig;
    expect(pageEgressFacts(path, sentTo(chain(LOOPBACK, LOOPBACK))).visibility).toEqual([]);
    expect(pageEgressFacts(path, sentTo(chain(LOOPBACK, HOSTED))).visibility).toBeNull();
  });

  test("the page facts say nothing of it, and take an unnamed model for a hosted one", () => {
    const path = writeMd(vault, "notes/unclear.md", `---\n${UNCLEAR}\n---\nunclearmark\n`);
    const held = { visibility: null, privateRegions: null, quotable: false };
    expect(pageEgressFacts(path)).toEqual(held);
    expect(pageEgressFacts(path, sentTo(modelAt(HOSTED, "tension")))).toEqual(held);
    expect(pageEgressFacts(path, sentTo(modelAt(LOOPBACK, "tension"))).visibility).toEqual([]);
  });

  // A note with an unclear mark counts as the owner's own text for a model on
  // this machine. What the product compiles, a log and a record are not such
  // notes: they repeat private pages without a mark that says so.
  describe("a page that repeats", () => {
    const visibilityHere = (source: string): ReadonlyArray<string> | null => {
      writeMd(vault, "notes/open.md", "Open.\n");
      const head = `type: tension\nsubject_a: "${source}"\nsubject_b: "notes/open.md"`;
      writeMd(vault, "Brain/tensions/one.md", `---\n${head}\n---\nbody\n`);
      return pageSendVisibility(vault)("Brain/tensions/one.md", false);
    };
    const unclearPage = (rel: string): void => {
      writeMd(vault, rel, `---\n${UNCLEAR}\n---\nunclearmark\n`);
    };

    test("a note goes to a model on this machine", () => {
      unclearPage("notes/unclear.md");
      expect(visibilityHere("notes/unclear.md")).toEqual([]);
    });

    test.each([
      ["a digest", "Brain/active.md"],
      ["the index of the vault", "Brain/_INDEX.md"],
      ["a list over the vault", "Brain/clusters/one.md"],
      ["a log", "Brain/log/2026-05-01.md"],
      ["a store record", ".brain-store/private/record.md"],
      ["a page outside the vault", "../outside.md"],
    ])("%s goes to none", (_what, rel) => {
      unclearPage(rel);
      try {
        expect(visibilityHere(rel)).toBeNull();
      } finally {
        rmSync(join(vault, rel));
      }
    });
  });
});
