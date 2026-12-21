import { decisionThresholdsPathFor } from "../../../src/core/decision-model/config.ts";
import { resolveNamedSecret } from "../../../src/core/brain/secrets/index.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * `verifyTensions` on a store-only machine: the tension page is a store
 * record with no file behind it, so its visibility is read from the
 * record. A shared tension still gets a verdict; a private one is still
 * never sent.
 */

import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { NoteContradictionFinding } from "../../../src/core/paths/index.ts";
import { listTensions, persistTension } from "../../../src/core/claims/tensions.ts";
import { verifyTensions } from "../../../src/core/claims/tension-verdicts.ts";
import { activeDecisionConfig } from "../../helpers/fake-decision-provider.ts";
import { FakeChoiceProvider } from "../../helpers/fake-choice-decision.ts";
import { switchDevice } from "../brain/fixtures/memory-twins.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { resolveAgentName } from "../../../src/core/config.ts";
import { tensionNoteWalk } from "../../../src/core/brain/notes/note-walk.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function note(vault: string, rel: string, body: string): void {
  const abs = join(vault, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, ["---", "title: t", "---", "", body, ""].join("\n"));
}

const finding: NoteContradictionFinding = {
  aId: "notes/spaces.md",
  bId: "notes/tabs.md",
  subject: "tabs use",
  jaccard: 0.6,
  aSign: "negative",
  bSign: "positive",
  aQuote: "Never use tabs.",
  bQuote: "Always use tabs.",
  action: "ask_user",
};

test("a shared tension held in the store is verified on a switched machine", async () => {
  env = makeStoreEnv("o2b-tension-verify-store-", { dualWrite: false });
  switchDevice(env);
  const vault = env.vault;
  note(vault, "notes/tabs.md", "Always use tabs.");
  note(vault, "notes/spaces.md", "Never use tabs.");
  const { record } = persistTension(vault, finding, { resolveAgentName, agent: "tester" });
  const config = activeDecisionConfig({
    vault,
    uses: { ...activeDecisionConfig().uses, rerank: "off", tension: "enforce" },
  });
  const provider = new FakeChoiceProvider(() => ({ choice: "contradicts", p: 0.9 }));
  const out = await verifyTensions(vault, listTensions(vault), {
    policy: testRulePolicy,
    noteWalk: tensionNoteWalk(testRulePolicy),
    configPath: defaultConfigPath(),
    markSource: processDirsEnv(),
    protectToOwner: restrictToOwner,
    config,
    provider,

    env: process.env,
    resolveSecret: resolveNamedSecret,
    thresholdsPath: decisionThresholdsPathFor(process.env, defaultConfigPath()),
  });
  expect(out.available).toBe(true);
  const row = out.rows.find((r) => r.item.slug === record.slug)!;
  expect(row.verdict?.verdict).toBe("contradicts");
  expect(JSON.stringify(provider.requests)).toContain("Never use tabs.");
});
