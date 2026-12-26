/**
 * One rule decides whether a session joins the shared MCP process, and each
 * reader holds a copy of it: the TypeScript code, the shell launchers
 * (`scripts/_shared-forward.sh`), the launcher of an install from the package
 * registry (`bin/_launch.js`), the Windows launchers (`scripts/*.cmd`) and
 * the native forwarder (`native/forward/o2b-forward.c`), which asks after a
 * launcher did and reads the machine setting too. One table
 * of values and one of words (`tests/helpers/shared-switch-table.ts`) go
 * through every reader this platform can run, once with an absent switch
 * meaning off and once meaning on, so the copies cannot differ and either
 * default is proven. The `.cmd` files run in
 * `tests/scripts/windows-launchers.test.ts`; here their text is read.
 */
import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";

import { resolveMcpSharedServer } from "../../src/core/config.ts";
import { CONNECTION_CHECK_ENV, SHARED_SESSION_ONLY_ENV } from "../../src/core/runtime/index.ts";
import { forwarderBinaryOf, sharedServerWanted } from "../../src/core/serving/index.ts";
import { MCP_SHARED_SERVER, onOffWord, sharedWatchWanted } from "../../src/core/text/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import {
  FORWARDER_BELOW_ROOT,
  LAUNCH_WORDS,
  type Launched,
  type LaunchKind,
  launcherTree,
  STAND_IN_EXIT,
  SWITCH_VALUES,
  switchEnv,
  withDefault,
} from "../helpers/shared-switch-table.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const REPO = resolve(import.meta.dir, "..", "..");
const mkTemp = tempDirs();

/** The one line of each launcher that says what an absent switch means. */
const DEFAULT_LINES = {
  "scripts/_shared-forward.sh": /^ {2}local wanted=(on|off)$/gm,
  "bin/_launch.js": /^const SHARED_SERVER_DEFAULT = (true|false);$/gm,
  "scripts/o2b.cmd": /^if not defined O2B_SHARED set "O2B_SHARED=(on|off)"$/gm,
  "scripts/o2b-mcp.cmd": /^if not defined O2B_SHARED set "O2B_SHARED=(on|off)"$/gm,
} as const;

const read = (file: string): string =>
  readFileSync(join(REPO, file), "utf8").replaceAll("\r\n", "\n");

describe("what an absent switch means", () => {
  for (const [file, line] of Object.entries(DEFAULT_LINES)) {
    test(`${file} holds it in one line, equal to the constant`, () => {
      const said = [...read(file).matchAll(line)].map((match) => match[1]);
      expect(said.map((word) => word === "on" || word === "true")).toEqual([
        MCP_SHARED_SERVER.fallback,
      ]);
    });
  }
});

describe("the TypeScript reading", () => {
  const env = (value: string | undefined) => ({ OPEN_SECOND_BRAIN_SHARED_SERVER: value });

  test("a value is on, off or no word; the setting only turns sharing off, and the variable goes before it", () => {
    for (const [value, word] of SWITCH_VALUES) {
      expect([value, onOffWord(value)]).toEqual([value, word]);
      expect([value, sharedServerWanted(env(value))]).toEqual([
        value,
        word ?? MCP_SHARED_SERVER.fallback,
      ]);
      for (const setting of [true, false]) {
        expect([value, setting, sharedServerWanted(env(value), setting)]).toEqual([
          value,
          setting,
          word ?? (setting && MCP_SHARED_SERVER.fallback),
        ]);
      }
    }
  });

  test("the watch service shares by default only where the install brings a forwarder; the variable alone turns it on without one", () => {
    for (const [value, word] of SWITCH_VALUES) {
      for (const setting of [undefined, true, false]) {
        const byDefault = setting !== false && MCP_SHARED_SERVER.fallback;
        for (const there of [true, false]) {
          expect([
            value,
            setting,
            there,
            sharedWatchWanted(env(value), setting, () => there),
          ]).toEqual([value, setting, there, word ?? (byDefault && there)]);
        }
      }
    }
  });

  test("the forwarder has a place in an install for every platform the release builds, and none elsewhere", () => {
    const root = resolve("root");
    for (const platform of ["linux", "darwin"]) {
      for (const arch of ["x64", "arm64"]) {
        expect(forwarderBinaryOf(root, platform, arch)).toBe(
          join(root, "native", "forward", "bin", `${platform}-${arch}`, "o2b-forward"),
        );
      }
    }
    expect(forwarderBinaryOf(root, "win32", "x64")).toBe(
      join(root, "native", "forward", "bin", "win32-x64", "o2b-forward.exe"),
    );
    expect(forwarderBinaryOf(root, "win32", "arm64")).toBeNull();
    expect(forwarderBinaryOf(root, "freebsd", "x64")).toBeNull();
  });

  test("the machine setting takes the same words; what is none of them is named and counts as absent", () => {
    const config = join(mkTemp("o2b-switch-config-"), "config.yaml");
    const said = (text: string): [boolean | undefined, string[]] => {
      writeFileSync(config, text);
      const ignored: string[] = [];
      return [resolveMcpSharedServer(config, (raw) => ignored.push(raw)), ignored];
    };
    expect(said("")).toEqual([undefined, []]);
    expect(said("mcp_shared_server:\n")).toEqual([undefined, []]);
    for (const text of ["on", "ON", "1", "true", "Yes"]) {
      expect([text, ...said(`mcp_shared_server: ${text}\n`)]).toEqual([text, true, []]);
    }
    for (const text of ["off", "OFF", "0", "false", "No", '"off"']) {
      expect([text, ...said(`mcp_shared_server: ${text}\n`)]).toEqual([text, false, []]);
    }
    expect(said("mcp_shared_server: enabled\n")).toEqual([undefined, ["enabled"]]);
  });

  test("a machine config that cannot be read shares nothing, since it may say off", () => {
    expect(resolveMcpSharedServer(mkTemp("o2b-switch-folder-"))).toBe(false);
    expect(resolveMcpSharedServer(join(mkTemp("o2b-switch-none-"), "none.yaml"))).toBeUndefined();
  });
});

interface Launcher {
  readonly name: string;
  readonly kind: "posix" | "registry";
  readonly file: keyof typeof DEFAULT_LINES;
  /** An absent switch as the launcher writes it: off, then on. */
  readonly words: readonly [string, string];
  readonly command: (root: string, program: "o2b" | "o2b-mcp") => string[];
}

const LAUNCHERS: ReadonlyArray<Launcher> = [
  {
    name: "scripts/o2b and scripts/o2b-mcp",
    kind: "posix",
    file: "scripts/_shared-forward.sh",
    words: ["off", "on"],
    command: (root, program) => ["bash", join(root, "scripts", program)],
  },
  {
    name: "the commands of a registry install",
    kind: "registry",
    file: "bin/_launch.js",
    words: ["false", "true"],
    command: (root, program) => [process.execPath, join(root, "bin", `${program}.js`)],
  },
];

/** Run `starts` a few at a time and return their answers in order. */
async function inTurns<T>(starts: ReadonlyArray<() => Promise<T>>): Promise<T[]> {
  const answers: T[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < starts.length) {
      const at = next++;
      // oxlint-disable-next-line no-await-in-loop -- one start after the other in each worker
      answers[at] = await starts[at]!();
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return answers;
}

/** Run `argv`, which ends as one of the stand-ins; what that one said, and whether it is `argv` itself. */
async function start(
  argv: ReadonlyArray<string>,
  cwd: string,
  env: Record<string, string>,
  stdin = "",
): Promise<{ readonly said: Launched; readonly sameProcess: boolean }> {
  const child = Bun.spawn([...argv], {
    cwd,
    env: { ...env, PATH: [dirname(process.execPath), env["PATH"] ?? ""].join(delimiter) },
    stdin: new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  expect({ code, err }).toEqual({ code: STAND_IN_EXIT, err: "" });
  const said = JSON.parse(out) as Launched;
  return { said, sameProcess: said.pid === child.pid };
}

for (const launcher of LAUNCHERS) {
  const skipped = launcher.kind === "posix" && IS_WINDOWS;
  describe.skipIf(skipped)(`${launcher.name}${skipped ? " (no shell on Windows)" : ""}`, () => {
    /** A code root whose launcher takes an absent switch as off, and one that takes it as on. */
    let roots: readonly [string, string];

    beforeAll(() => {
      const made = launcher.words.map((word) => {
        const root = mkTemp("o2b-switch-root-");
        launcherTree(root, launcher.kind);
        withDefault(join(root, launcher.file), DEFAULT_LINES[launcher.file], word);
        return root;
      });
      roots = [made[0]!, made[1]!];
    });

    /** What the table decides. */
    type Ran = Pick<Launched, "ran" | "args" | "timerOff" | "session">;

    const launch = async (
      root: string,
      words: ReadonlyArray<string>,
      env: Record<string, string>,
      program: "o2b" | "o2b-mcp" = "o2b",
    ): Promise<Ran> => {
      const { said } = await start([...launcher.command(root, program), ...words], root, env);
      const { ran, args, timerOff, session } = said;
      return { ran, args, timerOff, session };
    };

    const EVERY = SHARED_SESSION_ONLY_ENV.length;

    /**
     * What a launcher does with words of one kind when the switch is on. The
     * forwarder's first argument, the code root, is what ran its stand-in;
     * the runtime follows it.
     */
    function expected(kind: LaunchKind, words: ReadonlyArray<string>): Ran {
      const session = kind === "session";
      const itself = kind === "shared-process";
      return {
        ran: session ? "forwarder" : "command line",
        args: session ? [process.execPath, ...words] : [...words],
        timerOff: itself,
        session: EVERY,
      };
    }

    test("every value of the switch, with an absent one meaning off and on", async () => {
      const runs = roots.flatMap((root, absent) =>
        SWITCH_VALUES.map(([value, word]) => ({ root, value, on: word ?? absent === 1, absent })),
      );
      const ran = await inTurns(
        runs.map((run) => () => launch(run.root, ["mcp"], switchEnv(run.value))),
      );
      expect(ran.map(({ ran: which }, at) => [runs[at]!.value, runs[at]!.absent, which])).toEqual(
        runs.map(({ value, absent, on }) => [value, absent, on ? "forwarder" : "command line"]),
      );
    });

    test("with the switch on: a session's words join, the shared process's own start is prepared, the rest is untouched", async () => {
      const [root] = roots;
      const ran = await inTurns(
        LAUNCH_WORDS.map(
          ([words]) =>
            () =>
              launch(root, words, switchEnv("on")),
        ),
      );
      expect(ran).toEqual(LAUNCH_WORDS.map(([words, kind]) => expected(kind, words)));
    });

    test("with the switch off, and in a check of the connection, every command is the ordinary one", async () => {
      const [root, onRoot] = roots;
      const envs = [
        { at: onRoot, env: switchEnv("off") },
        { at: root, env: switchEnv("on", { [CONNECTION_CHECK_ENV]: "1" }) },
      ];
      const runs = envs.flatMap(({ at, env }) =>
        [["mcp"], ["brain", "pulse", "watch"], ["mcp", "shared", "serve"]].map((words) => ({
          at,
          env,
          words,
        })),
      );
      const ran = await inTurns(runs.map((run) => () => launch(run.at, run.words, run.env)));
      expect(ran).toEqual(runs.map(({ words }) => expected("own", words)));
      const other = await launch(root, ["mcp"], switchEnv("on", { [CONNECTION_CHECK_ENV]: "0" }));
      expect(other.ran).toBe("forwarder");
    });

    test("o2b-mcp is o2b with the verb before its words", async () => {
      const [root] = roots;
      const runs = LAUNCH_WORDS.filter(([words]) => words[0] === "mcp");
      const ran = await inTurns(
        runs.map(
          ([words]) =>
            () =>
              launch(root, words.slice(1), switchEnv("on"), "o2b-mcp"),
        ),
      );
      expect(ran).toEqual(runs.map(([words, kind]) => expected(kind, words)));
    });

    test("without the forwarder of the platform a session runs a server of its own", async () => {
      const root = mkTemp("o2b-switch-root-");
      launcherTree(root, launcher.kind);
      rmSync(join(root, FORWARDER_BELOW_ROOT));
      expect(await launch(root, ["mcp"], switchEnv("on"))).toEqual(expected("own", ["mcp"]));
    });

    test("and so it does when this machine cannot run that forwarder", async () => {
      const root = mkTemp("o2b-switch-root-");
      launcherTree(root, launcher.kind);
      rmSync(join(root, FORWARDER_BELOW_ROOT));
      writeFileSync(join(root, FORWARDER_BELOW_ROOT), "\0no program\n", { mode: 0o755 });
      const child = Bun.spawn([...launcher.command(root, "o2b"), "mcp"], {
        cwd: root,
        env: {
          ...switchEnv("on"),
          PATH: [dirname(process.execPath), process.env["PATH"] ?? ""].join(delimiter),
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const said = new Response(child.stderr).text();
      const out = await new Response(child.stdout).text();
      expect(await child.exited).toBe(STAND_IN_EXIT);
      // A shell says why it could not in the words of its system.
      const why = launcher.kind === "registry" ? "the forwarder does not start" : /\S/;
      expect(await said).toMatch(why);
      expect(JSON.parse(out)).toMatchObject({ ran: "command line", args: ["mcp"] });
    });

    // A registry install becomes the forwarder without a look at it, which would cost a process.
    test.skipIf(launcher.kind !== "posix")(
      "and when that forwarder dies at its start, as one that an update left half written does",
      async () => {
        const root = mkTemp("o2b-switch-root-");
        launcherTree(root, launcher.kind);
        const forwarder = join(root, FORWARDER_BELOW_ROOT);
        rmSync(forwarder);
        writeFileSync(forwarder, "#!/bin/sh\nkill -SEGV $$\n", { mode: 0o755 });
        const child = Bun.spawn([...launcher.command(root, "o2b"), "mcp"], {
          cwd: root,
          env: {
            ...switchEnv("on"),
            PATH: [dirname(process.execPath), process.env["PATH"] ?? ""].join(delimiter),
          },
          stdin: new Blob(["a line of the host\n"]),
          stdout: "pipe",
          stderr: "ignore", // a shell says how it died
        });
        const out = await new Response(child.stdout).text();
        expect(await child.exited).toBe(STAND_IN_EXIT);
        expect(JSON.parse(out)).toMatchObject({
          ran: "command line",
          args: ["mcp"],
          stdin: "a line of the host\n",
        });
      },
    );
  });
}

describe("a registry install becomes the forwarder", () => {
  let root = "";
  beforeAll(() => {
    root = mkTemp("o2b-switch-root-");
    launcherTree(root, "registry");
  });
  const entry = (): string => join(root, "bin", "o2b.js");
  const words = ["mcp", "--config", "/déjà vu/c.yaml", ""];

  test.skipIf(IS_WINDOWS)(
    "in the same process, with its input, its arguments and its environment (no such call on Windows)",
    async () => {
      const env = switchEnv("on", {
        O2B_MACOS_FORCE_PLATFORM: "Darwin",
        O2B_MACOS_SQLITE_PREFIXES_OVERRIDE: root,
      });
      delete env["DYLD_LIBRARY_PATH"];
      const { said, sameProcess } = await start(
        [process.execPath, entry(), ...words],
        root,
        env,
        "first line\n",
      );
      expect(sameProcess).toBe(true);
      expect(said.args).toEqual([process.execPath, ...words]);
      expect(said.stdin).toBe("first line\n");
      expect(said.library).toBe(root);
    },
  );

  test("as its child where the runtime has no such call, with its input and its exit code", async () => {
    const preload = join(root, "older-runtime.ts");
    writeFileSync(preload, "Reflect.deleteProperty(process, 'execve');\n");
    const { said, sameProcess } = await start(
      [process.execPath, "--preload", preload, entry(), ...words],
      root,
      switchEnv("on"),
      "first line\n",
    );
    expect(sameProcess).toBe(false);
    expect(said).toMatchObject({
      ran: "forwarder",
      args: [process.execPath, ...words],
      stdin: "first line\n",
    });
  });
});

const compiler = IS_WINDOWS ? null : (Bun.which("cc") ?? Bun.which("gcc"));

describe.skipIf(compiler === null)("the native forwarder (needs a C compiler)", () => {
  let program = "";
  let folder = "";
  beforeAll(() => {
    folder = mkTemp("o2b-switch-forward-");
    program = join(folder, "o2b-forward");
    const source = join(REPO, "native", "forward", "o2b-forward.c");
    const built = Bun.spawnSync([compiler!, "-std=c11", source, "-o", program], { stderr: "pipe" });
    if (built.exitCode !== 0) throw new Error(`cc failed: ${built.stderr.toString()}`);
  });

  /**
   * Whether it would join. The session carries the secret store's
   * passphrase, which the forwarder looks at right after the switch: it then
   * says why it joins nothing, and it says nothing when the switch is off.
   * No shared process is asked for or started, and the server it runs in the
   * end is a program that only exits.
   */
  const joins = (value: string | undefined, config: string): boolean => {
    const run = Bun.spawnSync([program, REPO, Bun.which("true")!, "mcp", "--config", config], {
      env: { ...switchEnv(value), XDG_RUNTIME_DIR: folder },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    });
    const said = run.stderr.toString();
    expect(run.exitCode).toBe(0);
    if (said !== "") expect(said).toContain("passphrase");
    return said !== "";
  };

  test("takes every value as the TypeScript reading does; the setting counts where the variable is no word", () => {
    const off = join(folder, "off.yaml");
    writeFileSync(off, "mcp_shared_server: off\n");
    const none = join(folder, "none.yaml");
    for (const [value, word] of SWITCH_VALUES) {
      // A launcher asked before it: what is no word meant on there.
      expect([value, joins(value, none)]).toEqual([value, word ?? true]);
      expect([value, joins(value, off)]).toEqual([value, word ?? false]);
    }
  });

  test("reads the machine setting as the TypeScript reading does", () => {
    const config = join(folder, "config.yaml");
    const texts = [
      "",
      "mcp_shared_server:\n",
      ...SWITCH_VALUES.map(([value]) => `mcp_shared_server: ${value ?? ""}\n`),
      "mcp_shared_server: 'off'\n",
      'mcp_shared_server: "off\n',
      "mcp_shared_server: off\r\n",
      "mcp_shared_server: off",
      "  mcp_shared_server : off\n",
      "# mcp_shared_server: off\n",
      "mcp_shared_server: off # why\n",
      "mcp_shared_server_x: off\n",
      "mcp_shared_server: off\nmcp_shared_server: on\n",
      "mcp_shared_server: on\nmcp_shared_server: off\n",
      "mcp_shared_server: off\nmcp_shared_server: maybe\n",
      "vault: /déjà vu\nmcp_shared_server: no\n",
      // The mark of the encoding, which some editors write first.
      "\uFEFFmcp_shared_server: off\n",
    ];
    const read = texts.map((text) => {
      writeFileSync(config, text);
      return [text, resolveMcpSharedServer(config) !== false, joins(undefined, config)] as const;
    });
    expect(read.filter(([, typescript, native]) => typescript !== native)).toEqual([]);
    // Both answers occur, so the two did not agree by saying one thing.
    expect(new Set(read.map(([, , native]) => native)).size).toBe(2);
    expect([resolveMcpSharedServer(folder), joins(undefined, folder)]).toEqual([false, false]);
  });
});

describe("the Windows launchers, by their text", () => {
  const listed = (text: string, list: RegExp): string[] =>
    [...text.matchAll(list)].flatMap((match) => match[1]!.split(" "));

  for (const file of ["scripts/o2b.cmd", "scripts/o2b-mcp.cmd"] as const) {
    test(`${file} names every word of the switch`, () => {
      const text = read(file);
      const words = (kind: boolean): string[] => [
        ...new Set(
          SWITCH_VALUES.filter(([value, word]) => word === kind && /^\w+$/.test(value ?? "")).map(
            ([value]) => value!.toLowerCase(),
          ),
        ),
      ];
      expect(listed(text, /for %%W in \((on [^)]*)\) do/g)).toEqual(words(true));
      expect(listed(text, /for %%W in \((off [^)]*)\) do/g)).toEqual(words(false));
    });
  }
});
