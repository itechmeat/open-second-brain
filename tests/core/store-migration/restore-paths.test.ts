/**
 * Where a restore may write: a state rollback and the store rollback's
 * backup restore never leave the vault through a `..` in a manifest or a
 * link in the tree, and secrets come back readable by their owner alone.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { sealWithDigest, sha256HexOfFile } from "../../../src/core/integrity/index.ts";
import type { OwnerProtection } from "../../../src/core/paths/index.ts";
import { restoreMigrationBackups } from "../../../src/core/store-migration/backup.ts";
import { exportRecords } from "../../../src/core/store-migration/exporters.ts";
import {
  applyStateMigration,
  applyStateRollback,
  MIGRATION_MANIFEST_FILE,
  planStateMigration,
  planStateRollback,
} from "../../../src/core/store-migration/state-migrate.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { makeLegacyVault, type LegacyVaultFixture } from "./fixtures/legacy-vault.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { rollback } from "./fixtures/outcome.ts";
import {
  MIGRATION_HOST,
  OWNER_COPIES,
  SEARCH_READS,
} from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SECRETS = ".open-second-brain/secrets";

let legacy: LegacyVaultFixture | null = null;
let fleet: Fleet | null = null;
afterEach(() => {
  legacy?.cleanup();
  legacy = null;
  fleet?.cleanup();
  fleet = null;
});

const mode = (path: string): number => statSync(path).mode & 0o777;

/** A vault whose state was moved to `destination`. */
function moved(prepare?: (vault: string) => void): {
  vault: string;
  parent: string;
  destination: string;
} {
  legacy = makeLegacyVault("o2b-restore-paths-");
  prepare?.(legacy.vault);
  const destination = join(legacy.parent, "deep", "destination");
  applyStateMigration(
    planStateMigration({
      writerLockHeldAt: SEARCH_READS.isWriterLockHeld,
      dirs: migrationSite().dirs,
      vault: legacy.vault,
      destination,
      env: {},
      config: {},
    }),
    OWNER_COPIES,
    migrationSite(),
  );
  return { vault: legacy.vault, parent: legacy.parent, destination };
}

function switched(): Machine {
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
  a.use();
  return a;
}

describe("a state rollback", () => {
  for (const field of ["entries", "canonical_roots"] as const) {
    test(`a manifest whose ${field} leave the vault is refused whole`, () => {
      const { parent, destination } = moved();
      const path = join(destination, MIGRATION_MANIFEST_FILE);
      const { digest: _digest, ...body } = JSON.parse(readFileSync(path, "utf8"));
      const entry = body.entries[0];
      const victim = join(dirname(destination), "victim.txt");
      copyFileSync(join(destination, entry.relative_path), victim);
      const crafted =
        field === "entries"
          ? { ...body, entries: [{ ...entry, relative_path: "../victim.txt" }] }
          : { ...body, canonical_roots: ["../.."] };
      writeFileSync(path, JSON.stringify(sealWithDigest(crafted)));
      expect(() => planStateRollback({ destination })).toThrow(/outside/);
      expect(existsSync(victim)).toBe(true);
      expect(existsSync(join(parent, "victim.txt"))).toBe(false);
    });
  }

  test.skipIf(IS_WINDOWS)("a link in the vault is refused by name, the rest comes back", () => {
    const { vault, parent, destination } = moved();
    const outside = join(parent, "outside");
    mkdirSync(outside);
    const root = join(vault, ".open-second-brain");
    mkdirSync(root, { recursive: true });
    symlinkSync(outside, join(root, "secrets"));
    symlinkSync(join(outside, "planted.sqlite"), join(root, "brain.sqlite"));
    const result = applyStateRollback(
      planStateRollback({ destination }),
      OWNER_COPIES,
      migrationSite(),
    );
    expect(readdirSync(outside)).toEqual([]);
    const refused = result.refused.filter((r) => r.code === "leads_outside");
    expect(refused.map((r) => r.relative_path)).toEqual(
      expect.arrayContaining([`${SECRETS}/keyfile`, ".open-second-brain/brain.sqlite"]),
    );
    expect(result.restored.length).toBeGreaterThan(0);
    expect(existsSync(join(destination, SECRETS, "keyfile"))).toBe(true);
    // With the links gone, the same command restores what it left.
    rmSync(join(root, "secrets"));
    rmSync(join(root, "brain.sqlite"));
    const again = applyStateRollback(
      planStateRollback({ destination }),
      OWNER_COPIES,
      migrationSite(),
    );
    expect(again.restored).toContain(`${SECRETS}/keyfile`);
  });

  test.skipIf(IS_WINDOWS)("a link planted after the plan is refused too", () => {
    const { vault, parent, destination } = moved();
    const outside = join(parent, "outside");
    mkdirSync(outside);
    const plan = planStateRollback({ destination });
    mkdirSync(join(vault, ".open-second-brain"), { recursive: true });
    symlinkSync(outside, join(vault, SECRETS));
    const result = applyStateRollback(plan, OWNER_COPIES, migrationSite());
    expect(readdirSync(outside)).toEqual([]);
    expect(result.manifest_removed).toBe(false);
  });

  test.skipIf(IS_WINDOWS)("a link at the destination never deletes a file outside it", () => {
    const { parent, destination } = moved();
    const outside = join(parent, "outside");
    renameSync(join(destination, SECRETS), outside);
    symlinkSync(outside, join(destination, SECRETS));
    applyStateRollback(planStateRollback({ destination }), OWNER_COPIES, migrationSite());
    expect(existsSync(join(outside, "keyfile"))).toBe(true);
  });

  test.skipIf(IS_WINDOWS)("secrets are owner-only at the destination and back in the vault", () => {
    const { vault, destination } = moved((v) => {
      chmodSync(join(v, SECRETS), 0o755);
      chmodSync(join(v, SECRETS, "keyfile"), 0o644);
    });
    expect(mode(join(destination, SECRETS))).toBe(0o700);
    expect(mode(join(destination, SECRETS, "keyfile"))).toBe(0o600);
    applyStateRollback(planStateRollback({ destination }), OWNER_COPIES, migrationSite());
    expect(mode(join(vault, SECRETS))).toBe(0o700);
    expect(mode(join(vault, SECRETS, "keyfile"))).toBe(0o600);
  });

  /** A protection that records what the folder it restricts holds, and answers `result`. */
  function watched(result: (folder: string) => boolean): {
    readonly protect: OwnerProtection;
    readonly calls: Array<{ readonly folder: string; readonly held: ReadonlyArray<string> }>;
  } {
    const calls: Array<{ folder: string; held: string[] }> = [];
    const restriction = (folder: string, kind: string): boolean => {
      if (kind === "directory") calls.push({ folder, held: readdirSync(folder) });
      return result(folder);
    };
    const protect = Object.assign(restriction, { warn: () => {} }) as unknown as OwnerProtection;
    return { protect, calls };
  }

  test("the owner protection runs on the secrets folder before a secret lands", () => {
    legacy = makeLegacyVault("o2b-restore-paths-");
    const { vault } = legacy;
    const destination = join(legacy.parent, "destination");
    const there = watched(() => true);
    applyStateMigration(
      planStateMigration({
        writerLockHeldAt: SEARCH_READS.isWriterLockHeld,
        dirs: migrationSite().dirs,
        vault,
        destination,
        env: {},
        config: {},
      }),
      {
        ...OWNER_COPIES,
        protectToOwner: there.protect,
      },
      migrationSite(),
    );
    expect(there.calls).toContainEqual({ folder: join(destination, SECRETS), held: [] });
    expect(existsSync(join(destination, SECRETS, "keyfile"))).toBe(true);
    const back = watched(() => true);
    applyStateRollback(
      planStateRollback({ destination }),
      {
        ...OWNER_COPIES,
        protectToOwner: back.protect,
      },
      migrationSite(),
    );
    expect(back.calls).toContainEqual({ folder: join(vault, SECRETS), held: [] });
    expect(existsSync(join(vault, SECRETS, "keyfile"))).toBe(true);
  });

  test("a folder that cannot be restricted receives no secret, and the vault keeps its own", () => {
    legacy = makeLegacyVault("o2b-restore-paths-");
    const { vault } = legacy;
    const destination = join(legacy.parent, "destination");
    const none = watched((folder) => !folder.endsWith("secrets"));
    const plan = planStateMigration({
      writerLockHeldAt: SEARCH_READS.isWriterLockHeld,
      dirs: migrationSite().dirs,
      vault,
      destination,
      env: {},
      config: {},
    });
    expect(() =>
      applyStateMigration(plan, { ...OWNER_COPIES, protectToOwner: none.protect }, migrationSite()),
    ).toThrow(/could not be restricted/);
    expect(existsSync(join(destination, SECRETS, "keyfile"))).toBe(false);
    expect(existsSync(join(vault, SECRETS, "keyfile"))).toBe(true);
  });

  test("a move without an owner protection is refused before it starts", () => {
    legacy = makeLegacyVault("o2b-restore-paths-");
    const destination = join(legacy.parent, "destination");
    const plan = planStateMigration({
      writerLockHeldAt: SEARCH_READS.isWriterLockHeld,
      dirs: migrationSite().dirs,
      vault: legacy.vault,
      destination,
      env: {},
      config: {},
    });
    expect(() => applyStateMigration(plan, undefined as never, migrationSite())).toThrow(
      /owner protection is required/,
    );
    expect(existsSync(destination)).toBe(false);
  });
});

describe("the store rollback's backup restore", () => {
  test.skipIf(IS_WINDOWS)("a link at the secrets folder is refused before any file", () => {
    const a = switched();
    const outside = join(dirname(a.vault), "outside");
    mkdirSync(outside);
    const secrets = join(a.vault, SECRETS);
    rmSync(secrets, { recursive: true });
    symlinkSync(outside, secrets);
    expect(() => rollback(a.vault)).toThrow(/link/);
    expect(readdirSync(outside)).toEqual([]);
    // With the link gone, the same rollback finishes.
    a.use();
    rmSync(secrets);
    expect(rollback(a.vault).restored_backups).toBeGreaterThan(0);
    expect(existsSync(join(secrets, "keyfile"))).toBe(true);
  });

  test("a file that goes away while its backup is put back is restored", () => {
    const a = switched();
    const vault = a.vault;
    const secret = `${SECRETS}/keyfile`;
    const plain = "Brain/pinned.md";
    const dir = join(dirname(vault), "backup");
    for (const rel of [secret, plain]) {
      mkdirSync(dirname(join(dir, "files", rel)), { recursive: true });
      writeFileSync(join(dir, "files", rel), "backed up");
      mkdirSync(dirname(join(vault, rel)), { recursive: true });
      writeFileSync(join(vault, rel), "changed since");
    }
    const files = [secret, plain].map((path) => ({
      path,
      sha256: sha256HexOfFile(join(dir, "files", path)),
      bytes: 9,
    }));
    restoreMigrationBackups(
      vault,
      { dir, snapshot: null, files, vault: null },
      OWNER_COPIES,
      (path) => rmSync(path),
    );
    for (const rel of [secret, plain]) {
      expect(readFileSync(join(vault, rel), "utf8")).toBe("backed up");
    }
  });

  test.skipIf(IS_WINDOWS)("a secrets folder made again is owner-only", () => {
    const a = switched();
    const secrets = join(a.vault, SECRETS);
    rmSync(secrets, { recursive: true });
    rollback(a.vault);
    expect(mode(secrets)).toBe(0o700);
    expect(mode(join(secrets, "keyfile"))).toBe(0o600);
  });
});

test.skipIf(IS_WINDOWS)("the pinned page takes the place of a link whose file is gone", () => {
  const a = switched();
  const record = appendRecord(a.store(), {
    partition: "shared",
    stream: "events",
    kind: "pinned-set",
    agent: "t",
    body: { authority: "agent", content: "pinned text" },
  }).record;
  const outside = join(dirname(a.vault), "outside.md");
  const pinned = join(a.vault, "Brain", "pinned.md");
  rmSync(pinned, { force: true });
  symlinkSync(outside, pinned);
  const refused = exportRecords(
    a.vault,
    "dev-a",
    { records: [record], all: [record] },
    { done: new Set(), started: new Map(), onStart: () => {}, onRecord: () => {} },
    MIGRATION_HOST.preferenceText,
  );
  expect(existsSync(outside)).toBe(false);
  expect(refused).toEqual([]);
  expect(lstatSync(pinned).isFile()).toBe(true);
});

test.skipIf(IS_WINDOWS)("a log event is not appended through a link whose file is gone", () => {
  const a = switched();
  const record = appendRecord(a.store(), {
    partition: "shared",
    stream: "events",
    kind: "log-event",
    agent: "t",
    body: {
      authority: "agent",
      timestamp: "2031-01-02T03:04:05.000Z",
      event_type: "note",
      body: {},
    },
  }).record;
  const outside = join(dirname(a.vault), "outside.jsonl");
  symlinkSync(outside, join(a.vault, "Brain", "log", "2031-01-02.dev-a.jsonl"));
  const refused = exportRecords(
    a.vault,
    "dev-a",
    { records: [record], all: [record] },
    { done: new Set(), started: new Map(), onStart: () => {}, onRecord: () => {} },
    MIGRATION_HOST.preferenceText,
  );
  expect(existsSync(outside)).toBe(false);
  expect(refused).toHaveLength(1);
});
