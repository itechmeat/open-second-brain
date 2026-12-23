/**
 * Two vaults of one store keep their automatic import apart: neither's
 * session start throttles the other, and neither's watermark makes the
 * other read its unchanged tree again. The single files an earlier release
 * wrote still count for the vault that has none of its own.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import {
  chmodSync,
  closeSync,
  copyFileSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { RACY_WINDOW_MS } from "../../../src/core/fs/index.ts";
import { writeVaultIdentity } from "../../../src/core/brain/vault-identity.ts";
import {
  AUTO_TRANSITION_INTERVAL_MS,
  runAutoTransition,
  type AutoTransitionTrigger,
} from "../../../src/core/store-migration/auto-transition.ts";
import { migrationDir } from "../../../src/core/store-migration/journal.ts";
import {
  readWatermark,
  vaultFile,
  writeWatermark,
} from "../../../src/core/store-migration/transition-watermark.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import {
  makeLegacyVault,
  UNMAPPED_LEGACY_ENTRIES,
  type LegacyVaultFixture,
} from "./fixtures/legacy-vault.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let fleet: Fleet;
let a: Machine;
let second: LegacyVaultFixture;
let now: number;
beforeEach(() => {
  fleet = makeFleet(["dev-a"]);
  a = fleet.machine("dev-a");
  a.use();
  writeVaultIdentity(a.vault);
  second = makeLegacyVault("o2b-second-vault-");
  for (const rel of UNMAPPED_LEGACY_ENTRIES) {
    rmSync(join(second.vault, ...rel.split("/")), { force: true });
  }
  writeVaultIdentity(second.vault);
  settle();
  expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
  a.use();
  settle();
  now = Date.now();
});
afterEach(() => {
  setSystemTime();
  fleet.cleanup();
  second.cleanup();
});

/** Past the window in which a fresh file's stamp vouches for nothing. */
function settle(): void {
  setSystemTime(new Date(Date.now() + RACY_WINDOW_MS + 1_000));
}

const run = (vault: string, trigger: AutoTransitionTrigger): string =>
  runAutoTransition({
    at: migrationSite(),
    preferenceText: MIGRATION_HOST.preferenceText,
    store: a.store(),
    vault,
    agent: "t",
    vaultId: null,
    trigger,
    now: () => now,
  }).status;

const files = (prefix: string): string[] =>
  readdirSync(migrationDir(a.store())).filter((name) => name.startsWith(prefix));

test("a session start of one vault does not throttle the other", () => {
  expect(run(a.vault, "session-start")).not.toBe("throttled");
  expect(run(second.vault, "session-start")).toBe("imported");
  expect(run(a.vault, "session-start")).toBe("throttled");
  expect(run(second.vault, "session-start")).toBe("throttled");
});

test("an unchanged tree stays idle after the other vault's import", () => {
  expect(run(second.vault, "worker")).toBe("imported");
  for (const vault of [a.vault, second.vault, a.vault, second.vault]) {
    expect(run(vault, "worker")).toBe("idle");
  }
});

test("the files of an earlier release are honoured", () => {
  const dir = migrationDir(a.store());
  // What an earlier release left: one watermark and one stamp, unnamed.
  const own = vaultFile("transition-watermark", a.vault);
  expect(files("transition-watermark")).toEqual([own]);
  renameSync(join(dir, own), join(dir, "transition-watermark.json"));
  writeFileSync(join(dir, "transition-auto.json"), JSON.stringify({ at: now }));
  expect(run(a.vault, "worker")).toBe("idle");
  expect(run(a.vault, "session-start")).toBe("throttled");
  now += AUTO_TRANSITION_INTERVAL_MS;
  expect(run(a.vault, "session-start")).toBe("idle");
  // The other vault's tree does not match the old watermark: it is read.
  expect(run(second.vault, "worker")).toBe("imported");
  expect(run(a.vault, "worker")).toBe("idle");
});

test.skipIf(IS_WINDOWS)("a session start closes the lists an earlier release left open", () => {
  const dir = migrationDir(a.store());
  const own = join(dir, vaultFile("transition-watermark", a.vault));
  const reads = join(dir, "incremental-reads.json");
  // As the migration of this release left them.
  for (const list of [own, reads]) expect(lstatSync(list).mode & 0o777).toBe(0o600);
  const shared = join(dir, "transition-watermark.json");
  copyFileSync(own, shared);
  const lists = [own, shared, reads];
  for (const list of lists) chmodSync(list, 0o664);
  const before = readFileSync(own, "utf8");
  // Nothing to import: no write closes them on its way.
  expect(run(a.vault, "session-start")).toBe("idle");
  expect(readFileSync(own, "utf8")).toBe(before);
  for (const list of lists) expect(lstatSync(list).mode & 0o777).toBe(0o600);
});

test.skipIf(IS_WINDOWS)("the watermark is replaced whole, for its owner alone", () => {
  const store = a.store();
  const path = join(migrationDir(store), vaultFile("transition-watermark", a.vault));
  writeWatermark(store, a.vault, { files: { "Brain/a.md": "1" }, devices: [] });
  chmodSync(path, 0o664);
  // A reader that holds the file open keeps the whole old text.
  const held = openSync(path, "r");
  try {
    writeWatermark(store, a.vault, { files: {}, devices: ["dev-a"] });
    expect(JSON.parse(readFileSync(held, "utf8")).files).toEqual({ "Brain/a.md": "1" });
  } finally {
    closeSync(held);
  }
  expect(readWatermark(store, a.vault)).toEqual({ files: {}, devices: ["dev-a"] });
  expect(lstatSync(path).mode & 0o777).toBe(0o600);
});
