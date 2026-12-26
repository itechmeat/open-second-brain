import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Derived-fact synthesis with premise provenance (Knowledge Provenance suite).
 * The agent reasons the conclusion; O2B validates premises and commits the
 * derived fact with a deduced/inferred provenance level and premise links.
 * Tests cover the deterministic plumbing (provenance round-trip, premise
 * validation, trust ordering) - never model-generated reasoning text.
 */

import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { preferencePath } from "../../../src/core/brain/paths.ts";
import { writePreference, parsePreference } from "../../../src/core/rules/preference.ts";
import { deriveFact, DeriveFactError } from "../../../src/core/claims/derived-fact.ts";
import { sortByProvenanceTrust } from "../../../src/core/text/index.ts";
import type { BrainPreference } from "../../../src/core/brain/types.ts";
import { memoryPageExists } from "../../../src/core/rules/memory-pages.ts";
import { withOperationPrivacy } from "../../../src/core/store/operation-scope.ts";
import { parseFrontmatter } from "../../../src/core/vault.ts";
import { makeStoreEnv } from "../store/fixtures/store-env.ts";
import { partitionRecords, switchDevice } from "./store-only/fixtures.ts";
import { unconfirmedWindowDays } from "../../helpers/policy-capabilities.ts";

// The premise read and the preference write the caller supplies (`DeriveFactHost`).
const DERIVE_FACT_HOST = { memoryPageExists, writePreference };

let vault: string;
let configHome: string;

const NOW = new Date("2026-06-13T12:00:00Z");

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-derive-vault-"));
  configHome = mkdtempSync(join(tmpdir(), "o2b-derive-cfg-"));
  const configPath = join(configHome, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\nagent_name: claude\n`);
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configHome, { recursive: true, force: true });
});

function seedPremise(slug: string, at = vault): void {
  writePreference(
    at,
    {
      slug,
      topic: slug,
      principle: `premise ${slug}`,
      created_at: "2026-06-01T00:00:00Z",
      unconfirmed_until: "2026-07-01T00:00:00Z",
      status: "confirmed",
      evidenced_by: [],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
}

describe("provenance round-trips through write/parse", () => {
  test("an inferred level persists; absent reads as undefined (i.e. stated)", () => {
    writePreference(
      vault,
      {
        slug: "derived",
        topic: "derived-topic",
        principle: "derived rule",
        created_at: "2026-06-13T12:00:00Z",
        unconfirmed_until: "2026-07-13T12:00:00Z",
        status: "unconfirmed",
        evidenced_by: ["[[pref-a]]"],
        provenance: "inferred",
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(parsePreference(preferencePath(vault, "derived")).provenance).toBe("inferred");

    seedPremise("plain");
    expect(parsePreference(preferencePath(vault, "plain")).provenance).toBeUndefined();
  });
});

describe("deriveFact", () => {
  test("commits a derived fact with premise links and the provenance level", () => {
    seedPremise("a");
    seedPremise("b");
    const res = deriveFact(
      vault,
      {
        slug: "because-a-and-b",
        topic: "derived",
        principle: "Therefore C",
        premises: ["pref-a", "b"],
        level: "deduced",
      },
      {
        policy: testRulePolicy,
        unconfirmedWindowDays: unconfirmedWindowDays(vault, defaultConfigPath()),
        platformDirsEnv: processDirsEnv(),
        host: DERIVE_FACT_HOST,
        now: NOW,
      },
      defaultConfigPath(),
    );
    expect(res.id).toBe("pref-because-a-and-b");
    const pref = parsePreference(preferencePath(vault, "because-a-and-b"));
    expect(pref.provenance).toBe("deduced");
    expect(pref.status).toBe("unconfirmed");
    expect(pref.evidenced_by).toEqual(["[[pref-a]]", "[[pref-b]]"]);
  });

  test("rejects a missing premise with no write", () => {
    seedPremise("a");
    expect(() =>
      deriveFact(
        vault,
        { slug: "d", topic: "t", principle: "p", premises: ["pref-a", "ghost"], level: "inferred" },
        {
          policy: testRulePolicy,
          unconfirmedWindowDays: unconfirmedWindowDays(vault, defaultConfigPath()),
          platformDirsEnv: processDirsEnv(),
          host: DERIVE_FACT_HOST,
          now: NOW,
        },
        defaultConfigPath(),
      ),
    ).toThrow(DeriveFactError);
  });

  test("a missing or partial host raises TypeError, not the domain error", () => {
    seedPremise("a");
    const input = {
      slug: "d",
      topic: "t",
      principle: "p",
      premises: ["pref-a"],
      level: "inferred" as const,
    };
    expect(() =>
      deriveFact(
        vault,
        input,
        {
          policy: testRulePolicy,
          unconfirmedWindowDays: unconfirmedWindowDays(vault, defaultConfigPath()),
          platformDirsEnv: processDirsEnv(),
          host: {} as never,
          now: NOW,
        },
        defaultConfigPath(),
      ),
    ).toThrow(TypeError);
    expect(() =>
      deriveFact(
        vault,
        input,
        {
          policy: testRulePolicy,
          unconfirmedWindowDays: unconfirmedWindowDays(vault, defaultConfigPath()),
          platformDirsEnv: processDirsEnv(),
          host: { memoryPageExists: DERIVE_FACT_HOST.memoryPageExists } as never,
          now: NOW,
        },
        defaultConfigPath(),
      ),
    ).toThrow(TypeError);
  });

  test("rejects a 'stated' level (a derived fact is never operator-stated)", () => {
    seedPremise("a");
    expect(() =>
      deriveFact(
        vault,
        { slug: "d", topic: "t", principle: "p", premises: ["pref-a"], level: "stated" },
        {
          policy: testRulePolicy,
          unconfirmedWindowDays: unconfirmedWindowDays(vault, defaultConfigPath()),
          platformDirsEnv: processDirsEnv(),
          host: DERIVE_FACT_HOST,
          now: NOW,
        },
        defaultConfigPath(),
      ),
    ).toThrow(DeriveFactError);
  });
});

const mk = (
  id: string,
  provenance?: BrainPreference["provenance"],
): { id: string; provenance?: BrainPreference["provenance"] } =>
  provenance !== undefined ? { id, provenance } : { id };

describe("sortByProvenanceTrust", () => {
  test("disabled: returns the input order unchanged (byte-identical)", () => {
    const input = [mk("x", "inferred"), mk("y", "stated")];
    expect(sortByProvenanceTrust(input, false).map((r) => r.id)).toEqual(["x", "y"]);
  });

  test("enabled: ranks stated above deduced above inferred, stably", () => {
    const input = [
      mk("inf", "inferred"),
      mk("stated-implicit"),
      mk("ded", "deduced"),
      mk("stated-explicit", "stated"),
    ];
    expect(sortByProvenanceTrust(input, true).map((r) => r.id)).toEqual([
      "stated-implicit",
      "stated-explicit",
      "ded",
      "inf",
    ]);
  });
});

describe("a fact derived from a private premise", () => {
  const derive = (at: string, premises: string[], visibility?: string[]): void => {
    deriveFact(
      at,
      { slug: "therefore", topic: "derived", principle: "Therefore C", premises, level: "deduced" },
      {
        policy: testRulePolicy,
        unconfirmedWindowDays: 14,
        platformDirsEnv: processDirsEnv(),
        host: DERIVE_FACT_HOST,
        now: NOW,
        ...(visibility !== undefined ? { visibility } : {}),
      },
      defaultConfigPath(),
    );
  };
  const visibilityOf = (): unknown =>
    parseFrontmatter(preferencePath(vault, "therefore"))[0]["visibility"];

  test.each(["visibility: private", '"visibility": private'])(
    "is private, and keeps what the caller asked for: %s",
    (line) => {
      seedPremise("a");
      seedPremise("b");
      const page = preferencePath(vault, "b");
      writeFileSync(page, readFileSync(page, "utf8").replace("---\n", `---\n${line}\n`));
      derive(vault, ["a", "b"], ["team"]);
      expect(visibilityOf()).toEqual(["team", "private"]);
    },
  );

  test("stays open over open premises", () => {
    seedPremise("a");
    derive(vault, ["a"]);
    expect(visibilityOf()).toBeUndefined();
  });

  test("lands in the private part of a store-only machine", () => {
    const env = makeStoreEnv("o2b-derive-store-", { dualWrite: false });
    try {
      switchDevice(env.storeRoot);
      withOperationPrivacy(true, () => seedPremise("b", env.vault));
      seedPremise("a", env.vault);
      derive(env.vault, ["a", "b"]);
      const text = (partition: "shared" | "private"): string =>
        JSON.stringify(partitionRecords(env.storeRoot, partition));
      expect(text("private")).toContain("Therefore C");
      expect(text("shared")).toContain("premise a");
      expect(text("shared")).not.toContain("Therefore C");
    } finally {
      env.cleanup();
    }
  });
});
