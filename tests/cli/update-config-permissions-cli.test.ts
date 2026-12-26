/**
 * `o2b update` and the machine config's permissions, end to end: the step
 * prints one `machine config permissions:` line and reports itself as
 * `machine_config_permissions` under `--json`, a dry run leaves the file as
 * it is, and the step's outcome never changes the update's exit code.
 *
 * Each update runs in its own process with the fixture's home, config and
 * data folders, so no real home is read or written. A config its owner
 * cannot read ends the update with its error, after the step. The step's
 * `error` status is pinned on the step itself in
 * `update-config-permissions.test.ts`; here the exit code is compared
 * across the statuses a spawned update can reach.
 */
import { beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

interface MachineConfigPermissionsField {
  status: string;
  path: string;
  reason: string;
}

const mkTemp = tempDirs();
let root: string;
let config: string;
let env: Record<string, string>;

beforeEach(() => {
  root = mkTemp("o2b-update-config-cli-");
  const vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  config = join(root, "config.yaml");
  writeFileSync(config, `vault: ${vault}\n`, { mode: 0o644 });
  chmodSync(config, 0o644);
  env = {
    OPEN_SECOND_BRAIN_CONFIG: config,
    HOME: join(root, "home"),
    USERPROFILE: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_DATA_HOME: join(root, "data"),
    LOCALAPPDATA: join(root, "state"),
    O2B_DEVICE_ID: "dev-a",
    OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION: "false",
    OPEN_SECOND_BRAIN_DREAM_AUTO: "false",
    // Every agent host's configuration directory inside the fixture, even
    // when the developer exports one of these for daily use.
    CODEX_HOME: join(root, "home", ".codex"),
    GROK_HOME: join(root, "home", ".grok"),
    PI_HOME: join(root, "home", ".pi"),
  };
});

const update = (...args: string[]) => runCli(["update", ...args], { env, subprocess: true });

function field(stdout: string): MachineConfigPermissionsField {
  return (JSON.parse(stdout) as { machine_config_permissions: MachineConfigPermissionsField })
    .machine_config_permissions;
}

describe("o2b update reports the machine config permissions step", () => {
  // POSIX permission bits do not apply when process.platform === "win32".
  test.skipIf(process.platform === "win32")(
    "prints one line and narrows a 0644 config",
    async () => {
      const run = await update();

      expect(run.stdout).toContain(`machine config permissions: changed (${config}; `);
      expect(statSync(config).mode & 0o777).toBe(0o600);
      expect(run.returncode).toBe(0);
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "narrows a config its owner cannot read, and still ends with the error of the reading",
    async () => {
      chmodSync(config, 0o040);
      const dry = await update("--dry-run");
      expect(dry.stderr).toContain("a real run would remove");
      expect(statSync(config).mode & 0o777).toBe(0o040);

      const run = await update();
      expect(statSync(config).mode & 0o777).toBe(0o000);
      expect(run.stderr).toContain(`machine config permissions: changed (${config}; `);
      expect(run.stderr).toContain("owner cannot read it");
      expect(run.stderr).toContain("`chmod 600 ");
      expect(run.stderr).toContain("failed to read plugin config");
      expect([dry.returncode, run.returncode]).toEqual([1, 1]);
    },
  );

  test("a dry run reports skipped and leaves the file as it is", async () => {
    const run = await update("--dry-run", "--json");

    const step = field(run.stdout);
    expect(step.status).toBe("skipped");
    if (process.platform === "win32") {
      expect(step.reason).toContain("Windows");
    } else {
      // The line says what a real run would do, not only that this one was dry.
      expect(step.reason).toContain("a real run would remove");
      expect(statSync(config).mode & 0o777).toBe(0o644);
    }
    expect(run.returncode).toBe(0);
  });

  // Symbolic links to files need a privilege on Windows, where the step is skipped anyway.
  test.skipIf(process.platform === "win32")(
    "the step's outcome leaves the exit code as it is",
    async () => {
      const changed = await update("--json");
      expect(field(changed.stdout).status).toBe("changed");

      const target = join(root, "linked-config.yaml");
      writeFileSync(target, `vault: ${join(root, "vault")}\n`, { mode: 0o644 });
      chmodSync(target, 0o644);
      const link = join(root, "link-config.yaml");
      symlinkSync(target, link);
      env["OPEN_SECOND_BRAIN_CONFIG"] = link;
      const skipped = await update("--json");
      expect(field(skipped.stdout).status).toBe("skipped");
      expect(statSync(target).mode & 0o777).toBe(0o644);

      expect(skipped.returncode).toBe(changed.returncode);
      expect(changed.returncode).toBe(0);
    },
  );
});
