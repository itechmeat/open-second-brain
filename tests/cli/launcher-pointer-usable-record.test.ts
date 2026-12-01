/**
 * The dead-pointer repair of design D2.5 (rule 3) applies only while the
 * host's record cannot be used. A usable record that holds no entry for the
 * pointer (here: only another project's entry, and a session outside that
 * project) is no such case: the record is readable and names no version
 * for this place, so the step leaves a dead pointer as it is. Spec
 * `cli-launcher`: a session start sets the pointer only when (c) the
 * record is not usable, the pointer's root is gone, and the version its
 * path names is not newer.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { keepLauncher, type LauncherTrigger } from "../../src/cli/launcher.ts";
import {
  makeLauncherMachine,
  projectEntry,
  type LauncherMachine,
} from "../helpers/installed-cache.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const describePosix = describe.skipIf(process.platform === "win32");

/** A launcher folder whose pointer names the version folder `2.3.0`, which is gone. */
function deadPointer(machine: LauncherMachine): string {
  const dead = machine.rootOf("2.3.0");
  mkdirSync(machine.launcherDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(machine.launcherDir, "pointer"), `${dead}\n`, { mode: 0o600 });
  return dead;
}

function pointer(machine: LauncherMachine): string {
  return readFileSync(join(machine.launcherDir, "pointer"), "utf8").replace(/\n$/, "");
}

describePosix("a usable record with no entry for the pointer, and a dead pointer", () => {
  test.each(["session-start", "update"] as const)(
    "%s of 2.3.1 outside the only project the record names leaves the pointer",
    async (trigger: LauncherTrigger) => {
      const machine = makeLauncherMachine(mkTemp);
      const running = machine.folder("2.3.1");
      machine.record([projectEntry(machine.folder("2.3.2"), machine.projectA)]);
      const dead = deadPointer(machine);
      const out = await keepLauncher({
        root: running,
        running: "2.3.1",
        cwd: machine.projectB,
        trigger,
        dirs: machine.dirs,
        bindir: machine.bin,
      });
      expect(out.pointer).toBe("kept");
      expect(pointer(machine)).toBe(dead);
    },
  );

  test("the same dead pointer is repaired while the record cannot be used", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const running = machine.folder("2.3.1");
    machine.writeRecord('{"plugins": {');
    deadPointer(machine);
    const out = await keepLauncher({
      root: running,
      running: "2.3.1",
      cwd: machine.projectB,
      trigger: "session-start",
      dirs: machine.dirs,
      bindir: machine.bin,
    });
    expect(out.pointer).toBe("set");
    expect(pointer(machine)).toBe(running);
  });
});
