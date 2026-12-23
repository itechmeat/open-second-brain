import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Receipt-ledger growth doctor check (storage-lifecycle, Lane 3 task 3.3).
 *
 * A receipt ledger that keeps growing because nothing ever folded it is
 * a storage condition the operator can act on, and the act is the
 * receipts scan: the check reports a warning once a family's foldable
 * record count crosses the growth threshold, naming the command, and
 * stays silent when the ledger is compacted or young. A ledger the scan
 * cannot read is not a zero - it reaches the uncertain stream under its
 * own code, like every other measurement the doctor could not take.
 */

import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { refuseDocumentDenyWithTestPolicy } from "../../helpers/rule-policy.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { continuityLogDir } from "../../../src/core/audit/continuity/store.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { metricsDir } from "../../../src/core/audit/metrics.ts";
import {
  RECEIPT_LEDGER_GROWTH_CODE,
  RECEIPT_LEDGER_GROWTH_MIN_FOLDABLE,
  RECEIPT_LEDGER_UNMEASURED_CODE,
} from "../../../src/core/brain/doctor/receipt-ledger.ts";
import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { compactReceiptLedgers } from "../../../src/core/audit/receipts/compact.ts";
import { RECEIPT_LEDGER_FAMILY } from "../../../src/core/audit/receipts/types.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../../src/core/serving/diagnostic-host.ts";
import { refuseDocumentDeny } from "../../../src/core/rules/write-disposition.ts";
import { withDestructiveSnapshot } from "../../helpers/snapshot-gate.ts";
import { resolveAgentName } from "../../../src/core/config.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

const NOW = new Date("2026-09-25T00:00:00Z");

let vault: string;
let configHome: string;

function continuityLine(kind: string, createdAt: string): string {
  const id = `ctn_${createdAt.replace(/[^0-9]/g, "").slice(0, 14)}_${kind}`;
  return `${JSON.stringify({
    schema: "o2b.continuity.v1",
    id,
    kind,
    createdAt,
    sourceRefs: [],
    payload: {},
    private: false,
    redacted: false,
  })}\n`;
}

function receiptIssues(): Array<{ code: string; message: string; path?: string }> {
  const doctor = runDoctor(
    vault,
    {
      searchOperations,
      policy: testRulePolicy,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      readIndexStamp: attestationIndexStamp,
      host: diagnosticHost,
      configPath: defaultConfigPath(),
      env: process.env,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      now: NOW,
    },
    defaultConfigPath(),
  );
  return [...doctor.errors, ...doctor.warnings].filter(
    (issue) => issue.code === RECEIPT_LEDGER_GROWTH_CODE,
  );
}

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-doctor-receipt-ledger-"));
  configHome = mkdtempSync(join(tmpdir(), "o2b-doctor-receipt-ledger-cfg-"));
  const configPath = join(configHome, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\n`);
  bootstrapBrain(vault, { configPath });
  mkdirSync(continuityLogDir(vault), { recursive: true });
  mkdirSync(metricsDir(vault), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  rmSync(configHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("receiptLedgerCheck", () => {
  test("a ledger above the growth threshold yields one warning naming the receipts command", () => {
    const lines: string[] = [];
    for (let i = 0; i < RECEIPT_LEDGER_GROWTH_MIN_FOLDABLE + 100; i += 1) {
      const minute = (i % 60).toString().padStart(2, "0");
      lines.push(
        continuityLine(
          "recall_telemetry",
          `2026-08-01T12:${minute}:${(i % 60).toString().padStart(2, "0")}Z`,
        ),
      );
    }
    writeFileSync(join(continuityLogDir(vault), "2026-08.jsonl"), lines.join(""), "utf8");
    const issues = receiptIssues();
    expect(issues).toHaveLength(1);
    expect(issues[0]!.code).toBe(RECEIPT_LEDGER_GROWTH_CODE);
    expect(issues[0]!.message).toContain("o2b brain receipts scan");
    expect(issues[0]!.message).toContain(`${RECEIPT_LEDGER_GROWTH_MIN_FOLDABLE + 100}`);
  });

  test("a compacted ledger yields no issue", () => {
    const lines: string[] = [];
    for (let i = 0; i < RECEIPT_LEDGER_GROWTH_MIN_FOLDABLE + 100; i += 1) {
      const minute = (i % 60).toString().padStart(2, "0");
      lines.push(
        continuityLine(
          "recall_telemetry",
          `2026-08-01T12:${minute}:${(i % 60).toString().padStart(2, "0")}Z`,
        ),
      );
    }
    writeFileSync(join(continuityLogDir(vault), "2026-08.jsonl"), lines.join(""), "utf8");
    compactReceiptLedgers(vault, {
      platformDirsEnv: processDirsEnv(),
      resolveAgent: () => resolveAgentName(),
      refuseDocumentDeny: refuseDocumentDenyWithTestPolicy,
      withDestructiveSnapshot,
      shards: [{ family: RECEIPT_LEDGER_FAMILY.continuity, name: "2026-08.jsonl" }],
      now: NOW,
      dryRun: false,
    });
    expect(receiptIssues()).toEqual([]);
  });

  test("a ledger below the threshold yields no issue", () => {
    writeFileSync(
      join(metricsDir(vault), "storage_usage.jsonl"),
      `${JSON.stringify({
        schema: "o2b.metrics.v1",
        surface: "storage_usage",
        run_at: "2026-08-01T00:00:00Z",
        payload: {},
      })}\n`,
      "utf8",
    );
    expect(receiptIssues()).toEqual([]);
  });

  test("a ledger the scan cannot read reaches the uncertain stream, never a zero", () => {
    // A regular file where the continuity ledger directory belongs: the
    // scan cannot enumerate it.
    rmSync(continuityLogDir(vault), { recursive: true, force: true });
    writeFileSync(continuityLogDir(vault), "not a directory\n", "utf8");
    const doctor = runDoctor(
      vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        now: NOW,
      },
      defaultConfigPath(),
    );
    const uncertain = doctor.uncertain ?? [];
    const entry = uncertain.find((e) => e.code === RECEIPT_LEDGER_UNMEASURED_CODE);
    expect(entry).toBeDefined();
    // The scan's refusal is surfaced named, not as the raw filesystem
    // error: no errno verb, no absolute host path on the doctor payload.
    expect(entry!.message).toContain("could not be scanned");
    expect(entry!.message).not.toContain("ENOTDIR");
    expect(entry!.message).not.toContain(vault);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "every unreadable shard is reported, each under its own path",
    () => {
      // The stream merges entries on (code, path): without the shard
      // identity on the entry, two unreadable shards collapsed into one
      // anonymous line and the operator could not tell which ledger to
      // look at, let alone how many shards were dark.
      const continuity = join(continuityLogDir(vault), "2026-08.jsonl");
      const metrics = join(metricsDir(vault), "storage_usage.jsonl");
      writeFileSync(continuity, continuityLine("recall_telemetry", "2026-08-10T12:00:00Z"));
      writeFileSync(
        metrics,
        `${JSON.stringify({
          schema: "o2b.metrics.v1",
          surface: "storage_usage",
          run_at: "2026-08-01T00:00:00Z",
          payload: {},
        })}\n`,
      );
      chmodSync(continuity, 0o000);
      chmodSync(metrics, 0o000);
      try {
        const doctor = runDoctor(
          vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            configPath: defaultConfigPath(),
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            now: NOW,
          },
          defaultConfigPath(),
        );
        const unmeasured = (doctor.uncertain ?? []).filter(
          (entry) => entry.code === RECEIPT_LEDGER_UNMEASURED_CODE,
        );
        expect(unmeasured).toHaveLength(2);
        expect(unmeasured.map((entry) => entry.path).toSorted()).toEqual([
          "Brain/log/continuity/2026-08.jsonl",
          "Brain/metrics/storage_usage.jsonl",
        ]);
        for (const entry of unmeasured) {
          expect(entry.message).toContain("foldable count is unknown");
        }
      } finally {
        chmodSync(continuity, 0o644);
        chmodSync(metrics, 0o644);
      }
    },
  );

  test("both codes are classified: growth registered, unmeasured excused with a reason", async () => {
    const { DIAGNOSTIC_SIGNALS } =
      await import("../../../src/core/brain/policy/signals/registry.ts");
    const { DOCTOR_EXIT_EXCLUSIONS } = await import("../../../src/core/brain/doctor/exits.ts");
    expect(DIAGNOSTIC_SIGNALS.get(RECEIPT_LEDGER_GROWTH_CODE)?.nextCommand).toBe(
      "o2b brain receipts scan",
    );
    expect(DOCTOR_EXIT_EXCLUSIONS.get(RECEIPT_LEDGER_UNMEASURED_CODE)).toBeDefined();
  });
});
