/**
 * Try one registered connection: start the command a host's file holds as
 * the host would, speak `initialize` and `tools/list` with it over standard
 * input and output, compare the names it lists with the expected ones, and
 * end it with everything it started.
 *
 * The program is started with a mark of its own
 * ({@link CONNECTION_CHECK_ENV}), on which a server of this version answers
 * and does nothing else. What the program writes is untrusted: the bytes,
 * the pages and the time are bounded, and a line of it reaches the outcome
 * only without the values of the environment it was given.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { statSync } from "node:fs";
import { resolve } from "node:path";

import onExit from "signal-exit";

import { isSecretKeyName, redactRawOutput, REDACTION_PLACEHOLDER } from "../redactor.ts";
import { CONNECTION_CHECK_ENV, CONNECTION_CHECK_ON, loadAgentPrograms } from "../runtime/index.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../version.ts";
import { OWN_VARIABLES } from "./payload-host.ts";

/** The protocol revision the check speaks, the one the tool server names (`src/mcp/protocol.ts`). */
const PROTOCOL_VERSION = "2025-06-18";
const JSON_RPC = "2.0";
/** The JSON-RPC code of a method the check does not offer to the server. */
const METHOD_NOT_FOUND = -32601;

/** What a program may write to standard output before the check gives up on it. */
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const MIB = 1024 * 1024;
/** What is kept of the end of the error output. */
const MAX_ERROR_BYTES = 64 * 1024;
/** The pages of `tools/list` that are read. */
const MAX_PAGES = 50;
/** How many missing names an outcome spells. */
const MAX_NAMED = 10;
/** The length of a repeated line of the program. */
const MAX_LINE_CHARS = 300;
/** What is read of a line that is repeated: hiding the values in it takes time for each character. */
const MAX_READ_CHARS = 4096;

/** The colour codes and other terminal sequences in a line. */
const TERMINAL_SEQUENCES_RE =
  // oxlint-disable-next-line no-control-regex -- the control characters are what this looks for
  /(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[ -/]*[0-~]/g;
/** Variables whose names look like those of passwords and hold the folders of the shell. */
const SHELL_FOLDERS: ReadonlySet<string> = new Set(["PWD", "OLDPWD"]);

/** How long a server has to end by itself after its input closed. */
const CLOSE_GRACE_MS = 500;
/** How long a server has to end after the termination signal. */
const TERM_GRACE_MS = 250;
/** How long the end of a killed program is waited for, and the rest of the output of one that ended. */
const SETTLE_MS = 250;

/**
 * The longest a check may take to end its program after its time is over. A
 * caller with a limit of its own gives `timeoutMs` this much less.
 */
export const WIRE_END_BUDGET_MS = CLOSE_GRACE_MS + TERM_GRACE_MS + SETTLE_MS;

/** The command of one entry of a host's file. */
export interface WireEntry {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
  /** The folder the program is started in, the home folder when absent; a relative one is below that. */
  readonly cwd?: string;
}

export interface WireRequest {
  readonly entry: WireEntry;
  /** The names the server must list. */
  readonly expected: ReadonlyArray<string>;
  /** Whether these names are only a guess, by which a server cannot fail. */
  readonly guessed?: boolean;
  /** The environment of the caller, under the entry's own. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The home folder of the user, in which a host starts its servers. */
  readonly home: string;
  /** How long the program has to answer everything. */
  readonly timeoutMs: number;
}

export type WireOutcome =
  /** Every expected name is listed; `tools` is how many the server lists. */
  | { readonly kind: "passed"; readonly tools: number }
  | { readonly kind: "failed"; readonly reason: string }
  /** A bare name is not on the search path of the caller; that of the host may be another. */
  | { readonly kind: "not-found"; readonly reason: string }
  /** What was seen says nothing about the server: this check cannot start it, or only guesses its names. */
  | { readonly kind: "undecided"; readonly reason: string }
  /** No answer in time. */
  | { readonly kind: "silent"; readonly reason: string };

/** An outcome that ends the conversation. */
class WireStop extends Error {
  constructor(
    readonly kind: "failed" | "silent",
    reason: string,
  ) {
    super(reason);
    this.name = "WireStop";
  }
}

type Message = Readonly<Record<string, unknown>>;

function isObject(value: unknown): value is Message {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Try the connection of `request.entry`. Never rejects for what the program does. */
export async function probeWire(request: WireRequest): Promise<WireOutcome> {
  const { AGENT_PROGRAMS, endTree, programInvocation } = await loadAgentPrograms();
  const { entry, home } = request;
  const env = startEnvironment(request.env, entry.env);
  const cwd = startFolder(home, entry.cwd);
  if (entry.cwd !== undefined && !isFolder(cwd)) {
    return {
      kind: "failed",
      reason: `the folder ${entry.cwd} to start the program in is not there`,
    };
  }
  // A relative path leads where the program is started; a bare name is searched on the path.
  const isPath = /[\\/]/.test(entry.command);
  const command = isPath ? resolve(cwd, entry.command) : entry.command;
  const program = AGENT_PROGRAMS.findProgram(command, env);
  if (program === null) {
    const reason = `the program ${entry.command} was not found`;
    return { kind: isPath ? "failed" : "not-found", reason };
  }
  const invocation = programInvocation(program, entry.args, env, process.platform);
  if ("error" in invocation) {
    return { kind: "undecided", reason: `the program could not be started: ${invocation.error}` };
  }
  const tell = lineTeller(entry, request.env);
  let child: ChildProcess;
  try {
    child = spawn(invocation.command, [...invocation.args], {
      env,
      cwd,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      // A process group of its own, by which it is ended with what it started.
      detached: process.platform !== "win32",
      ...(invocation.windowsVerbatimArguments === true ? { windowsVerbatimArguments: true } : {}),
    });
  } catch (err) {
    return { kind: "failed", reason: startFailure(err, tell) };
  }
  const { pid } = child;
  // At the exit of this process or at a signal, before the check is over.
  const release = pid === undefined ? () => {} : onExit(() => endTree(pid, "SIGKILL"));
  try {
    const tools = await converse(child, request.timeoutMs, tell);
    const listed = new Set(tools);
    const missing = request.expected.filter((name) => !listed.has(name));
    if (missing.length === 0) return { kind: "passed", tools: listed.size };
    const rest = missing.length - MAX_NAMED;
    const named = missing.slice(0, MAX_NAMED).join(", ");
    return {
      kind: request.guessed === true ? "undecided" : "failed",
      reason: `the server does not list ${named}${rest > 0 ? ` and ${rest} more` : ""}`,
    };
  } catch (err) {
    if (err instanceof WireStop) return { kind: err.kind, reason: err.message };
    throw err;
  } finally {
    if (pid !== undefined) await endProgram(child, (signal) => endTree(pid, signal));
    release();
  }
}

/** Where the program of an entry is started. */
export function startFolder(home: string, cwd: string | undefined): string {
  return cwd === undefined ? home : resolve(home, cwd);
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** What one variable is known by: on Windows its name in any case, elsewhere the name itself. */
function variableKey(name: string): string {
  return process.platform === "win32" ? name.toUpperCase() : name;
}

/** The caller's environment, the entry's over it, and the mark of the check over both. */
export function startEnvironment(
  caller: WireRequest["env"],
  entry: WireEntry["env"],
): Record<string, string> {
  const env: Record<string, string> = {};
  // The spelling each variable has so far: a second one would leave it open which counts.
  const known = new Map<string, string>();
  const over = { [CONNECTION_CHECK_ENV]: CONNECTION_CHECK_ON };
  for (const layer of [caller, entry, over]) {
    for (const [name, value] of Object.entries(layer)) {
      if (value === undefined) continue;
      const before = known.get(variableKey(name));
      if (before !== undefined) delete env[before];
      known.set(variableKey(name), name);
      env[name] = value;
    }
  }
  return env;
}

function startFailure(err: unknown, tell: (line: string) => string): string {
  return `the program could not be started: ${tell(err instanceof Error ? err.message : String(err))}`;
}

/**
 * Speak the protocol with `child` and return the names it lists. Throws a
 * {@link WireStop} for anything else, the end of the time included.
 */
async function converse(
  child: ChildProcess,
  timeoutMs: number,
  tell: (line: string) => string,
): Promise<string[]> {
  const errors = new ErrorOutput();
  /** The error output as the end of a reason, or nothing. */
  const said = (): string => {
    const line = errors.telling();
    return line === "" ? "" : `: ${tell(line)}`;
  };
  let asked = "initialize";
  let nextId = 0;
  let answered: ((message: Message) => void) | null = null;
  let stop!: (reason: WireStop) => void;
  const stopped = new Promise<never>((_, reject) => {
    stop = reject;
  });
  // The conversation may be over before anything waits for the next answer.
  stopped.catch(() => {});

  const send = (message: Message): void => {
    child.stdin!.write(`${JSON.stringify({ jsonrpc: JSON_RPC, ...message })}\n`);
  };
  const ask = async (method: string, params: Message): Promise<Message> => {
    asked = method;
    nextId += 1;
    const answer = new Promise<Message>((take) => {
      answered = take;
    });
    send({ id: nextId, method, params });
    const message = await Promise.race([answer, stopped]);
    const { error, result } = message;
    if (isObject(error)) {
      const reason = typeof error["message"] === "string" ? `: ${tell(error["message"])}` : "";
      throw new WireStop("failed", `the program refused ${method}${reason}`);
    }
    if (!isObject(result)) {
      throw new WireStop("failed", `the answer to ${method} holds no result`);
    }
    return result;
  };
  const read = (line: string): void => {
    // An empty line carries no message, and nothing that would be none.
    if (line.trim() === "") return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      message = null;
    }
    // The protocol lets a server write messages to standard output and
    // nothing else. A line that is none is a failure and not skipped: a host
    // may end the connection over it, and which hosts do is not known here.
    if (!isObject(message) || message["jsonrpc"] !== JSON_RPC) {
      lines.close();
      stop(
        new WireStop("failed", `the program wrote a line that is not the protocol: ${tell(line)}`),
      );
      return;
    }
    const { id, method } = message;
    if (method === undefined) {
      if (id === nextId) answered?.(message);
      return;
    }
    // A notice of the server needs no answer; a question gets one, or the server may wait for it.
    if (id === undefined) return;
    send(
      method === "ping"
        ? { id, result: {} }
        : { id, error: { code: METHOD_NOT_FOUND, message: "not offered by a connection check" } },
    );
  };

  const lines = new OutputLines(read, () =>
    stop(new WireStop("failed", `the program wrote more than ${MAX_OUTPUT_BYTES / MIB} MiB`)),
  );
  child.stdout!.on("data", (chunk: Buffer) => lines.add(chunk));
  child.stderr!.on("data", (chunk: Buffer) => errors.add(chunk));
  // A program that does not read closes the pipe; its end says why.
  child.stdin!.on("error", () => {});
  child.once("error", (err) => stop(new WireStop("failed", startFailure(err, tell))));
  child.once("exit", (code, signal) => {
    const how = signal === null ? `exit code ${code}` : `signal ${signal}`;
    const ended = (): void =>
      stop(new WireStop("failed", `the program ended with ${how} before it answered${said()}`));
    // Its last lines may still be on the way, and a program it left may hold the pipes open.
    const late = setTimeout(ended, SETTLE_MS);
    child.once("close", () => {
      clearTimeout(late);
      ended();
    });
  });
  const timer = setTimeout(() => {
    stop(
      new WireStop(
        "silent",
        `no answer to ${asked} within ${(timeoutMs / 1000).toFixed(1)} seconds${said()}`,
      ),
    );
  }, timeoutMs);

  try {
    await ask("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: {
        name: "open-second-brain-connection-check",
        version: OPEN_SECOND_BRAIN_VERSION,
      },
    });
    send({ method: "notifications/initialized" });
    const names: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      // One page follows from the one before it.
      // oxlint-disable-next-line no-await-in-loop
      const result = await ask("tools/list", cursor === undefined ? {} : { cursor });
      const { tools, nextCursor } = result;
      if (!Array.isArray(tools)) {
        throw new WireStop("failed", "the answer to tools/list holds no list of tools");
      }
      for (const tool of tools as ReadonlyArray<unknown>) {
        if (isObject(tool) && typeof tool["name"] === "string") names.push(tool["name"]);
      }
      if (typeof nextCursor !== "string") return names;
      cursor = nextCursor;
    }
    throw new WireStop("failed", `the server lists its tools over more than ${MAX_PAGES} pages`);
  } finally {
    clearTimeout(timer);
    // What comes now is read by nobody, and the pipes stay drained until the program ends.
    lines.close();
  }
}

/** The lines of standard output, up to {@link MAX_OUTPUT_BYTES} in all. */
class OutputLines {
  #bytes = 0;
  #open: Buffer[] = [];
  #closed = false;

  constructor(
    private readonly line: (text: string) => void,
    private readonly tooMuch: () => void,
  ) {}

  add(chunk: Buffer): void {
    if (this.#closed) return;
    this.#bytes += chunk.length;
    if (this.#bytes > MAX_OUTPUT_BYTES) {
      this.close();
      this.tooMuch();
      return;
    }
    let from = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, from)) {
      if (this.#closed) return;
      const text = Buffer.concat([...this.#open, chunk.subarray(from, end)]).toString("utf8");
      this.#open = [];
      from = end + 1;
      this.line(text);
    }
    if (from < chunk.length && !this.#closed) this.#open.push(chunk.subarray(from));
  }

  close(): void {
    this.#closed = true;
    this.#open = [];
  }
}

/** The end of the error output, up to {@link MAX_ERROR_BYTES}. */
class ErrorOutput {
  #kept: Buffer = Buffer.alloc(0);
  #cut = false;

  add(chunk: Buffer): void {
    const all = Buffer.concat([this.#kept, chunk]);
    this.#cut ||= all.length > MAX_ERROR_BYTES;
    this.#kept = all.subarray(Math.max(0, all.length - MAX_ERROR_BYTES));
  }

  /** The line that says most about a failure: the last that names an error, else the last. */
  telling(): string {
    const lines = this.#kept.toString("utf8").split(/\r\n|\r|\n/);
    // The first line of a cut text may start inside a value that is to be hidden.
    if (this.#cut) lines.shift();
    const told = lines.filter((line) => line.trim() !== "");
    return told.findLast((line) => /error/i.test(line)) ?? told.at(-1) ?? "";
  }
}

/** Close the input of `child`, give it a moment, and end it and what it started. */
async function endProgram(
  child: ChildProcess,
  end: (signal: NodeJS.Signals) => void,
): Promise<void> {
  const running = (): boolean => child.exitCode === null && child.signalCode === null;
  const exited = running()
    ? new Promise<void>((over) => child.once("exit", () => over()))
    : Promise.resolve();
  const within = async (ms: number): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const passed = new Promise<void>((over) => {
      timer = setTimeout(over, ms);
    });
    await Promise.race([exited, passed]);
    clearTimeout(timer);
  };
  child.stdin!.end();
  // Windows finds the programs of a tree through its root only, so the tree
  // is ended while the root still runs instead of after it ended by itself.
  if (process.platform !== "win32") {
    await within(CLOSE_GRACE_MS);
    end("SIGTERM");
    await within(TERM_GRACE_MS);
  }
  end("SIGKILL");
  await within(SETTLE_MS);
  // A program that left the group may hold the pipes; they must not hold this process.
  child.stdout!.destroy();
  child.stderr!.destroy();
}

/** The shortest piece of a hidden value that is looked for. */
const PIECE_CHARS = 8;
/** The shortest value that is also looked for in encoded forms, and inside a word. */
const SHORT_VALUE_CHARS = 4;

/** The values `args` give to options and variables whose name declares a credential. */
function argumentCredentials(args: ReadonlyArray<string>): string[] {
  return args.flatMap((arg, at) => {
    const [option = "", ...value] = arg.split("=");
    // `NAME=value` is what `env` and `-e` take; a word alone names nothing.
    if (!option.startsWith("-") && value.length === 0) return [];
    if (!isSecretKeyName(option.replace(/^-+/, ""))) {
      // `--env=NAME=value` holds the assignment behind the option.
      return option.startsWith("-") && value.length > 1
        ? argumentCredentials([value.join("=")])
        : [];
    }
    const given = value.length > 0 ? value.join("=") : args[at + 1];
    return given === undefined ? [] : [given];
  });
}

/**
 * What repeats a line of the program: on one line, without the values of
 * the entry's environment and the credentials of its arguments and of the
 * caller's environment, through the redactor and cut to
 * {@link MAX_LINE_CHARS}. The variables an install writes stay: they hold a
 * name, a time zone and a path, which a reader needs to repair the entry. Of
 * a line longer than {@link MAX_READ_CHARS} only the start is read.
 */
function lineTeller(entry: WireEntry, caller: WireRequest["env"]): (line: string) => string {
  const values = argumentCredentials(entry.args);
  for (const [name, value] of Object.entries(entry.env)) {
    if (!OWN_VARIABLES.includes(name)) values.push(value);
  }
  for (const [name, value] of Object.entries(caller)) {
    if (value === undefined || SHELL_FOLDERS.has(name)) continue;
    if (isSecretKeyName(name)) values.push(value);
  }
  const hide = valueHider(values);
  return (line) => {
    // Colour codes and control characters could split a value.
    const plain = line
      .slice(0, MAX_READ_CHARS)
      .replace(TERMINAL_SEQUENCES_RE, "")
      .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
      .trim();
    const told = redactRawOutput(hide(plain), { redactUrlCredentials: true });
    return told.length > MAX_LINE_CHARS || line.length > MAX_READ_CHARS
      ? `${told.slice(0, MAX_LINE_CHARS)}...`
      : told;
  };
}

/** Capital letters made small, one for one, so that every position stays. */
function smallLetters(text: string): string {
  return text.replace(/\p{Lu}/gu, (letter) => {
    const small = letter.toLowerCase();
    return small.length === letter.length ? small : letter;
  });
}

/**
 * A function that takes `values` out of a text: each whole, encoded (base64
 * at any offset, hex, percent and JSON escapes), in another case, and any
 * piece of these of at least {@link PIECE_CHARS} characters.
 */
function valueHider(values: ReadonlyArray<string>): (text: string) => string {
  const pieces = new Map<number, Set<string>>();
  const short = new Set<string>();
  const add = (form: string): void => {
    const size = Math.min(form.length, PIECE_CHARS);
    const known = pieces.get(size) ?? new Set<string>();
    pieces.set(size, known);
    for (let at = 0; at + size <= form.length; at += 1) known.add(form.slice(at, at + size));
  };
  for (const raw of values) {
    // The text has its spaces folded, so the value has them folded as well.
    const value = raw.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
    if (value === "") continue;
    if (value.length < SHORT_VALUE_CHARS) short.add(smallLetters(value));
    else for (const form of formsOf(raw, value)) add(smallLetters(form));
  }
  return (text) => {
    const read = smallLetters(text);
    const hidden = new Uint8Array(text.length);
    for (const [size, known] of pieces) {
      for (let at = 0; at + size <= read.length; at += 1) {
        if (known.has(read.slice(at, at + size))) hidden.fill(1, at, at + size);
      }
    }
    // A value this short says nothing inside a word, only by itself.
    for (const value of short) {
      for (let at = read.indexOf(value); at !== -1; at = read.indexOf(value, at + 1)) {
        const around = read.slice(Math.max(0, at - 1), at) + read.charAt(at + value.length);
        if (!/^[\p{L}\p{N}]|[\p{L}\p{N}]$/u.test(around)) hidden.fill(1, at, at + value.length);
      }
    }
    let out = "";
    for (let at = 0; at < text.length; at += 1) {
      if (hidden[at] === 0) out += text[at];
      else if (at === 0 || hidden[at - 1] === 0) out += REDACTION_PLACEHOLDER;
    }
    return out;
  };
}

/** The spellings of one value: `raw` as it is set, `value` with its spaces folded. */
function formsOf(raw: string, value: string): string[] {
  const bytes = Buffer.from(raw, "utf8");
  const forms = [
    value,
    // A half of a character has no such form, and the bytes hold none.
    encodeURIComponent(bytes.toString("utf8")),
    JSON.stringify(raw).slice(1, -1),
    bytes.toString("hex"),
  ];
  // Behind other bytes the same value has one of three spellings in base64.
  // The characters it shares with its neighbours are left out.
  for (const before of [0, 1, 2]) {
    const shifted = Buffer.concat([Buffer.alloc(before), bytes]).toString("base64");
    const own = shifted.replace(/=+$/, "").slice(before === 0 ? 0 : before + 1);
    const whole = (before + bytes.length) % 3 === 0 ? own : own.slice(0, -1);
    forms.push(whole, whole.replaceAll("+", "-").replaceAll("/", "_"));
  }
  return forms.filter((form) => form.length >= SHORT_VALUE_CHARS);
}
