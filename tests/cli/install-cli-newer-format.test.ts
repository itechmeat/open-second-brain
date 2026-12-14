/**
 * `o2b install-cli` beside a launcher folder of a newer format (design
 * D2.6, D2.10, D2.12; spec `cli-launcher`: explicit install-cli). A step of
 * an older format leaves such a folder whole, its list of bin folders
 * included, so a bin folder the list does not name cannot join it; entries
 * published there would be invisible to `o2b uninstall --remove-cli` of
 * another bin folder, which would then remove the launcher under them. So
 * the install publishes nothing there and names the install-cli that can.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { installCli, renderInstallResult, uninstallCli } from "../../src/cli/install-cli.ts";
import { CLI_NAMES, LAUNCHER_FORMAT } from "../../src/core/install/launcher-layout.ts";
import {
  makeLauncherMachine,
  userEntry,
  type LauncherMachine,
} from "../helpers/installed-cache.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const describePosix = describe.skipIf(process.platform === "win32");

/** Whether anything stands at `path`, a dangling link included. */
function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** A machine whose launcher a newer version rewrote in a format this one does not know. */
async function newerLauncher(): Promise<{ machine: LauncherMachine; installed: string }> {
  const machine = makeLauncherMachine(mkTemp);
  const installed = machine.folder("2.3.1");
  machine.record([userEntry(installed)]);
  const first = await installCli({
    bindir: machine.bin,
    dirs: machine.dirs,
    root: installed,
    running: "2.3.1",
    cwd: null,
  });
  expect(first.errors).toEqual([]);
  for (const name of CLI_NAMES) {
    const file = join(machine.launcherDir, name);
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        `format ${LAUNCHER_FORMAT}.`,
        `format ${LAUNCHER_FORMAT + 1}.`,
      ),
    );
  }
  return { machine, installed };
}

describePosix("install-cli into a bin folder a newer launcher format does not list", () => {
  test("publishes no entry there, says why and names the newer version's install-cli", async () => {
    const { machine, installed } = await newerLauncher();
    const custom = join(machine.tmp, "custom-bin");
    const result = await installCli({
      bindir: custom,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
      cwd: null,
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain(`format ${LAUNCHER_FORMAT + 1}`);
    expect(result.errors[0]).toContain(`${custom} is not on its list of bin folders`);
    expect(result.errors[0]).toContain(
      `${join(installed, "scripts", "o2b")} install-cli --bindir ${custom}`,
    );
    expect(renderInstallResult(result)).toContain("1 error(s).");
    for (const name of CLI_NAMES) expect(present(join(custom, name))).toBe(false);

    // The uninstall of the listed folder removes the launcher, and no entry dangles.
    const removed = uninstallCli({ bindir: machine.bin, dirs: machine.dirs });
    expect(removed.errors).toEqual([]);
    expect(existsSync(machine.launcherDir)).toBe(false);
    for (const name of CLI_NAMES) expect(present(join(custom, name))).toBe(false);
  });

  test("a bin folder already on the list keeps its entries in place", async () => {
    const { machine, installed } = await newerLauncher();
    const again = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
      cwd: null,
    });
    expect(again.errors).toEqual([]);
    for (const name of CLI_NAMES) {
      expect(existsSync(join(machine.bin, name))).toBe(true);
    }
  });
});
