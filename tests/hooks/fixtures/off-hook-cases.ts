/**
 * When a launcher may leave out a hook whose feature is off, as cases for
 * `scripts/o2b-hook` and `scripts/o2b-hook.cmd` alike. Each case runs the
 * launcher of this checkout with a stand-in for Bun that notes its start.
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";

import { configPathFromEnv } from "../../../src/core/paths/index.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";

const SCRIPTS = resolve(import.meta.dir, "..", "..", "..", "scripts");

/** A hook that is off by default, with the names of its switch. */
export interface Switch {
  readonly hook: string;
  readonly variable: string;
  readonly setting: string;
}

export const SWITCHES: readonly Switch[] = [
  {
    hook: "pretool-orient",
    variable: "OPEN_SECOND_BRAIN_HOOK_STRICT_ENABLED",
    setting: "hook_strict_enabled",
  },
  {
    hook: "reground-deliver",
    variable: "OPEN_SECOND_BRAIN_REGROUND_PARTS_ENABLED",
    setting: "reground_parts_enabled",
  },
];

/** The input of a hook after a tool with a large result, which no pipe holds at once. */
export const LARGE_INPUT = JSON.stringify({ tool_response: "a".repeat(1024 * 1024) });

type Env = Readonly<Record<string, string>>;

/** A home of its own, and the config file the product would read there. */
export class Machine {
  readonly home: string;
  readonly bin: string;
  readonly #closed: string[] = [];
  constructor(readonly root: string) {
    this.home = join(root, "home");
    this.bin = join(root, "bin");
    mkdirSync(this.home);
    mkdirSync(this.bin);
    const noted = join(root, "started");
    if (IS_WINDOWS) {
      writeFileSync(join(this.bin, "bun.cmd"), `@echo off\r\necho %*>>"${noted}"\r\nexit /b 0\r\n`);
    } else {
      writeFileSync(join(this.bin, "bun"), `#!/bin/sh\necho "$@" >>"${noted}"\n`);
      chmodSync(join(this.bin, "bun"), 0o755);
    }
  }

  /** Where the product looks for the config in this environment. */
  configPath(env: Env = {}): string {
    return configPathFromEnv({ platform: process.platform, home: this.home, env });
  }

  config(text: string, env: Env = {}): void {
    const path = this.configPath(env);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }

  /** Takes every right on `path` away until {@link release}. */
  close(path: string): void {
    this.#closed.push(path);
    chmodSync(path, 0o000);
  }

  release(): void {
    for (const path of this.#closed.splice(0)) chmodSync(path, 0o700);
  }

  /** The command line of the launcher for `hook` and the options of its process. */
  #command(hook: string, env: Env) {
    const system = process.env["SystemRoot"] ?? "";
    const path = IS_WINDOWS
      ? [this.bin, join(system, "System32"), system]
      : [this.bin, "/usr/local/bin", "/usr/bin", "/bin"];
    const launcher = join(SCRIPTS, IS_WINDOWS ? "o2b-hook.cmd" : "o2b-hook");
    const command = IS_WINDOWS
      ? [join(system, "System32", "cmd.exe"), "/d", "/c", launcher, hook]
      : ["bash", launcher, hook];
    const options = {
      cwd: this.home,
      env: {
        PATH: path.join(delimiter),
        O2B_SKIP_DEP_BOOTSTRAP: "1",
        ...(IS_WINDOWS
          ? { SystemRoot: system, PATHEXT: ".COM;.EXE;.BAT;.CMD", USERPROFILE: this.home }
          : { HOME: this.home }),
        ...env,
      },
    };
    return { program: command[0]!, args: command.slice(1), options };
  }

  /** Runs the launcher and says whether it started Bun for the hook. */
  launch(hook: string, env: Env): { readonly started: boolean; readonly said: string } {
    const { program, args, options } = this.#command(hook, env);
    const run = spawnSync(program, args, { ...options, encoding: "utf8", input: "{}" });
    if (run.status !== 0) throw new Error(`the launcher exited ${run.status}: ${run.stderr}`);
    return { started: existsSync(join(this.root, "started")), said: run.stdout + run.stderr };
  }

  /**
   * Hands the launcher `input` as a host does, or as one that leaves the input
   * open behind it: how it ended, and what the write met. Text the launcher
   * left unread counts as a fault, whatever the pipe said of it by then.
   */
  async take(
    hook: string,
    input: string,
    left: "ended" | "open" = "ended",
    env: Env = {},
  ): Promise<{ code: number | null; failed: string[] }> {
    const { program, args, options } = this.#command(hook, env);
    const run = spawn(program, args, { ...options, stdio: ["pipe", "ignore", "ignore"] });
    const failed: string[] = [];
    run.stdin.on("error", (err: NodeJS.ErrnoException) => failed.push(err.code ?? err.message));
    if (left === "ended") run.stdin.end(input);
    else run.stdin.write(input);
    const code = await new Promise<number | null>((done) => run.on("exit", done));
    if (run.stdin.writableLength > 0) failed.push("left unread");
    run.stdin.destroy();
    return { code, failed };
  }

  /** The variables of a machine whose shell has no `timeout`, as macOS. */
  withoutTimeout(): Env {
    symlinkSync(Bun.which("bash")!, join(this.bin, "bash"));
    return { PATH: this.bin };
  }

  /** Runs the launcher with a terminal as its input, on which nobody types. */
  async atTerminal(hook: string): Promise<number> {
    const { program, args, options } = this.#command(hook, {});
    await using terminal = new Bun.Terminal({});
    return await Bun.spawn([program, ...args], { ...options, terminal }).exited;
  }
}

export interface OffCase {
  readonly title: string;
  readonly started: boolean;
  /** Prepares the machine and returns the variables of the run. */
  readonly prepare: (machine: Machine, names: Switch) => Env;
  /** Why this platform cannot build the case. */
  readonly skip?: boolean;
}

const OTHER = 'vault: "/somewhere"\n# a comment\nother_setting: "true"\n';

/** The variables that move the config, one place of `config-file.ts` each. */
const PLACES: ReadonlyArray<readonly [string, (machine: Machine) => Env]> = [
  [
    "OPEN_SECOND_BRAIN_CONFIG",
    ({ root }) => ({
      OPEN_SECOND_BRAIN_CONFIG: join(root, "given.yaml"),
      XDG_CONFIG_HOME: join(root, "xdg"),
    }),
  ],
  ["XDG_CONFIG_HOME", ({ root }) => ({ XDG_CONFIG_HOME: join(root, "xdg dir") })],
  ["the home folder", () => ({})],
  ...(IS_WINDOWS
    ? [["LOCALAPPDATA", ({ root }: Machine) => ({ LOCALAPPDATA: join(root, "local") })] as const]
    : []),
];

export const OFF_CASES: readonly OffCase[] = [
  { title: "the variable absent, no config", started: false, prepare: () => ({}) },
  {
    title: "the variable blank, no config",
    started: false,
    prepare: (_, { variable }) => ({ [variable]: "   " }),
  },
  {
    title: "the variable blank, a config without the name",
    started: false,
    prepare: (machine, { variable }) => {
      machine.config(OTHER);
      return { [variable]: "  " };
    },
  },
  ...["true", "1", "false", "0", '"true" & more', "!x! %y% ^"].map((value): OffCase => ({
    title: `the variable set to ${value}`,
    started: true,
    prepare: (machine, { variable }) => {
      machine.config(OTHER);
      return { [variable]: value };
    },
  })),
  ...PLACES.flatMap(([place, variables]): OffCase[] => [
    {
      title: `no config where ${place} says`,
      started: false,
      prepare: variables,
    },
    {
      title: `a config without the name where ${place} says`,
      started: false,
      prepare: (machine) => {
        machine.config(OTHER, variables(machine));
        return variables(machine);
      },
    },
    {
      title: `the name in the config where ${place} says`,
      started: true,
      prepare: (machine, { setting }) => {
        machine.config(`${OTHER}${setting}: "true"\n`, variables(machine));
        return variables(machine);
      },
    },
  ]),
  {
    title: "a blank variable and the name in a last line without a line end",
    started: true,
    prepare: (machine, { variable, setting }) => {
      machine.config(`${OTHER}${setting}: "true"`);
      return { [variable]: " " };
    },
  },
  {
    title: "the name in a comment",
    started: true,
    prepare: (machine, { setting }) => {
      machine.config(`${OTHER}# ${setting}: "true"\n`);
      return {};
    },
  },
  {
    title: "the name behind bytes that are no text",
    started: true,
    prepare: (machine, { setting }) => {
      const path = machine.configPath();
      mkdirSync(dirname(path), { recursive: true });
      const text = Buffer.concat([
        Buffer.from([0x61, 0x00, 0xff, 0xc3, 0x0a]),
        Buffer.from(`${"x".repeat(9000)}\n${setting}: "true"\n`),
      ]);
      writeFileSync(path, text);
      return {};
    },
  },
  {
    title: "a folder in the place of the config",
    started: true,
    prepare: (machine) => {
      mkdirSync(machine.configPath(), { recursive: true });
      return {};
    },
  },
  {
    title: "a config that cannot be read",
    started: true,
    skip: CHMOD_CANNOT_DENY,
    prepare: (machine) => {
      machine.config(OTHER);
      machine.close(machine.configPath());
      return {};
    },
  },
  {
    title: "a config that opens and cannot be read",
    started: true,
    // A file of the system that opens and answers every read with an error.
    skip: process.platform !== "linux",
    prepare: () => ({ OPEN_SECOND_BRAIN_CONFIG: "/proc/self/mem" }),
  },
  {
    title: "a config in a folder that cannot be searched",
    started: true,
    skip: CHMOD_CANNOT_DENY,
    prepare: (machine, { setting }) => {
      machine.config(`${setting}: "true"\n`);
      machine.close(dirname(machine.configPath()));
      return {};
    },
  },
  {
    title: "a link to a config that is not there",
    started: true,
    skip: IS_WINDOWS,
    prepare: (machine) => {
      const path = machine.configPath();
      mkdirSync(dirname(path), { recursive: true });
      symlinkSync(join(machine.root, "gone.yaml"), path);
      return {};
    },
  },
  ...[
    ["a path with ~", "~/config.yaml"],
    ["a relative path", "config.yaml"],
  ].map(([title, path]): OffCase => ({
    title: title!,
    started: true,
    prepare: () => ({ OPEN_SECOND_BRAIN_CONFIG: path! }),
  })),
  {
    title: "a path that goes up",
    started: true,
    prepare: ({ home }) => ({
      OPEN_SECOND_BRAIN_CONFIG: `${home}${IS_WINDOWS ? "\\" : "/"}..${IS_WINDOWS ? "\\" : "/"}config.yaml`,
    }),
  },
  {
    title: "options of the user for Bun, which can set variables",
    started: true,
    prepare: () => ({ BUN_OPTIONS: "--smol" }),
  },
];
