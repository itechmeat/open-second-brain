/**
 * The Windows launcher (`.cmd` form) run through a real `cmd.exe`, so only
 * on Windows (design D2.3, D2.4, D2.7; spec `cli-launcher`: the Windows
 * launcher carries the protections of the product's own scripts, and
 * nothing runs from the pointer's text). The launcher folder is written
 * from the bodies of the current format, the bin entry from the marker form
 * of `install-cli-windows.ts`; every folder is the test's own.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { launcherBody } from "../../src/cli/install-cli-windows.ts";
import { CLI_NAMES, launcherScriptBody } from "../../src/core/install/launcher-layout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const describeWindows = describe.skipIf(!IS_WINDOWS);
const mkTemp = tempDirs();
const REPO = resolve(import.meta.dir, "..", "..");
const LINE =
  "Open Second Brain: the version this launcher names is not installed; " +
  "start a session of the installed version or run its scripts\\o2b.cmd install-cli";
/**
 * The launcher's `exit /b 9009`, as a Bun child reports it: Bun 1.4.4 keeps
 * a child's exit code in 8 bits on Windows as well, so cmd.exe's 9009
 * arrives as 9009 & 0xff (49). A runtime that reports the whole code gives
 * 9009 itself; any other code is a launcher that did not stop.
 */
const NOT_FOUND = [9009, 9009 & 0xff];

/** A version folder whose `scripts\<name>.cmd` prints its folder, the arguments and standard input. */
function versionRoot(parent: string, name: string): string {
  const root = join(parent, name);
  mkdirSync(join(root, "scripts"), { recursive: true });
  for (const script of CLI_NAMES) {
    writeFileSync(
      join(root, "scripts", `${script}.cmd`),
      [
        "@echo off",
        "echo root:%~dp0",
        "echo args:%*",
        'set "IN="',
        "set /p IN=",
        "echo in:%IN%",
        "exit /b %FIXTURE_EXIT_CODE%",
        "",
      ].join("\r\n"),
    );
  }
  return root;
}

/** A launcher folder and a bin folder; the pointer holds `text` as it is, or is missing. */
function launcherWithText(text: string | null): { dir: string; bin: string } {
  const tmp = mkTemp("o2b-launcher-win-");
  const dir = join(tmp, "data", "open-second-brain", "launcher");
  const bin = join(tmp, "bin");
  mkdirSync(dir, { recursive: true });
  mkdirSync(bin, { recursive: true });
  for (const name of CLI_NAMES) {
    writeFileSync(join(dir, `${name}.cmd`), launcherScriptBody(name, "win32"));
    writeFileSync(join(bin, `${name}.cmd`), launcherBody(join(dir, `${name}.cmd`)));
  }
  if (text !== null) writeFileSync(join(dir, "pointer"), text);
  return { dir, bin };
}

function launcher(root: string | null): { dir: string; bin: string } {
  return launcherWithText(root === null ? null : `${root}\r\n`);
}

interface Run {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The test's environment with `PATH` led by `first`, when given. */
function envWith(first: string | null, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || key.toLowerCase() === "path") continue;
    if (key.toLowerCase() === "nodefaultcurrentdirectoryinexepath") continue;
    env[key] = value;
  }
  env["PATH"] = [first, process.env["PATH"] ?? ""].filter((part) => part !== null).join(";");
  return { ...env, FIXTURE_EXIT_CODE: "0", ...extra };
}

async function run(
  bin: string,
  name: string,
  args: string[],
  input = "",
  options: { cwd?: string; env?: Record<string, string> } = {},
): Promise<Run> {
  const child = Bun.spawn(["cmd.exe", "/d", "/c", join(bin, `${name}.cmd`), ...args], {
    cwd: options.cwd ?? bin,
    env: options.env ?? envWith(null),
    stdin: input === "" ? "ignore" : new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code: await child.exited, stdout, stderr };
}

describeWindows("the Windows launcher through cmd.exe", () => {
  test("hands %*, standard input and the exit code to the root's script", async () => {
    const tmp = mkTemp("o2b-launcher-win-root-");
    const root = versionRoot(tmp, "2.3.1");
    const { bin } = launcher(root);
    const result = await run(bin, "o2b", ["mcp", "two words", "-x"], "ping");
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain('args:mcp "two words" -x');
    expect(result.stdout).toContain("in:ping");
    expect(result.code).toBe(0);
    const failing = await run(bin, "o2b", [], "", {
      env: envWith(null, { FIXTURE_EXIT_CODE: "7" }),
    });
    expect(failing.code).toBe(7);
  }, 15_000);

  test("through the real scripts\\o2b.cmd, Bun is the one on PATH, never a bun.cmd of the working folder", async () => {
    const tmp = mkTemp("o2b-launcher-win-bun-");
    // Two version folders holding the product's own o2b.cmd: as it ships,
    // and, as the control, without its current-folder protection.
    const shipped = readFileSync(join(REPO, "scripts", "o2b.cmd"), "utf8");
    const protection = 'set "NoDefaultCurrentDirectoryInExePath=1"';
    expect(shipped).toContain(protection);
    const roots = { shipped: join(tmp, "2.3.1"), control: join(tmp, "2.3.0") };
    for (const [kind, root] of Object.entries(roots)) {
      mkdirSync(join(root, "scripts"), { recursive: true });
      mkdirSync(join(root, "node_modules", "proper-lockfile"), { recursive: true });
      writeFileSync(join(root, "node_modules", "proper-lockfile", "package.json"), "{}");
      writeFileSync(
        join(root, "scripts", "o2b.cmd"),
        kind === "shipped" ? shipped : shipped.replace(protection, "rem no protection"),
      );
    }
    // The runtime on PATH, and a bun.cmd planted in the working folder.
    const runtime = join(tmp, "runtime");
    mkdirSync(runtime, { recursive: true });
    writeFileSync(join(runtime, "bun.cmd"), "@echo off\r\necho controlled-bun %*\r\n");
    const project = join(tmp, "project");
    mkdirSync(project, { recursive: true });
    const marker = join(project, "planted-ran.txt");
    writeFileSync(
      join(project, "bun.cmd"),
      `@echo off\r\necho planted>"%~dp0planted-ran.txt"\r\necho PLANTED\r\n`,
    );

    const control = launcher(roots.control);
    const live = await run(control.bin, "o2b", ["--version"], "", {
      cwd: project,
      env: envWith(runtime),
    });
    // The fixture is live: without the protection the planted bun.cmd runs.
    expect(live.stdout).toContain("PLANTED");
    expect(existsSync(marker)).toBe(true);

    const { bin } = launcher(roots.shipped);
    const safe = await run(bin, "o2b", ["--version"], "", { cwd: project, env: envWith(runtime) });
    expect(safe.stdout).toContain("controlled-bun run");
    expect(safe.stdout).toContain("--version");
    expect(safe.stdout).not.toContain("PLANTED");
  }, 30_000);

  test("a pointer naming a path with % or !: the line, and nothing runs", async () => {
    const tmp = mkTemp("o2b-launcher-win-odd-");
    for (const odd of ["100% sure (x)", "sure! (x)"]) {
      const root = versionRoot(tmp, odd);
      const { bin } = launcher(root);
      // oxlint-disable-next-line no-await-in-loop -- one cmd.exe at a time
      const result = await run(bin, "o2b", []);
      expect(NOT_FOUND).toContain(result.code);
      expect(result.stdout).toBe("");
      expect(result.stderr.trim()).toBe(LINE);
    }
  }, 15_000);

  test("a pointer whose text would close a quote and run a command: the line, and the command never runs", async () => {
    const tmp = mkTemp("o2b-launcher-win-quote-");
    const marker = join(tmp, "injected.txt");
    const { bin } = launcherWithText(`C:\\missing" & echo INJECTED> "${marker}" & rem "\r\n`);
    const result = await run(bin, "o2b", [], "", { cwd: tmp });
    expect(NOT_FOUND).toContain(result.code);
    expect(result.stdout).not.toContain("INJECTED");
    expect(result.stderr.trim()).toBe(LINE);
    expect(existsSync(marker)).toBe(false);
  }, 15_000);

  test("a pointer of two lines, or of a path that is not absolute: the line, nothing runs", async () => {
    const tmp = mkTemp("o2b-launcher-win-shape-");
    const root = versionRoot(tmp, "2.3.1");
    // A working folder that holds scripts\o2b.cmd, as a repository does.
    const project = versionRoot(tmp, "project");
    // `<drive>:.` is read against the working folder of that drive, here the repository.
    const driveRelative = `${project.slice(0, 2)}.\r\n`;
    for (const text of [`${root}\r\n${root}\r\n`, ".\r\n", "scripts\\..\r\n", driveRelative]) {
      const { bin } = launcherWithText(text);
      // oxlint-disable-next-line no-await-in-loop -- one cmd.exe at a time
      const result = await run(bin, "o2b", [], "", { cwd: project });
      expect(NOT_FOUND).toContain(result.code);
      expect(result.stdout).toBe("");
      expect(result.stderr.trim()).toBe(LINE);
    }
  }, 20_000);

  test("a missing pointer: 9009 with the line for o2b, 0 for o2b-hook", async () => {
    const { bin } = launcher(null);
    const o2b = await run(bin, "o2b", ["--version"]);
    expect(NOT_FOUND).toContain(o2b.code);
    expect(o2b.stderr.trim()).toBe(LINE);
    expect(o2b.stdout).toBe("");
    const hook = await run(bin, "o2b-hook", []);
    expect(hook.code).toBe(0);
    expect(hook.stderr.trim()).toBe(LINE);
  }, 15_000);

  test("a root without the script stops with the line and runs no other version", async () => {
    const tmp = mkTemp("o2b-launcher-win-gone-");
    const gone = join(tmp, "removed", "2.3.1");
    versionRoot(tmp, "2.3.2");
    const { bin } = launcher(gone);
    const result = await run(bin, "vault-log", []);
    expect(NOT_FOUND).toContain(result.code);
    expect(result.stderr.trim()).toBe(LINE);
    expect(result.stdout).toBe("");
  }, 15_000);
});

describeWindows("the Windows launcher counts every line of the pointer", () => {
  // `for /f` over a file skips blank lines and lines that start with `;`;
  // the pointer of one line, its line end included (design D2.7), must
  // refuse both, as the writer and the POSIX launcher do.
  test("a working root followed by a blank line or a comment line: the line, nothing runs", async () => {
    const tmp = mkTemp("o2b-launcher-win-lines-");
    const root = versionRoot(tmp, "2.3.1");
    for (const text of [
      `${root}\r\n\r\n`,
      `${root}\r\n;a comment\r\n`,
      `${root}\r\n\r\n;a comment\r\n\r\n`,
    ]) {
      const { bin } = launcherWithText(text);
      // oxlint-disable-next-line no-await-in-loop -- one cmd.exe at a time
      const result = await run(bin, "o2b", ["--version"]);
      expect(NOT_FOUND).toContain(result.code);
      expect(result.stdout).toBe("");
      expect(result.stderr.trim()).toBe(LINE);
    }
  }, 20_000);

  test("the same root as the one line of the pointer, with or without its line end, runs", async () => {
    const tmp = mkTemp("o2b-launcher-win-one-line-");
    const root = versionRoot(tmp, "2.3.1");
    for (const text of [`${root}\r\n`, root]) {
      const { bin } = launcherWithText(text);
      // oxlint-disable-next-line no-await-in-loop -- one cmd.exe at a time
      const result = await run(bin, "o2b", ["--version"]);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain("args:--version");
    }
  }, 20_000);
});
