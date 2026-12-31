/**
 * Claude Code, started without a terminal: the build under test is its
 * only plugin, its settings are its defaults, and its messages go in and
 * its events come out as JSON lines.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

import {
  accountNames,
  LOGIN,
  loginFault,
  loginFolder,
  longestFirst,
  privateLogin,
  removeLeftCopies,
  withoutNames,
} from "../lib/claude-code/login.ts";
import { readDeliveries, recordHooks } from "../lib/claude-code/recorder.ts";
import { SessionStream, type StreamEvent } from "../lib/claude-code/stream.ts";
import { readTranscripts, startAsTold } from "../lib/claude-code/transcripts.ts";
import type { ServerFact } from "../lib/facts.ts";
import { BUILD, namespaces, OWN, TOOLS } from "../lib/isolation.ts";
import type { Host, SessionRecord, SessionRequest, SwitchedOff } from "../lib/parts.ts";
import { projectFolder, PROJECT, PROJECTS, type Mount, type Place } from "../lib/place.ts";
import { buildFault } from "../lib/plan.ts";
import { readServer, serverFact } from "../lib/server.ts";

const PROGRAM = "claude";
const PLUGIN = "open-second-brain";
const MANIFEST = ".claude-plugin/plugin.json";
const HOOKS = "hooks/hooks.json";
const POLL_MS = 100;
const CLOSE_SECONDS = 30;
/** Files the host reads into a session as instructions, wherever they lie. */
const INSTRUCTIONS = ["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md"];

interface Manifest {
  readonly mcpServers: Readonly<Record<string, { readonly args: readonly string[] }>>;
}

const program = (): string | null => Bun.which(PROGRAM, { PATH: process.env["PATH"] ?? "" });

const serverName = (name: string): string => `plugin:${PLUGIN}:${name}`;

export function sessionArguments(request: SessionRequest, session: string): string[] {
  return [
    ...[`${TOOLS}/${PROGRAM}`, "-p", "--output-format", "stream-json", "--verbose"],
    "--include-hook-events",
    ...["--plugin-dir", BUILD, "--setting-sources", "", "--permission-mode", "bypassPermissions"],
    ...["--model", request.model, "--session-id", session],
    ...request.ceiling,
    ...(request.headless ? [request.turns.join("\n")] : ["--input-format", "stream-json"]),
  ];
}

/** The smallest window the host takes; a part of it stands for less. */
const SMALLEST_WINDOW = 100_000;

/** Makes the host compact, in a subagent as in the main session, at `window` tokens. */
function compactAt(window: number | null): Record<string, string> {
  if (window === null) return {};
  if (window > SMALLEST_WINDOW) throw new Error(`a window is at most ${SMALLEST_WINDOW} tokens`);
  return {
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(SMALLEST_WINDOW),
    CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: String(Math.floor((window * 100) / SMALLEST_WINDOW)),
  };
}

export function sessionEnvironment(request: SessionRequest): Record<string, string> {
  return {
    ...request.env,
    ...compactAt(request.window),
    ...Object.fromEntries(
      request.off.flatMap((off) => (off.what === "variable" ? [[off.name, off.value]] : [])),
    ),
    CLAUDE_CONFIG_DIR: `${request.place.home}/.claude`,
    CLAUDE_SECURESTORAGE_CONFIG_DIR: LOGIN,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    ENABLE_CLAUDEAI_MCP_SERVERS: "false",
    DISABLE_AUTOUPDATER: "1",
  };
}

const manifestOf = (place: Place): Manifest =>
  JSON.parse(readFileSync(join(place.source, MANIFEST), "utf8")) as Manifest;

/** The servers a session is started with, by name, with their arguments. */
function serversOf(place: Place, off: readonly SwitchedOff[]): Array<[string, string[]]> {
  const missing = new Set(off.flatMap((one) => (one.what === "server" ? [one.server] : [])));
  return Object.entries(manifestOf(place).mcpServers)
    .filter(([name]) => !missing.has(name))
    .map(([name, { args }]) => [name, args.slice(1)]);
}

/** Shows the session a build that never had what `off` names, over the files that declare it. */
export function switchOff(place: Place, off: readonly SwitchedOff[]): Mount[] {
  const mounts: Mount[] = [];
  const cover = (path: string, content: unknown): void => {
    const from = join(place.outside, OWN, path.replaceAll("/", "-"));
    writeFileSync(from, JSON.stringify(content));
    mounts.push({ from, to: `${BUILD}/${path}`, write: false });
  };
  if (off.some(({ what }) => what === "hooks")) cover(HOOKS, { hooks: {} });
  if (off.some(({ what }) => what === "server")) {
    const manifest = manifestOf(place);
    const kept = new Set(serversOf(place, off).map(([name]) => name));
    const mcpServers = Object.fromEntries(
      Object.entries(manifest.mcpServers).filter(([name]) => kept.has(name)),
    );
    cover(MANIFEST, { ...manifest, mcpServers });
  }
  return mounts;
}

/** Instruction files the host would read before the first message. */
function instructionFiles(place: Place): string[] {
  const folders = [`${PROJECTS}/${PROJECT}`, PROJECTS, "", ".claude"];
  return folders.flatMap((folder) =>
    INSTRUCTIONS.map((file) => (folder === "" ? file : `${folder}/${file}`)).filter((path) =>
      existsSync(join(place.outside, path)),
    ),
  );
}

/** Reads the lines of `output` into `stream` until it ends. */
async function follow(output: ReadableStream<Uint8Array>, stream: SessionStream): Promise<void> {
  let rest = "";
  for await (const chunk of output.pipeThrough(new TextDecoderStream())) {
    const lines = `${rest}${chunk}`.split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      if (line.startsWith("{")) stream.take(JSON.parse(line) as StreamEvent, Date.now());
    }
  }
}

async function converse(request: SessionRequest, stream: SessionStream, mounts: readonly Mount[]) {
  const child = request.place.start(sessionArguments(request, randomUUID()), {
    cwd: projectFolder(request.place),
    env: sessionEnvironment(request),
    mounts,
  });
  let over = false;
  const complaints = new Response(child.stderr).text();
  const read = follow(child.stdout, stream).finally(() => {
    over = true;
  });
  // It is awaited below, where a fault of it is thrown.
  read.catch(() => {});
  let late = false;
  const settle = async (): Promise<void> => {
    const last = Date.now() + request.turnSeconds * 1000;
    while (!stream.settled(Date.now())) {
      if (over) return;
      if (Date.now() > last) {
        late = true;
        return;
      }
      // oxlint-disable-next-line no-await-in-loop -- it waits for the session
      await Bun.sleep(POLL_MS);
    }
  };
  let sent = 0;
  let killed = false;
  try {
    if (request.headless) {
      stream.send(Date.now());
      sent = request.turns.length;
      await child.stdin.end();
      await settle();
    } else {
      for (const turn of request.turns) {
        stream.send(Date.now());
        const message = { type: "user", message: { role: "user", content: turn } };
        sent += 1;
        try {
          child.stdin.write(`${JSON.stringify(message)}\n`);
          // oxlint-disable-next-line no-await-in-loop -- a turn begins when the one before has ended
          await child.stdin.flush();
        } catch {
          // The host has closed its input; the message stays without its result.
          break;
        }
        // oxlint-disable-next-line no-await-in-loop -- the same
        await settle();
        if (late || over || stream.failed) break;
      }
      await child.stdin.end();
    }
  } finally {
    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGKILL");
    }, CLOSE_SECONDS * 1000);
    await child.exited;
    clearTimeout(timer);
    await read;
  }
  return {
    late,
    sent,
    killed,
    code: child.exitCode,
    complaint: (await complaints).trim().slice(-300),
  };
}

/** What each server of the session tells a host in this place. */
async function readServers(request: SessionRequest): Promise<ServerFact[]> {
  const { place, env, off } = request;
  return Promise.all(
    serversOf(place, off).map(async ([name, args]) =>
      serverFact(name, await readServer(place, args, env)),
    ),
  );
}

/** The record of a session that was refused before its launch. */
const notStarted = (why: string): SessionRecord => ({
  ended: "refused",
  why,
  charge: 0,
  parts: { servers: [], plugins: [], instructions: [] },
  expected: { servers: [], plugins: [], instructions: [] },
  use: null,
  seconds: 0,
  turns: [],
  calls: [],
  summaries: [],
  notifications: [],
  cutHooks: [],
  deliveries: [],
  servers: [],
});

async function session(request: SessionRequest): Promise<SessionRecord> {
  const { place, off } = request;
  mkdirSync(join(place.outside, ".claude"), { recursive: true });
  const instructions = instructionFiles(place);
  const stream = new SessionStream();
  const fault = loginFault(
    loginFolder(),
    request.turns.length * request.turnSeconds + CLOSE_SECONDS,
  );
  if (fault !== null) return notStarted(fault);
  const login = privateLogin(loginFolder());
  const talk = async () => {
    try {
      return await converse(request, stream, [
        { from: realpathSync(program()!), to: `${TOOLS}/${PROGRAM}`, write: false },
        { from: login.folder, to: LOGIN, write: true },
        ...recordHooks(place),
        ...switchOff(place, off),
      ]);
    } finally {
      login.remove();
    }
  };
  const { late, sent, killed, code, complaint } = await talk();
  const { calls, summaries, notices, requests, models } = readTranscripts(
    join(place.outside, ".claude/projects"),
  );
  const end = (): Pick<SessionRecord, "ended" | "why"> => {
    const verdict = stream.verdict();
    if (verdict.ended !== "done") {
      return { ...verdict, why: [verdict.why, complaint].filter(Boolean).join(": ") };
    }
    if (late) return { ended: "error", why: `a turn took over ${request.turnSeconds} s` };
    if (sent < request.turns.length || !stream.answered) {
      const why = `the host ended after ${sent - (stream.answered ? 0 : 1)} of ${request.turns.length} messages`;
      return { ended: "error", why: [why, complaint].filter(Boolean).join(": ") };
    }
    if (code !== 0 && !killed) {
      return { ended: "error", why: `the host ended with code ${code}: ${complaint}` };
    }
    const others = models.filter((model) => model !== request.model);
    return others.length > 0
      ? { ended: "error", why: `answered by ${others.join(", ")}` }
      : verdict;
  };
  const { ended, why } = end();
  const last = stream.turns.at(-1)?.end ?? Date.now();
  return {
    ended,
    ...(why === undefined ? {} : { why }),
    charge: killed ? null : stream.charge,
    parts: { ...stream.init, instructions: [...instructions, ...stream.init.instructions] },
    expected: {
      servers: serversOf(place, off).map(([name]) => serverName(name)),
      plugins: [PLUGIN],
      instructions: [],
    },
    use: stream.tokens === null ? null : { requests, ...stream.tokens },
    seconds: Math.max(0, last - (stream.turns[0]?.start ?? last)) / 1000,
    turns: startAsTold(stream.turns, notices),
    calls,
    summaries,
    notifications: stream.notifications,
    cutHooks: stream.cutHooks,
    deliveries: readDeliveries(place),
    servers: ended === "done" ? await readServers(request) : [],
  };
}

let known: readonly string[] | null = null;

/**
 * Every name of the account this run has read: what was written under one
 * still holds it when the file is broken, empty or another account's.
 */
function names(): readonly string[] {
  try {
    known = longestFirst([...(known ?? []), ...accountNames(loginFolder())]);
  } catch (error) {
    if (known === null) throw error;
  }
  return known;
}

const host: Host = {
  title: "Claude Code, started without a terminal",
  isolation: namespaces(),
  ceiling: (usd) => ["--max-budget-usd", String(usd)],
  unavailable(seconds) {
    if (program() === null) return `${PROGRAM} is not installed`;
    try {
      names();
    } catch {
      return "the account file of Claude Code cannot be read, so its names could not be taken out";
    }
    return loginFault(loginFolder(), seconds + CLOSE_SECONDS);
  },
  tidy: removeLeftCopies,
  refuses: buildFault,
  redact: (text) => withoutNames(text, names()),
  session,
};
export default host;
