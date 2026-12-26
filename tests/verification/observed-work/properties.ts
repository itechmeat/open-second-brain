/**
 * Generated properties of the observed work model
 * (`verification/observed-work/decisions.md`, "Properties"). Each invariant of
 * `model.qnt` is checked on the real rule, the real board and the real device
 * records over histories of two sessions in one checkout, drawn from one fixed
 * seed: a template of a situation with random actions before and after it. An
 * action that cannot happen in the state it meets is passed over. A worker's
 * run can be stopped at any read of the board, and one can be late: it holds
 * what it read while others run. Each counted situation must be reached by at
 * least ten histories.
 */
import * as fc from "fast-check";

import type { ObservedAnswer, ObservedContext } from "../../../src/core/board/index.ts";
import { ok } from "../../core/board/fixtures/actions.ts";
import { boardFold, privateBoard } from "../../core/board/fixtures/capture.ts";
import {
  Clock,
  deviceRecords,
  MemoryGit,
  observedContext,
  otherEvent,
  Session,
} from "../../core/board/fixtures/observed-session.ts";
import { makeStoreEnv, type StoreEnv } from "../../core/store/fixtures/store-env.ts";

export const PROPERTY_SEED = 20261225;
export const SITUATION_THRESHOLD = 10;
export const HISTORIES_PER_TEMPLATE = 24;
/** The most random actions before and after a template. */
const BEFORE_MAX = 3;
const AFTER_MAX = 8;
/** The least time between two looks at one record. */
const LOOK_EVERY_MS = 60_000;

export type Invariant = "oneOpenCard" | "doneIsCommitted" | "handsOff";
export const INVARIANTS: ReadonlyArray<Invariant> = ["oneOpenCard", "doneIsCommitted", "handsOff"];

export const WRONG_RESULTS: Readonly<Record<Invariant, string>> = {
  oneOpenCard: "second-open-card",
  doneIsCommitted: "done-without-its-commit",
  handsOff: "moved-behind-another-hand",
};

export class PropertyViolation extends Error {
  override readonly name = "PropertyViolation";
  constructor(
    readonly invariant: Invariant,
    readonly wrongResult: string,
    detail: string,
  ) {
    super(`${wrongResult}: ${detail}`);
  }
}

type SessionName = "s-1" | "s-2";
type FileName = "f1" | "f2" | "f3";
type HandColumn = "doing" | "todo" | "done" | "gone";

/** How a worker's run goes: to its end, stopped at the `n`th read of the board, or late. */
type RunKind = "whole" | "late-transcript" | "late-commits" | { readonly stoppedAt: number };

export type Action =
  | { readonly act: "ask"; readonly s: SessionName; readonly run: RunKind }
  | { readonly act: "note"; readonly s: SessionName }
  | { readonly act: "edit"; readonly s: SessionName; readonly file: FileName }
  | { readonly act: "commit"; readonly files: ReadonlyArray<FileName> }
  | { readonly act: "byHand"; readonly file: FileName }
  | { readonly act: "end"; readonly s: SessionName; readonly whole: boolean; readonly run: RunKind }
  | { readonly act: "other"; readonly run: RunKind }
  | { readonly act: "release" }
  | { readonly act: "hand"; readonly s: SessionName; readonly to: HandColumn };

/** What one session really did, as the harness wrote it. */
interface Truth {
  readonly turns: Array<{ readonly at: number; readonly typed: boolean; files: Set<string> }>;
  lastLine: number;
  /** When the host last reported the end of a turn or of the session. */
  reported: number;
}

/** What there was to read of a session when a worker read its transcript. */
interface Snapshot {
  readonly turns: ReadonlyArray<{ at: number; typed: boolean; files: ReadonlyArray<string> }>;
  readonly reported: boolean;
}

/** The work of one card, as there was to read of it. */
interface Work {
  /** When its first turn began. */
  readonly since: number;
  readonly files: ReadonlySet<string>;
  /** Whether the turn of its last change was over. */
  readonly over: boolean;
  /** How many turns changed a file. */
  readonly turns: number;
}

/** What git says of a piece of work whose turn is `over` or runs. */
interface GitState {
  readonly over: boolean;
  readonly landed: boolean;
  /** Its files that are not committed. */
  readonly open: ReadonlyArray<string>;
}

/** One card of the rule, with what its records say. */
interface RuleCard {
  readonly id: string;
  readonly identity: string;
  readonly session: string;
  readonly key: string;
  readonly column: string | null;
  /** The applied records that are no note, oldest first: whether the rule wrote each. */
  readonly hands: ReadonlyArray<boolean>;
  /** It was closed once and is open now. */
  readonly reopened: boolean;
}

const RULE = "observed";
const NOTE_KIND = "card-note";
const CLOSE_KIND = "card-close";
const isOpen = (card: Pick<RuleCard, "column">): boolean =>
  card.column !== null && card.column !== "done";
const SESSIONS: ReadonlyArray<SessionName> = ["s-1", "s-2"];

class StoppedError extends Error {
  override readonly name = "StoppedError";
}

/** One history on a machine of its own. */
class World {
  readonly reached = new Set<string>();
  readonly #env: StoreEnv;
  readonly #clock = new Clock();
  readonly #git: MemoryGit;
  readonly #sessions: Readonly<Record<SessionName, Session>>;
  readonly #truth: Readonly<Record<SessionName, Truth>>;
  readonly #firstOf = new Map<string, number>();
  readonly #closed = new Set<string>();
  /** The last reading of each session by any run. */
  readonly #read = new Map<string, Snapshot>();
  /** The readings of the run that went on last: what a card it closed is judged by. */
  #ran: ReadonlyMap<string, Snapshot> = new Map();
  #cards: ReadonlyArray<RuleCard> = [];
  #late: {
    readonly letGo: () => void;
    readonly over: Promise<unknown>;
    readonly read: ReadonlyMap<string, Snapshot>;
    runs: number;
  } | null = null;
  #count = 0;
  /** Why runs failed that nothing stopped. */
  readonly #failures: string[] = [];

  constructor() {
    this.#env = makeStoreEnv("o2b-observed-property-", { legacyTree: false });
    this.#git = new MemoryGit(this.#env);
    const make = (name: SessionName) => new Session(this.#env, this.#clock, name, this.#git.top);
    this.#sessions = { "s-1": make("s-1"), "s-2": make("s-2") };
    const none = (): Truth => ({ turns: [], lastLine: 0, reported: 0 });
    this.#truth = { "s-1": none(), "s-2": none() };
  }

  /** A run fails only when it was stopped; asked last, so a broken invariant is named first. */
  checkRuns(): void {
    if (this.#failures.length > 0) throw new Error(`a run failed: ${this.#failures.join()}`);
  }

  async cleanup(): Promise<void> {
    try {
      await this.#release();
    } finally {
      this.#env.cleanup();
    }
  }

  #nameOf(transcript: string): SessionName {
    return SESSIONS.find((name) => this.#sessions[name].transcript === transcript)!;
  }

  /** What a run of `kind` gets beside the event, and the promise that it stands still. */
  #hostFor(kind: RunKind): {
    over: Partial<ObservedContext>;
    stands: Promise<void> | null;
    /** What the run read of each session. */
    read: ReadonlyMap<string, Snapshot>;
    /** Whether the run was stopped where it read the board again behind a transcript. */
    stoppedInSecondHalf: () => boolean;
  } {
    const { host, source } = observedContext(this.#clock);
    let reached!: () => void;
    let letGo!: () => void;
    const stands = new Promise<void>((resolve) => (reached = resolve));
    const free = new Promise<void>((resolve) => (letGo = resolve));
    this.#letGo = letGo;
    let held = false;
    const hold = async (): Promise<void> => {
      if (held) return;
      held = true;
      reached();
      await free;
    };
    let reads = 0;
    let readsOfLook = 0;
    let stoppedLate = false;
    const snapshots = new Map<string, Snapshot>();
    const over: Partial<ObservedContext> = {
      source: {
        ...source,
        get foldTopics() {
          reads += 1;
          readsOfLook += 1;
          if (typeof kind === "object" && reads === kind.stoppedAt) {
            stoppedLate = readsOfLook > 1;
            throw new StoppedError();
          }
          return source.foldTopics;
        },
      },
      host: {
        ...host,
        readTranscript: async (path, place) => {
          const read = await host.readTranscript(path, place);
          readsOfLook = 0;
          const { turns, reported, lastLine } = this.#truth[this.#nameOf(path)];
          const snapshot: Snapshot = {
            turns: turns.map((turn) => ({ ...turn, files: [...turn.files] })),
            reported: reported > 0 && reported >= lastLine,
          };
          snapshots.set(this.#nameOf(path), snapshot);
          this.#read.set(this.#nameOf(path), snapshot);
          if (kind === "late-transcript") await hold();
          return read;
        },
        git: {
          readWorkCheckout: (dir) => this.#git.readWorkCheckout(dir),
          commitsSince: async (dir, since) => {
            const commits = this.#git.commitsSince(dir, since);
            if (kind === "late-commits") await hold();
            return commits;
          },
          uncommittedPaths: (dir, paths) => this.#git.uncommittedPaths(dir, paths),
        },
      },
    };
    return {
      over,
      stands: typeof kind === "string" && kind !== "whole" ? stands : null,
      read: snapshots,
      stoppedInSecondHalf: () => stoppedLate,
    };
  }
  #letGo: () => void = () => {};

  async #run(
    kind: RunKind,
    start: (over: Partial<ObservedContext>) => Promise<ObservedAnswer>,
  ): Promise<void> {
    // One worker is late at a time: another one that would be runs to its end.
    const { over, stands, read, stoppedInSecondHalf } = this.#hostFor(
      this.#late !== null && typeof kind === "string" ? "whole" : kind,
    );
    this.#ran = read;
    const letGo = this.#letGo;
    const run = start(over).then((answer) => {
      const names = answer.failed.map(({ reason }) => reason);
      const other = names.filter((name) => name !== "StoppedError");
      this.#failures.push(...other);
      if (stoppedInSecondHalf()) this.reached.add("stopped");
    });
    if (stands === null) {
      await run;
      if (this.#late !== null) this.#late.runs += 1;
      return this.#learn();
    }
    const first = await Promise.race([stands.then(() => "stands"), run.then(() => "over")]);
    if (first === "stands") this.#late = { letGo, over: run, read, runs: 0 };
    this.#learn();
  }

  async #release(): Promise<void> {
    if (this.#late === null) return;
    const { letGo, over, read, runs } = this.#late;
    this.#late = null;
    this.#ran = read;
    letGo();
    await over;
    if (runs > 0) this.reached.add("late");
    this.#learn();
  }

  /** Which working turn each card stands for, from the device records. */
  #learn(): void {
    for (const text of deviceRecords(this.#env)) {
      const { piece } = JSON.parse(text) as { piece: { key: string; first: number } | null };
      if (piece !== null) this.#firstOf.set(piece.key, piece.first);
    }
  }

  #line(s: SessionName, write: () => void): void {
    write();
    this.#truth[s].lastLine = this.#clock.now;
  }

  /** Carry out `action`; nothing when it cannot happen now. */
  async act(action: Action): Promise<void> {
    switch (action.act) {
      case "ask": {
        const session = this.#sessions[action.s];
        const text = `please do the work number ${(this.#count += 1)}`;
        this.#line(action.s, () => session.ask(text));
        const at = this.#clock.now;
        this.#truth[action.s].turns.push({ at, typed: true, files: new Set() });
        return this.#run(action.run, (over) => session.event("prompt", over));
      }
      case "note": {
        const { turns } = this.#truth[action.s];
        if (turns.length === 0) return;
        const origin = { kind: "task-notification" };
        const session = this.#sessions[action.s];
        this.#line(action.s, () => session.line("user", "the check is done", { origin }));
        turns.push({ at: this.#clock.now, typed: false, files: new Set() });
        return this.#run({ stoppedAt: 1 }, (over) => session.event("prompt", over));
      }
      case "edit": {
        const { turns, reported, lastLine } = this.#truth[action.s];
        // Between the end of a turn and the next one a session changes nothing.
        if (turns.length === 0 || reported >= lastLine) return;
        const input = { file_path: this.#git.path(action.file) };
        this.#line(action.s, () =>
          this.#sessions[action.s].call("Edit", input, "ok", () =>
            this.#git.dirty.add(action.file),
          ),
        );
        turns.at(-1)!.files.add(action.file);
        return;
      }
      case "commit": {
        const paths = action.files.filter((file) => this.#git.dirty.has(file));
        if (paths.length === 0) return;
        const at = this.#clock.tick();
        const subject = `a commit of ${paths.join(" and ")}`;
        this.#git.commits.push({ subject, authorMs: at, committerMs: at, paths });
        for (const path of paths) this.#git.dirty.delete(path);
        return;
      }
      case "byHand":
        if (!this.#git.dirty.delete(action.file)) this.#git.dirty.add(action.file);
        return;
      case "end": {
        const truth = this.#truth[action.s];
        if (truth.turns.length === 0) return;
        return this.#run(action.run, (over) => {
          // The event has the next second of the session's clock.
          truth.reported = this.#clock.now + 1000;
          return this.#sessions[action.s].event(action.whole ? "end" : "turn-over", over);
        });
      }
      case "other":
        this.#clock.tick(LOOK_EVERY_MS);
        return this.#run(action.run, (over) => otherEvent(this.#env, this.#clock, over));
      case "release":
        return this.#release();
      case "hand":
        return this.#hand(action.s, action.to);
    }
  }

  #hand(s: SessionName, to: HandColumn): void {
    const card = this.#readCards().findLast(({ session }) => session === s);
    if (card === undefined || (card.column ?? "gone") === to) return;
    const act = (request: Parameters<typeof ok>[1]): void =>
      void ok(this.#env.vault, { ...request, id: card.identity });
    if (!isOpen(card)) act({ action: "reopen" });
    if (to === "done" || to === "gone") {
      act({ action: "close", reason: to === "done" ? "done" : "cancelled" });
    } else if (boardFold().cards.get(card.id)!.column !== to) act({ action: "move", column: to });
  }

  #readCards(): RuleCard[] {
    const fold = boardFold();
    const bodies = new Map(
      privateBoard(this.#env.storeRoot).map(({ record }) => [record.id, record.body]),
    );
    const keyOf = new Map([...fold.retries].map(([key, id]) => [id, key]));
    return [...fold.cards.values()].map((card) => {
      const applied = (fold.history.get(card.id) ?? []).filter(
        (entry) => entry.outcome === "applied" && entry.kind !== NOTE_KIND,
      );
      const source = String(bodies.get(applied[0]!.record)?.["source"]);
      return {
        id: card.id,
        identity: card.identity,
        session: source.replace(/^session:/, ""),
        key: keyOf.get(card.id) ?? "",
        column: card.column,
        hands: applied.map((entry) => bodies.get(entry.record)?.["rule"] === RULE),
        reopened: isOpen(card) && applied.some((entry) => entry.kind === CLOSE_KIND),
      };
    });
  }

  /** The files of the work of `card`, as there was to read of them, and when it began. */
  #workOf(card: RuleCard, read: Snapshot): Work {
    const first = this.#firstOf.get(card.key) ?? 1;
    const turns = read.turns.slice(first - 1);
    const last = turns.findLastIndex((turn) => turn.files.length > 0);
    return {
      since: turns[0]?.at ?? 0,
      files: new Set(turns.flatMap((turn) => turn.files)),
      over: read.reported || turns.slice(last + 1).some((turn) => turn.typed),
      turns: turns.filter((turn) => turn.files.length > 0).length,
    };
  }

  /** Check `invariant` on the board as it is now, and note the situations it shows. */
  check(invariant: Invariant): void {
    const cards = this.#readCards();
    const fail = (detail: string): never => {
      throw new PropertyViolation(invariant, WRONG_RESULTS[invariant], detail);
    };
    const bySession = SESSIONS.map((s) => cards.filter(({ session }) => session === s));
    for (const own of bySession) {
      const open = own.filter((card) => isOpen(card) && !card.reopened);
      if (invariant === "oneOpenCard" && open.length > 1) {
        fail(`${open.length} open cards of ${open[0]!.session}`);
      }
    }
    if (bySession.every((own) => own.some(isOpen))) this.reached.add("bothOpen");
    for (const card of cards) {
      const hand = card.hands.indexOf(false);
      if (invariant === "handsOff" && hand >= 0 && card.hands.lastIndexOf(true) > hand) {
        fail(`the rule wrote behind another hand: ${card.hands.join()}`);
      }
      const read = this.#read.get(card.session);
      if (read !== undefined) this.#judge(card, read, cards, invariant, fail);
    }
    this.#cards = cards;
  }

  /** Judge a card the rule closed just now, by what the run that closed it had read. */
  #judgeClose(card: RuleCard, fail: (detail: string) => never): void {
    const read = this.#ran.get(card.session);
    if (read === undefined) return fail("closed by a run that read nothing of its session");
    const { over, landed, open } = this.#stateOf(this.#workOf(card, read));
    if (over && landed && open.length === 0) return;
    fail(`over ${over}, committed ${landed}, not committed: ${open.join() || "none"}`);
  }

  /** What git says of `work` now. */
  #stateOf({ since, files, over }: Work): GitState {
    const landed = this.#git.commits.some(
      (commit) => commit.authorMs >= since && commit.paths.some((path) => files.has(path)),
    );
    return { over, landed, open: [...files].filter((path) => this.#git.dirty.has(path)) };
  }

  #judge(
    card: RuleCard,
    read: Snapshot,
    cards: ReadonlyArray<RuleCard>,
    invariant: Invariant,
    fail: (detail: string) => never,
  ): void {
    const work = this.#workOf(card, read);
    const { turns } = work;
    const { over, landed, open } = this.#stateOf(work);
    const byRule = card.hands.at(-1) === true;
    if (card.column === "done" && byRule && !this.#closed.has(card.id)) {
      this.#closed.add(card.id);
      this.reached.add("closed");
      if (invariant === "doneIsCommitted") this.#judgeClose(card, fail);
    }
    const before = this.#cards.find(({ id }) => id === card.id);
    const own = cards.filter(({ session }) => session === card.session);
    if (isOpen(card)) {
      if (turns > 1) this.reached.add("joined");
      if (landed && over && open.length > 0) this.reached.add("partCommitted");
      if (landed && !over && open.length === 0) this.reached.add("turnRuns");
      if (landed && over && open.length === 0 && !byRule) this.reached.add("heldBack");
      if (card.column === "todo" && byRule) this.reached.add("parked");
      if (before?.column === "todo" && card.column === "doing" && byRule) this.reached.add("back");
      if (card.reopened) this.reached.add("reopened");
      const earlier = own.slice(0, own.indexOf(card)).findLast((other) => !isOpen(other));
      if (earlier !== undefined) {
        this.reached.add(earlier.hands.at(-1) === true ? "afterDone" : "afterHand");
      }
    } else if (!byRule && turns > 1 && own.at(-1) === card) this.reached.add("closedByHand");
  }
}

/** The situations each invariant's generator must reach. */
export const SITUATIONS: Readonly<Record<Invariant, ReadonlyArray<string>>> = {
  oneOpenCard: ["joined", "afterDone", "afterHand", "stopped", "late", "bothOpen"],
  doneIsCommitted: ["closed", "partCommitted", "turnRuns", "parked", "back", "stopped", "late"],
  handsOff: ["heldBack", "reopened", "closedByHand", "late"],
};

type Template = (s: SessionName, other: SessionName) => ReadonlyArray<Action>;

const WHOLE: RunKind = "whole";
const ask = (s: SessionName, run: RunKind = WHOLE): Action => ({ act: "ask", s, run });
const edit = (s: SessionName, file: FileName): Action => ({ act: "edit", s, file });
const commit = (...files: FileName[]): Action => ({ act: "commit", files });
const end = (s: SessionName, whole: boolean, run: RunKind = WHOLE): Action => ({
  act: "end",
  s,
  whole,
  run,
});
const other = (run: RunKind = WHOLE): Action => ({ act: "other", run });
const hand = (s: SessionName, to: HandColumn): Action => ({ act: "hand", s, to });
const release: Action = { act: "release" };
const worked = (s: SessionName, file: FileName): Action[] => [ask(s), edit(s, file)];
const done = (s: SessionName, file: FileName): Action[] => [
  ...worked(s, file),
  commit("f1", "f2", "f3"),
  end(s, false),
];

const TEMPLATES: Readonly<Record<Invariant, ReadonlyArray<Template>>> = {
  oneOpenCard: [
    (s) => [...worked(s, "f1"), end(s, false), ...worked(s, "f2"), end(s, true)],
    (s) => [...done(s, "f1"), ...worked(s, "f1"), end(s, false)],
    (s) => [...worked(s, "f1"), other(), hand(s, "gone"), ...worked(s, "f2"), other()],
    (s) => [...worked(s, "f1"), other({ stoppedAt: 2 }), other()],
    (s) => [...worked(s, "f1"), other({ stoppedAt: 3 }), end(s, false)],
    (s) => [...worked(s, "f1"), end(s, false, "late-transcript"), other(), release, other()],
    (s, o) => [...worked(s, "f1"), ...worked(o, "f2"), other()],
  ],
  doneIsCommitted: [
    (s) => done(s, "f1"),
    (s) => [...worked(s, "f1"), edit(s, "f2"), commit("f1"), end(s, true), commit("f2"), other()],
    (s) => [...worked(s, "f1"), commit("f1"), other(), edit(s, "f2"), end(s, false)],
    (s) => [...worked(s, "f1"), end(s, true), ask(s), edit(s, "f1"), other(), commit("f1")],
    (s) => [
      ...worked(s, "f1"),
      commit("f1"),
      end(s, false, "late-commits"),
      { act: "byHand", file: "f1" },
      other(),
      release,
    ],
    (s) => [
      ...worked(s, "f1"),
      other(),
      commit("f1"),
      end(s, false, "late-transcript"),
      ...worked(s, "f2"),
      other(),
      release,
      other(),
    ],
    (s) => [...worked(s, "f1"), other(), commit("f1"), end(s, false, { stoppedAt: 2 }), other()],
  ],
  handsOff: [
    (s) => [...worked(s, "f1"), other(), hand(s, "todo"), commit("f1"), end(s, true)],
    (s) => [...done(s, "f1"), hand(s, "doing"), ...done(s, "f1")],
    (s) => [
      ...worked(s, "f1"),
      other(),
      hand(s, "gone"),
      { act: "note", s },
      edit(s, "f2"),
      end(s, false),
    ],
    (s) => [
      ...worked(s, "f1"),
      other(),
      commit("f1"),
      end(s, false, "late-commits"),
      hand(s, "todo"),
      other(),
      release,
    ],
  ],
};

const sessionArb = fc.constantFrom<SessionName>("s-1", "s-2");
const fileArb = fc.constantFrom<FileName>("f1", "f2", "f3");
const runArb: fc.Arbitrary<RunKind> = fc.oneof(
  { weight: 5, arbitrary: fc.constant<RunKind>("whole") },
  { weight: 1, arbitrary: fc.constantFrom<RunKind>("late-transcript", "late-commits") },
  { weight: 2, arbitrary: fc.record({ stoppedAt: fc.integer({ min: 1, max: 6 }) }) },
);

/** One random action. */
const actionArb: fc.Arbitrary<Action> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({ act: fc.constant("ask" as const), s: sessionArb, run: runArb }),
  },
  { weight: 1, arbitrary: fc.record({ act: fc.constant("note" as const), s: sessionArb }) },
  {
    weight: 5,
    arbitrary: fc.record({ act: fc.constant("edit" as const), s: sessionArb, file: fileArb }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      act: fc.constant("commit" as const),
      files: fc.uniqueArray(fileArb, { minLength: 1, maxLength: 3 }),
    }),
  },
  { weight: 1, arbitrary: fc.record({ act: fc.constant("byHand" as const), file: fileArb }) },
  {
    weight: 3,
    arbitrary: fc.record({
      act: fc.constant("end" as const),
      s: sessionArb,
      whole: fc.boolean(),
      run: runArb,
    }),
  },
  { weight: 3, arbitrary: fc.record({ act: fc.constant("other" as const), run: runArb }) },
  { weight: 1, arbitrary: fc.constant(release) },
  {
    weight: 1,
    arbitrary: fc.record({
      act: fc.constant("hand" as const),
      s: sessionArb,
      to: fc.constantFrom<HandColumn>("doing", "todo", "done", "gone"),
    }),
  },
);

const historyArb = (template: Template): fc.Arbitrary<ReadonlyArray<Action>> =>
  fc
    .record({
      s: sessionArb,
      before: fc.array(actionArb, { maxLength: BEFORE_MAX }),
      after: fc.array(actionArb, { maxLength: AFTER_MAX }),
    })
    .map(({ s, before, after }) => [
      ...before,
      release,
      ...template(s, s === "s-1" ? "s-2" : "s-1"),
      ...after,
      release,
    ]);

/** Run one history, check the invariant after every action, and return the situations it reached. */
export async function runHistory(
  invariant: Invariant,
  history: ReadonlyArray<Action>,
): Promise<ReadonlySet<string>> {
  const world = new World();
  try {
    for (const action of history) {
      // oxlint-disable-next-line no-await-in-loop -- one action after the other
      await world.act(action);
      world.check(invariant);
    }
    world.checkRuns();
    return world.reached;
  } finally {
    await world.cleanup();
  }
}

/** Every situation below the threshold, as messages; empty when the generator reached them all. */
export function counterProblems(
  invariant: Invariant,
  counts: Readonly<Record<string, number>>,
): string[] {
  return SITUATIONS[invariant]
    .filter((name) => (counts[name] ?? 0) < SITUATION_THRESHOLD)
    .map(
      (name) =>
        `${invariant}: ${name} reached in ${counts[name] ?? 0} histories, below ${SITUATION_THRESHOLD}`,
    );
}

/** The property of one invariant: every drawn history holds, and every situation is reached. */
export async function runProperty(
  invariant: Invariant,
  perTemplate: number = HISTORIES_PER_TEMPLATE,
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const [index, template] of TEMPLATES[invariant].entries()) {
    // oxlint-disable-next-line no-await-in-loop -- one template after the other
    await fc.assert(
      fc.asyncProperty(historyArb(template), async (history) => {
        for (const name of await runHistory(invariant, history)) {
          counts[name] = (counts[name] ?? 0) + 1;
        }
      }),
      { seed: PROPERTY_SEED + index, numRuns: perTemplate, endOnFailure: true },
    );
  }
  const problems = counterProblems(invariant, counts);
  if (problems.length > 0) throw new Error(problems.join("; "));
  return counts;
}
