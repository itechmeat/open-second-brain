/**
 * Files a stopped migration leaves cut: a run resumed after its backup
 * manifest was lost takes the backup again instead of switching without a
 * way back, and a skill, a token map or a restored state file whose write
 * the disk refused part way is never taken for the user's own version.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import * as custody from "../../../src/core/brain/secrets/index.ts";
import { renderMigration } from "../../../src/cli/brain/verbs/migrate-store.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { placeDeviceTokens } from "../../../src/core/runtime/device-config.ts";
import { snapshotPath } from "../../../src/core/state/machine-state-paths.ts";
import { migrationCatalogue } from "../../../src/core/store-migration/catalogue.ts";
import { migrationDir } from "../../../src/core/store-migration/journal.ts";
import { copyStateFile, placeVaultFiles } from "../../../src/core/store-migration/local-state.ts";
import {
  applyStateMigration,
  applyStateRollback,
  planStateMigration,
  planStateRollback,
} from "../../../src/core/store-migration/state-migrate.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { makeLegacyVault, type LegacyVaultFixture } from "./fixtures/legacy-vault.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { rollback } from "./fixtures/outcome.ts";
import { OWNER_COPIES, SEARCH_READS } from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const FAST = { settleMs: 0 } as const;
const TOKENS = ".open-second-brain/secrets/mcp-tokens.json";

let fleet: Fleet | null = null;
let legacy: LegacyVaultFixture | null = null;
afterEach(() => {
  fleet?.cleanup();
  fleet = null;
  legacy?.cleanup();
  legacy = null;
});

function machine(): Machine {
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  return a;
}

/** A skill to place, with `during` run once its copy has its name and before it is checked. */
function racedSkill(during: (skill: string, copy: string) => void): {
  readonly a: Machine;
  readonly target: string;
  readonly place: () => void;
} {
  const a = machine();
  a.write("Brain/skills/one/SKILL.md", "first\n");
  const skill = join(a.vault, "Brain", "skills", "one", "SKILL.md");
  const target = join(a.vault, "skills", "one", "SKILL.md");
  const place = (): void => {
    const real = fs.linkSync;
    const spy = spyOn(fs, "linkSync").mockImplementation(((
      ...args: Parameters<typeof fs.linkSync>
    ) => {
      real(...args);
      if (args[1] === target) during(skill, target);
    }) as never);
    try {
      placeVaultFiles(a.vault, migrationCatalogue(a.vault));
    } finally {
      spy.mockRestore();
    }
  };
  return { a, target, place };
}

/** Run a copy step whose writes the kernel refuses past 8 KiB. */
function cutWrite(...args: string[]): string {
  const child = join(import.meta.dir, "fixtures", "cut-write-child.ts");
  const limited = join(import.meta.dir, "fixtures", "cut-write.sh");
  const run = spawnSync("bash", [limited, process.execPath, child, ...args], {
    env: process.env,
    encoding: "utf8",
  });
  expect(run.status, run.stderr).toBe(4);
  // The refused write stopped the step, not some failure before it.
  expect(run.stdout).toMatch(/EFBIG|file too large/i);
  return run.stdout;
}

/** The files of `dir`, hidden ones included. */
const names = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir) : []);

/** Copy the vault's token map to the device config; returns the copy's path. */
function placedAt(a: Machine, config: string, dir: string): string {
  const placed = placeDeviceTokens(a.vault, config, dir, custody);
  if (placed.status !== "copied") throw new Error(`the token map was not copied: ${placed.status}`);
  return placed.path;
}

describe("a run resumed without a readable backup", () => {
  for (const damage of [
    "cut",
    "missing",
    "{}",
    "no rows",
    "another vault",
    "no copies",
    "cut snapshot",
  ] as const) {
    test(`manifest or copies damaged (${damage}): the backup is taken again and a rollback works`, () => {
      const a = machine();
      const kill = join(import.meta.dir, "fixtures", "kill-child.ts");
      spawnSync(process.execPath, [kill, "migrate", a.vault, "1"], { env: process.env });
      a.use();
      const manifest = join(migrationDir(a.store()), "backup", "manifest.json");
      expect(existsSync(manifest)).toBe(true);
      if (damage === "cut") truncateSync(manifest, 40);
      else if (damage === "missing") rmSync(manifest);
      else if (damage === "{}") writeFileSync(manifest, "{}\n");
      else if (damage === "cut snapshot") {
        const copies = join(dirname(manifest), "snapshot");
        truncateSync(join(copies, readdirSync(copies)[0]!), 40);
      } else if (damage === "no copies") {
        const root = dirname(manifest);
        rmSync(join(root, readdirSync(join(root, "files")).length > 0 ? "files" : "snapshot"), {
          recursive: true,
        });
      } else {
        const parsed = JSON.parse(readFileSync(manifest, "utf8")) as Record<string, unknown>;
        const changed =
          damage === "no rows" ? { files: [{}] } : { vault: { vault_id: "other", path: "/other" } };
        writeFileSync(manifest, JSON.stringify({ ...parsed, ...changed }));
      }

      const resumed = runMigration(a.vault, { ...FAST, resume: true });
      expect(resumed.ok).toBe(true);
      expect(resumed.backup?.snapshot).toBeString();
      a.use();
      expect(JSON.parse(readFileSync(manifest, "utf8")).snapshot).toBe(resumed.backup!.snapshot);
      // The archives in the vault are pruned in time: the backup's own copy has to do.
      const archive = snapshotPath(a.vault, resumed.backup!.snapshot!);
      rmSync(archive, { force: true });
      rmSync(join(a.vault, "Brain", ".snapshots", basename(archive)), { force: true });
      expect(rollback(a.vault).restored_files).toBeGreaterThan(0);
    });
  }

  test("a readable manifest is kept, not taken again", () => {
    const a = machine();
    const kill = join(import.meta.dir, "fixtures", "kill-child.ts");
    spawnSync(process.execPath, [kill, "migrate", a.vault, "1"], { env: process.env });
    a.use();
    const manifest = join(migrationDir(a.store()), "backup", "manifest.json");
    const before = readFileSync(manifest, "utf8");
    expect(runMigration(a.vault, { ...FAST, resume: true }).ok).toBe(true);
    expect(readFileSync(manifest, "utf8")).toBe(before);
  });
});

describe("a copy the disk cut part way", () => {
  test.skipIf(IS_WINDOWS)("a skill: nothing is left, and the next run places it whole", () => {
    const a = machine();
    const body = "S".repeat(64 * 1024);
    a.write("Brain/skills/big/SKILL.md", body);
    cutWrite("skills", a.vault);
    expect(names(join(a.vault, "skills", "big"))).toEqual([]);
    const again = placeVaultFiles(a.vault, migrationCatalogue(a.vault));
    expect(again.kept).toEqual([]);
    expect(readFileSync(join(a.vault, "skills", "big", "SKILL.md"), "utf8")).toBe(body);
  });

  test("a skill that changes while it is copied is not kept as the user's own", () => {
    const { a, target, place } = racedSkill((skill) => writeFileSync(skill, "second\n"));
    expect(place).toThrow(/does not match/);
    expect(existsSync(target)).toBe(false);
    expect(placeVaultFiles(a.vault, migrationCatalogue(a.vault)).kept).toEqual([]);
    expect(readFileSync(target, "utf8")).toBe("second\n");
  });

  test("a skill removed while it is copied leaves no copy behind", () => {
    const { target, place } = racedSkill((skill) => rmSync(skill));
    expect(place).toThrow(/does not match/);
    expect(existsSync(target)).toBe(false);
  });

  test("an edit of the copy made before it is checked stays", () => {
    const { target, place } = racedSkill((_skill, copy) =>
      writeFileSync(copy, "the user's edit\n"),
    );
    expect(place).toThrow(/does not match/);
    expect(readFileSync(target, "utf8")).toBe("the user's edit\n");
  });

  test("a skill that differs is kept and named in the text report", () => {
    const a = machine();
    a.write("Brain/skills/mine/SKILL.md", "from the brain\n");
    a.write("skills/mine/SKILL.md", "the user's own\n");
    const result = runMigration(a.vault, FAST);
    expect(result.vault_files_kept).toEqual(["Brain/skills/mine/SKILL.md"]);
    expect(renderMigration(result)).toContain("Brain/skills/mine/SKILL.md");
    expect(readFileSync(join(a.vault, "skills", "mine", "SKILL.md"), "utf8")).toBe(
      "the user's own\n",
    );
  });

  test.skipIf(IS_WINDOWS)("the token map: nothing is left, and the next run copies it", () => {
    const a = machine();
    const body = JSON.stringify({ t: "x".repeat(40_000) });
    a.write(TOKENS, body);
    const dir = join(dirname(a.vault), "migration");
    mkdirSync(dir);
    const config = defaultConfigPath();
    cutWrite("tokens", a.vault, config, dir);
    expect(names(dirname(config)).filter((name) => name.includes("token"))).toEqual([]);
    expect(readFileSync(placedAt(a, config, dir), "utf8")).toBe(body);
    expect(existsSync(join(dir, "device-tokens.json"))).toBe(true);
  });

  test("a cut token map an earlier release left is set aside and replaced", () => {
    const a = machine();
    const body = JSON.stringify({ t: "x".repeat(400) });
    a.write(TOKENS, body);
    const dir = join(dirname(a.vault), "migration");
    mkdirSync(dir);
    const config = defaultConfigPath();
    const target = placedAt(a, config, dir);
    writeFileSync(target, body.slice(0, 100));
    const placed = placeDeviceTokens(a.vault, config, dir, custody);
    expect(placed).toEqual({ status: "copied", path: target, set_aside: `${target}.unreadable` });
    expect(readFileSync(target, "utf8")).toBe(body);
    expect(readFileSync(`${target}.unreadable`, "utf8")).toBe(body.slice(0, 100));
  });

  test("a cut token map another process sets aside first does not stop this one", () => {
    const a = machine();
    const body = JSON.stringify({ t: "x".repeat(400) });
    a.write(TOKENS, body);
    const dir = join(dirname(a.vault), "migration");
    mkdirSync(dir);
    const config = defaultConfigPath();
    const target = placedAt(a, config, dir);
    writeFileSync(target, body.slice(0, 100));
    const real = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation(((
      ...args: Parameters<typeof fs.renameSync>
    ) => {
      // The other process gets there between the check and this rename.
      if (args[1] === `${target}.unreadable`) real(...args);
      return real(...args);
    }) as never);
    try {
      expect(placeDeviceTokens(a.vault, config, dir, custody)).toEqual({
        status: "copied",
        path: target,
      });
    } finally {
      spy.mockRestore();
    }
    expect(readFileSync(target, "utf8")).toBe(body);
    expect(readFileSync(`${target}.unreadable`, "utf8")).toBe(body.slice(0, 100));
  });

  test.skipIf(IS_WINDOWS)("a skill and a state file keep their mode whatever the umask", () => {
    const a = machine();
    const skill = "Brain/skills/shared/SKILL.md";
    a.write(skill, "# Shared\n");
    const from = join(a.vault, ...skill.split("/"));
    fs.chmodSync(from, 0o664);
    const root = join(dirname(a.vault), "state");
    const umask = process.umask(0o077);
    try {
      placeVaultFiles(a.vault, migrationCatalogue(a.vault));
      copyStateFile(from, root, "plain/SKILL.md", OWNER_COPIES, new Set());
    } finally {
      process.umask(umask);
    }
    for (const copy of [
      join(a.vault, "skills", "shared", "SKILL.md"),
      join(root, "plain", "SKILL.md"),
    ]) {
      expect(fs.statSync(copy).mode & 0o777).toBe(0o664);
    }
  });

  test("a readable token map of this device still stays", () => {
    const a = machine();
    a.write(TOKENS, JSON.stringify({ t: "vault" }));
    const dir = join(dirname(a.vault), "migration");
    mkdirSync(dir);
    const config = defaultConfigPath();
    const target = placedAt(a, config, dir);
    writeFileSync(target, JSON.stringify({ t: "device" }));
    expect(placeDeviceTokens(a.vault, config, dir, custody).status).toBe("kept");
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({ t: "device" });
  });

  test.skipIf(IS_WINDOWS)("a state rollback: the next run restores the file", () => {
    legacy = makeLegacyVault("o2b-state-cut-");
    const rel = ".open-second-brain/hook-state/big";
    const guarded = ".open-second-brain/secrets/big";
    const body = "B".repeat(64 * 1024);
    legacy.write(rel, body);
    legacy.write(guarded, body);
    const destination = join(legacy.parent, "destination");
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
    cutWrite("state", destination);
    const again = applyStateRollback(
      planStateRollback({ destination }),
      OWNER_COPIES,
      migrationSite(),
    );
    expect(again.refused.filter((r) => r.code === "source_diverged")).toEqual([]);
    for (const path of [rel, guarded]) {
      expect(readFileSync(join(legacy.vault, path), "utf8")).toBe(body);
    }
  });
});
