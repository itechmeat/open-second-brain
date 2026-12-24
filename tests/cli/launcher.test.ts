/**
 * The launcher scripts (design D2.1 to D2.4; spec `cli-launcher`: the
 * launcher, a gone root, the pointer holds one path, the folder belongs to
 * the user). The format-1 bodies are pinned by their SHA-256, so a body
 * cannot change without a format bump. The POSIX scripts run under `bash`
 * with an explicit `PATH`, through a bin entry that leads to the launcher,
 * against a root built by the fixture; no real `~/.local/bin` is read.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  CLI_NAMES,
  LAUNCHER_FORMAT,
  launcherDir,
  launcherFileName,
  launcherScriptBody,
  launcherUnsafeLine,
  readLauncherFormat,
} from "../../src/core/install/launcher-layout.ts";
import { RUNNING_AS_ROOT } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { makeLauncherMachine } from "../helpers/installed-cache.ts";

const mkTemp = tempDirs();
const LINE =
  "Open Second Brain: the version this launcher names is not installed (%s); " +
  "start a session of the installed version or run its scripts/o2b install-cli";

/** The format-2 bodies, as the design gives them, pinned by their digest. */
const PINNED: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  o2b: {
    linux: "0348a2b2197af99d426496d44afcc93d7eefdef55a94326a5d6d23850992d42d",
    win32: "69a6ab0669db63e5b58985feca5ab8a12ac9f5506c9da1c7a0fcc4b4c1114d11",
  },
  "o2b-hook": {
    linux: "d834da64c8eae559b8316caf2c5fc5460340b7450def2a3e79d54b62b27a5176",
    win32: "c2f20f1d105f21d03080ebe80bd234fdc33f373a1167ed295bf544d98719905a",
  },
  "o2b-mcp": {
    linux: "8eba9dbf01137b106d150581a17bb8d236b0c89312a7e417d7123f7f1c53ff02",
    win32: "68c92cb9a5b8c676454bf1ee221d208a1bf2db8b791d4682f2ba8c922d8f4ea3",
  },
  "vault-log": {
    linux: "08fd29462eae2e81cc064893121cb38d81788604c303ee642dbd327b1b09b1b6",
    win32: "89ce200fc7fe4b8d98944b96f18a815b4bcc3883d8d657c508e7c73d6ed9697e",
  },
};

async function sha256(text: string): Promise<string> {
  const digest = await Bun.CryptoHasher.hash("sha256", text, "hex");
  return digest;
}

describe("the place of the launcher", () => {
  test("lies under the data folder the environment names", () => {
    const machine = makeLauncherMachine(mkTemp);
    expect(launcherDir(machine.dirs)).toBe(machine.launcherDir);
  });

  test("lies under the default data folder when no variable is set", () => {
    const home = mkTemp("o2b-launcher-home-");
    const dir = launcherDir({ platform: "linux", home, env: {} });
    expect(dir).toBe(join(home, ".local", "share", "open-second-brain", "launcher"));
  });

  test("lies under %LOCALAPPDATA% on Windows", () => {
    const home = mkTemp("o2b-launcher-home-");
    const local = join(home, "AppData", "Local");
    const dir = launcherDir({ platform: "win32", home, env: { LOCALAPPDATA: local } });
    expect(dir).toBe(join(local, "open-second-brain", "launcher"));
  });

  test("holds no plugins/cache pair and no folder named scripts, whatever the data folder", () => {
    const home = mkTemp("o2b-launcher-home-");
    const settings = [
      join(home, ".local", "share"),
      join(home, "odd place", "data"),
      join(home, "cache"),
      join(home, "plugins"),
    ];
    for (const data of settings) {
      const dir = launcherDir({ platform: "linux", home, env: { XDG_DATA_HOME: data } });
      expect(dir).not.toBeNull();
      const parts = dir!.split(/[\\/]/);
      expect(parts.some((part, i) => part === "plugins" && parts[i + 1] === "cache")).toBe(false);
      expect(parts.at(-1)).toBe("launcher");
      expect(parts.at(-2)).toBe("open-second-brain");
    }
  });

  test("is refused for a data folder setting that would put it under a plugin cache", () => {
    const home = mkTemp("o2b-launcher-home-");
    const env = {
      XDG_DATA_HOME: join(home, ".claude", "plugins", "cache", "market", "open-second-brain", "x"),
    };
    expect(launcherDir({ platform: "linux", home, env })).toBeNull();
  });
});

describe("the format-2 bodies", () => {
  for (const name of CLI_NAMES) {
    for (const platform of ["linux", "win32"] as const) {
      test(`${name} on ${platform} matches its pinned digest and carries the format on its second line`, async () => {
        const body = launcherScriptBody(name, platform);
        expect(await sha256(body)).toBe(PINNED[name]?.[platform] ?? "no pinned digest");
        const second = body.split(/\r?\n/)[1];
        expect(second).toContain(`open-second-brain launcher format ${LAUNCHER_FORMAT}.`);
        if (platform === "win32") expect(body.endsWith("\r\n")).toBe(true);
      });
    }
  }

  test("the script of a name runs the script of that name, and a hook launcher exits 0", () => {
    expect(launcherScriptBody("o2b", "linux")).toContain('exec "$root/scripts/o2b" "$@"');
    expect(launcherScriptBody("vault-log", "linux")).toContain(
      'exec "$root/scripts/vault-log" "$@"',
    );
    expect(launcherScriptBody("o2b-hook", "linux").trimEnd().endsWith("exit 0")).toBe(true);
    expect(launcherScriptBody("o2b", "linux").trimEnd().endsWith("exit 127")).toBe(true);
  });

  test("the format is read from the second line of the o2b script, and a missing script means no folder", () => {
    const dir = mkTemp("o2b-launcher-format-");
    expect(readLauncherFormat(dir, "linux")).toBeNull();
    writeFileSync(join(dir, "o2b"), launcherScriptBody("o2b", "linux"));
    expect(readLauncherFormat(dir, "linux")).toBe(LAUNCHER_FORMAT);
    const later = LAUNCHER_FORMAT + 1;
    writeFileSync(
      join(dir, "o2b"),
      launcherScriptBody("o2b", "linux").replace(
        `launcher format ${LAUNCHER_FORMAT}.`,
        `launcher format ${later}.`,
      ),
    );
    expect(readLauncherFormat(dir, "linux")).toBe(later);
    expect(launcherFileName("o2b", "win32")).toBe("o2b.cmd");
    expect(launcherFileName("o2b", "linux")).toBe("o2b");
  });
});

/** A launcher folder written by hand as the installer makes it (0700), with the pointer naming `root` (or no pointer). */
function writeLauncher(dir: string, root: string | null): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of CLI_NAMES) {
    writeFileSync(join(dir, name), launcherScriptBody(name, "linux"));
    chmodSync(join(dir, name), 0o755);
  }
  if (root !== null) writeFileSync(join(dir, "pointer"), `${root}\n`, { mode: 0o600 });
}

interface Run {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function runLauncher(
  dir: string,
  name: string,
  args: readonly string[],
  options: { stdin?: string; env?: Record<string, string>; cwd?: string } = {},
): Promise<Run> {
  mkdirSync(join(dir, "bin"), { recursive: true });
  const entry = join(dir, "bin", name);
  if (!existsSync(entry)) symlinkSync(join(dir, name), entry);
  const env = {
    PATH: "/usr/bin:/bin",
    FIXTURE_EXIT_CODE: "0",
    ...options.env,
  };
  const child = Bun.spawn(["bash", entry, ...args], {
    cwd: options.cwd ?? dir,
    env,
    stdin: options.stdin === undefined ? "ignore" : new Blob([options.stdin]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code: await child.exited, stdout, stderr };
}

const describePosix = describe.skipIf(process.platform === "win32");

describePosix("a POSIX launcher under bash", () => {
  test("runs scripts/<name> of the pointer's root with arguments, standard input and exit code unchanged", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const root = machine.folder("2.3.1");
    writeLauncher(machine.launcherDir, root);
    const run = await runLauncher(machine.launcherDir, "o2b", ["mcp", "a b"], {
      stdin: "ping\n",
      env: { FIXTURE_EXIT_CODE: "7" },
    });
    expect(run.code).toBe(7);
    expect(run.stdout).toBe(`${root}\narg:mcp\narg:a b\nin:ping\n`);
    expect(run.stderr).toBe("");
  });

  test.each(["o2b", "vault-log"])(
    "%s prints the line and exits 127 with a missing pointer",
    async (name) => {
      const machine = makeLauncherMachine(mkTemp);
      machine.folder("2.3.1");
      writeLauncher(machine.launcherDir, null);
      const run = await runLauncher(machine.launcherDir, name, ["--version"]);
      expect(run.code).toBe(127);
      expect(run.stdout).toBe("");
      expect(run.stderr).toBe(`${LINE.replace("%s", "no pointer")}\n`);
    },
  );

  test("o2b-hook prints the line and exits 0 with a missing pointer", async () => {
    const machine = makeLauncherMachine(mkTemp);
    writeLauncher(machine.launcherDir, null);
    const run = await runLauncher(machine.launcherDir, "o2b-hook", ["active-inject"], {
      stdin: "{}",
    });
    expect(run.code).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe(`${LINE.replace("%s", "no pointer")}\n`);
  });

  test("a root without the script: the line names the root, 127 for o2b and 0 for the hook, and no other version runs", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const gone = machine.rootOf("2.3.1");
    machine.folder("2.3.2");
    writeLauncher(machine.launcherDir, gone);
    const run = await runLauncher(machine.launcherDir, "o2b", ["--version"]);
    expect(run.code).toBe(127);
    expect(run.stderr).toBe(`${LINE.replace("%s", gone)}\n`);
    const hook = await runLauncher(machine.launcherDir, "o2b-hook", []);
    expect(hook.code).toBe(0);
    expect(hook.stderr).toBe(`${LINE.replace("%s", gone)}\n`);
  });

  test("a root path with a space, $, ;, &, % and ! runs that root's script and nothing else", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const hostile = `odd dir$x;y&z%p!q$(touch PWNED)\`true\``;
    const root = join(machine.pluginFolder, hostile, "2.3.1");
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: "open-second-brain", version: "2.3.1" }),
    );
    const script = join(root, "scripts", "o2b");
    writeFileSync(script, '#!/bin/sh\nprintf "ran\\n"\n');
    chmodSync(script, 0o755);
    writeLauncher(machine.launcherDir, root);
    const run = await runLauncher(machine.launcherDir, "o2b", []);
    expect(run.code).toBe(0);
    expect(run.stdout).toBe("ran\n");
    expect(existsSync(join(machine.launcherDir, "PWNED"))).toBe(false);
    expect(existsSync(join(machine.tmp, "PWNED"))).toBe(false);
  });

  test("the line prints such a path as it is", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const hostile = join(machine.pluginFolder, `100% done $x;y&z!q`);
    writeLauncher(machine.launcherDir, hostile);
    const run = await runLauncher(machine.launcherDir, "o2b", []);
    expect(run.code).toBe(127);
    expect(run.stderr).toBe(`${LINE.replace("%s", hostile)}\n`);
  });

  test.skipIf(!RUNNING_AS_ROOT)(
    "a pointer of another user: the line of a missing pointer and nothing runs",
    async () => {
      // Only root can hand a file to another user, and root itself is let
      // through by the script's rule; so root runs the launcher as another
      // account (through setpriv) against a folder of its own.
      const machine = makeLauncherMachine(mkTemp);
      const root = machine.folder("2.3.1");
      writeLauncher(machine.launcherDir, root);
      // The other account must reach the folder and read the pointer.
      for (const folder of [
        dirname(machine.tmp),
        machine.tmp,
        machine.data,
        join(machine.data, "open-second-brain"),
        machine.launcherDir,
      ]) {
        chmodSync(folder, 0o755);
      }
      chmodSync(join(machine.launcherDir, "pointer"), 0o644);
      for (const name of CLI_NAMES) chmodSync(join(machine.launcherDir, name), 0o755);
      const entry = join(machine.launcherDir, "bin", "o2b");
      mkdirSync(join(machine.launcherDir, "bin"), { recursive: true });
      symlinkSync(join(machine.launcherDir, "o2b"), entry);
      const child = Bun.spawn(
        ["setpriv", "--reuid=65534", "--regid=65534", "--clear-groups", "bash", entry],
        { env: { PATH: "/usr/bin:/bin", FIXTURE_EXIT_CODE: "0" }, stdout: "pipe", stderr: "pipe" },
      );
      const [stdout, stderr] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      expect(await child.exited).toBe(127);
      expect(stdout).toBe("");
      expect(stderr).toBe(`${LINE.replace("%s", "no pointer")}\n`);
    },
  );

  const UNSAFE = `${launcherUnsafeLine()}\n`;

  test.each([
    ["the folder is writable by its group", 0o775, 0o600],
    ["the folder is writable by others", 0o707, 0o600],
    ["the pointer is writable by its group", 0o700, 0o660],
    ["the pointer is writable by others", 0o700, 0o602],
  ])("%s: the unsafe line, nothing runs", async (_, dirMode, pointerMode) => {
    const machine = makeLauncherMachine(mkTemp);
    const root = machine.folder("2.3.1");
    writeLauncher(machine.launcherDir, root);
    chmodSync(machine.launcherDir, dirMode);
    chmodSync(join(machine.launcherDir, "pointer"), pointerMode);
    const run = await runLauncher(machine.launcherDir, "o2b", ["--version"]);
    expect(run.code).toBe(127);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe(UNSAFE);
    expect(run.stderr).toContain("install-cli");
    const hook = await runLauncher(machine.launcherDir, "o2b-hook", []);
    expect(hook.code).toBe(0);
    expect(hook.stderr).toBe(UNSAFE);
  });

  test("a pointer that is a symbolic link: the unsafe line, even to a file of the user", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const root = machine.folder("2.3.1");
    writeLauncher(machine.launcherDir, null);
    const elsewhere = join(machine.tmp, "elsewhere");
    writeFileSync(elsewhere, `${root}\n`, { mode: 0o600 });
    symlinkSync(elsewhere, join(machine.launcherDir, "pointer"));
    const run = await runLauncher(machine.launcherDir, "o2b", []);
    expect(run.code).toBe(127);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe(UNSAFE);
  });

  test("a pointer others may read but not change runs, as before", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const root = machine.folder("2.3.1");
    writeLauncher(machine.launcherDir, root);
    chmodSync(join(machine.launcherDir, "pointer"), 0o644);
    const run = await runLauncher(machine.launcherDir, "o2b", []);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain(`${root}\n`);
  });

  test.skipIf(!RUNNING_AS_ROOT)(
    "as root, a folder or a pointer writable by its group runs nothing: root passes only the owner test",
    async () => {
      const machine = makeLauncherMachine(mkTemp);
      const root = machine.folder("2.3.1");
      writeLauncher(machine.launcherDir, root);
      chmodSync(machine.launcherDir, 0o775);
      const run = await runLauncher(machine.launcherDir, "o2b", []);
      expect(run.code).toBe(127);
      expect(run.stdout).toBe("");
      expect(run.stderr).toBe(UNSAFE);
      chmodSync(machine.launcherDir, 0o700);
      chmodSync(join(machine.launcherDir, "pointer"), 0o660);
      const pointer = await runLauncher(machine.launcherDir, "o2b", []);
      expect(pointer.stderr).toBe(UNSAFE);
    },
  );

  test.skipIf(!RUNNING_AS_ROOT)(
    "as root, the launcher runs the pointer of a launcher folder of another user",
    async () => {
      const machine = makeLauncherMachine(mkTemp);
      const root = machine.folder("2.3.1");
      writeLauncher(machine.launcherDir, root);
      const handed = Bun.spawnSync(["chown", "-R", "1:1", machine.launcherDir]);
      expect(handed.exitCode).toBe(0);
      const run = await runLauncher(machine.launcherDir, "o2b", ["x"]);
      expect(run.code).toBe(0);
      expect(run.stdout).toContain(`arg:x\n`);
    },
  );
});
