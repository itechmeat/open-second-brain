import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
/**
 * The claim graph keeps a signal the dream pass archived (issue #195).
 *
 * Archiving moves an inbox signal into `Brain/inbox/archived/` byte for
 * byte; the claim it carries is history, not deleted, so the projection
 * reads the archive the way it reads `inbox/processed/`.
 */

import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildClaimGraph } from "../../../src/core/claims/claim-graph.ts";
import { dream } from "../../helpers/dream.ts";
import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { writeSignal } from "../../../src/core/rules/signal.ts";
import { storeRecordPages } from "../../../src/core/rules/memory-pages.ts";

// The store pages the claim graph is built from, as the command that
// builds it supplies them (`ClaimGraphStorePages`).
const claimGraphStorePages = (vault: string) => storeRecordPages(vault, { signalStates: "all" });

const NOW = new Date("2026-06-30T12:00:00Z");

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-claim-graph-archived-"));
  bootstrapBrain(vault);
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

test("a signal archived by the dream pass stays in the claim graph", () => {
  const { id } = writeSignal(
    vault,
    {
      topic: "old-claim",
      signal: "positive",
      agent: "claude",
      principle: "Principle for old-claim",
      created_at: "2026-05-01T10:00:00Z",
      date: "2026-05-01",
      slug: "old-claim",
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
  );
  expect(
    buildClaimGraph(vault, { storePages: claimGraphStorePages }).nodes.find((n) => n.id === id)
      ?.path,
  ).toBe(`Brain/inbox/${id}.md`);

  expect(
    dream(vault, { platformDirsEnv: processDirsEnv(), now: NOW, configPath: defaultConfigPath() })
      .archived_signals,
  ).toEqual([id]);

  const node = buildClaimGraph(vault, { storePages: claimGraphStorePages }).nodes.find(
    (n) => n.id === id,
  );
  expect(node?.path).toBe(`Brain/inbox/archived/${id}.md`);
  expect(node?.principle).toBe("Principle for old-claim");
});
