/**
 * What a state move and its rollback never do: delete the only copy of a
 * file, delete an edit made while they ran, act through a linked folder,
 * or bind a file the rollback would not put back.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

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
  type MigrationPlan,
} from "../../../src/core/store-migration/state-migrate.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { OWNER_COPIES } from "../../helpers/store-migration-operations.ts";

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
  planStateMigration({ vault, destination, env: {}, config });

function moved(): { vault: string; dest: string } {
  const at = seed();
  applyStateMigration(plan(at.vault, at.dest), OWNER_COPIES);
  return at;
}

const read = (path: string): string => readFileSync(path, "utf8");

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
      applyStateRollback(planStateRollback({ destination: dest }), OWNER_COPIES).manifest_removed,
    ).toBe(true);
  });

  test.skipIf(IS_WINDOWS)("a vault that became the same folder after the plan is refused", () => {
    const { vault, dest } = moved();
    const rollbackPlan = planStateRollback({ destination: dest });
    rmSync(vault, { recursive: true });
    symlinkSync(dest, vault);
    expect(() => applyStateRollback(rollbackPlan, OWNER_COPIES)).toThrow(/same folder/);
    expect(read(join(dest, KEYFILE))).toBe("key");
  });
});

describe("an edit made while files move", () => {
  test("a vault file edited after it was copied stays and is named", () => {
    const { vault, dest } = seed();
    const result = applyStateMigration(
      plan(vault, dest),
      whileCopying(() => writeFileSync(join(vault, INDEX), "edited meanwhile")),
    );
    expect(read(join(vault, INDEX))).toBe("edited meanwhile");
    expect(result.kept.map((k) => k.relative_path)).toEqual([INDEX]);
    expect(result.moved).not.toContain(INDEX);
    expect(result.moved).toContain(KEYFILE);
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
    const result = applyStateRollback(rollbackPlan, OWNER_COPIES);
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

describe("a secret made in the vault while a rollback copies the same one", () => {
  test("stays, is named, and its copy and the manifest stay", () => {
    const { vault, dest } = moved();
    const made = join(vault, KEYFILE);
    const result = applyStateRollback(
      planStateRollback({ destination: dest }),
      // Asked for the secrets folder right before the secret is copied into it.
      whileCopying(() => write(made, "made meanwhile")),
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
    const result = applyStateRollback(again, OWNER_COPIES);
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
    applyStateRollback(planStateRollback({ destination: dest }), OWNER_COPIES);
    expect(read(join(vault, INDEX))).toBe("edited since");
  });

  test("a copy that vanished after the plan is refused, not a crash", () => {
    const { dest } = moved();
    const rollbackPlan = planStateRollback({ destination: dest });
    rmSync(join(dest, INDEX));
    const result = applyStateRollback(rollbackPlan, OWNER_COPIES);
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
    expect(() => applyStateMigration(plan(vault, dest), OWNER_COPIES)).toThrow(/symlink/);
    expect(read(join(outside, "secrets", "keyfile"))).toBe("key");
  });

  test("put in the vault's place after the plan stops the move", () => {
    const { vault, dest } = seed();
    const ready = plan(vault, dest);
    const outside = join(parent, "outside");
    renameSync(join(vault, ".open-second-brain"), outside);
    symlinkSync(outside, join(vault, ".open-second-brain"));
    expect(() => applyStateMigration(ready, OWNER_COPIES)).toThrow(/symbolic link/);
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
    expect(() => applyStateMigration(ready, OWNER_COPIES)).toThrow(/destination/);
    expect(readdirSync(outside)).toEqual([]);

    rmSync(dest);
    mkdirSync(dest);
    symlinkSync(outside, join(dest, ".open-second-brain"));
    expect(() => applyStateMigration(ready, OWNER_COPIES)).toThrow(/symbolic link/);
    expect(readdirSync(outside)).toEqual([]);
    expect(read(join(vault, KEYFILE))).toBe("key");
  });
});

describe("the files a move may bind", () => {
  test("a Markdown file in a state folder goes and comes back", () => {
    const { vault, dest } = seed();
    const readme = join(vault, ".open-second-brain/secrets/README.md");
    write(readme, "what this is\n");
    applyStateMigration(plan(vault, dest), OWNER_COPIES);
    expect(existsSync(readme)).toBe(false);
    const result = applyStateRollback(planStateRollback({ destination: dest }), OWNER_COPIES);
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
    const result = applyStateRollback(planStateRollback({ destination: dest }), OWNER_COPIES);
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
    applyStateMigration(plan(vault, dest, config), OWNER_COPIES);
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
    applyStateRollback(back, OWNER_COPIES);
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
  expect(applyStateMigration(ready, OWNER_COPIES).moved).toEqual(expect.arrayContaining(shards));
  const result = applyStateRollback(planStateRollback({ destination: dest }), OWNER_COPIES);
  expect(result.refused).toEqual([]);
  for (const shard of shards) expect(existsSync(join(vault, shard))).toBe(true);
});
