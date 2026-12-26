/**
 * Every program with a server entry, by the way its entries are written:
 * into its settings file, or through its own command line. The command lines
 * stand in for those of Codex and Copilot CLI: each keeps what it is told,
 * and answers from that when it is asked what it has. Who has a command line
 * puts it in place, through the runners of the adapter.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

import type { InstallTargetId } from "../../../../src/core/paths/index.ts";
import {
  FULL,
  JSON_HOSTS,
  WRITER,
  put,
  read,
  serversIn,
  usersFile,
  type Entry,
  type JsonHost,
  type Place,
} from "./host-files.ts";

/** What a program starts under each of our names, as one list of words. */
export type Started = Readonly<Record<string, ReadonlyArray<string>>>;

export interface SeatProgram {
  readonly name: string;
  readonly target: InstallTargetId;
  /** Set where the program registers the entries itself, and the record names no text of ours. */
  readonly throughCommand?: true;
  /** The file the entries stand in, null where only the program knows them. */
  readonly file: ((place: Place) => string) | null;
  /** What the user has in that file before the first install. */
  readonly users: string;
  /** Our entries as the program has them now. */
  readonly started: (place: Place) => Started;
  /** Put the entry of the writer back, as a user does by hand. */
  readonly addWriter: (place: Place) => void;
  /** Make this program the one the machine has. */
  readonly use: (place: Place) => void;
}

const NAMES = [FULL, WRITER];
const ANOTHER_WRITER = ["o2b", "mcp", "--writer-only"];
const DONE = { exitCode: 0, stdout: "", stderr: "" };

interface Answer {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Puts a program in place that answers the question of a check with `names`. */
type Answering = (runner: { available(): boolean; run(): Answer }) => void;

const answering = (setProbe: Answering, names: () => ReadonlyArray<string>): void =>
  setProbe({ available: () => true, run: () => ({ ...DONE, stdout: names().join("\n") }) });

const words = ({ command, args }: Entry): ReadonlyArray<string> =>
  Array.isArray(command) ? command : [command as string, ...(args as string[])];

function ours(servers: Readonly<Record<string, Entry>>): Started {
  const there = NAMES.filter((name) => Object.hasOwn(servers, name));
  return Object.fromEntries(there.map((name) => [name, words(servers[name]!)]));
}

function jsonProgram(host: JsonHost): SeatProgram {
  const file = ({ home }: Place) => join(home, ...host.file);
  return {
    name: host.name,
    target: host.target,
    file,
    users: usersFile(host),
    started: (place) => ours(serversIn(file(place), host.servers)),
    addWriter: (place) => {
      const [command, ...args] = ANOTHER_WRITER;
      const entry =
        host.target === "opencode" ? { type: "local", command: ANOTHER_WRITER } : { command, args };
      // Into the text itself, for a comment stands in one of the files.
      const [line] = /^.*"open-second-brain": \{$/m.exec(read(file(place)))!;
      const text = read(file(place)).replace(
        line,
        () => `"${WRITER}": ${JSON.stringify(entry)},\n${line}`,
      );
      put(file(place), text);
    },
    use: () => {},
  };
}

const USERS_TOML = '# mine\n[ui]\ntheme = "dark"\n\n[mcp_servers.other]\ncommand = "x"\n';

function tomlProgram(name: string, target: InstallTargetId, folder: string): SeatProgram {
  const file = ({ home }: Place) => join(home, folder, "config.toml");
  return {
    name,
    target,
    file,
    users: USERS_TOML,
    started: (place) => {
      const { mcp_servers = {} } = Bun.TOML.parse(read(file(place))) as {
        mcp_servers?: Record<string, Entry>;
      };
      return ours(mcp_servers);
    },
    addWriter: (place) => {
      put(file(place), `${read(file(place)).trimEnd()}\n\n${tomlTable(WRITER, ANOTHER_WRITER)}`);
    },
    use: () => {},
  };
}

const tomlTable = (name: string, [command, ...args]: ReadonlyArray<string>, env = ""): string =>
  `[mcp_servers.${name}]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\n${env}`;

/** The text of a TOML file without the table of the server. */
function withoutTable(text: string, name: string): string {
  const lines = text.split("\n");
  const from = lines.indexOf(`[mcp_servers.${name}]`);
  if (from === -1) return text;
  const next = lines.findIndex((line, at) => at > from && line.startsWith("["));
  return [...lines.slice(0, from), ...(next === -1 ? [] : lines.slice(next))].join("\n");
}

const CODEX_FILE = tomlProgram("Codex", "codex", ".codex");

type CodexCommand = (home: string, args: ReadonlyArray<string>) => Answer;

/** `codex mcp add <name> [--env K=V ...] -- <command...>` and `codex mcp remove <name>`. */
export const codexCommandLine = (
  setCodex: (runner: { available(): boolean; run: CodexCommand }) => void,
  setProbe: Answering,
): SeatProgram => ({
  ...CODEX_FILE,
  name: "Codex through its command line",
  throughCommand: true,
  use: (place) => {
    const file = CODEX_FILE.file!(place);
    const text = () => (existsSync(file) ? read(file) : "");
    const run: CodexCommand = (_home, [, verb, name = "", ...rest]) => {
      const known = Object.hasOwn(existsSync(file) ? CODEX_FILE.started(place) : {}, name);
      if (verb === "remove" && !known) return { ...DONE, exitCode: 1, stderr: "no such server" };
      const left = withoutTable(text(), name).trimEnd();
      if (verb === "remove") put(file, `${left}\n`);
      else {
        const at = rest.indexOf("--");
        const pairs = rest.slice(0, at).filter((word) => word !== "--env");
        const env = pairs.map((pair) => pair.replace(/=(.*)$/, (_all, value) => ` = "${value}"`));
        const table = tomlTable(name, rest.slice(at + 1), `env = { ${env.join(", ")} }\n`);
        put(file, `${left}\n\n${table}`);
      }
      return DONE;
    };
    setCodex({ available: () => true, run });
    answering(setProbe, () => Object.keys(CODEX_FILE.started(place)));
  },
});

interface CopilotCommand {
  available(): boolean;
  run(args: ReadonlyArray<string>): Answer;
  list(): { readonly ok: boolean; readonly names: ReadonlyArray<string> };
}

/**
 * `copilot mcp add <name> --command <c> --arg <a> ... [--env K=V ...]`: it tells
 * names and no more, and refuses to remove a name it does not have.
 */
export function copilotCommandLine(
  setCopilot: (runner: CopilotCommand) => void,
  setProbe: Answering,
): SeatProgram {
  const registry = new Map<string, ReadonlyArray<string>>();
  return {
    name: "Copilot CLI through its command line",
    target: "copilot-cli",
    throughCommand: true,
    file: null,
    users: "",
    started: () => Object.fromEntries(registry),
    addWriter: () => void registry.set(WRITER, ANOTHER_WRITER),
    use: () => {
      registry.clear();
      setCopilot({
        available: () => true,
        run: ([, verb, name = "", ...rest]) => {
          const known = registry.delete(name);
          if (verb === "remove" && !known)
            return { ...DONE, exitCode: 1, stderr: "no such server" };
          const taken = rest.filter((_, at) => ["--command", "--arg"].includes(rest[at - 1]!));
          if (verb === "add") registry.set(name, taken);
          return DONE;
        },
        list: () => ({ ok: true, names: [...registry.keys()] }),
      });
      answering(setProbe, () => [...registry.keys()]);
    },
  };
}

/** The programs whose settings file an install writes itself. */
export const FILE_PROGRAMS: ReadonlyArray<SeatProgram> = [
  ...JSON_HOSTS.map(jsonProgram),
  tomlProgram("Grok Build", "grok", ".grok"),
  CODEX_FILE,
];
