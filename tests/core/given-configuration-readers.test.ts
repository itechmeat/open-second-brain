/**
 * The configuration an operation is given decides its brain (change
 * `given-config-path`): the receipts of a rule and of a batch, the readers
 * of a digest beside its writer, the board step of a checkpoint, and the
 * settings of the environment that keep their rank over the given file.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { evidenceFor } from "../../hooks/answer-quote-check.ts";
import { lookupKey, rememberKey } from "../../src/core/brain/idempotency-ledger.ts";
import { openNotes } from "../../src/core/brain/notes/index.ts";
import { saveSessionCheckpoint } from "../../src/core/brain/session-checkpoint.ts";
import { BRAIN_PREFERENCE_STATUS } from "../../src/core/brain/types.ts";
import { resolveVault, readDeviceId } from "../../src/core/config.ts";
import {
  operationConfigPath,
  projectsRegistryPath,
  VAULT_POINTER_FILE,
  withConfigFile,
} from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { logNoteOperation } from "../../src/mcp/rule-claims-operations.ts";
import { doctorRulePolicy as testRulePolicy } from "../helpers/doctor-policy.ts";
import { pass } from "../helpers/doctor-runs.ts";
import { brainEntries, makeTwoBrains, type TwoBrains } from "../helpers/two-brains.ts";

const rules = await openRules().groups("digests", "preferences");
const { applyWriteBatch } = await openNotes().batch();
const checkpointPolicy = { ...testRulePolicy, ...(await logNoteOperation()) };

const AT = "2026-05-15T10:00:00Z";

let b: TwoBrains;
beforeEach(() => {
  b = makeTwoBrains();
});
afterEach(() => b.cleanup());

/** The receipt of `key` in each brain. */
function receipts(key: string, namespace?: string) {
  const of = (configPath: string, vault: string) =>
    withConfigFile(configPath, () => lookupKey(vault, key, namespace));
  return {
    given: of(b.given.configPath, b.given.vault),
    other: of(b.other.configPath, b.other.vault),
  };
}

function writeRule(principle: string, key?: string) {
  return rules.writePreference(
    b.given.vault,
    {
      slug: "keyed",
      topic: "keyed",
      principle,
      created_at: AT,
      unconfirmed_until: AT,
      status: BRAIN_PREFERENCE_STATUS.confirmed,
      confirmed_at: AT,
      evidenced_by: [],
      applied_count: 0,
      violated_count: 0,
      last_evidence_at: null,
      confidence: "low",
      ...(key !== undefined ? { idempotency_key: key } : {}),
    } as never,
    {
      configPath: b.given.configPath,
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
    },
  );
}

describe("receipts of repeated requests", () => {
  test("a rule written with a key leaves its receipt in the given brain and finds it there", () => {
    const other = brainEntries(b.other);
    expect(writeRule("Keyed rule", "rule-key").deduped).toBeUndefined();
    const held = receipts("rule-key");
    expect(held.given).not.toBeNull();
    expect(held.other).toBeNull();
    expect(writeRule("Keyed rule", "rule-key").deduped).toBe(true);
    expect(brainEntries(b.other)).toEqual(other);
  });

  test("a batch with a request id leaves its receipt in the given brain and finds it there", () => {
    const batch = () =>
      applyWriteBatch(
        b.given.vault,
        [{ kind: "create_note", path: "Notes/Batch.md", content: "Batch words\n" }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: b.given.configPath,
          requestId: "batch-1",
        },
      );
    expect(batch().receipt.status).toBe("applied");
    const held = receipts("batch-1", "write_batch");
    expect(held.given).not.toBeNull();
    expect(held.other).toBeNull();
    expect(batch().receipt.status).toBe("duplicate");
  });
});

describe("a digest written with the given configuration", () => {
  const LONG = "Digest words of the given brain ".repeat(20).trim();
  let path: string;
  beforeEach(() => {
    withConfigFile(b.given.configPath, () => writeRule(LONG));
    path = rules.regenerateActive(b.given.vault, {
      policy: testRulePolicy,
      configPath: b.given.configPath,
      now: new Date(AT),
    }).path;
  });

  test("is the one the doctor check measures", () => {
    // A brain folder that holds no record is no archive, so the whole pass runs.
    mkdirSync(join(b.given.vault, "Brain"), { recursive: true });
    const { warnings } = pass(b.given, {
      policy: { ...testRulePolicy, INJECT_BUDGET_CHARS_DEFAULT: 100 as never },
    });
    expect(
      warnings.filter((issue) => issue.code === "active-budget-pressure").map(({ path: at }) => at),
    ).toEqual([path]);
  });

  test("is the one a quote is checked against", () => {
    const evidence = evidenceFor(
      b.given.vault,
      { at: 0, path: "Brain/active.md" },
      undefined,
      undefined,
      b.given.configPath,
    );
    expect(evidence.kind === "text" && evidence.text.includes(LONG)).toBe(true);
  });
});

describe("the board step of a checkpoint", () => {
  const save = (boardStep: () => Readonly<Record<string, unknown>>) =>
    withConfigFile(b.other.configPath, () => {
      const saved = saveSessionCheckpoint(b.given.vault, {
        policy: checkpointPolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        sessionId: "s-1",
        agent: "tester",
        nextSteps: ["Ship the beta"],
        createdAt: AT,
        configPath: b.given.configPath,
        boardStep,
      });
      return { board: saved.board, after: operationConfigPath() };
    });

  test("runs under the given configuration", () => {
    expect(save(() => ({ config: operationConfigPath() }))).toEqual({
      board: { config: b.given.configPath },
      after: b.other.configPath,
    });
  });

  test("keeps a scope it opens itself, and only for its own length", () => {
    const own = join(b.given.vault, "own.yaml");
    const step = () => ({
      inside: withConfigFile(own, operationConfigPath),
      afterwards: operationConfigPath(),
    });
    expect(save(step).board).toEqual({ inside: own, afterwards: b.given.configPath });
  });

  test("gives the caller its scope back when it throws", () => {
    const thrown = save(() => {
      throw new Error("no board");
    });
    expect(thrown).toEqual({ board: { failed: "no board" }, after: b.other.configPath });
  });
});

describe("settings of the environment that win over the given file", () => {
  afterEach(() => {
    delete process.env["VAULT_DIR"];
    delete process.env[STORE_ROOT_ENV];
  });

  const givenVault = (cwd = b.given.vault) =>
    withConfigFile(b.given.configPath, () => resolveVault(b.given.configPath, { cwd }));

  test("a store root", () => {
    process.env[STORE_ROOT_ENV] = b.other.store;
    const given = brainEntries(b.given);
    const hash = "a".repeat(64);
    withConfigFile(b.given.configPath, () =>
      rememberKey(b.other.vault, { key: "root-key", contentHash: hash, createdAt: AT }),
    );
    delete process.env[STORE_ROOT_ENV];
    expect(receipts("root-key").other?.contentHash).toBe(hash);
    expect(brainEntries(b.given)).toEqual(given);
  });

  test("a vault variable", () => {
    expect(givenVault()).toBe(b.given.vault);
    process.env["VAULT_DIR"] = b.other.vault;
    expect(givenVault()).toBe(b.other.vault);
  });

  test("a project pointer", () => {
    const project = join(b.other.vault, "..", "project");
    mkdirSync(project);
    writeFileSync(join(project, VAULT_POINTER_FILE), JSON.stringify({ vault: b.other.vault }));
    // Only a link this machine made counts (`o2b brain project link`).
    expect(givenVault(project)).toBe(b.given.vault);
    writeFileSync(
      projectsRegistryPath(b.given.configPath),
      JSON.stringify({ projects: { [project]: { vault: b.other.vault } } }),
    );
    expect(givenVault(project)).toBe(b.other.vault);
  });
});
