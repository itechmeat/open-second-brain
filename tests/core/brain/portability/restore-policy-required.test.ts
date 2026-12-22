/**
 * A preference restore takes its policy operations from the caller. A
 * caller that passes none, or a value without one of the members the restore
 * reads, is refused by name before any read or write: a missing member is
 * never read as a refused row or as a default that lets a row land.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { brainDirs } from "../../../../src/core/brain/paths.ts";
import {
  PREFERENCE_RESTORE_MEMBERS,
  restorePreferences,
} from "../../../../src/core/brain/portability/preference-restore.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { tempDirs } from "../../../helpers/temp-dir.ts";
import { testPortabilityPolicy } from "../../../helpers/portability-policy.ts";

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

/** The vault of the last {@link restoreWith} call, for a call that throws. */
let lastVault = "";

const preferencesOf = (vault: string): ReadonlyArray<string> =>
  readdirSync(brainDirs(vault).preferences);

function restoreWith(policy: unknown): {
  restored: ReadonlyArray<string>;
  failed: ReadonlyArray<string>;
} {
  const root = mkTemp("o2b-restore-policy-");
  const vault = join(root, "vault");
  mkdirSync(brainDirs(vault).preferences, { recursive: true });
  mkdirSync(brainDirs(vault).log, { recursive: true });
  lastVault = vault;
  const configPath = join(root, "config.yaml");
  writeFileSync(configPath, `vault: ${vault}\nagent_name: restore-probe\n`);
  const result = restorePreferences(vault, [ROW], {
    policy: policy as typeof testPortabilityPolicy,
    platformDirsEnv: processDirsEnv(),
    configPath,
    now: () => new Date("2026-06-01T00:00:00Z"),
  });
  return {
    restored: result.restored,
    failed: result.failed.map((failure) => failure.detail),
  };
}

describe("a restore without the operations it reads", () => {
  test("no policy value is refused before any write", () => {
    expect(() => restoreWith(undefined)).toThrow("missing the policy value");
    expect(preferencesOf(lastVault)).toEqual([]);
  });

  for (const member of PREFERENCE_RESTORE_MEMBERS) {
    test(`a value without ${member} is refused by name, and nothing is written`, () => {
      const lacking: Record<string, unknown> = { ...testPortabilityPolicy };
      delete lacking[member];
      expect(() => restoreWith(lacking)).toThrow(
        new TypeError(`restorePreferences requires the policy operation ${member} from the caller`),
      );
      expect(preferencesOf(lastVault)).toEqual([]);
    });
  }

  test("the complete policy restores the row", () => {
    const outcome = restoreWith(testPortabilityPolicy);
    expect(outcome.restored).toEqual(["pref-carried-rule"]);
    expect(outcome.failed).toEqual([]);
  });
});

describe("the trial window of a restored rule", () => {
  const window = (days: unknown) => ({
    ...testPortabilityPolicy,
    loadBrainConfig: () => ({ dream: { unconfirmed_window_days: days } }),
  });
  const untilOf = (vault: string): string =>
    /unconfirmed_until: "?([^"\n]+)/u.exec(
      readFileSync(join(brainDirs(vault).preferences, "pref-carried-rule.md"), "utf8"),
    )![1]!;

  test("a window that is no positive integer is refused before any write", () => {
    for (const days of [0, -1, 1.5, Number.NaN, "14", null]) {
      expect(() => restoreWith(window(days))).toThrow(RangeError);
      expect(preferencesOf(lastVault)).toEqual([]);
    }
  });

  test("a confirmed row lands on trial for the window the settings name", () => {
    expect(restoreWith(window(3)).restored).toEqual(["pref-carried-rule"]);
    expect(untilOf(lastVault)).toBe("2026-06-04T00:00:00Z");
  });

  test("settings that cannot be loaded give the shipped window", () => {
    const failing = {
      ...testPortabilityPolicy,
      loadBrainConfig: () => {
        throw new Error("no settings here");
      },
    };
    expect(restoreWith(failing).restored).toEqual(["pref-carried-rule"]);
    expect(untilOf(lastVault)).toBe("2026-06-15T00:00:00Z");
  });
});
