/**
 * A preference restore takes its policy operations from the caller. A
 * caller that passes none, or a value without the members the writer
 * reads, gets every row refused and no rule written: a missing member is
 * never read as a default that lets a row land.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { brainDirs } from "../../../../src/core/brain/paths.ts";
import { restorePreferences } from "../../../../src/core/brain/portability/preference-restore.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { tempDirs } from "../../../helpers/temp-dir.ts";

const mkTemp = tempDirs();

const ROW: Readonly<Record<string, unknown>> = {
  id: "pref-carried-rule",
  topic: "writing",
  scope: null,
  status: "confirmed",
  principle: "name the artifact the rule governs",
  applied_count: 2,
  violated_count: 0,
  confidence: "medium",
  confidence_value: 0.5,
  pinned: false,
  last_evidence_at: "2026-05-03T00:00:00Z",
  created_at: "2026-05-01T00:00:00Z",
  confirmed_at: "2026-05-02T00:00:00Z",
  unconfirmed_until: "2026-05-08T00:00:00Z",
  revision: 2,
  aliases: null,
  tags: ["brain", "brain/preference", "brain/topic/writing"],
  evidenced_by: [],
  body: "",
};

function restoreWith(policy: unknown): {
  restored: ReadonlyArray<string>;
  failed: ReadonlyArray<string>;
  written: ReadonlyArray<string>;
} {
  const root = mkTemp("o2b-restore-policy-");
  const vault = join(root, "vault");
  mkdirSync(brainDirs(vault).preferences, { recursive: true });
  mkdirSync(brainDirs(vault).log, { recursive: true });
  const configPath = join(root, "config.yaml");
  writeFileSync(configPath, `vault: ${vault}\nagent_name: restore-probe\n`);
  const result = restorePreferences(vault, [ROW], {
    policy: policy as typeof testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    configPath,
  });
  return {
    restored: result.restored,
    failed: result.failed.map((failure) => failure.detail),
    written: readdirSync(brainDirs(vault).preferences),
  };
}

describe("a restore without the policy operations it reads", () => {
  test("no policy value refuses the row and writes nothing", () => {
    expect(restoreWith(undefined)).toEqual({
      restored: [],
      failed: [
        "writePreference requires its policy operations from the caller; missing the policy option",
      ],
      written: [],
    });
  });

  test("a value without the writer's members refuses the row and writes nothing", () => {
    const outcome = restoreWith({});
    expect(outcome).toMatchObject({ restored: [], written: [] });
    expect(outcome.failed).toHaveLength(1);
    expect(outcome.failed[0]).toStartWith("writePreference requires the policy operation ");
  });

  test("one missing member a new row never calls still refuses the row by its name", () => {
    expect(restoreWith({ ...testRulePolicy, mergeFrontmatterTiered: undefined })).toEqual({
      restored: [],
      failed: [
        "writePreference requires the policy operation mergeFrontmatterTiered from the caller; it is missing or not a function",
      ],
      written: [],
    });
  });

  test("the complete policy restores the row", () => {
    const outcome = restoreWith(testRulePolicy);
    expect(outcome.restored).toEqual(["pref-carried-rule"]);
    expect(outcome.failed).toEqual([]);
  });
});
