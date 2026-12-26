import { defaultConfigPath } from "../../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { brainDirs } from "../../../src/core/brain/paths.ts";
import { runBrainWatchdog } from "../../../src/core/upkeep/watchdog.ts";
import { machinePlaces, settingsPort } from "../../helpers/upkeep-ports.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-watchdog-"));
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function seedHealthyVault(): void {
  bootstrapBrain(vault);
  const indexPath = join(vault, ".open-second-brain", "brain.sqlite");
  mkdirSync(join(vault, ".open-second-brain"), { recursive: true });
  writeFileSync(indexPath, "sqlite placeholder", "utf8");
}

describe("runBrainWatchdog", () => {
  test("checks the search index where the search layer resolves it, not the vault default", () => {
    // The vault and its relocated index share one temp parent, so nothing
    // lands beside it in the shared temp directory.
    const parent = mkdtempSync(join(tmpdir(), "o2b-watchdog-relocated-"));
    const relocatedVault = join(parent, "vault");
    mkdirSync(relocatedVault);
    bootstrapBrain(relocatedVault);
    const relocated = join(parent, "index", "brain.sqlite");
    mkdirSync(join(parent, "index"));
    writeFileSync(relocated, "sqlite placeholder", "utf8");
    const previous = process.env.OPEN_SECOND_BRAIN_SEARCH_DB;
    process.env.OPEN_SECOND_BRAIN_SEARCH_DB = relocated;
    try {
      const result = runBrainWatchdog(relocatedVault, defaultConfigPath(), {
        policy: settingsPort,
        ...machinePlaces(),
        now: new Date("2026-05-30T12:00:00Z"),
      });
      expect(result.report.checks).toContainEqual(
        expect.objectContaining({ name: "search-index", status: "ok" }),
      );
    } finally {
      if (previous === undefined) delete process.env.OPEN_SECOND_BRAIN_SEARCH_DB;
      else process.env.OPEN_SECOND_BRAIN_SEARCH_DB = previous;
      rmSync(parent, { recursive: true, force: true });
    }
  });

  test("reports healthy probes with backoff and audit metadata", () => {
    seedHealthyVault();

    const result = runBrainWatchdog(vault, defaultConfigPath(), {
      policy: settingsPort,
      ...machinePlaces(),
      now: new Date("2026-05-30T12:00:00Z"),
      attempt: 2,
    });

    expect(result.report.ok).toBe(true);
    expect(result.report.counts.ok).toBeGreaterThanOrEqual(3);
    expect(result.backoff.next_delay_ms).toBe(4000);
    expect(result.audit_path).toContain("watchdog");
  });

  test("plans degraded probes without mutating by default", () => {
    bootstrapBrain(vault);
    rmSync(brainDirs(vault).inbox, { recursive: true, force: true });

    const result = runBrainWatchdog(vault, defaultConfigPath(), {
      policy: settingsPort,
      ...machinePlaces(),
      now: new Date("2026-05-30T12:05:00Z"),
    });

    expect(result.report.ok).toBe(false);
    expect(result.remediation_plan).toContainEqual(
      expect.objectContaining({ action: "create-dir", target: "Brain/inbox" }),
    );
    expect(result.remediation_plan).toContainEqual(
      expect.objectContaining({
        action: "run-command",
        command: "o2b search reindex",
      }),
    );
    expect(existsSync(brainDirs(vault).inbox)).toBe(false);
  });

  test("reports wrong filesystem entry types as degraded", () => {
    bootstrapBrain(vault);
    rmSync(brainDirs(vault).log, { recursive: true, force: true });
    writeFileSync(brainDirs(vault).log, "not a directory", "utf8");
    const indexPath = join(vault, ".open-second-brain", "brain.sqlite");
    mkdirSync(indexPath, { recursive: true });

    const result = runBrainWatchdog(vault, defaultConfigPath(), {
      policy: settingsPort,
      ...machinePlaces(),
      now: new Date("2026-05-30T12:07:00Z"),
    });

    expect(result.report.ok).toBe(false);
    expect(result.report.checks).toContainEqual(
      expect.objectContaining({ name: "dir:Brain/log", status: "warning" }),
    );
    expect(result.report.checks).toContainEqual(
      expect.objectContaining({ name: "search-index", status: "warning" }),
    );
  });

  test("executes only safe remediations when explicitly requested", () => {
    bootstrapBrain(vault);
    rmSync(brainDirs(vault).processed, { recursive: true, force: true });

    const result = runBrainWatchdog(vault, defaultConfigPath(), {
      policy: settingsPort,
      ...machinePlaces(),
      remediate: true,
      now: new Date("2026-05-30T12:10:00Z"),
    });

    expect(result.applied_remediations).toContainEqual(
      expect.objectContaining({
        action: "create-dir",
        target: "Brain/inbox/processed",
      }),
    );
    expect(existsSync(brainDirs(vault).processed)).toBe(true);
  });

  test("makes and replaces nothing in a key folder a link leads into", () => {
    bootstrapBrain(vault);
    const keys = join(vault, ".ssh");
    mkdirSync(keys);
    writeFileSync(join(keys, "processed"), "key");
    rmSync(brainDirs(vault).inbox, { recursive: true });
    symlinkSync(keys, brainDirs(vault).inbox, "junction");

    const result = runBrainWatchdog(vault, defaultConfigPath(), {
      policy: settingsPort,
      ...machinePlaces(),
      remediate: true,
      now: new Date("2026-05-30T12:10:00Z"),
    });

    expect(readFileSync(join(keys, "processed"), "utf8")).toBe("key");
    expect(result.applied_remediations).toEqual([]);
    expect(result.report.checks).toContainEqual(
      expect.objectContaining({
        name: "dir:Brain/inbox/processed",
        remediation: "let Brain/inbox/processed lie outside version control and key folders",
      }),
    );
  });

  test("refuses snapshot restore unless restore and force are explicit", () => {
    bootstrapBrain(vault);

    const refused = runBrainWatchdog(vault, defaultConfigPath(), {
      policy: settingsPort,
      ...machinePlaces(),
      restoreRunId: "run-1",
      now: new Date("2026-05-30T12:15:00Z"),
    });
    expect(refused.restore.refused).toBe(true);
    expect(refused.report.checks).toContainEqual(
      expect.objectContaining({ name: "snapshot-restore", status: "critical" }),
    );

    const allowed = runBrainWatchdog(vault, defaultConfigPath(), {
      policy: settingsPort,
      ...machinePlaces(),
      restoreRunId: "run-1",
      forceRestore: true,
      now: new Date("2026-05-30T12:16:00Z"),
    });
    expect(allowed.restore.refused).toBe(false);
    expect(allowed.restore.command).toBe("o2b brain rollback run-1 --yes --force-rollback");

    const invalid = runBrainWatchdog(vault, defaultConfigPath(), {
      policy: settingsPort,
      ...machinePlaces(),
      restoreRunId: "run-1;rm",
      forceRestore: true,
      now: new Date("2026-05-30T12:17:00Z"),
    });
    expect(invalid.restore.refused).toBe(true);
    expect(invalid.restore.command).toBeUndefined();
  });
});
