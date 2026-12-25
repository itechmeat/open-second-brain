/**
 * The automatic store migration's report (change auto-store-migration,
 * design D6): one state per machine - not needed, pending, running,
 * waiting, failed, done - with what the next start will do. The doctor,
 * the store status block, `o2b brain upgrade --dry-run` and the session
 * start notices all word their answer from it.
 */
import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import {
  MIGRATION_AVAILABLE_CODE,
  STORE_MIGRATION_FAILED_CODE,
} from "../../../src/core/brain/doctor/migration-check.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { vaultBindingPath } from "../../../src/core/vault-adapter/vault-binding.ts";

// One case runs a real migration (with its settle wait).
setDefaultTimeout(60_000);
import {
  claimAutoMigrationLock,
  recordAutoMigrationFailure,
  recordAutoMigrationWaiting,
  releaseAutoMigrationLock,
} from "../../../src/core/store-migration/auto-state.ts";
import {
  autoMigrationReport,
  AUTO_MIGRATION_STATE,
} from "../../../src/core/store-migration/auto-report.ts";
import { runAutoStoreMigration } from "./fixtures/auto-worker.ts";
import { runMigration } from "./fixtures/migrate.ts";
import {
  dropUnparseable,
  makeMigrationBench,
  type MigrationBench,
} from "./fixtures/migration-env.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../helpers/diagnostic-host.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

const AUTO_ENV = "OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION";
/** A fixed clock: the report reads it, never advances it. */
const NOW = new Date("2026-11-18T12:00:00.000Z");

let bench: MigrationBench;
let savedAuto: string | undefined;
beforeEach(() => {
  savedAuto = process.env[AUTO_ENV];
  process.env[AUTO_ENV] = "true";
  bench = makeMigrationBench("o2b-auto-report-");
  dropUnparseable(bench.vault);
});
afterEach(() => {
  bench.cleanup();
  if (savedAuto === undefined) delete process.env[AUTO_ENV];
  else process.env[AUTO_ENV] = savedAuto;
});

const report = () => autoMigrationReport({ at: migrationSite(), vault: bench.vault, now: NOW });

describe("autoMigrationReport", () => {
  test.skipIf(process.platform === "win32")(
    "a settings file that is a link out of the vault is there",
    () => {
      const kept = join(bench.vault, "..", "kept-settings.yaml");
      writeFileSync(kept, "schema_version: 1\n");
      symlinkSync(kept, join(bench.vault, "Brain", "_brain.yaml"));
      const r = report();
      expect(r.state).toBe(AUTO_MIGRATION_STATE.pending);
      expect(r.message).not.toContain("is missing");
    },
  );

  test("pending: the next start runs it", () => {
    bench.fx.write("Brain/_brain.yaml", "schema_version: 1\nprimary_agent: claude\n");
    const r = report();
    expect(r.state).toBe(AUTO_MIGRATION_STATE.pending);
    expect(r.automatic).toBe(true);
    expect(r.nextStart).toContain("runs the migration");
  });

  test("pending without Brain/_brain.yaml: no start works on the vault, so none is promised", () => {
    const r = report();
    expect(r.state).toBe(AUTO_MIGRATION_STATE.pending);
    expect(r.automatic).toBe(false);
    expect(r.nextStart).toContain("Brain/_brain.yaml is missing");
  });

  test("pending with the opt-out: offered, never run", () => {
    process.env[AUTO_ENV] = "false";
    const r = report();
    expect(r.state).toBe(AUTO_MIGRATION_STATE.pending);
    expect(r.automatic).toBe(false);
    expect(r.nextStart).toContain("auto_store_migration");
    expect(r.manualCommand).toBe("o2b brain migrate-store --dry-run");
  });

  test("running: since when and which process", () => {
    // Staleness compares the clock with the lock file's own mtime, so this
    // test reads the wall clock once and hands the same instant to both.
    const claimedAt = new Date();
    const token = claimAutoMigrationLock(bench.vault, migrationSite(), claimedAt);
    try {
      const r = autoMigrationReport({ at: migrationSite(), vault: bench.vault, now: claimedAt });
      expect(r.state).toBe(AUTO_MIGRATION_STATE.running);
      expect(r.pid).toBe(process.pid);
      expect(r.since).toBe(claimedAt.toISOString());
    } finally {
      releaseAutoMigrationLock(bench.vault, migrationSite(), token!);
    }
  });

  test("running: how far the import is, from the run's progress file", () => {
    let seen: { report: ReturnType<typeof report>; doctor: string } | null = null;
    const result = runMigration(bench.vault, {
      settleMs: 0,
      hooks: {
        beforeVerify: () => {
          const claimedAt = new Date();
          const token = claimAutoMigrationLock(bench.vault, migrationSite(), claimedAt);
          try {
            seen = {
              report: autoMigrationReport({
                at: migrationSite(),
                vault: bench.vault,
                now: claimedAt,
              }),
              doctor: JSON.stringify(
                runDoctor(
                  bench.vault,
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
                    now: claimedAt,
                  },
                  defaultConfigPath(),
                ),
              ),
            };
          } finally {
            releaseAutoMigrationLock(bench.vault, migrationSite(), token!);
          }
        },
      },
      configPath: defaultConfigPath(),
    });
    expect(result.ok).toBe(true);
    const { report: r, doctor } = seen!;
    expect(r.state).toBe(AUTO_MIGRATION_STATE.running);
    expect(r.progress).not.toBeNull();
    expect(r.progress!.journaled).toBe(result.imported);
    expect(r.progress!.planned).toBeGreaterThanOrEqual(r.progress!.journaled);
    const words = `${r.progress!.journaled} of about ${r.progress!.planned} legacy items imported so far`;
    expect(r.message).toContain(words);
    expect(doctor).toContain(words);
  });

  test("waiting: for another device's cut", () => {
    recordAutoMigrationWaiting(
      bench.vault,
      migrationSite(),
      { missing: ["shared/events/dev-b/2026-11.jsonl"], firstMachines: ["dev-b"] },
      NOW,
    );
    const r = report();
    expect(r.state).toBe(AUTO_MIGRATION_STATE.waiting);
    expect(r.message).toContain("dev-b");
    // What is missing, and what to do when it will not arrive by itself.
    expect(r.message).toContain("shared/events/dev-b/2026-11.jsonl");
    expect(r.message).toContain("sync");
    expect(r.manualCommand).toBe("o2b brain migrate-store");
  });

  test("failed: the reason, the next automatic attempt and the manual command", () => {
    recordAutoMigrationFailure(bench.vault, migrationSite(), "the disk is full", {
      manualCommand: "o2b brain migrate-store",
      now: NOW,
    });
    const r = report();
    expect(r.state).toBe(AUTO_MIGRATION_STATE.failed);
    expect(r.error).toBe("the disk is full");
    expect(r.retryAfter).toBe("2026-11-18T13:00:00.000Z");
    expect(r.manualCommand).toBe("o2b brain migrate-store");
    expect(r.message).toContain("the disk is full");
  });

  test("failed, then the opt-out: the failure stays reported, with no retry promised", () => {
    recordAutoMigrationFailure(bench.vault, migrationSite(), "the disk is full", {
      manualCommand: "o2b brain migrate-store",
      now: NOW,
    });
    process.env[AUTO_ENV] = "false";
    const r = report();
    expect(r.state).toBe(AUTO_MIGRATION_STATE.failed);
    expect(r.automatic).toBe(false);
    expect(r.error).toBe("the disk is full");
    expect(r.manualCommand).toBe("o2b brain migrate-store");
    expect(r.nextStart).toContain("off");
    expect(r.nextStart).not.toContain("tries again");
  });

  test("done: this machine switched", () => {
    expect(runAutoStoreMigration(bench.vault).outcome).toBe("applied");
    forgetMachineStateCache();
    const r = report();
    expect(r.state).toBe(AUTO_MIGRATION_STATE.done);
    expect(r.nextStart).toBe("does nothing");
  });

  test("not needed: a vault with no legacy data", () => {
    const root = mkdtempSync(join(tmpdir(), "o2b-auto-report-fresh-"));
    try {
      mkdirSync(join(root, "Brain"), { recursive: true });
      const r = autoMigrationReport({ at: migrationSite(), vault: root, now: NOW });
      expect(r.state).toBe(AUTO_MIGRATION_STATE.notNeeded);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/** An automatic attempt that switched and stopped at `step`. */
function stopAfterSwitch(step: string): void {
  const r = runAutoStoreMigration(bench.vault, {
    hooks: {
      atStep: (at) => {
        if (at === step) throw new Error(`fault injection: ${step}`);
      },
    },
    configPath: defaultConfigPath(),
  });
  expect(r.outcome).toBe("failed");
  forgetMachineStateCache();
}

const doctorFindings = () => {
  const result = runDoctor(
    bench.vault,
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
  return [...result.warnings, ...(result.uncertain ?? [])];
};

describe("a switched machine whose vault is not bound", () => {
  test("an unreadable binding is reported as the binding to repair, not as an unimported vault", () => {
    expect(runAutoStoreMigration(bench.vault).outcome).toBe("applied");
    forgetMachineStateCache();
    writeFileSync(vaultBindingPath(), "{ not a binding");
    const r = report();
    expect(r.message).not.toContain("never imported");
    expect(r.message).toContain("cannot be read");
    expect(r.manualCommand).toBe("o2b init --vault");
  });

  test("the doctor reports a switch stopped before the vault binding, not an unimported vault", () => {
    stopAfterSwitch("switch-marker");
    const found = doctorFindings().filter((f) => f.code === MIGRATION_AVAILABLE_CODE);
    expect(found.map((f) => f.message).join(" ")).not.toContain("never imported");
    expect(found.map((f) => f.message).join(" ")).toContain("did not finish");
  });

  test("the doctor reports a failure of finishing that switch, bound or not", () => {
    for (const step of ["switch-marker", "view-writer"]) {
      stopAfterSwitch(step);
      // The finishing itself failed: a failure record of its own.
      recordAutoMigrationFailure(bench.vault, migrationSite(), "the disk is full", {
        manualCommand: "o2b brain migrate-store",
        now: NOW,
      });
      const warning = runDoctor(
        bench.vault,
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
      ).warnings.find((w) => w.code === STORE_MIGRATION_FAILED_CODE);
      expect([step, warning?.message.includes("the disk is full")]).toEqual([step, true]);
      bench.cleanup();
      bench = makeMigrationBench("o2b-auto-report-");
      dropUnparseable(bench.vault);
    }
  });
});
