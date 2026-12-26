/**
 * Where the shared process is found, and what its address says
 * (`src/core/serving/shared-socket.ts`): the folder, the key and the config
 * of Windows, checked on every system by naming the platform, and the end of
 * a session's input where a pipe cannot be closed in one direction.
 */

import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  configForKey,
  prepareSharedFolder,
  fnv1a64Hex,
  serverAddress,
  sharedSocketDir,
  sharedSocketKey,
} from "../../../src/core/serving/index.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();

const HOME = "C:\\Users\\a";
const LOCAL = "C:\\Users\\a\\AppData\\Local";
const CONFIG = `${LOCAL}\\open-second-brain\\config.yaml`;
const windows = (extra: Record<string, string> = {}) => ({
  USERPROFILE: HOME,
  LOCALAPPDATA: LOCAL,
  ...extra,
});

describe("the config of the key on Windows", () => {
  const cwd = "D:\\work";
  const of = (argv: string[], env = windows()) => configForKey(argv, cwd, env, "win32");
  const rows: ReadonlyArray<readonly [string, string, string]> = [
    ["the folder of local data", of([]), CONFIG],
    ["its place below the home folder", of([], { USERPROFILE: HOME } as never), CONFIG],
    ["a local folder that is no whole path", of([], windows({ LOCALAPPDATA: "Local" })), CONFIG],
    ["the variable", of([], windows({ OPEN_SECOND_BRAIN_CONFIG: "E:/c.yaml" })), "E:\\c.yaml"],
    [
      "the variable below the home folder",
      of([], windows({ OPEN_SECOND_BRAIN_CONFIG: "~\\c.yaml" })),
      `${HOME}\\c.yaml`,
    ],
    [
      "the config folder",
      of([], windows({ XDG_CONFIG_HOME: "~/x" })),
      `${HOME}\\x\\open-second-brain\\config.yaml`,
    ],
    ["a word below the folder", of(["--config", "c.yaml"]), "D:\\work\\c.yaml"],
    ["a word without a drive", of(["--config=\\c.yaml"]), "D:\\c.yaml"],
    ["the word goes before the variable", of(["--config", "E:\\w.yaml"]), "E:\\w.yaml"],
  ];
  for (const [name, answer, wanted] of rows) {
    test(name, () => expect(answer).toBe(wanted));
  }
});

test("the key on Windows is made of the root, the version, the config and the home folder", () => {
  const key = sharedSocketKey({
    root: "C:\\o2b",
    version: "1.2.3",
    argv: [],
    cwd: "C:\\",
    env: windows({ HOME: "/other" }),
    platform: "win32",
  });
  const text = ["C:\\o2b", "1.2.3", CONFIG, HOME].join("\0");
  expect(key).toBe(fnv1a64Hex(new TextEncoder().encode(text)));
});

test("the folder on Windows lies in the local data of the user", () => {
  expect(sharedSocketDir(windows(), "win32")).toBe(`${LOCAL}\\open-second-brain\\run`);
});

describe("the address file of Windows", () => {
  const pipe = `\\\\.\\pipe\\o2b-${"0123456789abcdef".repeat(2)}`;
  const door = "fedcba9876543210".repeat(2);
  const read = (text: string) => {
    const file = join(mkTemp("ad-"), "s.sock");
    writeFileSync(file, text);
    return serverAddress(file, "win32");
  };

  test("holds the pipe and the word, a line each", () => {
    expect(read(`${pipe}\n${door}\n`)).toEqual({ listensOn: pipe, door });
  });

  const others: ReadonlyArray<readonly [string, string]> = [
    ["half of it", `${pipe}\n`],
    ["a word that is cut off", `${pipe}\n${door.slice(1)}\n`],
    ["a pipe of another name", `\\\\.\\pipe\\other\n${door}\n`],
    ["a pipe of another machine", `${pipe.replace(".", "server")}\n${door}\n`],
    ["a third line", `${pipe}\n${door}\nx\n`],
    ["nothing", ""],
  ];
  for (const [name, text] of others) {
    test(`${name} is no address`, () => expect(read(text)).toBeNull());
  }

  test("a file that is not there is no address", () => {
    expect(serverAddress(join(mkTemp("ad-"), "s.sock"), "win32")).toBeNull();
  });

  test("elsewhere the path is the address, and no word is asked", () => {
    expect(serverAddress("/run/s.sock", "linux")).toEqual({ listensOn: "/run/s.sock", door: null });
  });
});

describe.skipIf(!IS_WINDOWS)("the folder of the addresses on Windows", () => {
  /** What PowerShell says to `script`, with `$env:FOLDER` at `folder`. */
  const ask = (folder: string, script: string): string => {
    const run = Bun.spawnSync(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], {
      env: { ...process.env, FOLDER: folder },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect({ code: run.exitCode, err: run.stderr.toString() }).toEqual({ code: 0, err: "" });
    return run.stdout.toString().trim();
  };
  const EVERYONE = ";;;WD)";
  // Not `Get-Acl`: its module does not load where a newer PowerShell started the run.
  const list = (folder: string): string =>
    ask(folder, "[IO.Directory]::GetAccessControl($env:FOLDER).Sddl");

  test("one that everybody may enter is closed to them again", async () => {
    const folder = join(mkTemp("ad-"), "run");
    mkdirSync(folder);
    ask(folder, "icacls $env:FOLDER /grant '*S-1-1-0:(OI)(CI)F' | Out-Null");
    expect(list(folder)).toContain(EVERYONE);
    expect(await prepareSharedFolder(folder)).toBeNull();
    expect(list(folder)).not.toContain(EVERYONE);
    // It takes nothing from the folder above either.
    expect(list(folder)).toMatch(/D:P/);
  }, 30_000);

  test("one that is missing is made, with what lies above it, and used again", async () => {
    const folder = join(mkTemp("ad-"), "above", "run");
    expect(await prepareSharedFolder(folder)).toBeNull();
    expect(statSync(folder).isDirectory()).toBe(true);
    writeFileSync(join(folder, "s.log"), "");
    expect(await prepareSharedFolder(folder)).toBeNull();
    expect(existsSync(join(folder, "s.log"))).toBe(true);
  });

  test("a file and a link are no such folder, and stay as they are", async () => {
    const top = mkTemp("ad-");
    const [file, link] = [join(top, "file"), join(top, "link")];
    writeFileSync(file, "x");
    symlinkSync(mkTemp("ad-behind-"), link, "junction");
    expect(await prepareSharedFolder(file)).toBe(`${file} is no folder`);
    expect(await prepareSharedFolder(link)).toBe(`${link} is a link`);
    expect(readFileSync(file, "utf8")).toBe("x");
  });

  test("one of another owner is not used", async () => {
    const folder = join(mkTemp("ad-"), "run");
    mkdirSync(folder);
    const guests = "*S-1-5-32-546";
    const given = Bun.spawnSync(["icacls", folder, "/setowner", guests], { stdout: "ignore" });
    // Only an administrator gives a folder away; the machines of the CI run as one.
    if (given.exitCode !== 0 && process.env["CI"] !== "true") return;
    expect(await prepareSharedFolder(folder)).toBe(`${folder} belongs to somebody else`);
  });

  test("one that depends on the drive of the process is refused, and nothing is made", async () => {
    // What an environment without a home folder gives.
    const above = `\\o2b-test-${randomUUID()}`;
    expect(await prepareSharedFolder(`${above}\\run`)).toBe(
      `${above}\\run is no whole path: the environment names no folder of this user`,
    );
    expect(existsSync(above)).toBe(false);
  });
});
