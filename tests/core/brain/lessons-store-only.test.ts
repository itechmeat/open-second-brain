import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Lessons away from the legacy tree (task 2.10, design D14 items 1 and 7):
 * on a switched machine the approvals ledger lives in the device-local
 * machine state and no byte is written under the vault; with no vault at
 * all the digest is rendered from the store into the device-local cache,
 * and a restricted reader's render leaves out what it cannot see. The
 * unswitched cases live in `lessons-promotion.test.ts`.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { appendApplyEvidence } from "../../../src/core/rules/apply-evidence.ts";
import { computeContentHash } from "../../../src/core/integrity/index.ts";
import {
  lessonsApprovalsPath,
  readLessonApprovals,
  recordLessonApproval,
  type LessonApprovalRow,
} from "../../../src/core/rules/lessons-promotion.ts";
import {
  lessonsDigestPathForRead,
  renderLessonsForReader,
} from "../../../src/core/rules/lessons.ts";
import { writePreference } from "../../../src/core/rules/preference.ts";
import { withOperationPrivacy } from "../../../src/core/store/operation-scope.ts";
import { RULES_BLOCK_ID } from "../../../src/core/install/rules-block.ts";
import { digestVaultTree } from "../../helpers/vault-digest.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { switchDevice } from "./store-only/fixtures.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

function row(prefId: string): LessonApprovalRow {
  return {
    prefId,
    decision: "approved",
    decidedAt: "2026-05-10T00:00:00Z",
    decidedBy: "yes-flag",
    approvedContentHash: computeContentHash(`principle for ${prefId}`, "backend"),
    targets: ["AGENTS.md"],
    blockId: RULES_BLOCK_ID.lessons,
    lastPromotedAt: null,
  };
}

describe("lessons on a switched machine", () => {
  test("the approvals ledger round-trips outside the vault, writing no byte under it", () => {
    env = makeStoreEnv("o2b-lessons-switched-");
    switchDevice(env.storeRoot);
    const before = digestVaultTree(env.vault);
    recordLessonApproval(env.vault, row("pref-a"));
    expect(readLessonApprovals(env.vault)).toEqual([row("pref-a")]);
    expect(lessonsApprovalsPath(env.vault).startsWith(env.vault)).toBe(false);
    expect(digestVaultTree(env.vault)).toBe(before);
  });
});

describe("lessons with no vault", () => {
  test("the digest renders into the device-local cache, and a reader sees only its pages", () => {
    env = makeStoreEnv("o2b-lessons-novault-", { legacyTree: false, configureVault: false });
    for (const slug of ["seen", "hidden"]) {
      writePreference(
        null,
        {
          slug,
          topic: slug,
          principle: `Rule ${slug}.`,
          created_at: "2026-11-01T00:00:00Z",
          unconfirmed_until: "2026-11-02T00:00:00Z",
          status: "confirmed",
          confirmed_at: "2026-11-02T00:00:00Z",
          evidenced_by: ["[[sig-x]]"],
          confidence_value: 0.9,
        },
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
      for (const artifact of ["[[a]]", "[[b]]"]) {
        appendApplyEvidence(
          null,
          {
            pref_id: `pref-${slug}`,
            artifact,
            result: "applied",
            agent: "t",
          },
          { platformDirsEnv: processDirsEnv() },
        );
      }
    }
    const path = lessonsDigestPathForRead(null, defaultConfigPath(), { policy: testRulePolicy });
    expect(path.startsWith(env.parent)).toBe(true);
    expect(path.startsWith(env.vault)).toBe(false);
    const shared = readFileSync(path, "utf8");
    expect(shared).toContain("pref-seen");
    expect(shared).toContain("pref-hidden");
    const narrowed = renderLessonsForReader(
      null,
      { policy: testRulePolicy, readable: (rel) => !rel.includes("pref-hidden") },
      defaultConfigPath(),
    );
    expect(narrowed.document).toContain("pref-seen");
    expect(narrowed.document).not.toContain("pref-hidden");
  });

  test("evidence recorded in the private partition is not counted for a remote reader", () => {
    env = makeStoreEnv("o2b-lessons-private-", { legacyTree: false, configureVault: false });
    writePreference(
      null,
      {
        slug: "quiet",
        topic: "quiet",
        principle: "Rule quiet.",
        created_at: "2026-11-01T00:00:00Z",
        unconfirmed_until: "2026-11-02T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-11-02T00:00:00Z",
        evidenced_by: ["[[sig-x]]"],
        confidence_value: 0.9,
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    withOperationPrivacy(true, () => {
      for (const artifact of ["[[a]]", "[[b]]"]) {
        appendApplyEvidence(
          null,
          {
            pref_id: "pref-quiet",
            artifact,
            result: "applied",
            agent: "t",
          },
          { platformDirsEnv: processDirsEnv() },
        );
      }
    });
    expect(
      renderLessonsForReader(null, { policy: testRulePolicy }, defaultConfigPath()).document,
    ).toContain("pref-quiet");
    expect(
      renderLessonsForReader(
        null,
        { policy: testRulePolicy, withholdsPrivate: true },
        defaultConfigPath(),
      ).document,
    ).not.toContain("pref-quiet");
  });
});
