/**
 * The machine under test of the observed work conformance
 * (`verification/observed-work/mapping.md`): one session with a real
 * transcript, a real store with its board and its device records, the two
 * workers of `worker.ts` and another hand that uses the board as a person
 * does. Every action of the model is one method call; `observe` reads what
 * the model calls the cards and the piece of work from the store and the
 * device record.
 */
import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { ok } from "../../core/board/fixtures/actions.ts";
import { boardFold, privateBoard } from "../../core/board/fixtures/capture.ts";
import {
  Clock,
  deviceRecords,
  MemoryGit,
  observedContext,
  Session,
} from "../../core/board/fixtures/observed-session.ts";
import { makeStoreEnv, type StoreEnv } from "../../core/store/fixtures/store-env.ts";
import { textOf, type ScheduledStep } from "./schedules.ts";
import type { GitState, WorkerCommand, WorkerReply } from "./worker.ts";

const WORKER = join(import.meta.dir, "worker.ts");
/** The least time between two looks at one record. */
const LOOK_EVERY_MS = 60_000;
/** The names of the environment that say where the store, the vault and the home are. */
const MACHINE_ENV = [
  "HOME",
  "XDG_STATE_HOME",
  "LOCALAPPDATA",
  "OPEN_SECOND_BRAIN_CONFIG",
  "OPEN_SECOND_BRAIN_STORE_ROOT",
  "OPEN_SECOND_BRAIN_STORE_DUAL_WRITE",
  "O2B_DEVICE_ID",
] as const;
/** A note is no move: it leaves the last hand as it was. */
const NOTE_KIND = "card-note";
const RULE = "observed";

/** The process of one worker, used again by every session of a test file. */
class WorkerProcess {
  readonly #proc: ReturnType<typeof WorkerProcess.start>;
  readonly #replies: AsyncIterator<string>;
  constructor(path: string) {
    this.#proc = WorkerProcess.start(path);
    this.#replies = WorkerProcess.lines(this.#proc.stdout)[Symbol.asyncIterator]();
  }
  static start(path: string) {
    return Bun.spawn([process.execPath, "run", path], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
  }
  static async *lines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const part of stream) {
      rest += decoder.decode(part, { stream: true });
      for (let end = rest.indexOf("\n"); end >= 0; end = rest.indexOf("\n")) {
        yield rest.slice(0, end);
        rest = rest.slice(end + 1);
      }
    }
  }
  async ask(told: WorkerCommand): Promise<WorkerReply> {
    this.#proc.stdin.write(`${JSON.stringify(told)}\n`);
    await this.#proc.stdin.flush();
    const line = await this.#replies.next();
    if (line.done === true) {
      // The next one who asks for this worker gets a new process.
      for (const [n, held] of pool) if (held === this) pool.delete(n);
      throw new Error(`the worker ended with ${await this.#proc.exited}`);
    }
    return JSON.parse(line.value) as WorkerReply;
  }
  async end(): Promise<void> {
    await this.#proc.stdin.end();
    await this.#proc.exited;
  }
}

const pool = new Map<number, WorkerProcess>();
const workerOf = (n: number): WorkerProcess => {
  const held = pool.get(n) ?? new WorkerProcess(WORKER);
  pool.set(n, held);
  return held;
};
/** End the workers; every test file that ran a session calls it once at its end. */
export async function endWorkers(): Promise<void> {
  await Promise.all([...pool.values()].map((worker) => worker.end()));
  pool.clear();
}

/** One card as the model has it. */
export interface ObservedCard {
  readonly turn: number;
  readonly col: string;
  readonly last: string;
  /** The place of the last work the rule had read when it parked the card; `null` when not kept. */
  readonly parked: number | null;
}

/** What the store and the device record show. */
export interface Observed {
  readonly cards: ReadonlyArray<ObservedCard>;
  readonly piece: { readonly first: number; readonly last: number; readonly read: number };
}

interface DeviceRecord {
  readonly place: { readonly offset: number } | null;
  readonly piece: {
    readonly key: string;
    readonly first: number;
    readonly last: number;
    readonly parked: number;
  } | null;
}

export class ConformanceSession {
  readonly #env: StoreEnv;
  readonly #clock = new Clock();
  readonly #git: MemoryGit;
  readonly #gitFile: string;
  readonly #session: Session;
  /** The size of the transcript and the time of its last line behind each of its entries. */
  readonly #ends: Array<{ readonly size: number; readonly at: number }> = [{ size: 0, at: 0 }];
  /** The first working turn of each piece of work the device record held, by the key of its card. */
  readonly #turnOf = new Map<string, number>();
  readonly #held = new Set<number>();
  #count = 0;

  constructor() {
    this.#env = makeStoreEnv("o2b-observed-conformance-", { legacyTree: false });
    this.#git = new MemoryGit(this.#env);
    this.#gitFile = join(this.#env.parent, "git.json");
    this.#session = new Session(this.#env, this.#clock, "s-1", this.#git.top);
    this.#saveGit();
  }

  async cleanup(): Promise<void> {
    try {
      // Each is told, whatever another one answers: one that goes on waiting would
      // take the first command of the next session for its own.
      const stops = await Promise.allSettled(
        [...this.#held].map((n) => workerOf(n).ask({ cmd: "stop" })),
      );
      const failed = stops.find((stop) => stop.status === "rejected");
      if (failed !== undefined) throw failed.reason;
    } finally {
      this.#held.clear();
      this.#env.cleanup();
    }
  }

  #saveGit(): void {
    const state: GitState = { commits: this.#git.commits, dirty: [...this.#git.dirty] };
    writeFileSync(this.#gitFile, JSON.stringify(state));
  }

  /** An entry of the transcript was written. */
  #written(): void {
    this.#ends.push({ size: statSync(this.#session.transcript).size, at: this.#clock.now });
  }

  /**
   * The host reports an event and the worker it starts is stopped before it
   * reads the transcript: what is left is the event alone.
   */
  async #reported(kind: "prompt" | "turn-over" | "end"): Promise<void> {
    const { host } = observedContext(this.#clock);
    await this.#session.event(kind, {
      host: { ...host, readTranscript: () => Promise.reject(new Error("stopped")) },
    });
  }

  async #look(n: number, upTo: number): Promise<void> {
    this.#clock.tick(LOOK_EVERY_MS);
    const answer = await workerOf(n).ask({
      cmd: "run",
      env: Object.fromEntries(MACHINE_ENV.map((name) => [name, process.env[name] ?? ""])),
      parent: this.#env.parent,
      vault: this.#env.vault,
      now: this.#clock.now,
      bytes: this.#ends[upTo]!.size,
      git: this.#gitFile,
    });
    // A look that found no work, or whose card was seen closed, has no second half.
    if (answer.at === "held") this.#held.add(n);
    else if (answer.failed.length > 0) throw new Error(`the look failed: ${answer.failed.join()}`);
    else if (answer.looked !== 1) throw new Error("the worker did not look at the session");
  }

  async #goOn(n: number, cut: boolean): Promise<void> {
    if (!this.#held.delete(n)) return;
    const hasCard = boardFold().retries.has(this.#keyOf(n));
    // A run that is cut stops behind the card it made; one that made none stops at once.
    const cutAt = hasCard ? "stop" : "cut";
    const answer = await workerOf(n).ask({ cmd: cut ? cutAt : "go" });
    if (answer.at !== "over") throw new Error("the worker stands still a second time");
    if (answer.failed.length > 0) throw new Error(`the run failed: ${answer.failed.join()}`);
  }

  readonly #keys = new Map<number, string>();
  /** The key of the piece of work the worker `n` read. */
  #keyOf(n: number): string {
    return this.#keys.get(n) ?? "";
  }

  #otherHand(slot: number, target: string): void {
    const card = [...boardFold().cards.values()][slot - 1]!;
    const act = (request: Parameters<typeof ok>[1]): void =>
      void ok(this.#env.vault, { ...request, id: card.identity });
    const wasOpen = card.column === "doing" || card.column === "todo";
    if (target === "done" || target === "gone") {
      if (!wasOpen) act({ action: "reopen" });
      act({ action: "close", reason: target === "done" ? "done" : "cancelled" });
      return;
    }
    if (!wasOpen) act({ action: "reopen" });
    if ([...boardFold().cards.values()][slot - 1]!.column !== target) {
      act({ action: "move", column: target as "doing" | "todo" });
    }
  }

  /** Carry out one action of the model. */
  async step(step: ScheduledStep): Promise<void> {
    const files = step.s === "both" ? ["f1", "f2"] : [step.s];
    switch (step.act) {
      case "ask":
        this.#session.ask(`please do the work number ${(this.#count += 1)}`);
        this.#written();
        return this.#reported("prompt");
      case "resume":
        this.#session.line("user", "the check is done", { origin: { kind: "task-notification" } });
        this.#written();
        return this.#reported("prompt");
      case "edit":
        this.#session.call("Edit", { file_path: this.#git.path(step.s) }, "ok", () =>
          this.#git.dirty.add(step.s),
        );
        this.#written();
        return this.#saveGit();
      case "commit": {
        const at = this.#clock.tick();
        this.#git.commits.push({
          subject: `a commit of ${step.s}`,
          authorMs: at,
          committerMs: at,
          paths: files,
        });
        for (const file of files) this.#git.dirty.delete(file);
        return this.#saveGit();
      }
      case "byHand":
        if (!this.#git.dirty.delete(step.s)) this.#git.dirty.add(step.s);
        return this.#saveGit();
      case "end":
        return this.#reported(step.b ? "end" : "turn-over");
      case "look": {
        await this.#look(step.a, step.n);
        const piece = this.#record()?.piece ?? null;
        if (piece !== null) this.#turnOf.set(piece.key, piece.first);
        this.#keys.set(step.a, piece?.key ?? "");
        return;
      }
      case "settle":
        return this.#goOn(step.a, step.b);
      case "crash":
        if (this.#held.delete(step.a)) await workerOf(step.a).ask({ cmd: "stop" });
        return;
      case "otherHand":
        return this.#otherHand(step.a, step.s);
      default:
        throw new Error(`no action of the model: ${textOf(step)}`);
    }
  }

  #record(): DeviceRecord | null {
    const [text] = deviceRecords(this.#env);
    return text === undefined ? null : (JSON.parse(text) as DeviceRecord);
  }

  /** Whose move of the card was the last: the rule's, or another hand's. */
  #lastHand(card: string, rules: ReadonlyMap<string, unknown>): string {
    const last = (boardFold().history.get(card) ?? [])
      .filter((entry) => entry.outcome === "applied" && entry.kind !== NOTE_KIND)
      .at(-1);
    return last !== undefined && rules.get(last.record) === RULE ? "rule" : "hand";
  }

  observe(): Observed {
    const record = this.#record();
    const fold = boardFold();
    const rules = new Map(
      privateBoard(this.#env.storeRoot).map(({ record: r }) => [r.id, r.body["rule"]]),
    );
    const placeOf = (at: number): number =>
      at === 0 ? 0 : this.#ends.findIndex((e) => e.at === at);
    const keyOf = new Map([...fold.retries].map(([key, id]) => [id, key]));
    return {
      cards: [...fold.cards.values()].map((card) => {
        const key = keyOf.get(card.id)!;
        return {
          turn: this.#turnOf.get(key) ?? -1,
          col: card.column ?? "gone",
          last: this.#lastHand(card.id, rules),
          parked: record?.piece?.key === key ? placeOf(record.piece.parked) : null,
        };
      }),
      piece: {
        first: record?.piece?.first ?? 0,
        last: record?.piece?.last ?? 0,
        read: this.#ends.findIndex((e) => e.size === (record?.place?.offset ?? 0)),
      },
    };
  }
}
