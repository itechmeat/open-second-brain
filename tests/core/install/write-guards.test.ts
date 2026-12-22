/**
 * Three writers refuse before their first effect: `brain init` while a
 * migration holds the vault, and an explicit upgrade and a read of a git
 * history on a frozen vault. Everything under the vault, the machine
 * configuration and the device-local state is compared before and after.
 */

import { afterEach, beforeEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { VaultFrozenError } from "../../../src/core/brain/freeze-marker.ts";
import { brainManualPath } from "../../../src/core/brain/paths.ts";
import { openPolicy, type PolicyHandle } from "../../../src/core/brain/policy/index.ts";
import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { applyUpgrade } from "../../../src/core/maintenance/upgrade.ts";
import {
  holdMigrationGate,
  MigrationInProgressError,
  releaseMigrationGate,
} from "../../../src/core/migration-gate.ts";
import { ingestGitHistory } from "../../../src/core/project-history/git/ingest.ts";
import * as gitReader from "../../../src/core/project-history/git/reader.ts";
import * as gitStore from "../../../src/core/project-history/git/store.ts";
import * as snapshotGate from "../../../src/core/snapshots/snapshot-gate.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { treeSnapshot } from "../../helpers/vault-digest.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv;

beforeEach(() => {
  env = makeStoreEnv("o2b-write-guards-", { dualWrite: false });
});
afterEach(() => env.cleanup());

const everything = () => treeSnapshot(env.parent, { mtime: true });

async function withFreeze(
  run: (group: Awaited<ReturnType<PolicyHandle["freeze"]>>) => void,
): Promise<void> {
  const policy = openPolicy({
    vault: env.vault,
    configPath: env.configPath,
    deviceProvider: () => "dev-a",
  });
  try {
    run(await policy.freeze());
  } finally {
    policy.close();
  }
}
const freeze = () =>
  withFreeze((group) => void group.freezeVault({ agent: "@test", reason: "hold" }));

test("brain init writes nothing into a vault a migration holds, forced or not", () => {
  // Something for the init to write, so that its silence means something.
  rmSync(brainManualPath(env.vault));
  holdMigrationGate(env.vault, "run");
  try {
    const before = everything();
    for (const force of [false, true]) {
      expect(() => bootstrapBrain(env.vault, { configPath: env.configPath, force })).toThrow(
        MigrationInProgressError,
      );
      expect(everything()).toEqual(before);
    }
  } finally {
    releaseMigrationGate(env.vault, "run");
  }
  bootstrapBrain(env.vault, { configPath: env.configPath });
  expect(readFileSync(brainManualPath(env.vault), "utf8")).not.toBe("");
});

test("an explicit upgrade of a frozen vault stops before its snapshot", async () => {
  const manual = brainManualPath(env.vault);
  writeFileSync(manual, readFileSync(manual, "utf8").replace(/^# .*$/m, "# Old title"));
  await freeze();
  const before = everything();
  // The snapshot gate has a freeze guard of its own, so the refusal alone
  // would not tell whether the upgrade asked first.
  const snapshot = spyOn(snapshotGate, "takeSnapshot");
  try {
    expect(() => applyUpgrade(env.vault, { configPath: env.configPath })).toThrow(VaultFrozenError);
    expect(snapshot).not.toHaveBeenCalled();
  } finally {
    snapshot.mockRestore();
  }
  expect(everything()).toEqual(before);
  await withFreeze((group) => void group.unfreezeVault({ agent: "@test" }));
  expect(applyUpgrade(env.vault, { configPath: env.configPath }).files_updated).toContain(
    "Brain/_BRAIN.md",
  );
});

for (const switched of [false, true]) {
  const machine = switched ? "switched to the store" : "not switched";
  test(`a git history is not read into a frozen vault on a machine ${machine}`, async () => {
    const repo = join(env.parent, "repo");
    mkdirSync(repo);
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
        { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } },
      );
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "one");
    if (switched) switchDevice(env.storeRoot);
    await freeze();
    const before = everything();

    // The ingest's own guard: it stops before it looks at the repository.
    const read = spyOn(gitReader, "readHistoryGraph");
    try {
      expect(() => ingestGitHistory(env.vault, repo)).toThrow(VaultFrozenError);
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
    expect(everything()).toEqual(before);

    // The record store's own guard, for every other caller of it. On a
    // switched machine it has made its empty lock folder by then.
    const records = () => [treeSnapshot(env.vault), treeSnapshot(env.storeRoot)];
    const stored = records();
    expect(() =>
      gitStore.appendGitRecords(env.vault, "repo-1", [
        { kind: "tag", name: "v1", targetSha: "1".repeat(40), createdAt: null },
      ]),
    ).toThrow(/frozen/);
    expect(records()).toEqual(stored);
  });
}
