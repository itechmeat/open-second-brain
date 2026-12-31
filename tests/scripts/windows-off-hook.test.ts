/**
 * A hook whose feature is off starts no Bun on Windows (`scripts/o2b-hook.cmd`),
 * the twin of the cases of `tests/hooks/o2b-hook.test.ts`. The launcher runs
 * for real, so this file runs on Windows alone, but for the last test.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { LARGE_INPUT, Machine, OFF_CASES, SWITCHES } from "../hooks/fixtures/off-hook-cases.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SCRIPTS = resolve(import.meta.dir, "..", "..", "scripts");
const WITHOUT = 'vault: "C:/somewhere"\n';
const mkTemp = tempDirs();
const machineOf = (): Machine => new Machine(mkTemp("o2b-off-"));

describe.skipIf(!IS_WINDOWS)("o2b-hook.cmd and a feature that is off", () => {
  for (const names of SWITCHES) {
    for (const { title, started, prepare, skip } of OFF_CASES) {
      test.skipIf(skip === true)(
        `${names.hook}, ${title}: ${started ? "started" : "left out"}`,
        () => {
          const machine = machineOf();
          expect(machine.launch(names.hook, prepare(machine, names))).toEqual({
            started,
            said: "",
          });
        },
      );
    }
  }

  test("the input of a hook that is left out is read to its end", async () => {
    for (const { hook } of SWITCHES) {
      const machine = machineOf();
      expect(await machine.take(hook, LARGE_INPUT)).toEqual({ code: 0, failed: [] });
      expect(machine.launch(hook, {}).started).toBe(false);
    }
  });

  test("findstr answers with an error: started", async () => {
    const machine = machineOf();
    machine.config(WITHOUT);
    const source = join(machine.root, "findstr.ts");
    writeFileSync(source, "process.exit(2);\n");
    // Ahead of the one of the system on the PATH of the launcher.
    const built = await Bun.build({
      entrypoints: [source],
      compile: { outfile: join(machine.bin, "findstr.exe") },
    });
    expect(built.success).toBe(true);
    expect(machine.launch("pretool-orient", {}).started).toBe(true);
  });

  test("LOCALAPPDATA unset: the config below the profile is read", () => {
    const { setting } = SWITCHES[0]!;
    for (const [text, started] of [
      [WITHOUT, false],
      [`${WITHOUT}${setting}: "true"`, true],
    ] as const) {
      const machine = machineOf();
      const folder = join(machine.home, "AppData", "Local", "open-second-brain");
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "config.yaml"), text);
      expect(machine.launch("pretool-orient", {})).toEqual({ started, said: "" });
    }
  });

  test("a config in a folder with letters beyond ASCII and signs of the shell", () => {
    const { setting } = SWITCHES[0]!;
    for (const [text, started] of [
      [WITHOUT, null],
      [`${WITHOUT}${setting}: "true"\n`, true],
    ] as const) {
      const machine = machineOf();
      const env = { XDG_CONFIG_HOME: join(machine.root, "été & ça !x! %y% ^") };
      machine.config(text, env);
      const run = machine.launch("pretool-orient", env);
      expect(run.said).toBe("");
      // Without the name either answer is right; with it the hook has to run.
      if (started !== null) expect(run.started).toBe(started);
    }
  });

  test("every other hook is started", () => {
    expect(machineOf().launch("post-write-reminder", {}).started).toBe(true);
  });
});

test("the Windows launcher asks for the switches the other launcher asks for", () => {
  const windows = readFileSync(join(SCRIPTS, "o2b-hook.cmd"), "utf8");
  const posix = readFileSync(join(SCRIPTS, "o2b-hook"), "utf8");
  for (const { hook, variable, setting } of SWITCHES) {
    expect(windows).toContain(
      `if "%O2B_HOOK%"=="${hook}" (\r\n  set "O2B_VARIABLE=${variable}"\r\n  set "O2B_SETTING=${setting}"\r\n)`,
    );
    expect(posix).toContain(`${hook}) variable=${variable} setting=${setting} ;;`);
  }
});
