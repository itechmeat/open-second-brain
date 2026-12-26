/**
 * The rule that a machine runs only the commands it names itself, held by
 * lists: which source files start a process and where each takes its program
 * from, which files make a `MachineCommand`, and which settings of a brain
 * read like a command.
 *
 * The compiler holds the start of a shell: it takes a `MachineCommand` and no
 * plain text. A file these lists do not name yet fails here; whoever adds it
 * says where its program comes from. "configuration of this machine" is a
 * program a setting names, and such a setting is read from the machine's own
 * configuration or environment, never from `policy/settings-*`.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { BOARD_SETTINGS, machineCommand } from "../../src/core/paths/index.ts";
import { shellArgv } from "../../src/core/reliability/command-bridge.ts";
import { isOperatorOnlySetting, MACHINE_COMMAND_SETTINGS } from "../../src/core/store/constants.ts";

const REPO = join(import.meta.dir, "..", "..");

const [{ brainConfigKnownKeys }, { STORE_NATIVE_SETTINGS }, settingsKeys] = await Promise.all(
  ["validate.ts", "settings-names.ts", "settings-keys.ts"].map(
    (file) => import(join(REPO, "src", "core", "brain", "policy", file)),
  ),
);
const { brainKeyHome } = settingsKeys;
const BRAIN_COMMAND_SETTINGS: ReadonlyArray<{ readonly name: string }> =
  settingsKeys.BRAIN_COMMAND_SETTINGS;

/** Where the program of a process start comes from. */
const FROM = {
  machine: "configuration of this machine",
  typed: "the command line the user typed",
  host: "what a host of this machine has registered",
  own: "this install or its runtime",
  fixed: "a name written in the source",
  native: "a library of the system or of a dependency",
  caller: "its caller, which is listed here or takes a MachineCommand",
} as const;

/** Every published source file that starts a process or loads native or computed code. */
const STARTS: Readonly<Record<string, ReadonlyArray<(typeof FROM)[keyof typeof FROM]>>> = {
  "plugins/hermes/bridge.py": [FROM.own],
  "plugins/opencode/open-second-brain.ts": [FROM.own, FROM.machine],
  "src/cli/aider.ts": [FROM.typed],
  "src/cli/deps-bootstrap.ts": [FROM.own],
  "src/cli/install/pulse-watch-unit.ts": [FROM.fixed],
  "src/cli/mcp-http.ts": [FROM.own],
  "src/cli/mcp-shared.ts": [FROM.own],
  "src/cli/vault-dirty.ts": [FROM.fixed],
  "src/core/discipline/activity-git.ts": [FROM.fixed],
  "src/core/install/adapters/codex.ts": [FROM.fixed],
  "src/core/install/adapters/copilot-cli.ts": [FROM.fixed],
  "src/core/install/doctor-hermes-parity.ts": [FROM.fixed],
  "src/core/install/doctor-readiness.ts": [FROM.host, FROM.own],
  "src/core/install/host-probe.ts": [FROM.fixed],
  "src/core/install/wire-probe.ts": [FROM.host],
  "src/core/maintenance/dependency-tree.ts": [FROM.own],
  "src/core/maintenance/ensure-current.ts": [FROM.own, FROM.fixed],
  "src/core/maintenance/o2b-command.ts": [FROM.own],
  "src/core/pages/opener.ts": [FROM.fixed, FROM.machine],
  "src/core/pages/pulse/web-wake.ts": [FROM.fixed],
  "src/core/project-history/git/reader.ts": [FROM.fixed],
  "src/core/project-history/partner/codegraph.ts": [FROM.fixed],
  "src/core/reliability/command-bridge.ts": [FROM.caller],
  "src/core/runtime/custom-task-host.ts": [FROM.caller],
  "src/core/runtime/owner-acl.ts": [FROM.fixed],
  "src/core/runtime/process-identity.ts": [FROM.fixed],
  "src/core/runtime/pulse-command.ts": [FROM.caller],
  "src/core/runtime/run-program.ts": [FROM.machine],
  "src/core/runtime/secret-invocation.ts": [FROM.typed],
  "src/core/search/indexer.ts": [FROM.native],
  "src/core/search/store/vectors.ts": [FROM.native],
  "src/core/search/store/writer-lock.ts": [FROM.own],
  "src/core/serving/shared-socket.ts": [FROM.fixed],
  "src/core/serving/shared/libc.ts": [FROM.native],
  "src/core/serving/shared/win32.ts": [FROM.native],
  "src/core/snapshots/snapshot.ts": [FROM.fixed],
};

/** The files that say a text is a command of this machine. */
const MAKERS: ReadonlyArray<string> = [
  "src/core/brain/policy/settings-source.ts",
  "src/core/config.ts",
  "src/core/upkeep/maintenance/custom-tasks.ts",
];

/** The published files below `root` with one of `endings`, as paths of the repository. */
function filesUnder(root: string, endings: RegExp): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "__pycache__") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (endings.test(entry.name)) out.push(relative(REPO, path).split(sep).join("/"));
    }
  };
  walk(join(REPO, root));
  return out;
}

/** The source without its comments; a `//` behind a colon is an address. */
const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

const SOURCES = ["src", "hooks", "plugins/opencode"]
  .flatMap((root) => filesUnder(root, /\.(ts|js|mjs|cjs)$/))
  .map((path) => ({ path, code: withoutComments(readFileSync(join(REPO, path), "utf8")) }));

const TS_START = new RegExp(
  [
    String.raw`["'](node:)?child_process["']`,
    String.raw`\bBun\s*\.\s*(spawn|spawnSync|\$)`,
    String.raw`["']bun:ffi["']`,
    String.raw`\.loadExtension\(`,
    String.raw`\.dlopen\(`,
    String.raw`(from|require\(|import\()\s*["'](node:)?(worker_threads|cluster)["']`,
    String.raw`\bnew Worker\(`,
    String.raw`import\s*\{[^}]*(\$|\bspawn(Sync)?\b)[^}]*\}\s*from\s*["']bun["']`,
    String.raw`\bimport\(\s*[^\s"')]`,
    String.raw`\brequire\(\s*[^\s"')]`,
    String.raw`\beval\(`,
    String.raw`\bnew Function\(`,
  ].join("|"),
);
const PY_START =
  /\bsubprocess\.(Popen|run|call|check_call|check_output)\b|\bos\.(system|exec\w*|spawn\w*|popen)\b/;

describe("what starts a process", () => {
  test("each file that does is listed with the origin of its program", () => {
    const found = [
      ...SOURCES.filter(({ code }) => TS_START.test(code)).map(({ path }) => path),
      ...filesUnder("plugins/hermes", /\.py$/).filter((path) =>
        PY_START.test(readFileSync(join(REPO, path), "utf8").replace(/"""[\s\S]*?"""|#.*$/gm, "")),
      ),
    ];
    expect(found.toSorted()).toEqual(Object.keys(STARTS).toSorted());
  });

  test("the three files that say what a command of this machine is are the listed ones", () => {
    const makers = SOURCES.filter(
      ({ path, code }) =>
        path !== "src/core/paths/config-values.ts" && /\bmachineCommand\(/.test(code),
    );
    expect(makers.map(({ path }) => path).toSorted()).toEqual([...MAKERS]);
  });

  test("nobody else brands a text as one", () => {
    const casts = SOURCES.filter(({ code }) =>
      /\bas\s+(unknown\s+as\s+)?MachineCommand\b/.test(code),
    );
    expect(casts.map(({ path }) => path)).toEqual(["src/core/paths/config-values.ts"]);
  });

  test("a shell takes no plain text", () => {
    const typed = machineCommand("echo hello")!;
    // @ts-expect-error -- a plain text is no command of this machine
    expect(shellArgv("echo hello")).toEqual(shellArgv(typed));
    expect(machineCommand("   ")).toBeUndefined();
    expect(machineCommand(undefined)).toBeUndefined();
  });
});

/** A setting name that reads like a program or a command line. */
const READS_LIKE_A_COMMAND =
  /(^|[._])(cmd|command|commands|exec|executable|program|binary|bin|shell|script|argv|interpreter|launcher|opener|hook_path)($|[._])/;

describe("the settings of a brain", () => {
  test("each that reads like a command is one of this machine alone", () => {
    const { subKeys, topLevel } = brainConfigKnownKeys();
    const names = [...topLevel].flatMap((block) => [
      block,
      ...[...(subKeys.get(block) ?? [])].map((field) => `${block}.${field}`),
    ]);
    const commands = names.filter((name) => READS_LIKE_A_COMMAND.test(name));
    expect(commands).toEqual(["hygiene.resolver_cmd"]);
    for (const name of commands) {
      const [block, field] = name.split(".") as [string, string | undefined];
      expect([name, brainKeyHome(block, field)]).toEqual([name, "command"]);
    }
  });

  test("no setting that lives in the store alone reads like one", () => {
    const names = [...Object.keys(STORE_NATIVE_SETTINGS), ...BOARD_SETTINGS.map(({ key }) => key)];
    expect(names.length).toBeGreaterThan(5);
    expect(names.filter((name) => READS_LIKE_A_COMMAND.test(name))).toEqual([]);
  });

  test("the owner's commands know each one, with and without the prefix", () => {
    expect([...MACHINE_COMMAND_SETTINGS]).toEqual(BRAIN_COMMAND_SETTINGS.map(({ name }) => name));
    // A record of the block still counts for its other fields, whoever wrote it.
    for (const name of MACHINE_COMMAND_SETTINGS) expect(isOperatorOnlySetting(name)).toBe(false);
  });
});
