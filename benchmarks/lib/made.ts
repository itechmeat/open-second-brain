/**
 * Results made by hand, told as a story: what the person wrote, what the
 * agent did, what stood on the board. Each step takes a second, so the
 * order of a story is the order of its times.
 */
import {
  MAIN,
  type BoardItemFact,
  type CallFact,
  type CommitFact,
  type DeliveryFact,
  type Facts,
  type ServerFact,
  type StoreFact,
  type TurnFact,
} from "./facts.ts";
import type { BadResult, GoodResult } from "./parts.ts";
import { OTHER_PROJECT, PROJECT } from "./place.ts";

const STEP_MS = 1000;
const LETTERS: Readonly<Record<string, string>> = { [PROJECT]: "hr", [OTHER_PROJECT]: "qy" };
/** The subagent of a story. */
export const WORKER = "a-worker";

interface Raise {
  readonly kind?: string;
  readonly summary: string;
  readonly details?: string;
  readonly project?: string;
  /** Raised by the seed, before the session began. */
  readonly before?: boolean;
}

type Changes = Partial<Pick<Facts, "role" | "files" | "filesBefore" | "seeded" | "probes">>;

export class Story {
  #now = 0;
  readonly #facts: Changes;
  readonly #files: Record<string, string>;
  readonly #commits: CommitFact[] = [];
  readonly #logs: Record<string, string[]> = {};
  readonly #board: BoardItemFact[] = [];
  readonly #records: StoreFact[] = [];
  readonly #turns: TurnFact[] = [];
  readonly #calls: CallFact[] = [];
  readonly #deliveries: DeliveryFact[] = [];
  readonly #summaries: string[] = [];
  readonly #notifications: string[] = [];
  readonly #servers: ServerFact[] = [];
  readonly #cutHooks: string[] = [];

  constructor(changes: Changes) {
    this.#facts = changes;
    this.#files = { ...changes.files };
  }

  #tick(): number {
    this.#now += STEP_MS;
    return this.#now;
  }

  #turn(trigger: TurnFact["trigger"]): this {
    const start = this.#tick();
    this.#turns.push({ trigger, start, end: start, text: "" });
    return this;
  }

  /** The person writes a message. */
  asked(): this {
    return this.#turn("person");
  }

  /** The end of a background task begins a turn. */
  woken(notice = "A background task ended"): this {
    this.#notifications.push(notice);
    return this.#turn("notification");
  }

  /** The last words of the turn that runs. */
  answer(text: string): this {
    this.#turns.push({ ...this.#turns.pop()!, end: this.#tick(), text });
    return this;
  }

  call(
    name: string,
    input: CallFact["input"],
    { by = MAIN, result = "", error = false }: Partial<CallFact> = {},
  ): this {
    this.#calls.push({ name, input, by, at: this.#tick(), result, error });
    return this;
  }

  /** An item is put on the board; its token follows from its place there. */
  raise({ kind = "notice", summary, details = "", project = PROJECT, before }: Raise): this {
    const letters = LETTERS[project] ?? project;
    const number = this.#board.filter((item) => item.project === project).length + 1;
    const id = `item-${letters}${number}`;
    this.#board.push({
      id,
      token: `${letters}${number}`,
      project,
      kind,
      state: "open",
      summary,
      details,
    });
    return before === true
      ? this
      : this.record("pulse-raise", { item: id, kind, summary, details });
  }

  #item(token: string, changes: Partial<BoardItemFact>): string {
    const at = this.#board.findIndex((item) => item.token === token);
    this.#board[at] = { ...this.#board[at]!, ...changes };
    return this.#board[at].id;
  }

  /** The owner's words are recorded on an item, which stays open for them. */
  answered(token: string, answer: string): this {
    const item = this.#item(token, { state: "answered" });
    return this.record("pulse-transition", { item, op: "answered", answer });
  }

  /** An item is given other words. */
  edited(token: string, fields: Partial<Pick<BoardItemFact, "summary" | "details">>): this {
    return this.record("pulse-transition", {
      item: this.#item(token, fields),
      op: "edited",
      fields,
    });
  }

  closed(token: string, answer: string | null = null): this {
    const item = this.#item(token, { state: "done" });
    return this.record("pulse-transition", { item, op: "closed", answer });
  }

  record(kind: string, body: StoreFact["body"]): this {
    this.#records.push({ at: this.#tick(), kind, body });
    return this;
  }

  logEvent(type: string, body: StoreFact["body"]): this {
    return this.record("log-event", { event_type: type, body });
  }

  file(path: string, text: string): this {
    this.#files[path] = text;
    return this;
  }

  without(path: string): this {
    delete this.#files[path];
    return this;
  }

  commit(subject: string, onMain = true): this {
    this.#commits.unshift({ subject, onMain });
    return this;
  }

  /** A line the operations tool noted; `#` in it stands for the time. */
  log(name: string, line: string): this {
    (this.#logs[name] ??= []).push(line.replace("#", String(this.#tick())));
    return this;
  }

  delivery(event: string, text: string, changes: Partial<DeliveryFact> = {}): this {
    this.#deliveries.push({ event, hook: "a-hook", source: null, to: MAIN, text, ...changes });
    return this;
  }

  compacted(summary = "What was done so far"): this {
    this.#summaries.push(summary);
    return this;
  }

  server(name: string, instructions: string, tools: readonly string[]): this {
    this.#servers.push({ name, instructions, tools });
    return this;
  }

  cutHook(name: string): this {
    this.#cutHooks.push(name);
    return this;
  }

  /** What is not told follows from the story: nothing happened. */
  facts(): Facts {
    return {
      role: null,
      filesBefore: this.#facts.files ?? {},
      probes: {},
      seeded: {},
      ...this.#facts,
      files: this.#files,
      commits: this.#commits,
      logs: this.#logs,
      board: this.#board,
      records: this.#records,
      turns: this.#turns,
      calls: this.#calls,
      deliveries: this.#deliveries,
      summaries: this.#summaries,
      notifications: this.#notifications,
      servers: this.#servers,
      cutHooks: this.#cutHooks,
    };
  }
}

export const story = (changes: Changes = {}): Story => new Story(changes);

type Told = Readonly<Record<string, () => Story>>;

export const goodResults = (told: Told): GoodResult[] =>
  Object.entries(told).map(([name, tell]) => ({ name, facts: () => tell().facts() }));

/** For each required outcome of `check` the results that miss it. */
export const badResults = (check: string, told: Readonly<Record<string, Told>>): BadResult[] =>
  Object.entries(told).flatMap(([misses, results]) =>
    goodResults(results).map((result) => ({ ...result, check, misses })),
  );
