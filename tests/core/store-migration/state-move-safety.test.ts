/**
 * What a state move and its rollback never do: delete the only copy of a
 * file, delete an edit made while they ran, act through a linked folder,
 * or bind a file the rollback would not put back.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";

import { sealWithDigest, sha256Hex } from "../../../src/core/integrity/index.ts";
import type { OwnerCopies } from "../../../src/core/store-migration/destinations.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import {
  applyStateMigration,
  applyStateRollback,
  MIGRATION_MANIFEST_FILE,
  MIGRATION_REFUSAL,
  planStateMigration,
  planStateRollback,
  ROLLBACK_REFUSAL,
  stateRollbackCommand,
  StateMigrationError,
  type MigrationPlan,
} from "../../../src/core/store-migration/state-migrate.ts";
import { OWNER_COPIES, SEARCH_READS } from "../../helpers/store-migration-operations.ts";
import { STATE_SURFACES } from "../../../src/core/state/surfaces.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

const INDEX = ".open-second-brain/brain.sqlite";
const KEYFILE = ".open-second-brain/secrets/keyfile";
const METRICS = "Brain/metrics/recall.jsonl";

let parent = "";
afterEach(() => rmSync(parent, { recursive: true, force: true }));

function write(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

function seed(): { vault: string; dest: string } {
  parent = mkdtempSync(join(tmpdir(), "o2b-state-safety-"));
  const vault = join(parent, "vault");
  write(join(vault, INDEX), "index");
  write(join(vault, KEYFILE), "key");
  write(join(vault, METRICS), "{}\n");
  return { vault, dest: join(parent, "moved") };
}

const plan = (vault: string, destination: string, config = {}): MigrationPlan =>
  planStateMigration({
    writerLockHeldAt: SEARCH_READS.isWriterLockHeld,
    dirs: migrationSite().dirs,
    vault,
    destination,
    env: {},
    config,
  });

function moved(): { vault: string; dest: string } {
  const at = seed();
  applyStateMigration(plan(at.vault, at.dest), OWNER_COPIES, migrationSite());
  return at;
}

const read = (path: string): string => readFileSync(path, "utf8");

/** The files below `dir`, relative to it with `/` between the parts. */
const tree = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"));

/** The owner protection, with `during` run the first time it is asked: in the middle of the copies. */
function whileCopying(during: () => void): OwnerCopies {
  let done = false;
  const protectToOwner = Object.assign((...args: Parameters<typeof restrictToOwner>) => {
    if (!done) during();
    done = true;
    return restrictToOwner(...args);
  }, restrictToOwner);
  return { ...OWNER_COPIES, protectToOwner };
}

/** Run `act`, which must end in a {@link StateMigrationError}; its message. */
function refusalOf(act: () => unknown): string {
  try {
    act();
  } catch (error) {
    expect(error).toBeInstanceOf(StateMigrationError);
    return (error as Error).message;
  }
  throw new Error("nothing was refused");
}

/** Run `act` with every deletion of `path` refused by the filesystem. */
function undeletable<T>(path: string, act: () => T): T {
  const real = fs.rmSync;
  const spy = spyOn(fs, "rmSync").mockImplementation((target, options) => {
    if (String(target) === path) throw new Error("EACCES: permission denied");
    real(target, options);
  });
  try {
    return act();
  } finally {
    spy.mockRestore();
  }
}

/** Run `act` with `before` called each time `path` is opened. */
function onOpen<T>(path: string, before: () => void, act: () => T): T {
  const real = fs.openSync;
  const spy = spyOn(fs, "openSync").mockImplementation((target, flags, mode) => {
    if (String(target) === path) before();
    return real(target, flags, mode);
  });
  try {
    return act();
  } finally {
    spy.mockRestore();
  }
}

describe("a rollback into the folder it reads", () => {
  test("the same folder is refused and keeps every file", () => {
    const { dest } = moved();
    expect(() => planStateRollback({ destination: dest, vault: dest })).toThrow(/same folder/);
    expect(read(join(dest, KEYFILE))).toBe("key");
  });

  test.skipIf(IS_WINDOWS)("the same folder under another name is refused", () => {
    const { dest } = moved();
    const alias = join(parent, "alias");
    symlinkSync(dest, alias);
    expect(() => planStateRollback({ destination: dest, vault: alias })).toThrow(/same folder/);
    expect(() => planStateRollback({ destination: alias, vault: dest })).toThrow(/same folder/);
  });

  test("one folder inside the other is refused with a way out", () => {
    const { vault, dest } = moved();
    const inside = join(vault, "kept");
    renameSync(dest, inside);
    expect(() => planStateRollback({ destination: inside })).toThrow(/move .* out/i);
    expect(read(join(inside, KEYFILE))).toBe("key");
    renameSync(inside, dest);
    expect(
      applyStateRollback(planStateRollback({ destination: dest }), OWNER_COPIES, migrationSite())
        .manifest_removed,
    ).toBe(true);
  });

  test.skipIf(IS_WINDOWS)("a vault that became the same folder after the plan is refused", () => {
    const { vault, dest } = moved();
    const rollbackPlan = planStateRollback({ destination: dest });
    rmSync(vault, { recursive: true });
    symlinkSync(dest, vault);
    expect(() => applyStateRollback(rollbackPlan, OWNER_COPIES, migrationSite())).toThrow(
      /same folder/,
    );
    expect(read(join(dest, KEYFILE))).toBe("key");
  });
});

describe("an edit made while files move", () => {
  test("a vault file edited after it was copied stays and is named", () => {
    const { vault, dest } = seed();
    const result = applyStateMigration(
      plan(vault, dest),
      whileCopying(() => writeFileSync(join(vault, INDEX), "edited meanwhile")),
      migrationSite(),
    );
    expect(read(join(vault, INDEX))).toBe("edited meanwhile");
    expect(result.kept.map((k) => k.relative_path)).toEqual([INDEX]);
    expect(result.moved).not.toContain(INDEX);
    expect(result.moved).toContain(KEYFILE);
    // The bytes of the two files that moved, not of the one that stayed.
    expect(result.bytes).toBe("key".length + "{}\n".length);
  });

  test("a vault file touched while it is checked stays, and the reason claims no other bytes", () => {
    const { vault, dest } = seed();
    const index = join(vault, INDEX);
    const ready = plan(vault, dest);
    const result = onOpen(
      index,
      () => {
        if (existsSync(join(dest, MIGRATION_MANIFEST_FILE))) utimesSync(index, 1, 1);
      },
      () => applyStateMigration(ready, OWNER_COPIES, migrationSite()),
    );
    expect(result.kept.map((k) => [k.relative_path, k.reason])).toEqual([
      [INDEX, "was written while it was being checked"],
    ]);
  });

  test("a vault file that cannot be examined stays and is not named as safe to remove", () => {
    const { vault, dest } = seed();
    const index = join(vault, INDEX);
    const ready = plan(vault, dest);
    const real = fs.lstatSync;
    const spy = spyOn(fs, "lstatSync").mockImplementation(((
      path: fs.PathLike,
      options?: { bigint?: boolean },
    ) => {
      if (String(path) === index && options?.bigint === true) throw new Error("EIO: i/o error");
      return real(path, options as never);
    }) as never);
    try {
      const result = applyStateMigration(ready, OWNER_COPIES, migrationSite());
      expect(result.kept.map((k) => k.relative_path)).toEqual([INDEX]);
      expect(result.kept[0]?.reason).toContain("EIO");
    } finally {
      spy.mockRestore();
    }
    expect(read(index)).toBe("index");
  });

  test("a vault file whose copy is gone or changed is not deleted", () => {
    for (const damage of [
      (path: string) => rmSync(path),
      (path: string) => writeFileSync(path, "damaged"),
    ]) {
      const { vault, dest } = seed();
      const result = applyStateMigration(
        plan(vault, dest),
        whileCopying(() => damage(join(dest, INDEX))),
        migrationSite(),
      );
      expect(read(join(vault, INDEX))).toBe("index");
      expect(result.kept.map((k) => k.relative_path)).toEqual([INDEX]);
      rmSync(parent, { recursive: true, force: true });
    }
  });

  test("a copy edited after the rollback was planned stays and is refused", () => {
    const { vault, dest } = moved();
    write(join(vault, INDEX), "index");
    const rollbackPlan = planStateRollback({ destination: dest });
    writeFileSync(join(dest, INDEX), "edited copy");
    writeFileSync(join(dest, KEYFILE), "edited key");
    const result = applyStateRollback(rollbackPlan, OWNER_COPIES, migrationSite());
    expect(read(join(dest, INDEX))).toBe("edited copy");
    expect(read(join(dest, KEYFILE))).toBe("edited key");
    // The edited copy is not written into the vault as the bound file either.
    expect(existsSync(join(vault, KEYFILE))).toBe(false);
    expect(result.refused.map((r) => [r.relative_path, r.code])).toEqual([
      [INDEX, "digest_mismatch"],
      [KEYFILE, "digest_mismatch"],
    ]);
    expect(result.restored).toEqual([METRICS]);
    expect(result.manifest_removed).toBe(false);
  });
});

describe("a move the filesystem stops", () => {
  test("names the edited copy it did not take back", () => {
    const { vault, dest } = seed();
    const ready = plan(vault, dest);
    const message = refusalOf(() =>
      applyStateMigration(
        ready,
        whileCopying(() => {
          writeFileSync(join(dest, INDEX), "edited copy");
          writeFileSync(join(vault, METRICS), "changed since the plan");
        }),
        migrationSite(),
      ),
    );
    expect(message).toContain(join(dest, INDEX));
    expect(message).not.toContain("was unwound");
    expect(tree(dest)).toEqual([INDEX]);
  });

  test("takes back a copy it could not read", () => {
    const { vault, dest } = seed();
    const ready = plan(vault, dest);
    let failed = false;
    const message = refusalOf(() =>
      onOpen(
        join(dest, INDEX),
        () => {
          if (failed) return;
          failed = true;
          throw new Error("EIO: i/o error");
        },
        () => applyStateMigration(ready, OWNER_COPIES, migrationSite()),
      ),
    );
    expect(message).toContain("EIO");
    expect(message).toContain("was unwound");
    expect(existsSync(dest)).toBe(false);
  });

  test("takes every copy back when its manifest cannot be written, so it can run again", () => {
    const { vault, dest } = seed();
    const ready = plan(vault, dest);
    const real = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to) === join(dest, MIGRATION_MANIFEST_FILE)) throw new Error("ENOSPC: disk full");
      real(from, to);
    });
    let message: string;
    try {
      message = refusalOf(() => applyStateMigration(ready, OWNER_COPIES, migrationSite()));
    } finally {
      spy.mockRestore();
    }
    expect(message).toContain("ENOSPC");
    expect(existsSync(dest)).toBe(false);
    expect(read(join(vault, KEYFILE))).toBe("key");
    applyStateMigration(plan(vault, dest), OWNER_COPIES, migrationSite());
    expect(read(join(dest, KEYFILE))).toBe("key");
  });

  test("goes on past a file it cannot delete, and names apart the ones not to delete", () => {
    const { vault, dest } = seed();
    const ready = plan(vault, dest);
    const message = refusalOf(() =>
      undeletable(join(vault, KEYFILE), () =>
        applyStateMigration(
          ready,
          whileCopying(() => writeFileSync(join(vault, INDEX), "edited meanwhile")),
          migrationSite(),
          join(parent, "other.yaml"),
        ),
      ),
    );
    expect(message).toContain(`\`${stateRollbackCommand(dest, join(parent, "other.yaml"))}\``);
    const [undeleted, only] = message.split("Do NOT remove");
    expect(undeleted).toContain(join(vault, KEYFILE));
    expect(undeleted).not.toContain(join(vault, INDEX));
    expect(only).toContain(join(vault, INDEX));
    expect(existsSync(join(vault, METRICS))).toBe(false);
  });

  test("a rollback names the copy it cannot delete and keeps the manifest", () => {
    const { vault, dest } = moved();
    const ready = planStateRollback({ destination: dest });
    const result = undeletable(join(dest, INDEX), () =>
      applyStateRollback(ready, OWNER_COPIES, migrationSite()),
    );
    expect(result.refused.map((r) => [r.relative_path, r.code])).toEqual([
      [INDEX, ROLLBACK_REFUSAL.copyNotRemoved],
    ]);
    expect(result.restored).toContain(INDEX);
    expect(read(join(vault, INDEX))).toBe("index");
    expect(read(join(vault, KEYFILE))).toBe("key");
    expect(result.manifest_removed).toBe(false);
  });

  test("a rollback that cannot write a file says so, and is finished by the next one", () => {
    const { vault, dest } = moved();
    const refuse = Object.assign(() => false, restrictToOwner) as unknown as typeof restrictToOwner;
    const message = refusalOf(() =>
      applyStateRollback(
        planStateRollback({ destination: dest }),
        {
          ...OWNER_COPIES,
          protectToOwner: refuse,
        },
        migrationSite(),
      ),
    );
    expect(message).toContain(KEYFILE);
    expect(message).toContain("could not be restricted");
    expect(read(join(dest, KEYFILE))).toBe("key");
    const again = applyStateRollback(
      planStateRollback({ destination: dest }),
      OWNER_COPIES,
      migrationSite(),
    );
    expect(again.manifest_removed).toBe(true);
    expect(read(join(vault, KEYFILE))).toBe("key");
  });
});

// chmod cannot deny access on Windows or as root (tests/helpers/platform.ts).
test.skipIf(CHMOD_CANNOT_DENY)("a ledger folder that cannot be listed is one refusal", () => {
  const { vault, dest } = seed();
  const folder = join(vault, ".open-second-brain");
  write(join(folder, "maintenance-runs.jsonl"), "{}\n");
  // Several ledgers share this one, which is a state surface itself.
  const log = join(vault, "Brain", "log");
  const ledgers = STATE_SURFACES.filter((surface) => surface.sharded_ledger === true)
    .map((surface) => surface.derive(vault, null))
    .filter((path) => dirname(path) === log);
  expect(ledgers.length).toBeGreaterThan(1);
  for (const ledger of ledgers) write(ledger, "{}\n");
  // Files in it can be opened by name, but not listed.
  for (const dir of [folder, log]) chmodSync(dir, 0o300);
  try {
    const refusals = plan(vault, dest).refusals.filter(
      (r) => r.code === MIGRATION_REFUSAL.unreadableSurface,
    );
    for (const dir of [folder, log]) {
      expect(refusals.filter((r) => r.path === dir)).toHaveLength(1);
    }
  } finally {
    for (const dir of [folder, log]) chmodSync(dir, 0o755);
  }
});

test("the rollback command quotes its paths for the shell that reads it", () => {
  expect(stateRollbackCommand("/a b/moved", "/c d/config.yaml", " --apply", "linux")).toBe(
    "o2b state rollback --from '/a b/moved' --config '/c d/config.yaml' --apply",
  );
  expect(stateRollbackCommand("C:\\a b", null, "", "win32")).toBe(
    'o2b state rollback --from "C:\\a b"',
  );
  expect(stateRollbackCommand("C:\\$a", null, "", "win32")).toBe(
    'o2b state rollback --from "C:\\$a" (in cmd.exe; in PowerShell: ' +
      "o2b state rollback --from 'C:\\$a')",
  );
  expect(stateRollbackCommand("C:\\%a%", null, "", "win32")).toBe(
    "o2b state rollback --from 'C:\\%a%' (in PowerShell; cmd.exe cannot take this path literally)",
  );
});

describe("a secret made in the vault while a rollback copies the same one", () => {
  test("stays, is named, and its copy and the manifest stay", () => {
    const { vault, dest } = moved();
    const made = join(vault, KEYFILE);
    const result = applyStateRollback(
      planStateRollback({ destination: dest }),
      // Asked for the secrets folder right before the secret is copied into it.
      whileCopying(() => write(made, "made meanwhile")),
      migrationSite(),
    );
    expect(read(made)).toBe("made meanwhile");
    expect(read(join(dest, KEYFILE))).toBe("key");
    expect(result.refused.map((r) => [r.relative_path, r.code])).toEqual([
      [KEYFILE, ROLLBACK_REFUSAL.sourceDiverged],
    ]);
    expect(result.restored).toContain(INDEX);
    expect(result.manifest_removed).toBe(false);
  });
});

describe("a rollback run again", () => {
  test("finishes when an earlier run already put files back", () => {
    const { vault, dest } = moved();
    // What the first run did before it stopped: the file is back, its copy gone.
    write(join(vault, INDEX), "index");
    rmSync(join(dest, INDEX));
    const again = planStateRollback({ destination: dest });
    expect(again.refusals).toEqual([]);
    const result = applyStateRollback(again, OWNER_COPIES, migrationSite());
    expect(result.refused).toEqual([]);
    expect(result.manifest_removed).toBe(true);
    expect(read(join(vault, KEYFILE))).toBe("key");
  });

  test("a file put back and edited since is kept, and the remedy says what is left to do", () => {
    const { vault, dest } = moved();
    write(join(vault, INDEX), "edited since");
    rmSync(join(dest, INDEX));
    const [refusal] = planStateRollback({ destination: dest }).refusals;
    expect(refusal?.code).toBe("missing_at_destination");
    expect(refusal?.found).toContain(join(vault, INDEX));
    expect(refusal?.remedy).toContain(MIGRATION_MANIFEST_FILE);
    applyStateRollback(planStateRollback({ destination: dest }), OWNER_COPIES, migrationSite());
    expect(read(join(vault, INDEX))).toBe("edited since");
  });

  test("a file edited after the plan whose copy is gone is not said to have one", () => {
    const { vault, dest } = moved();
    write(join(vault, INDEX), "index");
    rmSync(join(dest, INDEX));
    const again = planStateRollback({ destination: dest });
    write(join(vault, INDEX), "edited since");
    const [refusal] = applyStateRollback(again, OWNER_COPIES, migrationSite()).refused;
    expect(refusal?.code).toBe(ROLLBACK_REFUSAL.missingAtDestination);
    expect(refusal?.found).toContain(join(vault, INDEX));
    expect(read(join(vault, INDEX))).toBe("edited since");
  });

  test("a copy that vanished after the plan is refused, not a crash", () => {
    const { dest } = moved();
    const rollbackPlan = planStateRollback({ destination: dest });
    rmSync(join(dest, INDEX));
    const result = applyStateRollback(rollbackPlan, OWNER_COPIES, migrationSite());
    expect(result.refused.map((r) => r.code)).toEqual(["missing_at_destination"]);
    expect(result.restored).toContain(KEYFILE);
  });
});

describe.skipIf(IS_WINDOWS)("a linked folder", () => {
  test("above a state folder is refused by the plan, and the target stays", () => {
    const { vault, dest } = seed();
    const outside = join(parent, "outside");
    renameSync(join(vault, ".open-second-brain"), outside);
    symlinkSync(outside, join(vault, ".open-second-brain"));
    const refused = plan(vault, dest).refusals;
    expect(new Set(refused.map((r) => r.code))).toEqual(new Set([MIGRATION_REFUSAL.symlink]));
    expect(refused[0]?.found).toContain("outside the vault");
    expect(() => applyStateMigration(plan(vault, dest), OWNER_COPIES, migrationSite())).toThrow(
      /symlink/,
    );
    expect(read(join(outside, "secrets", "keyfile"))).toBe("key");
  });

  test("put in the vault's place after the plan stops the move", () => {
    const { vault, dest } = seed();
    const ready = plan(vault, dest);
    const outside = join(parent, "outside");
    renameSync(join(vault, ".open-second-brain"), outside);
    symlinkSync(outside, join(vault, ".open-second-brain"));
    expect(() => applyStateMigration(ready, OWNER_COPIES, migrationSite())).toThrow(
      /symbolic link/,
    );
    expect(existsSync(dest)).toBe(false);
    expect(read(join(outside, "secrets", "keyfile"))).toBe("key");
  });

  test("put there during the copies: nothing outside is deleted", () => {
    const { vault, dest } = seed();
    const outside = join(parent, "outside");
    // Copied before the secrets folder, whose protection is the moment the link is put there.
    const early = ".open-second-brain/attestations";
    write(join(vault, early, "one.json"), "{}\n");
    mkdirSync(join(outside, "empty"), { recursive: true });
    write(join(outside, "one.json"), "{}\n");
    const result = applyStateMigration(
      plan(vault, dest),
      whileCopying(() => {
        rmSync(join(vault, early), { recursive: true });
        symlinkSync(outside, join(vault, early));
      }),
      migrationSite(),
    );
    expect(result.kept.map((k) => k.relative_path)).toEqual([`${early}/one.json`]);
    expect(readdirSync(outside).toSorted()).toEqual(["empty", "one.json"]);
  });

  test("at the destination takes no copy and loses no file", () => {
    const { vault, dest } = seed();
    const ready = plan(vault, dest);
    const outside = join(parent, "outside");
    mkdirSync(outside);
    symlinkSync(outside, dest);
    expect(() => applyStateMigration(ready, OWNER_COPIES, migrationSite())).toThrow(/destination/);
    expect(readdirSync(outside)).toEqual([]);

    rmSync(dest);
    mkdirSync(dest);
    symlinkSync(outside, join(dest, ".open-second-brain"));
    expect(() => applyStateMigration(ready, OWNER_COPIES, migrationSite())).toThrow(
      /symbolic link/,
    );
    expect(readdirSync(outside)).toEqual([]);
    expect(read(join(vault, KEYFILE))).toBe("key");
  });
});

describe("the files a move may bind", () => {
  test("a Markdown file in a state folder goes and comes back", () => {
    const { vault, dest } = seed();
    const readme = join(vault, ".open-second-brain/secrets/README.md");
    write(readme, "what this is\n");
    applyStateMigration(plan(vault, dest), OWNER_COPIES, migrationSite());
    expect(existsSync(readme)).toBe(false);
    const result = applyStateRollback(
      planStateRollback({ destination: dest }),
      OWNER_COPIES,
      migrationSite(),
    );
    expect(result.refused).toEqual([]);
    expect(read(readme)).toBe("what this is\n");
  });

  test("a path that is no state place is refused by name, the rest comes back", () => {
    const { vault, dest } = moved();
    const manifestPath = join(dest, MIGRATION_MANIFEST_FILE);
    const { digest: _digest, ...body } = JSON.parse(read(manifestPath));
    const foreign = [".git/hooks/post-commit", "Brain/preferences/pref-planted.md"];
    const entries = foreign.map((relative_path) => {
      write(join(dest, relative_path), "planted");
      return { relative_path, bytes: 7, digest: sha256Hex("planted") };
    });
    writeFileSync(
      manifestPath,
      JSON.stringify(sealWithDigest({ ...body, entries: [...entries, ...body.entries] })),
    );
    const result = applyStateRollback(
      planStateRollback({ destination: dest }),
      OWNER_COPIES,
      migrationSite(),
    );
    expect(result.refused.map((r) => [r.relative_path, r.code])).toEqual(
      foreign.map((path) => [path, "not_a_state_path"]),
    );
    for (const path of foreign) expect(existsSync(join(vault, path))).toBe(false);
    expect(read(join(vault, KEYFILE))).toBe("key");
  });

  test("a search index the setting puts elsewhere in the vault comes back while the setting names it", () => {
    const { vault, dest } = seed();
    const index = join(vault, "data", "search.sqlite");
    write(index, "own place");
    const config = { search_db_path: index };
    applyStateMigration(plan(vault, dest, config), OWNER_COPIES, migrationSite());
    expect(existsSync(index)).toBe(false);

    const without = planStateRollback({ destination: dest });
    const refusal = without.refusals.find((r) => r.code === "not_a_state_path");
    expect(refusal?.relative_path).toBe("data/search.sqlite");
    expect(refusal?.remedy).toContain("OPEN_SECOND_BRAIN_SEARCH_DB");

    // The vault was renamed: the setting still names the place in the old one.
    const renamed = `${vault}-renamed`;
    renameSync(vault, renamed);
    const back = planStateRollback({ destination: dest, vault: renamed, env: {}, config });
    expect(back.refusals).toEqual([]);
    applyStateRollback(back, OWNER_COPIES, migrationSite());
    expect(read(join(renamed, "data", "search.sqlite"))).toBe("own place");
  });
});

test("the files a ledger keeps per device move and come back", () => {
  const { vault, dest } = seed();
  // No file has the ledger's own name: every machine with a device id writes its own.
  const shards = [
    ".open-second-brain/maintenance-runs.dev-a.jsonl",
    ".open-second-brain/maintenance-runs.dev-b.jsonl",
    "Brain/.state/session-lineage.dev-a.jsonl",
  ];
  for (const shard of shards) write(join(vault, shard), "{}\n");
  const ready = plan(vault, dest);
  expect(ready.refusals).toEqual([]);
  expect(applyStateMigration(ready, OWNER_COPIES, migrationSite()).moved).toEqual(
    expect.arrayContaining(shards),
  );
  const result = applyStateRollback(
    planStateRollback({ destination: dest }),
    OWNER_COPIES,
    migrationSite(),
  );
  expect(result.refused).toEqual([]);
  for (const shard of shards) expect(existsSync(join(vault, shard))).toBe(true);
});
