/**
 * Runs a list of model actions over one note with two real writers
 * (`writer.ts`) and tells the caller, after every action, what can be observed
 * then. Each writer is a process of its own that stands still between two
 * steps of a write, so the steps of both and the saves of the owner follow
 * each other as the list says.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { pageChecksum } from "../../../src/core/vault.ts";
import { TEXTS, WRITERS, type Step, type Text, type WriterId } from "./schedules.ts";
import type { Point, Request } from "./writer.ts";

const WRITER = join(import.meta.dir, "writer.ts");
/** How much older than its age of takeover a lock is when the other writer asks for it. */
const PAST_STALE_MS = 5_000;
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;

const BODIES: Readonly<Record<Text, string>> = {
  base: "Base.",
  own: "Own.",
  one: "One.",
  two: "Two.",
};
const bytesOf = (text: Text): string => `${BODIES[text]}\n`;
/** The text a writer sends. */
const textOf = (who: WriterId): Text => (who === 1 ? "one" : "two");
export const otherThan = (who: WriterId): WriterId => (who === 1 ? 2 : 1);

/** The text of the model that `matches`; a page or a checksum outside them is an error. */
function textWhere(matches: (bytes: string) => boolean, what: string): Text {
  const found = TEXTS.find((text) => matches(bytesOf(text)));
  if (found === undefined) throw new Error(`${what} belongs to no text of the model`);
  return found;
}

/** The point a writer stands at, in the words of the model. */
const PHASE_AT = {
  ready: "new",
  read: "read",
  asks: "called",
  holds: "holding",
  renames: "compared",
  releases: "leaving",
  done: "done",
} as const satisfies Record<Point["at"], string>;

export type Phase = (typeof PHASE_AT)[Point["at"]] | "stopped";

/** What is observed of one writer. */
export interface WriterSeen {
  readonly phase: Phase;
  /** The text whose checksum its read returned. */
  readonly known: Text | "none";
  /** Whether its call sent that checksum. */
  readonly names: boolean;
  /** Its answer: applied, same (nothing written) or the code of the refusal; null before it. */
  readonly answer: string | null;
  /** Whether its file took the name of the note. */
  readonly wrote: boolean;
  /** The page when it stood right behind its last comparison; null before. */
  readonly atLast: Text | null;
  /** Whether the other writer had renamed by then. */
  readonly afterOther: boolean;
  /** Whether a save of the owner is the last change of the page since then, up to its rename. */
  readonly saved: boolean;
  /** The phase in which the lock it had made was gone, before its rename. */
  readonly lost: Phase | "none";
}

export interface Observation {
  readonly page: Text;
  /** The writer whose lock folder is there, or 0. */
  readonly holder: WriterId | 0;
  readonly writers: Readonly<Record<WriterId, WriterSeen>>;
}

export const FRESH: WriterSeen = {
  phase: "new",
  known: "none",
  names: false,
  answer: null,
  wrote: false,
  atLast: null,
  afterOther: false,
  saved: false,
  lost: "none",
};

/** The points one writer process tells, each a line of its output. */
async function* pointsOf(out: ReadableStream<Uint8Array>): AsyncGenerator<Point> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of out) {
    text += decoder.decode(chunk, { stream: true });
    for (let end = text.indexOf("\n"); end >= 0; end = text.indexOf("\n")) {
      yield JSON.parse(text.slice(0, end)) as Point;
      text = text.slice(end + 1);
    }
  }
}

/** One writer process. */
export class WriterProcess {
  private readonly points: AsyncGenerator<Point>;

  private constructor(private readonly child: Bun.Subprocess<"pipe", "pipe", "inherit">) {
    this.points = pointsOf(child.stdout);
  }

  static async start(
    args: ReadonlyArray<string>,
    env: Readonly<Record<string, string>>,
  ): Promise<WriterProcess> {
    const child = Bun.spawn([process.execPath, WRITER, ...args], {
      env: { ...process.env, ...env },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
    const writer = new WriterProcess(child);
    await writer.next();
    return writer;
  }

  private async next(): Promise<Point> {
    const { value, done } = await this.points.next();
    if (done === true) throw new Error("a writer ended by itself");
    return value;
  }

  /** Send a request, or the word to go on (`null`), and wait for the next point. */
  async send(request: Request | null): Promise<Point> {
    this.child.stdin.write(`${request === null ? "" : JSON.stringify(request)}\n`);
    await this.child.stdin.flush();
    return this.next();
  }

  async kill(): Promise<void> {
    this.child.kill("SIGKILL");
    await this.child.exited;
  }
}

/** One machine with its folders and its two writers, for many histories, each over a note of its own. */
export class Machine {
  private readonly root = mkdtempSync(join(tmpdir(), "o2b-note-revision-"));
  private readonly config = join(this.root, "config.yaml");
  private readonly processes = new Map<WriterId, WriterProcess>();
  private notes = 0;
  readonly vault = join(this.root, "vault");

  constructor() {
    for (const dir of ["Notes", "Brain"]) mkdirSync(join(this.vault, dir), { recursive: true });
    mkdirSync(join(this.root, "home"));
    writeFileSync(this.config, `vault: ${JSON.stringify(this.vault)}\nagent_name: claude\n`);
  }

  /** The folders of the machine: its own and no others. */
  private environment(): Record<string, string> {
    const at = (...parts: string[]): string => join(this.root, ...parts);
    return {
      OPEN_SECOND_BRAIN_STORE_ROOT: at("store"),
      XDG_CONFIG_HOME: at("xdg", "config"),
      XDG_DATA_HOME: at("xdg", "data"),
      XDG_STATE_HOME: at("state"),
      XDG_CACHE_HOME: at("xdg", "cache"),
      LOCALAPPDATA: at("state"),
      APPDATA: at("xdg", "config"),
      HOME: at("home"),
      USERPROFILE: at("home"),
      CODEX_HOME: at("home", ".codex"),
      CLAUDE_CONFIG_DIR: at("home", ".claude"),
      HERMES_HOME: at("home", ".hermes"),
      OPEN_SECOND_BRAIN_CONFIG: this.config,
    };
  }

  /** Start the writers that do not run: both at first, later the stopped ones. */
  async ready(): Promise<void> {
    await Promise.all(
      WRITERS.filter((who) => !this.processes.has(who)).map(async (who) => {
        const started = await WriterProcess.start([this.vault, this.config], this.environment());
        this.processes.set(who, started);
      }),
    );
  }

  writer(who: WriterId): WriterProcess {
    return this.processes.get(who)!;
  }

  async kill(who: WriterId): Promise<void> {
    await this.writer(who).kill();
    this.processes.delete(who);
  }

  /** Take both writers away, so that the next history starts with new ones. */
  async clear(): Promise<void> {
    await Promise.all([...this.processes.keys()].map((who) => this.kill(who)));
  }

  /** The note of the next history, relative to the vault. */
  nextNote(): string {
    this.notes += 1;
    return `Notes/history-${this.notes}.md`;
  }

  async close(): Promise<void> {
    await this.clear();
    rmSync(this.root, REMOVE_TREE);
  }
}

export interface DriveOptions {
  /** Pass over an action that is not possible at its turn, instead of refusing it. */
  readonly skipDisabled?: boolean;
  /** The state before the first action. */
  readonly onStart?: (seen: Observation) => void;
  readonly onStep?: (step: Step, seen: Observation) => void;
}

/** The phase a writer must be in for each of its actions but `stop`. */
const PHASE_FOR: Readonly<Record<Exclude<Step["act"], "save" | "stop">, Phase>> = {
  read: "new",
  call: "read",
  takeLock: "called",
  compare: "holding",
  rename: "compared",
  release: "leaving",
};
/** The phases of a write that has begun and not answered. */
const UNANSWERED: ReadonlySet<Phase> = new Set(["called", "holding", "compared", "leaving"]);

class History {
  private readonly note: string;
  private readonly file: string;
  private readonly writers: Record<WriterId, WriterSeen> = { 1: FRESH, 2: FRESH };
  private readonly checksums = new Map<WriterId, string>();
  /** The lock folder of the note, once a write has asked for it. */
  private lock: string | null = null;
  /** The writer that made the lock folder last: one that is there is its own. */
  private maker: WriterId | 0 = 0;

  constructor(private readonly machine: Machine) {
    this.note = machine.nextNote();
    this.file = join(machine.vault, this.note);
    writeFileSync(this.file, bytesOf("base"));
  }

  private page(): Text {
    const bytes = readFileSync(this.file, "utf8");
    return textWhere((candidate) => candidate === bytes, `the page ${JSON.stringify(bytes)}`);
  }

  private holder(): WriterId | 0 {
    return this.lock !== null && existsSync(this.lock) ? this.maker : 0;
  }

  observe(): Observation {
    return { page: this.page(), holder: this.holder(), writers: { ...this.writers } };
  }

  private put(who: WriterId, seen: Partial<WriterSeen>): void {
    this.writers[who] = { ...this.writers[who], ...seen };
  }

  possible(step: Step): boolean {
    if (step.act === "save") return step.text !== this.page();
    const { phase } = this.writers[step.who];
    if (step.act === "stop") return phase !== "done" && phase !== "stopped";
    return phase === PHASE_FOR[step.act];
  }

  /** The writer stands at `point`: what it tells there. */
  private arrived(who: WriterId, point: Point): void {
    this.put(who, { phase: PHASE_AT[point.at] });
    if (point.at === "asks") this.lock = point.lock;
    if (point.at === "holds") this.maker = who;
    if (point.at === "read") {
      this.checksums.set(who, point.checksum);
      const known = textWhere((b) => pageChecksum(b) === point.checksum, "the checksum of a read");
      this.put(who, { known });
    }
    if (point.at === "done") {
      this.put(who, { answer: point.refused ?? (point.wrote ? "applied" : "same") });
    }
  }

  /** A writer that had made the lock and stands before its rename without it has lost it. */
  private noteLostLocks(): void {
    const holder = this.holder();
    for (const who of WRITERS) {
      const { phase, lost } = this.writers[who];
      if (lost === "none" && holder !== who && (phase === "holding" || phase === "compared")) {
        this.put(who, { lost: phase });
      }
    }
  }

  /** Make the lock that is there older than any lock lives, so that the next to ask takes it over. */
  private ageLock(): void {
    if (this.holder() === 0) return;
    const at = new Date(Date.now() - STORE_LOCK_STALE_MS - PAST_STALE_MS);
    utimesSync(this.lock!, at, at);
  }

  private async go(who: WriterId, request: Request | null): Promise<void> {
    this.arrived(who, await this.machine.writer(who).send(request));
  }

  async make(step: Step): Promise<void> {
    if (step.act === "save") {
      writeFileSync(this.file, bytesOf(step.text));
      for (const who of WRITERS) {
        if (this.writers[who].phase === "compared") this.put(who, { saved: true });
      }
      return;
    }
    const { who } = step;
    const other = otherThan(who);
    switch (step.act) {
      case "stop":
        await this.machine.kill(who);
        this.put(who, { phase: "stopped" });
        return;
      case "read":
        await this.go(who, { do: "read", path: this.note });
        return;
      case "call": {
        const named = step.names ? { named: this.checksums.get(who)! } : {};
        await this.go(who, { do: "write", path: this.note, body: BODIES[textOf(who)], ...named });
        this.put(who, { names: step.names });
        return;
      }
      case "takeLock":
        this.ageLock();
        await this.go(who, null);
        break;
      case "compare":
        await this.go(who, null);
        this.put(who, { atLast: this.page(), afterOther: this.writers[other].wrote });
        break;
      case "rename":
        await this.go(who, null);
        this.put(who, { wrote: true });
        if (this.writers[other].phase === "compared") this.put(other, { saved: false });
        break;
      case "release":
        await this.go(who, null);
        break;
    }
    this.noteLostLocks();
  }

  /** Let every write that still stands go to its end, so that its process takes the next history. */
  async finish(): Promise<void> {
    for (const who of WRITERS) {
      while (UNANSWERED.has(this.writers[who].phase)) {
        this.ageLock();
        // oxlint-disable-next-line no-await-in-loop -- one step after the other.
        await this.go(who, null);
      }
    }
  }
}

/** Run `steps` over a new note of `machine`. */
export async function drive(
  machine: Machine,
  steps: ReadonlyArray<Step>,
  options: DriveOptions = {},
): Promise<void> {
  await machine.ready();
  const history = new History(machine);
  try {
    options.onStart?.(history.observe());
    for (const step of steps) {
      if (!history.possible(step)) {
        if (options.skipDisabled === true) continue;
        throw new Error(`${JSON.stringify(step)} is not possible here`);
      }
      // oxlint-disable-next-line no-await-in-loop -- one step after the other.
      await history.make(step);
      options.onStep?.(step, history.observe());
    }
    await history.finish();
  } catch (error) {
    // The error of the run is the answer. A writer that ended or stands in the
    // middle of a write is of no use to the next history.
    await machine.clear();
    throw error;
  }
}
