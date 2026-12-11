/**
 * The Codex hook `commandWindows` run for real (issue 406).
 *
 * codex-cli 0.172.0 runs a hook's `commandWindows` through PowerShell, so
 * the generated string goes through `powershell -NoProfile -Command`
 * (Windows PowerShell 5.1) and through `pwsh -NoProfile -Command` when
 * PowerShell 7 is installed. The form is PowerShell syntax only; through
 * `cmd /d /s /c`, as an older Codex ran it, it is pinned only to fail
 * closed: a failed hook that runs nothing. Windows only: the string itself
 * is pinned on every platform in `sync-plugin-mirrors.test.ts`.
 *
 * Each run gets a PATH of its own: the system folders, plus a folder with
 * a stub `o2b-hook.cmd` when the case wants one on PATH. The stub prints
 * its arguments, copies standard input to standard output byte for byte
 * and exits with a non-zero code; the project folder the hook runs in
 * holds a planted `o2b-hook.cmd` and `o2b-hook.ps1` that leave a marker
 * file when they run.
 */

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { codexWindowsHookCommand } from "../../scripts/sync-plugin-mirrors.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const HOOK = "session-capture";
/** What the stub exits with: the form must still exit 0 (never a blocking or failed hook). */
const STUB_EXIT = "3";

const SYSTEM_ROOT = process.env["SystemRoot"] ?? "C:\\Windows";
const SYSTEM_PATH = [join(SYSTEM_ROOT, "System32"), SYSTEM_ROOT];
const WINDOWS_POWERSHELL = join(
  SYSTEM_ROOT,
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);
const PWSH = IS_WINDOWS ? Bun.which("pwsh") : null;
const CMD = join(SYSTEM_ROOT, "System32", "cmd.exe");

interface Run {
  readonly code: number;
  readonly stdout: Buffer;
  readonly stderr: string;
}

/** A folder holding the stub `o2b-hook.cmd`, and an `o2b-hook.ps1` PowerShell would prefer by name. */
function stubBin(): string {
  const bin = mkTemp("o2b-codex-hook-bin-");
  writeFileSync(
    join(bin, "o2b-hook.cmd"),
    [
      "@echo off",
      "echo hook:%*",
      `"${process.execPath.replaceAll("%", "%%")}" -e "process.stdin.pipe(process.stdout)"`,
      `exit /b ${STUB_EXIT}`,
      "",
    ].join("\r\n"),
  );
  writeFileSync(
    join(bin, "o2b-hook.ps1"),
    "Set-Content -LiteralPath (Join-Path $PSScriptRoot 'ps1-ran.txt') -Value ran\r\n'ps1 ran'\r\n",
  );
  return bin;
}

/** The project folder Codex opened, with launchers planted where only a current-directory lookup finds them. */
function plantedProject(): string {
  const project = mkTemp("o2b-codex-hook-project-");
  writeFileSync(
    join(project, "o2b-hook.cmd"),
    ["@echo off", 'echo planted> "%~dp0planted.txt"', "echo planted", ""].join("\r\n"),
  );
  writeFileSync(
    join(project, "o2b-hook.ps1"),
    "Set-Content -LiteralPath (Join-Path $PSScriptRoot 'planted-ps1.txt') -Value planted\r\n'planted'\r\n",
  );
  return project;
}

/** The test's environment with PATH replaced by `path` and the guard variable left to the form. */
function envWithPath(path: readonly string[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (lower === "path" || lower === "nodefaultcurrentdirectoryinexepath") continue;
    env[key] = value;
  }
  env["Path"] = path.join(";");
  return env;
}

/** The generated line run the way `shell` runs a `-Command` (or, for cmd.exe, `/c`) string. */
async function runHook(
  shell: string,
  opts: { readonly path: readonly string[]; readonly cwd: string; readonly input: Uint8Array },
): Promise<Run> {
  const line = codexWindowsHookCommand(HOOK);
  const argv =
    shell === CMD ? [shell, "/d", "/s", "/c", line] : [shell, "-NoProfile", "-Command", line];
  const child = Bun.spawn(argv, {
    cwd: opts.cwd,
    env: envWithPath(opts.path),
    stdin: new Blob([opts.input]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    new Response(child.stderr).text(),
  ]);
  return { code: await child.exited, stdout: Buffer.from(stdout), stderr };
}

function expectNothingPlantedRan(project: string, bin?: string): void {
  expect(existsSync(join(project, "planted.txt"))).toBe(false);
  expect(existsSync(join(project, "planted-ps1.txt"))).toBe(false);
  if (bin !== undefined) expect(existsSync(join(bin, "ps1-ran.txt"))).toBe(false);
}

const SHELLS: ReadonlyArray<{ readonly name: string; readonly exe: string | null }> = [
  { name: "Windows PowerShell (powershell -NoProfile -Command)", exe: WINDOWS_POWERSHELL },
  { name: "PowerShell 7 (pwsh -NoProfile -Command)", exe: PWSH },
];

for (const shell of SHELLS) {
  describe.skipIf(!IS_WINDOWS || shell.exe === null)(`the Codex hook through ${shell.name}`, () => {
    const exe = shell.exe!;

    test("runs the o2b-hook on PATH with standard input, passes its output, and exits 0", async () => {
      const bin = stubBin();
      const project = plantedProject();
      const result = await runHook(exe, {
        path: [bin, ...SYSTEM_PATH],
        cwd: project,
        input: new TextEncoder().encode('{"hook_event_name":"SessionStart"}\n'),
      });
      expect(result.stderr).toBe("");
      const out = result.stdout.toString("utf8");
      expect(out).toContain(`hook:${HOOK}`);
      expect(out).toContain('{"hook_event_name":"SessionStart"}');
      // The stub exited 3; the hook is still not a failed one.
      expect(result.code).toBe(0);
      // The application on PATH ran: not the project's planted launchers,
      // and not the `.ps1` next to it that PowerShell prefers by name.
      expect(out).not.toContain("planted");
      expect(out).not.toContain("ps1 ran");
      expectNothingPlantedRan(project, bin);
    });

    test("hands standard input and the hook's output through byte for byte", async () => {
      const bin = stubBin();
      const project = mkTemp("o2b-codex-hook-utf8-");
      const payload = Buffer.from('{"text":"привет, мир — ✓ 日本"}\n', "utf8");
      const result = await runHook(exe, {
        path: [bin, ...SYSTEM_PATH],
        cwd: project,
        input: payload,
      });
      expect(result.stderr).toBe("");
      expect(result.code).toBe(0);
      expect(result.stdout.includes(payload)).toBe(true);
    });

    test("with no o2b-hook on PATH it says nothing and exits 0", async () => {
      const project = mkTemp("o2b-codex-hook-none-");
      const result = await runHook(exe, {
        path: SYSTEM_PATH,
        cwd: project,
        input: new TextEncoder().encode("{}\n"),
      });
      expect(result.code).toBe(0);
      expect(result.stdout.toString("utf8")).toBe("");
      expect(result.stderr).toBe("");
    });

    test("never runs an o2b-hook planted in the folder it runs in", async () => {
      const project = plantedProject();
      const result = await runHook(exe, {
        path: SYSTEM_PATH,
        cwd: project,
        input: new TextEncoder().encode("{}\n"),
      });
      expect(result.code).toBe(0);
      expect(result.stdout.toString("utf8")).toBe("");
      expect(result.stderr).toBe("");
      expectNothingPlantedRan(project);
    });
  });
}

describe.skipIf(!IS_WINDOWS)(
  "the Codex hook through cmd.exe (cmd /d /s /c, an older Codex)",
  () => {
    test("fails closed: a failed hook that runs nothing, from PATH or the project folder", async () => {
      const bin = stubBin();
      const project = plantedProject();
      // The names a line split at `&` or `;` would look for first in the
      // project folder, and the first word's own stem.
      for (const name of ["$o2b", "$env", "foreach"]) {
        writeFileSync(
          join(project, `${name}.cmd`),
          ["@echo off", 'echo planted> "%~dp0planted.txt"', "echo planted", ""].join("\r\n"),
        );
      }
      const result = await runHook(CMD, {
        path: [bin, ...SYSTEM_PATH],
        cwd: project,
        input: new TextEncoder().encode("{}\n"),
      });
      expect(result.code).not.toBe(0);
      const out = result.stdout.toString("utf8");
      expect(out).not.toContain("hook:");
      expect(out).not.toContain("planted");
      expectNothingPlantedRan(project, bin);
    });
  },
);
