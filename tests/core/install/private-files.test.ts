/**
 * The other writers of files a person may have closed to others: the
 * permission rules put into a host's settings, the machine configuration,
 * the managed files an upgrade rewrites and the snapshot it takes first.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";

import { openPolicy, type PolicyHandle } from "../../../src/core/brain/policy/index.ts";
import { brainManualPath } from "../../../src/core/brain/paths.ts";
import { setConfigValue } from "../../../src/core/config.ts";
import { RULES_BLOCK_ID } from "../../../src/core/paths/index.ts";
import { removeRulesBlock, writeRulesBlock } from "../../../src/core/install/rules-block.ts";
import { applyUpgrade } from "../../helpers/upgrade.ts";
import { restoreSnapshot } from "../../../src/core/snapshots/snapshot.ts";
import { writeDeviceSettings } from "../../../src/core/runtime/device-config.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv;

beforeEach(() => {
  env = makeStoreEnv("o2b-private-files-", { dualWrite: false, partitions: [] });
});
afterEach(() => env.cleanup());

const modeOf = (path: string) => statSync(path).mode & 0o777;

/** Move `path` to `real` and leave a link to it, absolute by default. */
function linkAway(path: string, real: string, target = real): string {
  mkdirSync(dirname(path), { recursive: true });
  mkdirSync(dirname(real), { recursive: true });
  renameSync(path, real);
  symlinkSync(target, path);
  return real;
}

/** Move `path` to `real` and leave a relative link to it. */
function linkWithin(path: string, real: string): string {
  return linkAway(path, real, relative(dirname(path), real));
}

/** Give the managed manual a stale title and return its path and old bytes. */
function staleManual(): { manual: string; old: string } {
  const manual = brainManualPath(env.vault);
  const old = readFileSync(manual, "utf8").replace(/^# .*$/m, "# Old title");
  writeFileSync(manual, old);
  return { manual, old };
}

async function withProtection(
  run: (group: Awaited<ReturnType<PolicyHandle["protection"]>>) => void,
): Promise<void> {
  const policy = openPolicy({
    vault: env.vault,
    configPath: env.configPath,
    home: join(env.parent, "home"),
  });
  try {
    run(await policy.protection());
  } finally {
    policy.close();
  }
}

describe.skipIf(IS_WINDOWS)("files closed to others stay closed", () => {
  test("host settings that receive the permission rules, and lose them again", async () => {
    const home = join(env.parent, "home");
    for (const [target, file, body] of [
      ["claudecode", join(env.vault, ".claude", "settings.json"), '{"env":{"K":"invented"}}\n'],
      ["codex", join(home, ".codex", "config.toml"), '[other]\nk = "invented"\n'],
    ] as const) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, body);
      chmodSync(file, 0o600);
      await withProtection((group) => expect(group.applyProtect({ target }).changed).toBe(true));
      expect(modeOf(file)).toBe(0o600);
      await withProtection((group) => group.unprotect({ target }));
      expect(modeOf(file)).toBe(0o600);
      for (const name of readdirSync(dirname(file))) {
        expect([name, modeOf(join(dirname(file), name))]).toEqual([name, 0o600]);
      }
    }
  });

  test("host settings the permission rules create are private", async () => {
    await withProtection((group) => group.applyProtect({ target: "claudecode" }));
    expect(modeOf(join(env.vault, ".claude", "settings.json"))).toBe(0o600);
  });

  test("a rules file that receives a managed block, its backup, and the file after removal", () => {
    const file = join(env.parent, "AGENTS.md");
    writeFileSync(file, "# Private rules\n");
    chmodSync(file, 0o600);
    const { backupPath } = writeRulesBlock(file, RULES_BLOCK_ID.lessons, "a lesson");
    expect([modeOf(file), modeOf(backupPath!)]).toEqual([0o600, 0o600]);
    expect(removeRulesBlock(file, RULES_BLOCK_ID.lessons).removed).toBe(true);
    expect(modeOf(file)).toBe(0o600);
  });

  test("a machine configuration kept behind a link stays there", () => {
    const real = linkAway(env.configPath, join(env.parent, "elsewhere"));
    chmodSync(real, 0o600);
    setConfigValue("agent_name", "someone", env.configPath);
    writeDeviceSettings([{ line: "timezone: UTC" }], env.configPath);
    expect(lstatSync(env.configPath).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toContain("someone");
    expect(readFileSync(real, "utf8")).toContain("timezone: UTC");
    expect(modeOf(real)).toBe(0o600);
  });

  test("an upgrade keeps the mode and the link of a managed file, and its snapshot is private", () => {
    const { manual, old } = staleManual();
    const real = linkWithin(manual, join(env.vault, "Brain", "manual-kept.md"));
    chmodSync(real, 0o600);
    const result = applyUpgrade(env.vault, { configPath: env.configPath });
    expect(result.files_updated).toContain("Brain/_BRAIN.md");
    expect(lstatSync(manual).isSymbolicLink()).toBe(true);
    expect(readlinkSync(manual)).toBe("manual-kept.md");
    expect(readFileSync(real, "utf8")).not.toContain("# Old title");
    expect(modeOf(real)).toBe(0o600);
    expect(modeOf(result.snapshot_path)).toBe(0o600);

    restoreSnapshot(env.vault, result.run_id);
    expect(lstatSync(manual).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toBe(old);
  });

  test("an upgrade replaces an absolute in-Brain link the snapshot cannot restore", () => {
    const { manual, old } = staleManual();
    const real = linkAway(manual, join(env.vault, "Brain", "manual-absolute.md"));
    applyUpgrade(env.vault, { configPath: env.configPath });
    expect(lstatSync(manual).isSymbolicLink()).toBe(false);
    expect(readFileSync(manual, "utf8")).not.toContain("# Old title");
    expect(readFileSync(real, "utf8")).toBe(old);
  });

  test("an upgrade replaces a link into a snapshot-excluded folder", () => {
    const { manual, old } = staleManual();
    const real = linkWithin(manual, join(env.vault, "Brain", ".artifacts", "manual.md"));
    applyUpgrade(env.vault, { configPath: env.configPath });
    expect(lstatSync(manual).isSymbolicLink()).toBe(false);
    expect(readFileSync(manual, "utf8")).not.toContain("# Old title");
    expect(readFileSync(real, "utf8")).toBe(old);
  });

  test("an upgrade replaces a chained link whose final hop is absolute", () => {
    const { manual, old } = staleManual();
    const real = join(env.vault, "Brain", "manual-chained.md");
    writeFileSync(real, old);
    symlinkSync(real, join(env.vault, "Brain", "hop.md"));
    rmSync(manual);
    symlinkSync("hop.md", manual);
    applyUpgrade(env.vault, { configPath: env.configPath });
    expect(lstatSync(manual).isSymbolicLink()).toBe(false);
    expect(readFileSync(manual, "utf8")).not.toContain("# Old title");
    expect(readFileSync(real, "utf8")).toBe(old);
  });

  test("an upgrade replaces a managed link whose target passes through a link", () => {
    const { manual, old } = staleManual();
    const brain = join(env.vault, "Brain");
    const real = join(brain, "manual-real.md");
    writeFileSync(real, old);
    mkdirSync(join(brain, "shelf"));
    symlinkSync(join(brain, "shelf"), join(brain, "alias"));
    rmSync(manual);
    symlinkSync("alias/../manual-real.md", manual);
    applyUpgrade(env.vault, { configPath: env.configPath });
    expect(lstatSync(manual).isSymbolicLink()).toBe(false);
    expect(readFileSync(manual, "utf8")).not.toContain("# Old title");
    expect(readFileSync(real, "utf8")).toBe(old);
  });

  test("an upgrade replaces a link that climbs out of Brain and back in", () => {
    const { manual, old } = staleManual();
    const real = join(env.vault, "Brain", "manual-out-and-back.md");
    writeFileSync(real, old);
    const target = `../../${basename(env.vault)}/Brain/${basename(real)}`;
    rmSync(manual);
    symlinkSync(target, manual);
    applyUpgrade(env.vault, { configPath: env.configPath });
    expect(lstatSync(manual).isSymbolicLink()).toBe(false);
    expect(readFileSync(manual, "utf8")).not.toContain("# Old title");
    expect(readFileSync(real, "utf8")).toBe(old);
  });

  test("an upgrade replaces a link of a managed file that its snapshot could not restore", () => {
    const { manual, old } = staleManual();
    const real = linkAway(manual, join(env.vault, "manual.md"));
    applyUpgrade(env.vault, { configPath: env.configPath });
    expect(lstatSync(manual).isSymbolicLink()).toBe(false);
    expect(readFileSync(manual, "utf8")).not.toContain("# Old title");
    expect(readFileSync(real, "utf8")).toBe(old);
  });

  test("an upgrade warns of a link exactly when its snapshot cannot be restored", () => {
    const brain = join(env.vault, "Brain");
    const real = join(brain, "manual-real.md");
    const hop = join(brain, "hop.md");
    const folder = join(brain, "linked");
    const shelf = join(brain, "shelf");
    mkdirSync(shelf);
    const layouts: ReadonlyArray<readonly [string, () => string, boolean]> = [
      ["in the tree", () => "manual-real.md", false],
      ["out of Brain and back", () => "../Brain/manual-real.md", true],
      ["absolute", () => real, true],
      [
        "out of the vault and back",
        () => `../../${basename(env.vault)}/Brain/manual-real.md`,
        true,
      ],
      ["through an absolute link", () => (symlinkSync(real, hop), "hop.md"), true],
      ["through an absolute folder link", () => (symlinkSync(shelf, folder), "linked/m.md"), true],
      [
        "through a relative folder link",
        () => (symlinkSync("shelf", folder), "linked/m.md"),
        false,
      ],
      ["through a relative link", () => (symlinkSync("manual-real.md", hop), "hop.md"), false],
    ];
    for (const [name, target, refused] of layouts) {
      rmSync(hop, { force: true });
      rmSync(folder, { force: true });
      const { manual, old } = staleManual();
      rmSync(manual);
      writeFileSync(real, old);
      writeFileSync(join(shelf, "m.md"), old);
      symlinkSync(target(), manual);
      const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
      let runId: string;
      let warned: boolean;
      try {
        runId = applyUpgrade(env.vault, { configPath: env.configPath }).run_id!;
        warned = stderr.mock.calls.some(([text]) => String(text).includes("Brain/_BRAIN.md"));
      } finally {
        stderr.mockRestore();
      }
      let restored = true;
      try {
        restoreSnapshot(env.vault, runId);
      } catch (err) {
        expect((err as Error).message).toMatch(/escapes the extracted tree|refusing before/);
        restored = false;
      }
      expect([name, warned, restored]).toEqual([name, refused, !refused]);
      rmSync(manual, { force: true });
      writeFileSync(manual, old);
    }
  });

  test("an upgrade creates no file outside the vault behind a link that leads nowhere", () => {
    const manual = brainManualPath(env.vault);
    const outside = join(env.parent, "manual.md");
    rmSync(manual);
    symlinkSync(outside, manual);
    applyUpgrade(env.vault, { configPath: env.configPath });
    expect(existsSync(outside)).toBe(false);
    expect(lstatSync(manual).isSymbolicLink()).toBe(false);
  });
});
