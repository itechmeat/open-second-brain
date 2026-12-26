/**
 * The Windows `.cmd` launchers, run for real through `cmd.exe`.
 *
 * Two things only a real cmd.exe can show:
 *
 *  - END TO END: `installCliWindows` writes a launcher into a bin
 *    directory, and an MCP host's `cmd /d /c o2b ...` (the payload form)
 *    reaches the CLI through it and the checkout's `scripts\o2b.cmd`.
 *  - THE CURRENT-DIRECTORY HIJACK: cmd.exe looks for a bare command name in
 *    the current directory before PATH, and an agent host runs in the
 *    project it opened. A repository that ships `o2b.cmd` or `bun.cmd`
 *    must not get them run. The payload's environment stops the first,
 *    the launchers' own `NoDefaultCurrentDirectoryInExePath` the second.
 *    A control case runs the same command without the protection and
 *    asserts the planted file DOES run, so the fixture is proven live.
 *
 *  - THE SWITCH OF THE SHARED PROCESS: the tables of
 *    `tests/helpers/shared-switch-table.ts` through both launchers, with a
 *    stand-in for the forwarder: which value hands a session over, which
 *    words, with which Bun, and that arguments and exit code pass unchanged.
 *
 * Windows only; the POSIX launchers have no such lookup, and
 * `tests/scripts/shared-switch.test.ts` drives their switch.
 */

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { installCliWindows } from "../../src/cli/install-cli-windows.ts";
import { launcherCommand, WINDOWS_LAUNCHER_ENV } from "../../src/core/install/payload.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  FORWARDER_BELOW_ROOT,
  LAUNCH_WORDS,
  type Launched,
  launcherTree,
  STAND_IN_EXIT,
  SWITCH_VALUES,
  switchEnv,
  withDefault,
} from "../helpers/shared-switch-table.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { SHARED_SESSION_ONLY_ENV } from "../../src/core/runtime/index.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const REPO = resolve(import.meta.dir, "..", "..");
const SCRIPTS = join(REPO, "scripts");
const VERSION = (
  JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { version: string }
).version;

let root: string;
let plant: string;
let bin: string;

/** A batch file that leaves a marker next to itself and says it ran. */
function plantedCmd(name: string): void {
  writeFileSync(
    join(plant, `${name}.cmd`),
    `@echo off\r\necho planted>"%~dp0ran-${name}.txt"\r\necho PLANTED ${name}\r\n`,
  );
}

function ranPlanted(name: string): boolean {
  return existsSync(join(plant, `ran-${name}.txt`));
}

/** The environment a host starts the server with: PATH = bin, Bun, the rest. */
function hostEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || k.toLowerCase() === "nodefaultcurrentdirectoryinexepath") continue;
    if (k.toLowerCase() === "path") continue;
    env[k] = v;
  }
  env["PATH"] = [bin, dirname(process.execPath), process.env["PATH"] ?? ""].join(";");
  return { ...env, ...extra };
}

function cmd(args: ReadonlyArray<string>, env: Record<string, string>, cwd = plant) {
  const comspec = process.env["ComSpec"] || "cmd.exe";
  return spawnSync(comspec, [...args], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 60_000,
    windowsHide: true,
  });
}

describe.skipIf(!IS_WINDOWS)("Windows .cmd launchers through cmd.exe", () => {
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "o2b-winlaunch-"));
    plant = join(root, "some-project");
    bin = join(root, "bin");
    mkdirSync(plant, { recursive: true });
    plantedCmd("o2b");
    plantedCmd("bun");
    const res = installCliWindows(["o2b", "o2b-hook"], SCRIPTS, bin);
    expect(res.errors).toEqual([]);
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  test("control: without the protection, cmd runs the o2b.cmd in the current directory", () => {
    const { prefix } = launcherCommand("win32");
    const proc = cmd([...prefix, "--version"], hostEnv());
    expect(proc.stdout).toContain("PLANTED o2b");
    expect(ranPlanted("o2b")).toBe(true);
    rmSync(join(plant, "ran-o2b.txt"));
  });

  test("the payload's command and environment reach the real CLI, end to end", () => {
    const { prefix } = launcherCommand("win32");
    const proc = cmd([...prefix, "--version"], hostEnv({ ...WINDOWS_LAUNCHER_ENV }));
    expect(proc.stdout).not.toContain("PLANTED");
    expect(proc.stdout).toContain(VERSION);
    expect(proc.status).toBe(0);
    expect(ranPlanted("o2b")).toBe(false);
    expect(ranPlanted("bun")).toBe(false);
  });

  test("the launcher itself never runs a bun.cmd from the current directory", () => {
    // Claude Code starts the checkout's launcher by absolute path, with no
    // payload environment at all: the launcher has to protect its own
    // `bun` lookup.
    const proc = cmd(["/d", "/c", join(SCRIPTS, "o2b.cmd"), "--version"], hostEnv());
    expect(proc.stdout).not.toContain("PLANTED");
    expect(proc.stdout).toContain(VERSION);
    expect(proc.status).toBe(0);
    expect(ranPlanted("bun")).toBe(false);
  });

  test("a % in the checkout path survives the generated launcher", () => {
    const checkout = join(root, "pct%OS%dir");
    mkdirSync(join(checkout, "scripts"), { recursive: true });
    writeFileSync(join(checkout, "scripts", "o2b.cmd"), "@echo reached %*\r\n");
    const pctBin = join(root, "pct-bin");
    expect(installCliWindows(["o2b"], join(checkout, "scripts"), pctBin).errors).toEqual([]);
    const proc = cmd(["/d", "/c", join(pctBin, "o2b.cmd"), "hi"], hostEnv(), root);
    expect(proc.stdout.trim()).toBe("reached hi");
  });

  test("o2b-hook.cmd passes an empty argument through instead of stopping at it", () => {
    const pluginRoot = join(root, "plugin");
    mkdirSync(join(pluginRoot, "hooks"), { recursive: true });
    writeFileSync(
      join(pluginRoot, "hooks", "echo-args.ts"),
      "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n",
    );
    const proc = cmd(
      ["/d", "/c", join(SCRIPTS, "o2b-hook.cmd"), "echo-args", "a", "", "b"],
      hostEnv({ CLAUDE_PLUGIN_ROOT: pluginRoot }),
    );
    expect(proc.status).toBe(0);
    expect(JSON.parse(proc.stdout)).toEqual(["a", "", "b"]);
    expect(ranPlanted("bun")).toBe(false);
  });
});

describe.skipIf(!IS_WINDOWS)("the switch of the shared process in the .cmd launchers", () => {
  const mkTemp = tempDirs();
  /** A code root whose launchers take an absent switch as off, and one that takes it as on. */
  let off = "";
  let on = "";
  let project = "";

  beforeAll(() => {
    const line = /^if not defined O2B_SHARED set "O2B_SHARED=(on|off)"\r?$/gm;
    const tree = (word: string): string => {
      const made = mkTemp("o2b-switch-root-");
      launcherTree(made, "windows");
      for (const name of ["o2b.cmd", "o2b-mcp.cmd"]) {
        withDefault(join(made, "scripts", name), line, word);
      }
      return made;
    };
    off = tree("off");
    on = tree("on");
    // The project a host opened, with a Bun of its own that must never run.
    project = mkTemp("o2b-switch-project-");
    writeFileSync(join(project, "bun.exe"), "no program");
  });

  async function launch(
    at: string,
    words: ReadonlyArray<string>,
    env: Record<string, string>,
    program: "o2b" | "o2b-mcp" = "o2b",
    before: ReadonlyArray<string> = [],
  ): Promise<Launched> {
    const { PATH: _path, Path: _windowsPath, ...rest } = env;
    const launcher = join(at, "scripts", `${program}.cmd`);
    const child = Bun.spawn(["cmd.exe", "/d", "/c", launcher, ...words], {
      cwd: project,
      env: {
        ...rest,
        PATH: [...before, dirname(process.execPath), process.env["PATH"] ?? ""].join(";"),
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect({ words, code, err }).toEqual({ words, code: STAND_IN_EXIT, err: "" });
    return JSON.parse(out) as Launched;
  }

  test("every value of the switch, and an absent one where that means on", async () => {
    const ran: Array<[string | undefined, string]> = [];
    const values = [...SWITCH_VALUES];
    const worker = async (): Promise<void> => {
      for (let next = values.shift(); next !== undefined; next = values.shift()) {
        const [value, word] = next;
        // oxlint-disable-next-line no-await-in-loop -- one start after the other in each worker
        const said = await launch(off, ["mcp"], switchEnv(value));
        expect([value, said.ran]).toEqual([value, word === true ? "forwarder" : "command line"]);
        ran.push([value, said.ran]);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
    expect(ran).toHaveLength(SWITCH_VALUES.length);
    const answers = await Promise.all(
      [undefined, "ono", "off "].map((value) => launch(on, ["mcp"], switchEnv(value))),
    );
    expect(answers.map((said) => said.ran)).toEqual(["forwarder", "forwarder", "command line"]);
  });

  test("a stdio server goes to the forwarder, which looks at the words itself; the shared process's own start is prepared", async () => {
    for (let at = 0; at < LAUNCH_WORDS.length; at += 6) {
      // oxlint-disable-next-line no-await-in-loop -- six starts at a time
      await Promise.all(
        LAUNCH_WORDS.slice(at, at + 6).map(async ([words, kind]) => {
          const said = await launch(off, words, switchEnv("on"));
          const itself = kind === "shared-process";
          const handed = !itself && words[0] === "mcp" && words[1] !== "shared";
          expect([words, said.ran, said.timerOff, said.session]).toEqual([
            words,
            handed ? "forwarder" : "command line",
            itself,
            SHARED_SESSION_ONLY_ENV.length,
          ]);
          expect(said.args.slice(handed ? 1 : 0)).toEqual([...words]);
        }),
      );
    }
  });

  test("the arguments pass unchanged, with the Bun of PATH and not the one of the project", async () => {
    const words = ["--config", "C:\\a & b\\c.yaml", "", "100% sure!"];
    const said = await launch(off, words, switchEnv("on"), "o2b-mcp");
    expect(said.ran).toBe("forwarder");
    expect(said.args[0]?.toLowerCase()).toBe(process.execPath.toLowerCase());
    expect(said.args.slice(1)).toEqual(["mcp", ...words]);
    const own = await launch(off, ["shared", "serve"], switchEnv("on"), "o2b-mcp");
    expect([own.ran, own.timerOff]).toEqual(["command line", true]);
  });

  test("a text with quotes after another verb breaks nothing", async () => {
    const words = ["brain", "note", 'said "a b" twice'];
    expect((await launch(off, words, switchEnv("on"))).args).toEqual(words);
  });

  test("on arm64, which has no forwarder, a session keeps the ordinary line in both", async () => {
    const env = switchEnv("on", { PROCESSOR_ARCHITECTURE: "ARM64" });
    const [plain, twin] = await Promise.all([
      launch(off, ["mcp"], env),
      launch(off, [], env, "o2b-mcp"),
    ]);
    expect([plain.ran, twin.ran]).toEqual(["command line", "command line"]);
  });

  /** How long one start with a damaged forwarder may take. */
  const DAMAGED_START_MS = 12_000;

  test("a forwarder that does not start leaves the session a server of its own, with all of its input", async () => {
    const { PATH: _path, Path: _windowsPath, ...env } = switchEnv("on");
    const whole = readFileSync(process.execPath).subarray(0, 65_536);
    for (const [what, bytes] of [
      ["no program at all", Buffer.from("\0no program\r\n")],
      ["the first part of one", whole],
    ] as const) {
      const made = mkTemp("o2b-switch-root-");
      launcherTree(made, "windows");
      rmSync(join(made, FORWARDER_BELOW_ROOT));
      writeFileSync(join(made, FORWARDER_BELOW_ROOT), bytes);
      for (const [program, words] of [
        ["o2b", ["mcp", "--scope", "writer"]],
        ["o2b-mcp", ["--scope", "writer"]],
      ] as const) {
        const child = Bun.spawn(
          ["cmd.exe", "/d", "/c", join(made, "scripts", `${program}.cmd`), ...words],
          {
            cwd: project,
            env: {
              ...env,
              PATH: [dirname(process.execPath), process.env["PATH"] ?? ""].join(";"),
            },
            stdin: new Blob(["a line of the host\r\n"]),
            stdout: "pipe",
            stderr: "ignore", // the system says why it could not
          },
        );
        // A window of the system would wait for ever; the output then stays open below cmd.exe.
        const waited = Bun.sleep(DAMAGED_START_MS).then(() => "no answer" as const);
        const answer = Promise.all([new Response(child.stdout).text(), child.exited]);
        // oxlint-disable-next-line no-await-in-loop -- one start after the other
        const ended = await Promise.race([answer, waited]);
        if (ended === "no answer") {
          Bun.spawnSync(["taskkill.exe", "/pid", String(child.pid), "/t", "/f"]);
          throw new Error(`${program}, ${what}: no answer within ${DAMAGED_START_MS} ms`);
        }
        const [out, code] = ended;
        expect([what, program, code]).toEqual([what, program, STAND_IN_EXIT]);
        const said = JSON.parse(out) as Launched;
        expect([said.ran, said.stdin.trim()]).toEqual(["command line", "a line of the host"]);
        expect(said.args).toEqual(["mcp", "--scope", "writer"]);
      }
    }
  });

  test("a Bun that is a command file, and a check of the connection, keep the ordinary line", async () => {
    const shims = mkTemp("o2b-switch-shims-");
    writeFileSync(join(shims, "bun"), "#!/bin/sh\n");
    writeFileSync(join(shims, "bun.cmd"), `@"${process.execPath}" %*\r\n`);
    const [shim, check] = await Promise.all([
      launch(off, ["mcp"], switchEnv("on"), "o2b", [shims]),
      launch(off, ["mcp"], switchEnv("on", { OPEN_SECOND_BRAIN_CONNECTION_CHECK: "1" })),
    ]);
    expect([shim.ran, check.ran]).toEqual(["command line", "command line"]);
  });
});
