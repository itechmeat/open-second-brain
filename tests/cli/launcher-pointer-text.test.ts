/**
 * What a pointer may hold (spec `cli-launcher`: the pointer holds one path
 * and nothing runs from its text): one rule for both launchers, as a pure
 * function, as the writer's refusal, and as the real POSIX script run under
 * `bash` from a temporary launcher folder with a hostile pointer. No test
 * reads the real home or data folder.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { keepLauncher } from "../../src/cli/launcher.ts";
import {
  CLI_NAMES,
  launcherScriptBody,
  POINTER_MAX_BYTES,
  pointerProblem,
} from "../../src/core/install/launcher-layout.ts";
import { makeLauncherMachine } from "../helpers/installed-cache.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const describePosix = describe.skipIf(process.platform === "win32");
const LINE =
  "Open Second Brain: the version this launcher names is not installed (%s); " +
  "start a session of the installed version or run its scripts/o2b install-cli";

describe("pointerProblem: the one rule of a pointer's text", () => {
  test("one absolute path of the platform and the platform's line end", () => {
    expect(pointerProblem("/home/a/.claude/plugins/cache/m/p/2.3.1\n", "linux")).toBeNull();
    expect(pointerProblem("/odd dir$x;y&z%p!q\n", "linux")).toBeNull();
    expect(pointerProblem("C:\\Users\\a b\\x\\2.3.1\r\n", "win32")).toBeNull();
    expect(pointerProblem("C:\\100% sure! (x)\r\n", "win32")).toContain("cmd.exe");
    expect(pointerProblem("\\\\server\\share\\p\\2.3.1\r\n", "win32")).toBeNull();
    expect(pointerProblem(`/${"a".repeat(POINTER_MAX_BYTES - 2)}\n`, "linux")).toBeNull();
  });

  test.each([
    ["two lines", "/a\n/b\n"],
    ["a trailing empty line", "/a\n\n"],
    ["no line end", "/a"],
  ])("not exactly one line: %s", (_, text) => {
    expect(pointerProblem(text, "linux")).toContain("one line");
  });

  test("on Windows one line is read to its end, and a second line is refused", () => {
    expect(pointerProblem("C:\\a\r\n", "win32")).toBeNull();
    expect(pointerProblem("C:\\a", "win32")).toBeNull();
    expect(pointerProblem("C:\\a\r\nD:\\b\r\n", "win32")).toContain("one line");
    expect(pointerProblem(`C:\\\ra\r\n`, "win32")).toContain("control character");
  });

  test("at most 4096 bytes", () => {
    expect(pointerProblem(`${"/".repeat(1)}${"a".repeat(POINTER_MAX_BYTES)}\n`, "linux")).toContain(
      "4096",
    );
    expect(pointerProblem(`/${"b".repeat(POINTER_MAX_BYTES - 2)}\n`, "linux")).toBeNull();
  });

  test.each([
    ["a dot", ".\n"],
    ["a relative path", "scripts/x\n"],
    ["an empty text", "\n"],
    ["an empty text", ""],
  ])("not absolute: %s", (_, text) => {
    expect(pointerProblem(text, "linux")).toContain("absolute");
    expect(pointerProblem(".\r\n", "win32")).toContain("absolute");
    expect(pointerProblem("\\rooted\\but\\drive-relative\r\n", "win32")).toContain("absolute");
    expect(pointerProblem("C:.\r\n", "win32")).toContain("absolute");
    expect(pointerProblem("C:scripts\r\n", "win32")).toContain("absolute");
  });

  test.each([
    ["tab", "\t"],
    ["escape", "\x1b"],
    ["delete", "\x7f"],
    ["NUL", "\x00"],
  ])("a control character: %s", (_, char) => {
    expect(pointerProblem(`/a${char}b\n`, "linux")).toContain("control character");
    expect(pointerProblem(`C:\\a${char}b\r\n`, "win32")).toContain("control character");
  });

  test.each([
    ["double quote", '"'],
    ["single quote", "'"],
  ])("a quote: %s", (_, char) => {
    expect(pointerProblem(`/a${char}b\n`, "linux")).toContain("quote");
    expect(pointerProblem(`C:\\a${char}b\r\n`, "win32")).toContain("quote");
  });

  test.each(["%", "!", "^", "&", "|", "<", ">"])("on Windows the character %s", (char) => {
    expect(pointerProblem(`C:\\a${char}b\r\n`, "win32")).toContain("character");
    // On POSIX it is a plain character of a path.
    expect(pointerProblem(`/a${char}b\n`, "linux")).toBeNull();
  });
});

describe("the writer refuses a root whose path no pointer may hold", () => {
  const hostile = [`with a "quote`, "with a 'quote", "with a\ttab", "with a\x01control"];

  for (const part of hostile) {
    // NTFS forbids `"` and control characters in a folder name, so Windows cannot hold such a root.
    const ntfsForbids = [...part].some((c) => c === '"' || c.charCodeAt(0) < 0x20);
    test.skipIf(process.platform === "win32" && ntfsForbids)(
      `${JSON.stringify(part)}: refused, named, nothing written`,
      async () => {
        const machine = makeLauncherMachine(mkTemp);
        const root = machine.rootOf(`2.3.1 ${part}`);
        mkdirSync(join(root, "scripts"), { recursive: true });
        writeFileSync(
          join(root, "package.json"),
          JSON.stringify({ name: "open-second-brain", version: "2.3.1" }),
        );
        const out = await keepLauncher({
          root,
          running: "2.3.1",
          trigger: "install-cli",
          dirs: machine.dirs,
          bindir: machine.bin,
        });
        expect(out.pointer).toBe("refused");
        expect(out.reason).toContain("pointer");
        expect(existsSync(machine.launcherDir)).toBe(false);
      },
    );
  }

  test("a path with a space, $, ;, &, % and ! is written", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const root = machine.rootOf("2.3.1 odd dir $x;y&z%p!q");
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: "open-second-brain", version: "2.3.1" }),
    );
    writeFileSync(join(root, "scripts", "o2b"), "#!/bin/sh\n");
    const out = await keepLauncher({
      root,
      running: "2.3.1",
      trigger: "install-cli",
      dirs: machine.dirs,
      bindir: machine.bin,
    });
    expect(out.pointer).toBe("set");
    expect(existsSync(join(machine.launcherDir, "pointer"))).toBe(true);
  });
});

/** A launcher folder of the current format with the pointer text `text`, or none. */
function launcher(dir: string, text: string | null): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of CLI_NAMES) {
    writeFileSync(join(dir, name), launcherScriptBody(name, "linux"));
    chmodSync(join(dir, name), 0o755);
  }
  if (text !== null) writeFileSync(join(dir, "pointer"), text, { mode: 0o600 });
}

interface Run {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** A working folder that holds an executable `scripts/o2b`, as a repository does. */
function repository(tmp: string): { cwd: string; marker: string } {
  const cwd = join(tmp, "repository");
  mkdirSync(join(cwd, "scripts"), { recursive: true });
  const marker = join(tmp, "repository-ran");
  writeFileSync(join(cwd, "scripts", "o2b"), `#!/bin/sh\ntouch "${marker}"\n`);
  chmodSync(join(cwd, "scripts", "o2b"), 0o755);
  return { cwd, marker };
}

async function runLauncher(
  dir: string,
  name: string,
  args: readonly string[],
  cwd: string,
): Promise<Run> {
  mkdirSync(join(dir, "bin"), { recursive: true });
  const entry = join(dir, "bin", name);
  if (!existsSync(entry)) symlinkSync(join(dir, name), entry);
  const child = Bun.spawn(["bash", entry, ...args], {
    cwd,
    env: { PATH: "/usr/bin:/bin", FIXTURE_EXIT_CODE: "0" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code: await child.exited, stdout, stderr };
}

describePosix("a POSIX launcher with a hostile pointer", () => {
  const UNUSABLE = `${LINE.replace("%s", "an unusable pointer")}\n`;

  test("a dot: the working repository's scripts/o2b does not run", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const { cwd, marker } = repository(machine.tmp);
    launcher(machine.launcherDir, ".\n");
    const run = await runLauncher(machine.launcherDir, "o2b", ["--version"], cwd);
    expect(run.code).toBe(127);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe(UNUSABLE);
    expect(existsSync(marker)).toBe(false);
  });

  test.each([
    ["a second line", "/nowhere\n/scripts/x\n"],
    ["a NUL byte", "/no\x00where\n"],
    ["a tab", "/no\twhere\n"],
    ["a quote", '/no"where\n'],
    ["a single quote", "/no'where\n"],
    ["no line end", "/nowhere"],
    ["a relative path", "scripts/o2b\n"],
  ])("%s: the line, nothing runs, also from a working repository", async (_, text) => {
    const machine = makeLauncherMachine(mkTemp);
    machine.folder("2.3.1");
    const { cwd, marker } = repository(machine.tmp);
    launcher(machine.launcherDir, text);
    const run = await runLauncher(machine.launcherDir, "o2b", [], cwd);
    expect(run.code).toBe(127);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe(UNUSABLE);
    expect(existsSync(marker)).toBe(false);
    const hook = await runLauncher(machine.launcherDir, "o2b-hook", [], cwd);
    expect(hook.code).toBe(0);
    expect(hook.stderr).toBe(UNUSABLE);
  });

  test("a pointer longer than 4096 bytes: the line", async () => {
    const machine = makeLauncherMachine(mkTemp);
    launcher(machine.launcherDir, `/${"a".repeat(POINTER_MAX_BYTES)}\n`);
    const run = await runLauncher(machine.launcherDir, "o2b", [], machine.tmp);
    expect(run.code).toBe(127);
    expect(run.stderr).toBe(UNUSABLE);
  });

  test("a pointer with a space, $, ;, &, % and ! runs that root", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const root = join(machine.pluginFolder, "odd dir $x;y&z%p!q", "2.3.1");
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "open-second-brain" }));
    writeFileSync(join(root, "scripts", "o2b"), '#!/bin/sh\nprintf "ran\\n"\n');
    chmodSync(join(root, "scripts", "o2b"), 0o755);
    launcher(machine.launcherDir, `${root}\n`);
    const run = await runLauncher(machine.launcherDir, "o2b", [], machine.tmp);
    expect(run.code).toBe(0);
    expect(run.stdout).toBe("ran\n");
    expect(existsSync(join(machine.launcherDir, "PWNED"))).toBe(false);
    expect(existsSync(join(machine.tmp, "PWNED"))).toBe(false);
  });
});
