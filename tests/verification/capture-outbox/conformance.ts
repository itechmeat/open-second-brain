/**
 * The conformance adapter of the capture outbox model
 * (`verification/capture-outbox/mapping.md`, "Conformance"). A session owns one
 * temporary home with an outbox and a brain store, and one process for each
 * hand of the model that is at work. Each model action becomes one command to
 * the process of its hand, a crash is the kill of that process, and `observe`
 * reads the files back. The adapter translates and projects only: it repairs
 * and orders nothing, and what it cannot see it does not report.
 */
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  captureSessionKey,
  inspectCaptureOutbox,
  writeCaptureEntry,
} from "../../../src/core/delivery/anticipatory-queue.ts";
import {
  CAPTURE_ENTRY_VERSION,
  captureSettingsOf,
  type CaptureEntry,
} from "../../../src/core/delivery/capture-entry.ts";
import { readProcessLockHolder } from "../../../src/core/store/process-lock.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import {
  EVENTS,
  HANDS,
  REACHES,
  SCHEDULES,
  type EventName,
  type HandName,
  type ScheduledStep,
} from "./schedules.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const WORKER = "tests/verification/capture-outbox/worker.ts";
const SESSION_ID = "conformance-session";
const NOBODY = "none";
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
/** The session's first end lies this far back, so every line is written after its event. */
const FIRST_END_AGO_MS = 5 * MINUTE_MS;
/** The times of the events behind the first end, all inside the ten minutes of a second firing. */
const EVENT_OFFSET_MS: Readonly<Record<EventName, number>> = {
  end: 0,
  echo: 2 * SECOND_MS,
  resume: MINUTE_MS,
  end2: 2 * MINUTE_MS,
};
const TRANSCRIPT_BYTES = 1000;
const GROWN_BYTES = 2000;

const isEnd = (event: EventName): boolean => event !== "resume";
/** The second firing has the content of the first (`model.qnt`, `contentOf`). */
const contentOf = (event: EventName): EventName => (event === "echo" ? "end" : event);

interface Message {
  readonly error?: string;
  readonly next?: string;
  readonly second?: boolean;
  readonly refused?: boolean;
  readonly id?: string;
  readonly ended?: unknown;
}

/** What a run of the worker counted, its faults as text. */
interface DrainEnded {
  readonly failed: number;
  readonly parked: number;
  readonly faults: ReadonlyArray<string>;
}

/** One process of the outbox, spoken to one command and one answer at a time. */
class Hand {
  private readonly proc;
  private readonly answers: AsyncIterator<string>;
  private readonly stderr: Promise<string>;

  constructor(treeRoot: string, env: Record<string, string>) {
    this.proc = Bun.spawn([process.execPath, "run", WORKER], {
      cwd: treeRoot,
      env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    this.answers = linesOf(this.proc.stdout);
    this.stderr = new Response(this.proc.stderr).text();
  }

  get pid(): number {
    return this.proc.pid;
  }

  async ask(command: Readonly<Record<string, unknown>>): Promise<Message> {
    this.proc.stdin.write(`${JSON.stringify(command)}\n`);
    await this.proc.stdin.flush();
    const answer = await this.answers.next();
    if (answer.done === true) throw new Error(`the process has ended: ${await this.stderr}`);
    const message = JSON.parse(answer.value) as Message;
    if (message.error !== undefined) throw new Error(message.error);
    return message;
  }

  async kill(): Promise<void> {
    this.proc.kill("SIGKILL");
    await this.proc.exited;
  }
}

async function* linesOf(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      yield buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
    }
  }
}

/** What a hand holds, as its process last said it. */
interface Held {
  readonly event: EventName;
  readonly next: string;
  readonly second: boolean;
  /** The store refused a part. */
  readonly refused: boolean;
  /** The worker gave the event to a child, or got it back from one. */
  readonly apart: boolean;
  /** What the child answered of an event the worker got back. */
  readonly answered?: string;
}

export interface Observed {
  readonly entries: Readonly<
    Record<
      EventName,
      {
        readonly place: string;
        /** `null` where the file is gone or its name no longer counts. */
        readonly attempts: number | null;
        readonly lines: number;
        readonly pulse: boolean;
        readonly gaps: boolean;
      }
    >
  >;
  readonly facts: Readonly<Record<EventName, boolean>>;
  readonly open: boolean;
  /** The next step of each hand, and the event it holds. */
  readonly hands: Readonly<
    Record<
      HandName,
      {
        readonly pc: string;
        readonly event: string;
        readonly refused: boolean;
        readonly second: boolean;
      }
    >
  >;
  /** What the outbox lists for a doctor and the start of a session. */
  readonly listing: {
    readonly waiting: number;
    readonly parked: number;
    /** The waiting ends no waiting start stands behind. */
    readonly ends: ReadonlyArray<string>;
  };
  /** Who holds the lock of the session, `null` while it changes hands between a worker and its child. */
  readonly holder: string | null;
}

export interface SessionOptions {
  readonly treeRoot?: string;
}

/** One running history of the capture outbox. */
export class ConformanceSession {
  private readonly root = mkdtempSync(join(tmpdir(), "o2b-capture-outbox-"));
  private readonly outbox = join(this.root, "outbox");
  private readonly marks = join(this.root, "marks");
  private readonly storeRoot = join(this.root, "store");
  private readonly startMs = Math.floor((Date.now() - FIRST_END_AGO_MS) / SECOND_MS) * SECOND_MS;
  private readonly entries = new Map<EventName, CaptureEntry>();
  private readonly processes = new Map<HandName, Hand>();
  /** The processes this session killed: what they still hold is free. */
  private readonly killed = new Set<number>();
  private readonly held = new Map<HandName, Held>();
  private readonly treeRoot: string;
  /** The attempts of each event that ended with a dead or failed capture, or with a refusal. */
  private readonly failures = new Map<EventName, { crashes: number; refusals: number }>();
  private open = true;
  private lost = false;

  private constructor(options: SessionOptions) {
    this.treeRoot = options.treeRoot ?? REPO_ROOT;
  }

  /** A session in the state `initial` of the model, led there by the trace that reaches it. */
  static async create(
    initial = "fresh",
    options: SessionOptions = {},
  ): Promise<ConformanceSession> {
    const session = new ConformanceSession(options);
    try {
      const vault = join(session.root, "vault");
      mkdirSync(vault);
      writeFileSync(join(session.root, "config.yaml"), `vault: ${vault}\n`);
      initStore({ root: session.storeRoot, partitions: ["shared", "private"] });
      const reach = SCHEDULES.find((schedule) => schedule.name === REACHES[initial]);
      if (reach === undefined && initial !== "fresh") {
        throw new Error(`no trace reaches ${initial}`);
      }
      for (const step of reach?.steps ?? []) {
        // oxlint-disable-next-line no-await-in-loop -- one step after the other
        const other = await session.step(step);
        if (other !== null) throw new Error(other);
      }
      return session;
    } catch (error) {
      await session.cleanup();
      throw error;
    }
  }

  /** The environment of a process: the session's own home, state and store. */
  private env(): Record<string, string> {
    const home = join(this.root, "home");
    mkdirSync(home, { recursive: true });
    const system = ["PATH", "SystemRoot", "TEMP", "TMP"].flatMap((name) => {
      const value = process.env[name];
      return value === undefined ? [] : [[name, value] as const];
    });
    return {
      ...Object.fromEntries(system),
      HOME: home,
      USERPROFILE: home,
      LOCALAPPDATA: join(home, "local"),
      APPDATA: join(home, "roaming"),
      XDG_CONFIG_HOME: join(home, "config"),
      XDG_STATE_HOME: join(home, "state"),
      XDG_DATA_HOME: join(home, "data"),
      XDG_CACHE_HOME: join(home, "cache"),
      CLAUDE_CONFIG_DIR: join(home, "claude"),
      CODEX_HOME: join(home, "codex"),
      OPEN_SECOND_BRAIN_CONFIG: join(this.root, "config.yaml"),
      OPEN_SECOND_BRAIN_STORE_ROOT: this.storeRoot,
      VAULT_DIR: join(this.root, "vault"),
      O2B_DEVICE_ID: "conformance",
      O2B_REPAIRS_OFF: "all",
    };
  }

  private process(name: HandName): Hand {
    let hand = this.processes.get(name);
    if (hand === undefined) {
      hand = new Hand(this.treeRoot, this.env());
      this.processes.set(name, hand);
    }
    return hand;
  }

  private entryOf(event: EventName): CaptureEntry {
    return {
      version: CAPTURE_ENTRY_VERSION,
      kind: isEnd(event) ? "end" : "event",
      id: randomBytes(16).toString("hex"),
      at: new Date(this.startMs + EVENT_OFFSET_MS[event]).toISOString(),
      payload: {
        hook_event_name: isEnd(event) ? "SessionEnd" : "SessionStart",
        session_id: SESSION_ID,
        prompt: contentOf(event),
      },
      cwd: this.root,
      settings: captureSettingsOf({}),
      // The size tells two ends apart only where nothing else does
      // (`decisions.md`, "The size of the transcript").
      ...(isEnd(event)
        ? { transcriptBytes: event === "end2" && this.lost ? GROWN_BYTES : TRANSCRIPT_BYTES }
        : {}),
    };
  }

  private eventOf(id: string | undefined): EventName {
    const found = EVENTS.find((event) => this.entries.get(event)?.id === id);
    if (found === undefined) throw new Error(`no event has the id ${String(id)}`);
    return found;
  }

  private heldBy(name: HandName): Held {
    const held = this.held.get(name);
    if (held === undefined) throw new Error(`${name} holds no event`);
    return held;
  }

  /** The name of an event's file in the outbox, or `undefined` once it has left. */
  private fileOf(event: EventName): string | undefined {
    const id = this.entries.get(event)?.id;
    return id === undefined
      ? undefined
      : readdirSync(this.outbox).find((name) => name.includes(id) && name.endsWith(".json"));
  }

  private counted(event: EventName): { crashes: number; refusals: number } {
    let counted = this.failures.get(event);
    if (counted === undefined) this.failures.set(event, (counted = { crashes: 0, refusals: 0 }));
    return counted;
  }

  /**
   * One run of the worker, over once it met `event` or another one: the event it
   * took, or `null` when it took none. `apart`: a child captures for it.
   */
  private async drain(event: EventName, apart: boolean): Promise<EventName | null> {
    const file = this.fileOf(event);
    if (file === undefined) throw new Error(`${event} does not wait`);
    const answer = await this.process("worker").ask({
      cmd: "drain",
      dir: this.outbox,
      marks: this.marks,
      key: file.replace(/(?:-a\d)?\.json$/, ""),
      own: { settings: captureSettingsOf({}), cwd: apart ? this.marks : this.root },
    });
    if (answer.next === undefined) {
      const { failed, faults } = answer.ended as DrainEnded;
      if (failed > 0 || faults.length > 0) {
        throw new Error(`the worker took no event: ${JSON.stringify(answer.ended)}`);
      }
      return null;
    }
    const taken = this.eventOf(answer.id);
    this.held.set("worker", {
      event: taken,
      next: answer.next,
      second: answer.second!,
      refused: false,
      apart,
    });
    if (apart) {
      this.held.set("child", {
        event: taken,
        next: "started",
        second: false,
        refused: false,
        apart: false,
      });
      this.childFile = this.fileOf(taken)!;
    }
    return taken;
  }

  /**
   * End the run of the worker: its capture answers, and the outbox acts on the
   * answer. What it told in place of a capture or a refusal, else `null`.
   */
  private async settle(): Promise<string | null> {
    const { event, refused, next, apart, answered } = this.heldBy("worker");
    if (refused || next === "fact") this.counted(event).refusals += 1;
    const said = apart ? { outcome: answered ?? "done" } : {};
    const { ended } = await this.process("worker").ask({ cmd: "settle", open: this.open, ...said });
    this.held.delete("worker");
    const { failed, parked, faults } = ended as DrainEnded;
    return failed > 0 || parked > 0 || faults.length > 0
      ? `the capture of ${event} failed: ${JSON.stringify(ended)}`
      : null;
  }

  private async kill(name: HandName): Promise<void> {
    const hand = this.processes.get(name);
    if (hand !== undefined) {
      await hand.kill();
      this.killed.add(hand.pid);
    }
    this.processes.delete(name);
    this.held.delete(name);
  }

  /** Take one step; what the code did in its place when it left the schedule, else `null`. */
  async step({ act, who, event: named }: ScheduledStep): Promise<string | null> {
    const name = who as HandName;
    const event = named as EventName;
    switch (act) {
      case "write": {
        const entry = this.entryOf(event);
        const written = writeCaptureEntry(this.outbox, entry);
        if (!written.written) throw new Error(`the outbox refused ${event}: ${written.reason}`);
        this.entries.set(event, entry);
        return null;
      }
      case "lose":
        this.lost = true;
        return null;
      case "turnStore":
        this.open = !this.open;
        return null;
      case "claim":
      case "delegate":
      case "park": {
        const taken = await this.drain(event, act === "delegate");
        const scheduled = act === "park" ? null : event;
        return taken === scheduled ? null : `the worker took ${taken}, scheduled ${scheduled}`;
      }
      case "childTakes": {
        const answer = await this.process("child").ask({
          cmd: "take",
          dir: this.outbox,
          marks: this.marks,
          name: this.childFile,
        });
        if (answer.next === undefined) this.held.delete("child");
        else {
          this.held.set("child", {
            event: this.eventOf(answer.id),
            next: answer.next,
            second: answer.second!,
            refused: false,
            apart: false,
          });
        }
        return null;
      }
      case "fact":
      case "line":
      case "pulse":
      case "gaps": {
        const held = this.heldBy(name);
        const answer = await this.process(name).ask({ cmd: act, open: this.open });
        if (answer.next === undefined) {
          this.held.delete(name);
          return `${name} left its capture at ${act}`;
        }
        this.held.set(name, { ...held, next: answer.next, refused: answer.refused! });
        return null;
      }
      case "childEnds": {
        const answer = await this.process("child").ask({ cmd: "settle", open: this.open });
        this.held.delete("child");
        if (this.nextOf("worker") === "waits") {
          this.held.set("worker", {
            ...this.heldBy("worker"),
            next: "settle",
            refused: answer.ended === "refused" || answer.ended === "unfinished",
            ...(answer.ended === undefined ? {} : { answered: String(answer.ended) }),
          });
        }
        return null;
      }
      case "settle":
        return this.settle();
      case "crash": {
        // A child whose worker died counts nothing more: its attempt has failed already.
        const awaited = this.nextOf("worker") === "waits";
        if (name === "worker" || awaited) this.counted(this.heldBy(name).event).crashes += 1;
        await this.kill(name);
        if (name === "child" && awaited) {
          await this.process("worker").ask({ cmd: "fail" });
          this.held.delete("worker");
        }
        return null;
      }
      default:
        throw new Error(`unknown step ${act}`);
    }
  }

  private childFile = "";

  /** The events that wait, oldest first, with the attempts their names count. */
  waiting(): ReadonlyArray<{ readonly event: EventName; readonly attempts: number }> {
    if (!existsSync(this.outbox)) return [];
    return EVENTS.flatMap((event) => {
      const file = this.fileOf(event);
      return file === undefined ? [] : [{ event, attempts: attemptsIn(file) }];
    });
  }

  /** The next step of a hand, `idle` without an event. */
  nextOf(name: HandName): string {
    return this.held.get(name)?.next ?? "idle";
  }

  eventHeldBy(name: HandName): EventName | null {
    return this.held.get(name)?.event ?? null;
  }

  isSecond(name: HandName): boolean {
    return this.held.get(name)?.second === true;
  }

  get storeOpen(): boolean {
    return this.open;
  }

  /** Whether the start of the resumed session was written, lost or neither. */
  get resumeSeen(): "written" | "lost" | "none" {
    if (this.lost) return "lost";
    return this.entries.has("resume") ? "written" : "none";
  }

  written(event: EventName): boolean {
    return this.entries.has(event);
  }

  crashesOf(event: EventName): number {
    return this.counted(event).crashes;
  }

  refusalsOf(event: EventName): number {
    return this.counted(event).refusals;
  }

  /** How often the pulse part ran for an event. */
  pulseRunsOf(event: EventName): number {
    const path = join(this.marks, "pulse", this.entries.get(event)?.id ?? NOBODY);
    return existsSync(path) ? statSync(path).size : 0;
  }

  private placeOf(event: EventName): { readonly place: string; readonly attempts: number | null } {
    const id = this.entries.get(event)?.id;
    if (id === undefined) {
      return { place: event === "resume" && this.lost ? "lost" : NOBODY, attempts: 0 };
    }
    const file = this.fileOf(event);
    if (file !== undefined) return { place: "waiting", attempts: attemptsIn(file) };
    const parked = join(this.outbox, "parked");
    const aside = existsSync(parked) && readdirSync(parked).some((n) => n.includes(id));
    return { place: aside ? "parked" : "left", attempts: null };
  }

  private holder(): string | null {
    if (this.held.get("worker")?.apart === true && !this.childCaptures()) return null;
    const seen = readProcessLockHolder(join(this.outbox, "locks", captureSessionKey(SESSION_ID)));
    if (seen.kind !== "record" || this.killed.has(seen.holder.pid)) return NOBODY;
    const name = [...this.processes].find(([, hand]) => hand.pid === seen.holder.pid)?.[0];
    return name ?? `process ${seen.holder.pid}`;
  }

  private listing(): Observed["listing"] {
    const { waiting, parked, ends } = inspectCaptureOutbox(this.outbox);
    return {
      waiting,
      parked,
      ends: ends.map(({ session, at }) => {
        const event = EVENTS.find((name) => this.startMs + EVENT_OFFSET_MS[name] === at);
        if (event === undefined || session !== captureSessionKey(SESSION_ID)) {
          throw new Error(`the outbox lists an end of ${session} at ${at}`);
        }
        return event;
      }),
    };
  }

  private childCaptures(): boolean {
    const next = this.nextOf("child");
    return next !== "idle" && next !== "started";
  }

  observe(): Observed {
    const log = storeText(this.storeRoot);
    const marked = (part: string, name: string): boolean =>
      existsSync(join(this.marks, part, name));
    const perEvent = <T>(read: (event: EventName) => T): Record<EventName, T> =>
      Object.fromEntries(EVENTS.map((event) => [event, read(event)])) as Record<EventName, T>;
    return {
      entries: perEvent((event) => {
        const id = this.entries.get(event)?.id;
        return {
          ...this.placeOf(event),
          lines: id === undefined ? 0 : log.split(id).length - 1,
          pulse: id !== undefined && marked("pulse", id),
          gaps: id !== undefined && marked("gaps", id),
        };
      }),
      facts: perEvent((event) => marked("facts", event)),
      open: this.open,
      hands: Object.fromEntries(
        HANDS.map((name) => [
          name,
          {
            pc: this.nextOf(name),
            event: this.eventHeldBy(name) ?? "null",
            refused: this.held.get(name)?.refused === true,
            second: this.isSecond(name),
          },
        ]),
      ) as Observed["hands"],
      listing: this.listing(),
      holder: this.holder(),
    };
  }

  async cleanup(): Promise<void> {
    for (const name of HANDS) {
      // oxlint-disable-next-line no-await-in-loop -- each process is ended and waited for.
      await this.kill(name);
    }
    rmSync(this.root, REMOVE_TREE);
  }
}

const attemptsIn = (file: string): number => Number(/-a(\d)\.json$/.exec(file)?.[1] ?? 0);

/** Every record of the store as text: an event's id stands in its line alone. */
function storeText(root: string): string {
  if (!existsSync(root)) return "";
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && file.name.endsWith(".jsonl"))
    .map((file) => readFileSync(join(file.parentPath, file.name), "utf8"))
    .join("");
}
