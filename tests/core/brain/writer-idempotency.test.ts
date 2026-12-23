import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
/**
 * C1 (t_213f356b): the write path honours an optional client-supplied
 * `idempotency_key` on writeSignal / writePreference / appendApplyEvidence.
 *
 * Invariants under test:
 *  1. No key -> the written file is byte-identical to the historical path.
 *  2. Same key + same payload -> deduped (no second file / no second row).
 *  3. Same key + different payload -> throws IdempotencyPayloadMismatchError.
 *  4. A retried write (same key, same payload, fresh call) is deduped —
 *     the multi-runtime retry-after-crash case.
 */

import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { writeSignal, type WriteSignalInput } from "../../../src/core/rules/signal.ts";
import { writePreference } from "../../../src/core/rules/preference.ts";
import { appendApplyEvidence } from "../../../src/core/rules/apply-evidence.ts";
import { brainDirs } from "../../../src/core/brain/paths.ts";
import { IdempotencyPayloadMismatchError } from "../../../src/core/brain/idempotency-ledger.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-writer-idem-"));
  bootstrapBrain(vault);
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function baseSignal(overrides: Partial<WriteSignalInput> = {}): WriteSignalInput {
  return {
    topic: "no-abbrev",
    signal: "positive",
    agent: "tester",
    principle: "spell it out",
    created_at: "2026-05-14T10:00:00Z",
    date: "2026-05-14",
    slug: "no-abbrev",
    ...overrides,
  };
}

function inboxFiles(): string[] {
  return readdirSync(brainDirs(vault).inbox).filter((f) => f.endsWith(".md"));
}

describe("writeSignal idempotency key", () => {
  test("no key writes byte-identically to the historical path", () => {
    writeSignal(vault, baseSignal(), {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    const withoutKey = readFileSync(join(brainDirs(vault).inbox, inboxFiles()[0]!), "utf8");

    // A separate vault, same input, no key at all.
    const vault2 = mkdtempSync(join(tmpdir(), "o2b-writer-idem2-"));
    bootstrapBrain(vault2);
    const r2 = writeSignal(vault2, baseSignal(), {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    const other = readFileSync(r2.path, "utf8");
    rmSync(vault2, { recursive: true, force: true });

    expect(other).toBe(withoutKey);
  });

  test("same key + same payload dedupes to a single signal file", () => {
    const first = writeSignal(vault, baseSignal({ idempotency_key: "abc" }), {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    expect(first.deduped).toBeUndefined();

    const second = writeSignal(vault, baseSignal({ idempotency_key: "abc" }), {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    expect(second.deduped).toBe(true);
    expect(second.id).toBe(first.id);
    expect(inboxFiles()).toHaveLength(1);
  });

  test("same key + different payload throws payload_mismatch", () => {
    writeSignal(vault, baseSignal({ idempotency_key: "abc" }), {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    expect(() =>
      writeSignal(vault, baseSignal({ idempotency_key: "abc", principle: "totally different" }), {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
      }),
    ).toThrow(IdempotencyPayloadMismatchError);
    // No partial second file.
    expect(inboxFiles()).toHaveLength(1);
  });

  test("a retried write after a simulated crash is deduped, not duplicated", () => {
    writeSignal(
      vault,
      baseSignal({ idempotency_key: "retry", created_at: "2026-05-14T10:00:00Z" }),
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
    // Fresh call, later wall-clock — a redelivery of the same logical write.
    const retry = writeSignal(
      vault,
      baseSignal({ idempotency_key: "retry", created_at: "2026-05-14T12:30:00Z" }),
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
    expect(retry.deduped).toBe(true);
    expect(inboxFiles()).toHaveLength(1);
  });
});

describe("writePreference idempotency key", () => {
  test("same key + same payload dedupes", () => {
    const base = {
      slug: "rule-a",
      topic: "coding",
      principle: "prefer X",
      created_at: "2026-05-14T10:00:00Z",
      unconfirmed_until: "2026-05-14T10:00:00Z",
      status: "confirmed" as const,
      evidenced_by: ["[[sig-1]]"],
      idempotency_key: "pref-key",
    };
    const first = writePreference(vault, base, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    const second = writePreference(
      vault,
      { ...base, created_at: "2026-05-14T12:00:00Z" },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(second.deduped).toBe(true);
    expect(second.id).toBe(first.id);
  });

  test("same key + different payload throws", () => {
    const base = {
      slug: "rule-b",
      topic: "coding",
      principle: "prefer X",
      created_at: "2026-05-14T10:00:00Z",
      unconfirmed_until: "2026-05-14T10:00:00Z",
      status: "confirmed" as const,
      evidenced_by: ["[[sig-1]]"],
      idempotency_key: "pref-key-b",
    };
    writePreference(vault, base, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(() =>
      writePreference(
        vault,
        { ...base, principle: "prefer Y" },
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      ),
    ).toThrow(IdempotencyPayloadMismatchError);
  });

  test("same key + different owner throws (CR #127.4)", () => {
    const base = {
      slug: "rule-owner",
      topic: "coding",
      principle: "prefer X",
      created_at: "2026-05-14T10:00:00Z",
      unconfirmed_until: "2026-05-14T10:00:00Z",
      status: "confirmed" as const,
      evidenced_by: ["[[sig-1]]"],
      idempotency_key: "pref-key-owner",
      owner: "alice",
    };
    writePreference(vault, base, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    // `owner` drives owner-scoped visibility, so a retry that only changes it
    // must raise the mismatch rather than silently deduping under the old owner.
    expect(() =>
      writePreference(
        vault,
        { ...base, owner: "bob" },
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      ),
    ).toThrow(IdempotencyPayloadMismatchError);
  });
});

describe("appendApplyEvidence idempotency key", () => {
  beforeEach(() => {
    writePreference(
      vault,
      {
        slug: "rule-c",
        topic: "coding",
        principle: "prefer X",
        created_at: "2026-05-14T10:00:00Z",
        unconfirmed_until: "2026-05-14T10:00:00Z",
        status: "confirmed",
        evidenced_by: ["[[sig-1]]"],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
  });

  test("same key + same payload dedupes to a single log row", () => {
    const first = appendApplyEvidence(
      vault,
      {
        pref_id: "rule-c",
        artifact: "[[work]]",
        result: "applied",
        agent: "tester",
        idempotency_key: "ev-key",
      },
      { platformDirsEnv: processDirsEnv() },
    );
    const logBody = readFileSync(first.log_path, "utf8");
    const occurrences = (body: string): number => body.split("apply-evidence").length - 1;
    const before = occurrences(logBody);

    const second = appendApplyEvidence(
      vault,
      {
        pref_id: "rule-c",
        artifact: "[[work]]",
        result: "applied",
        agent: "tester",
        idempotency_key: "ev-key",
      },
      { platformDirsEnv: processDirsEnv() },
    );
    expect(second.deduped).toBe(true);
    expect(occurrences(readFileSync(first.log_path, "utf8"))).toBe(before);
  });

  test("same key + different payload throws", () => {
    appendApplyEvidence(
      vault,
      {
        pref_id: "rule-c",
        artifact: "[[work]]",
        result: "applied",
        agent: "tester",
        idempotency_key: "ev-key-2",
      },
      { platformDirsEnv: processDirsEnv() },
    );
    expect(() =>
      appendApplyEvidence(
        vault,
        {
          pref_id: "rule-c",
          artifact: "[[other]]",
          result: "applied",
          agent: "tester",
          idempotency_key: "ev-key-2",
        },
        { platformDirsEnv: processDirsEnv() },
      ),
    ).toThrow(IdempotencyPayloadMismatchError);
  });
});
