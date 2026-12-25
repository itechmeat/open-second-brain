/**
 * Every value flag of every command, as the commands themselves declare
 * them, and a scratch brain to run them against.
 *
 * The command manifest names the commands but not every flag, so the flags
 * are read where they are declared: each command is run once with an unknown
 * flag, and the schema it hands to the flag parser is noted. A command that
 * asks for an operation word first is listed in {@link OPERATIONS}, one that
 * reads its arguments itself in {@link OWN_READERS}, one that takes no flag
 * in {@link NO_FLAGS}; a command in none of them that shows no schema is
 * named in `unread`, which the census expects to be empty.
 */

import { mock } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { FlagsSchema } from "../../src/cli/argparse.ts";
import type { CliCommandManifest } from "../../src/cli/registrations/compose.ts";
import type { RunResult } from "./run-cli.ts";

/** The operation words of commands that read one before their flags. */
const OPERATIONS: Readonly<Record<string, ReadonlyArray<string>>> = {
  // With a target the command is another one, with a schema of its own.
  uninstall: ["", "--target hermes"],
  "brain state": ["set", "get", "list", "clear"],
  "brain health-baseline": ["set", "get", "clear"],
  "brain hygiene": ["scan", "apply"],
  "brain intention": ["set", "show", "list", "move"],
  "brain project": ["link", "list", "remove", "status"],
  "brain source": ["add", "list", "remove"],
  "brain links": ["normalize"],
  "brain continuity": ["export", "rank", "promote"],
  "brain bench": ["memory"],
  "brain git": ["ingest", "status", "find", "mine"],
  "brain trigger": ["scan", "list", "ack", "history"],
  "brain entity": [
    "set",
    "get",
    "list",
    "relate",
    "archive",
    "prune",
    "merge",
    "distinct",
    "lexicon rebuild",
  ],
  "brain secret": ["set", "run"],
  "brain session-summary": ["write", "get", "list"],
  "brain knowledge-pack": ["export", "preview", "install", "list", "uninstall"],
  "brain context-receipts": ["list", "show", "verify"],
  "brain context-presets": ["show", "suggest", "diff"],
  "brain recall-telemetry": ["list", "summary", "gate-list", "gate-summary", "cost", "dead-weight"],
  "brain skill-proposals": [
    "learn",
    "list",
    "accept",
    "reject",
    "recover",
    "usage",
    "page-candidates",
    "page-draft",
  ],
  "brain procedural-memory": ["reconcile", "list", "mark-used"],
  "brain procedural-graph": ["rebuild", "show", "hints"],
  "brain recurrence": ["list", "show", "learn", "forget", "purge-source"],
  "brain attention-flows": ["list", "evaluate", "render"],
  "brain obligation": ["add", "done", "list", "show", "remove"],
  "brain signal": ["retire"],
  "brain telegram-capture": ["run", "catchup"],
  "search provider": ["add", "list", "show", "remove", "presets"],
  "search rerank-provider": ["add", "list", "show", "remove"],
  "search focus": ["set", "status", "clear"],
  "search schema": ["export", "check"],
};

/** Commands that read their arguments without the flag parser, and their value flags. */
const OWN_READERS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "brain import-claude-memory": ["vault", "memory", "from", "backend", "approval-digest"],
  "discipline report": ["vault", "config"],
};

/** Commands that take no flag, or run under the service manager only. */
const NO_FLAGS: ReadonlySet<string> = new Set([
  "mcp http serve",
  "brain pulse trigger run",
  "brain pulse watch",
  "brain pulse open",
]);

const UNKNOWN_FLAG = "--no-such-flag";

export interface ValueFlag {
  readonly name: string;
  readonly repeatable: boolean;
  /** The command declares a meaning for a blank value. */
  readonly blank: boolean;
}

export interface CommandFlags {
  /** The words of the command, an operation word included. */
  readonly words: ReadonlyArray<string>;
  readonly flags: ReadonlyArray<ValueFlag>;
}

export interface BlankFlagTable {
  readonly commands: ReadonlyArray<CommandFlags>;
  /** Commands that showed no schema and are on none of the lists above. */
  readonly unread: ReadonlyArray<string>;
  readonly run: (args: ReadonlyArray<string>) => Promise<RunResult>;
  /** A digest of every file and folder of the scratch machine. */
  readonly bytes: () => string;
  readonly close: () => void;
}

/** Every command that runs by itself, by its words. */
function runnableCommands(
  commands: ReadonlyArray<CliCommandManifest>,
  before: ReadonlyArray<string> = [],
): string[] {
  return commands.flatMap((command) => {
    const words = [...before, command.name];
    const children = command.commands ?? [];
    const own = children.length === 0 || command.runnable === true ? [words.join(" ")] : [];
    return [...own, ...runnableCommands(children, words)];
  });
}

function valueFlags(schema: FlagsSchema): ValueFlag[] {
  return Object.entries(schema)
    .filter(([, spec]) => spec.type !== "boolean")
    .map(([name, spec]) => ({
      name,
      repeatable: spec.type === "string-array",
      blank: spec.blank === true,
    }));
}

/** The names and contents below `folder`, in one digest. */
function digestOf(folder: string): string {
  const hash = createHash("sha256");
  const visit = (path: string, name: string): void => {
    const entries = readdirSync(path, { withFileTypes: true });
    for (const entry of entries.toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
      const inner = `${name}/${entry.name}`;
      hash.update(`${inner}\0`);
      if (entry.isDirectory()) visit(join(path, entry.name), inner);
      else if (entry.isFile()) hash.update(readFileSync(join(path, entry.name)));
    }
  };
  visit(folder, "");
  return hash.digest("hex");
}

/** Make the scratch brain and read the flags of every command. */
export async function openBlankFlagTable(): Promise<BlankFlagTable> {
  const parser = { ...(await import("../../src/cli/argparse.ts")) };
  const read: { schema?: FlagsSchema } = {};
  mock.module("../../src/cli/argparse.ts", () => ({
    ...parser,
    parseFlags: (argv: ReadonlyArray<string>, schema: FlagsSchema) => {
      read.schema ??= schema;
      return parser.parseFlags(argv, schema);
    },
  }));
  const { runCli } = await import("./run-cli.ts");
  const { CLI_COMMAND_MANIFEST } = await import("../../src/cli/command-manifest.ts");

  const root = mkdtempSync(join(tmpdir(), "o2b-blank-"));
  const home = join(root, "home");
  const vault = join(root, "vault");
  const store = join(root, "store");
  const env: Record<string, string> = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(root, "xdg-config"),
    XDG_CACHE_HOME: join(root, "xdg-cache"),
    XDG_DATA_HOME: join(root, "xdg-data"),
    XDG_STATE_HOME: join(root, "xdg-state"),
    LOCALAPPDATA: join(root, "local"),
    APPDATA: join(root, "roaming"),
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    CODEX_HOME: join(home, ".codex"),
    HERMES_HOME: join(home, ".hermes"),
    OPEN_SECOND_BRAIN_CONFIG: join(root, "config.yaml"),
    OPEN_SECOND_BRAIN_STORE_ROOT: store,
  };
  const close = (): void => {
    mock.module("../../src/cli/argparse.ts", () => parser);
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  const run = (args: ReadonlyArray<string>): Promise<RunResult> =>
    runCli([...args], { env, cwd: root });
  try {
    for (const folder of [home, vault]) mkdirSync(folder);
    const init = await run(
      ["init", "--vault", vault].concat(["--agent-name", "census", "--timezone", "UTC"]),
    );
    if (init.returncode !== 0 || !existsSync(store)) {
      throw new Error(`init of the scratch brain: ${init.returncode}: ${init.stderr}`);
    }
    const commands: CommandFlags[] = [];
    const unread: string[] = [];
    for (const path of runnableCommands(CLI_COMMAND_MANIFEST.commands)) {
      const own = OWN_READERS[path];
      if (own !== undefined) {
        const flags = own.map((name) => ({ name, repeatable: false, blank: false }));
        commands.push({ words: path.split(" "), flags });
        continue;
      }
      if (NO_FLAGS.has(path)) continue;
      for (const operation of OPERATIONS[path] ?? [""]) {
        const words = `${path} ${operation}`.split(" ").filter((word) => word !== "");
        delete read.schema;
        await run([...words, UNKNOWN_FLAG]);
        if (read.schema === undefined) unread.push(words.join(" "));
        else commands.push({ words, flags: valueFlags(read.schema) });
      }
    }
    return { commands, unread, run, bytes: () => digestOf(root), close };
  } catch (error) {
    close();
    throw error;
  }
}
