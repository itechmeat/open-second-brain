/**
 * The `cli_launcher` check of `o2b doctor` (design D2.16; spec
 * `cli-launcher`: the doctor reports the launcher): whether the three
 * entries lead to the launcher, the root its pointer names and whether
 * that root holds its scripts, the version the record installs for the
 * user, and why the record or a version folder is not trusted when one is
 * not. Given `root`, `dirs` and `bindir`, every case is a temporary
 * machine of the launcher fixture; no real home or data folder is read.
 */
import { beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { doctor, type DoctorOptions } from "../../../src/core/doctor.ts";
import { checkLauncher } from "../../../src/core/install/launcher-check.ts";
import { launcherScriptBody } from "../../../src/core/install/launcher-layout.ts";
import {
  CLI_NAMES,
  makeLauncherMachine,
  type LauncherMachine,
} from "../../helpers/installed-cache.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();
let machine: LauncherMachine;

beforeEach(() => {
  machine = makeLauncherMachine(mkTemp);
});

function check(root: string) {
  return checkLauncher({ root, dirs: machine.dirs, bindir: machine.bin });
}

/**
 * A launcher folder as the writer leaves it (0700, scripts 0755, the
 * pointer 0600 naming `root`), and entries that lead to it.
 */
function launcherInstalled(root: string): void {
  mkdirSync(machine.launcherDir, { recursive: true });
  chmodSync(machine.launcherDir, 0o700);
  writeFileSync(join(machine.launcherDir, "pointer"), `${root}\n`);
  chmodSync(join(machine.launcherDir, "pointer"), 0o600);
  for (const name of CLI_NAMES) {
    writeFileSync(join(machine.launcherDir, name), launcherScriptBody(name, "linux"));
    chmodSync(join(machine.launcherDir, name), 0o755);
    symlinkSync(join(machine.launcherDir, name), join(machine.bin, name));
  }
}

describe("cli_launcher", () => {
  test("ok when the entries lead to the launcher and the pointer names the record's user version", () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    launcherInstalled(installed);
    const result = check(installed);
    expect(result.name).toBe("cli_launcher");
    expect(result.ok).toBe(true);
    expect(result.message).toContain("2.3.1");
    expect(result.message).toContain(installed);
    expect(result.fix).toBeUndefined();
  });

  test("ok without the o2b-mcp entry, which an earlier install did not link", () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    launcherInstalled(installed);
    rmSync(join(machine.bin, "o2b-mcp"));
    expect(check(installed).ok).toBe(true);
    // The names every install linked are missed as before.
    rmSync(join(machine.bin, "vault-log"));
    expect(check(installed).ok).toBe(false);
  });

  test("not ok, naming the entry and where it leads, when an entry leads elsewhere", () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    launcherInstalled(installed);
    rmSync(join(machine.bin, "o2b"));
    const old = machine.folder("2.3.0");
    symlinkSync(join(old, "scripts", "o2b"), join(machine.bin, "o2b"));
    const result = check(installed);
    expect(result.ok).toBe(false);
    expect(result.message).toContain(join(machine.bin, "o2b"));
    expect(result.message).toContain(join(old, "scripts", "o2b"));
    expect(result.fix).toBe("o2b install-cli");
  });

  test("not ok when the pointer names a root without its scripts", () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    launcherInstalled(machine.rootOf("2.3.0"));
    const result = check(installed);
    expect(result.ok).toBe(false);
    expect(result.message).toContain(machine.rootOf("2.3.0"));
    expect(result.message).toContain("scripts folder holds no o2b");
  });

  test("not ok, naming the folder, when the pointer holds text the launcher refuses", () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    launcherInstalled(installed);
    writeFileSync(join(machine.launcherDir, "pointer"), `relative/root\n`);
    const result = check(installed);
    expect(result.ok).toBe(false);
    expect(result.message).toContain(machine.launcherDir);
    expect(result.message).toContain("has no pointer the launcher can use");
    expect(result.fix).toBe("o2b install-cli");
  });

  test("not ok, naming both versions, when the pointer names another version than the record installs", () => {
    const installed = machine.folder("2.3.2");
    const old = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    launcherInstalled(old);
    const result = check(installed);
    expect(result.ok).toBe(false);
    expect(result.message).toContain("2.3.1");
    expect(result.message).toContain("2.3.2");
  });

  test.skipIf(process.platform === "win32")(
    "not ok when a script lost its execute bits or the pointer could be changed by another user",
    () => {
      const installed = machine.folder("2.3.1");
      machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
      launcherInstalled(installed);
      chmodSync(join(machine.launcherDir, "o2b"), 0o644);
      const script = check(installed);
      expect(script.ok).toBe(false);
      expect(script.message).toContain(`${join(machine.launcherDir, "o2b")} has mode 644`);
      chmodSync(join(machine.launcherDir, "o2b"), 0o755);
      chmodSync(join(machine.launcherDir, "pointer"), 0o660);
      const pointer = check(installed);
      expect(pointer.ok).toBe(false);
      expect(pointer.message).toContain("could be changed by another user");
      expect(pointer.fix).toBe("o2b install-cli");
    },
  );

  test("not ok when a script of this format is not the one this version writes", () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    launcherInstalled(installed);
    writeFileSync(
      join(machine.launcherDir, "vault-log"),
      `${launcherScriptBody("vault-log", "linux")}# edited\n`,
    );
    const result = check(installed);
    expect(result.ok).toBe(false);
    expect(result.message).toContain("is not the one this version writes");
  });

  // Windows has no POSIX modes: the record's mode check does not run there.
  test.skipIf(process.platform === "win32")(
    "not ok with the record's reason when the record is writable by others",
    () => {
      const installed = machine.folder("2.3.1");
      machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
      launcherInstalled(installed);
      chmodSync(machine.recordPath, 0o666);
      const result = check(installed);
      expect(result.ok).toBe(false);
      expect(result.message).toContain("can be written by others");
    },
  );

  test("ok, saying the launcher is not used, for entries that lead to a checkout", () => {
    const checkout = mkTemp("o2b-launcher-check-checkout-");
    mkdirSync(join(checkout, "scripts"), { recursive: true });
    writeFileSync(
      join(checkout, "package.json"),
      JSON.stringify({ name: "open-second-brain", version: "2.3.1" }),
    );
    for (const name of CLI_NAMES)
      symlinkSync(join(checkout, "scripts", name), join(machine.bin, name));
    const result = check(checkout);
    expect(result.ok).toBe(true);
    expect(result.message).toContain("not used");
  });

  test("ok when no entry exists at all: nothing to report until install-cli runs", () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const result = check(installed);
    expect(result.ok).toBe(true);
    expect(result.message).toContain("install-cli");
  });

  test("not ok when no entry leads to the launcher and no entry is a checkout's", () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    writeFileSync(join(machine.bin, "o2b"), "a real file\n");
    const result = check(installed);
    expect(result.ok).toBe(false);
    expect(result.message).toContain(join(machine.bin, "o2b"));
  });

  test("doctor() carries the check, with the root, folders and bin it is given", () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    launcherInstalled(installed);
    const options: DoctorOptions = {
      vault: machine.tmp,
      root: installed,
      dirs: machine.dirs,
      bindir: machine.bin,
      partner: { codegraph: { disabled: true } },
    };
    const results = doctor(options);
    const launcher = results.find((r) => r.name === "cli_launcher");
    expect(launcher?.ok).toBe(true);
    rmSync(join(machine.bin, "o2b"));
    const failing = doctor(options).find((r) => r.name === "cli_launcher");
    expect(failing?.ok).toBe(false);
  });
});
