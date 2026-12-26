/**
 * Generated properties of the capture outbox model
 * (`verification/capture-outbox/decisions.md`, "Properties"). Each invariant of
 * `model.qnt` is checked on the real outbox and the real look into the
 * lifecycle log, through the adapter that replays the traces, after every step
 * of a drawn history: the steps that reach an initial state, up to two random
 * steps, the template of a situation, and random steps behind it. The real
 * worker chooses the event it takes, the oldest one. Each counted situation must
 * be reached by at least ten histories.
 */
import * as fc from "fast-check";

import { ConformanceSession, type Observed, type SessionOptions } from "./conformance.ts";
import {
  EVENTS,
  HANDS,
  NONE,
  REACHES,
  SCHEDULES,
  type EventName,
  type HandName,
  type ScheduledStep,
} from "./schedules.ts";

export const PROPERTY_SEED = 20261225;
export const SITUATION_THRESHOLD = 10;
export const HISTORIES_PER_TEMPLATE = 20;
/** The most random steps before and after a template. */
const BEFORE_MAX = 2;
const AFTER_MAX = 6;
/** The numbers a template draws its variations from. */
const DRAWS = 8;
/** Attempts an event gets. */
const MAX_ATTEMPTS = 3;
/** More steps than any capture or any queue of the four events needs. */
const STEPS_MAX = 60;

export type Invariant =
  | "noEventLost"
  | "oneLinePerEvent"
  | "refusalParksNothing"
  | "endPartsRun"
  | "runningSessionKept";
export const INVARIANTS: ReadonlyArray<Invariant> = [
  "noEventLost",
  "oneLinePerEvent",
  "refusalParksNothing",
  "endPartsRun",
  "runningSessionKept",
];

export const WRONG_RESULTS: Readonly<Record<Invariant, string>> = {
  noEventLost: "event-left-without-its-record",
  oneLinePerEvent: "second-line-of-one-event",
  refusalParksNothing: "refused-event-parked",
  endPartsRun: "end-left-without-its-parts",
  runningSessionKept: "pulse-ended-of-a-running-session",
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

/** What an invariant is judged by: the files as they are, and what was done to each event. */
export interface Facts {
  readonly entries: Observed["entries"];
  readonly facts: Observed["facts"];
  readonly crashes: Readonly<Record<EventName, number>>;
  /** The start of the resumed session reached the outbox. */
  readonly resumed: boolean;
  /** A pulse part ran for an end of the first run after that start had reached the outbox. */
  readonly endedRunning: boolean;
}

const isEnd = (event: EventName): boolean => event !== "resume";
/** The two firings of one end. */
const FIRINGS: ReadonlyArray<EventName> = ["end", "echo"];
const isFiring = (event: EventName): boolean => FIRINGS.includes(event);

/** The events for which the facts break the invariant; the sentences are those of `invariants.md`. */
export function breaking(invariant: Invariant, seen: Facts): EventName[] {
  const linesOf = (events: ReadonlyArray<EventName>): number =>
    events.reduce((sum, event) => sum + seen.entries[event].lines, 0);
  return EVENTS.filter((event) => {
    const { place, pulse, gaps } = seen.entries[event];
    const kin = isFiring(event) ? FIRINGS : [event];
    switch (invariant) {
      case "noEventLost":
        return place === "left" && !(seen.facts[kin[0]!] && linesOf(kin) > 0);
      case "oneLinePerEvent":
        return linesOf(kin) > 1;
      case "refusalParksNothing":
        return place === "parked" && seen.crashes[event] < MAX_ATTEMPTS;
      case "endPartsRun":
        return (
          isEnd(event) &&
          place === "left" &&
          !(gaps && (pulse || (isFiring(event) && seen.resumed)))
        );
      case "runningSessionKept":
        return event === "resume" && seen.endedRunning;
    }
  });
}

/** The situations each invariant needs, as `World` names them. */
export const SITUATIONS: Readonly<Record<Invariant, ReadonlyArray<string>>> = {
  noEventLost: [
    "leftAfterRefusal",
    "leftAfterCrash",
    "endBehindParkedStart",
    "endBehindLostStart",
    "secondFiringLeft",
  ],
  oneLinePerEvent: [
    "lineFound",
    "secondFiring",
    "firstBehindSecond",
    "metWhileChildCaptures",
    "capturedAfterRefusedPart",
  ],
  refusalParksNothing: ["refusedThreeTimes", "parkedAfterCrashes", "refusedBetweenCrashes"],
  endPartsRun: [
    "endLeftAfterCrashBehindLine",
    "endLeftAfterRefusedPart",
    "endedWhileSecondFiringWaits",
    "pulseLeftOut",
  ],
  runningSessionKept: [
    "startWaits",
    "startParked",
    "startInLog",
    "startBehindLook",
    "endedWhileSecondFiringWaits",
  ],
};

const RUNNING: ReadonlyArray<string> = ["fact", "line", "pulse", "gaps"];
const step = (act: string, who: string = NONE, event: string = NONE): ScheduledStep => ({
  act,
  who,
  event,
});

/** One history: the code, the steps it took, and the situations they reached. */
class World {
  readonly reached = new Set<string>();
  private readonly done: string[] = [];
  private endedRunning = false;
  /** The hands that took their event after the start of the resumed session was written. */
  private readonly sawResume = new Set<HandName>();
  /** The events whose end parts met a closed store, and those whose line a crash left alone. */
  private readonly partRefused = new Set<EventName>();
  private readonly crashedBehindLine = new Set<EventName>();
  private draw = 0;

  constructor(
    private readonly invariant: Invariant,
    private readonly session: ConformanceSession,
    private readonly drawn: ReadonlyArray<number>,
  ) {}

  /** A variation of the template, one of `count`. */
  pick(count: number): number {
    return this.drawn[this.draw++ % this.drawn.length]! % count;
  }

  next(hand: HandName): string {
    return this.session.nextOf(hand);
  }

  get open(): boolean {
    return this.session.storeOpen;
  }

  waits(event: EventName): boolean {
    return this.session.waiting().some((entry) => entry.event === event);
  }

  written(event: EventName): boolean {
    return this.session.written(event);
  }

  mayWrite(event: EventName): boolean {
    const start = this.session.resumeSeen;
    if (event === "resume" && start === "lost") return false;
    return !this.session.written(event) && (event !== "end2" || start !== "none");
  }

  /** Every step the environment and the hands may take now. */
  allowed(): ScheduledStep[] {
    const steps = EVENTS.filter((event) => this.mayWrite(event)).map((e) => step("write", NONE, e));
    if (this.session.resumeSeen === "none") steps.push(step("lose"));
    steps.push(step("turnStore"));
    for (const hand of HANDS) {
      const next = this.next(hand);
      if (RUNNING.includes(next)) steps.push(step(next, hand));
      if (next !== "idle") steps.push(step("crash", hand));
    }
    if (this.through("child")) steps.push(step("childEnds"));
    if (this.through("worker")) steps.push(step("settle"));
    if (this.next("child") === "started") steps.push(step("childTakes"));
    if (this.next("worker") === "idle" && this.session.waiting().length > 0) {
      steps.push(step("claim"));
      if (this.next("child") === "idle") steps.push(step("delegate"));
    }
    return steps;
  }

  /** A capture is through at its last step, or at its first when the store is closed. */
  private through(hand: HandName): boolean {
    const next = this.next(hand);
    return next === "settle" || (next === "fact" && !this.open);
  }

  /** Take one step and judge the invariant on what is there behind it. */
  async take(wanted: ScheduledStep): Promise<void> {
    // The real worker takes the oldest event that waits, and parks it at its last attempt.
    const drains = ["claim", "delegate", "park"].includes(wanted.act);
    const oldest = this.session.waiting()[0];
    if (drains && oldest === undefined) return;
    const taken = drains ? { ...wanted, event: oldest!.event } : wanted;
    const { act, event } = taken;
    const hand = act === "childTakes" ? "child" : drains ? "worker" : (taken.who as HandName);
    const before = drains || taken.who !== NONE ? this.session.eventHeldBy(hand) : null;
    const next = drains || taken.who !== NONE ? this.next(hand) : "";
    const runs = before === null ? 0 : this.session.pulseRunsOf(before);
    const others = this.session
      .waiting()
      .some((e) => e.event !== this.session.eventHeldBy("child"));
    if (act === "claim" && this.next("child") !== "idle" && this.next("child") !== "started") {
      if (others) this.reached.add("metWhileChildCaptures");
    }
    this.done.push([act, taken.who, event].filter((word) => word !== NONE).join(" "));
    const other = await this.session.step(taken);
    if (other !== null) this.done.push(`(${other})`);
    if (act === "crash" && (next === "pulse" || next === "gaps")) {
      this.crashedBehindLine.add(before!);
    }
    if (act === "pulse") this.sawPulse(before!, hand, this.session.pulseRunsOf(before!) > runs);
    if (act === "pulse" || act === "gaps") {
      if (this.session.observe().hands[hand].refused) this.partRefused.add(before!);
    }
    if (act === "claim" || act === "delegate" || act === "childTakes") this.sawLook(hand);
    this.judge();
    // Only a claim may go another way: the worker parks the event, or finds its session busy.
    if (other !== null && !drains) throw new Error(`${other} after ${this.done.join("; ")}`);
  }

  private sawLook(hand: HandName): void {
    const event = this.session.eventHeldBy(hand);
    const next = this.next(hand);
    if (event === null || next === "waits" || next === "started") return;
    this.sawResume.delete(hand);
    if (this.written("resume")) this.sawResume.add(hand);
    if (next !== "fact") {
      this.reached.add("lineFound");
      if (this.partRefused.has(event)) this.reached.add("capturedAfterRefusedPart");
    } else if (this.session.isSecond(hand)) {
      this.reached.add("secondFiring");
      if (event === "end") this.reached.add("firstBehindSecond");
    }
  }

  private sawPulse(event: EventName, hand: HandName, ran: boolean): void {
    const running = isFiring(event) && this.written("resume");
    if (ran && running) this.endedRunning = true;
    if (ran && !running && isFiring(event)) {
      if (FIRINGS.some((other) => other !== event && this.waits(other))) {
        this.reached.add("endedWhileSecondFiringWaits");
      }
    }
    if (ran || !running) return;
    this.reached.add("pulseLeftOut");
    if (!this.sawResume.has(hand)) this.reached.add("startBehindLook");
    const place = this.session.observe().entries.resume.place;
    this.reached.add(
      place === "waiting" ? "startWaits" : place === "parked" ? "startParked" : "startInLog",
    );
  }

  private judge(): void {
    const seen = this.session.observe();
    this.sawPlaces(seen);
    const crashes = Object.fromEntries(
      EVENTS.map((event) => [event, this.session.crashesOf(event)]),
    ) as Record<EventName, number>;
    const facts: Facts = {
      entries: seen.entries,
      facts: seen.facts,
      crashes,
      resumed: this.written("resume"),
      endedRunning: this.endedRunning,
    };
    const broken = breaking(this.invariant, facts);
    if (broken.length > 0) {
      throw new PropertyViolation(
        this.invariant,
        WRONG_RESULTS[this.invariant],
        `${broken.join(", ")} after ${this.done.join("; ")}`,
      );
    }
  }

  private sawPlaces({ entries }: Observed): void {
    for (const event of EVENTS) {
      const { place } = entries[event];
      const crashes = this.session.crashesOf(event);
      const refusals = this.session.refusalsOf(event);
      if (place === "left") {
        if (refusals > 0) this.reached.add("leftAfterRefusal");
        if (crashes > 0) this.reached.add("leftAfterCrash");
        if (isEnd(event) && this.crashedBehindLine.has(event)) {
          this.reached.add("endLeftAfterCrashBehindLine");
        }
        if (isEnd(event) && this.partRefused.has(event)) {
          this.reached.add("endLeftAfterRefusedPart");
        }
      }
      if (place === "waiting" && refusals >= MAX_ATTEMPTS) this.reached.add("refusedThreeTimes");
      if (place === "parked") {
        this.reached.add(refusals > 0 ? "refusedBetweenCrashes" : "parkedAfterCrashes");
      }
    }
    if (FIRINGS.every((event) => entries[event].place === "left")) {
      this.reached.add("secondFiringLeft");
    }
    const firstRecorded = FIRINGS.some((event) => entries[event].lines > 0);
    if (entries.end2.place === "left" && firstRecorded) {
      if (entries.resume.place === "parked") this.reached.add("endBehindParkedStart");
      if (entries.resume.place === "lost") this.reached.add("endBehindLostStart");
    }
  }

  // What the templates are made of. Each does nothing where it cannot happen.

  async write(event: EventName): Promise<void> {
    if (this.mayWrite(event)) await this.take(step("write", NONE, event));
  }

  async store(open: boolean): Promise<void> {
    if (this.open !== open) await this.take(step("turnStore"));
  }

  /** The next step of a hand: its capture goes on, or its attempt ends. */
  async advance(hand: HandName): Promise<void> {
    if (this.next(hand) === "started") await this.take(step("childTakes"));
    else if (this.through(hand)) await this.take(step(hand === "child" ? "childEnds" : "settle"));
    else if (RUNNING.includes(this.next(hand))) await this.take(step(this.next(hand), hand));
  }

  async crash(hand: HandName): Promise<void> {
    if (this.next(hand) !== "idle") await this.take(step("crash", hand));
  }

  /** The hand that captures now: the child while the worker waits for it. */
  get capturer(): HandName {
    return this.next("worker") === "waits" ? "child" : "worker";
  }

  /** A worker takes the oldest event, by itself or through a child that then holds the lock. */
  async claim(apart = false): Promise<void> {
    if (this.next("worker") !== "idle") return;
    const byChild = apart && this.next("child") === "idle";
    await this.take(step(byChild ? "delegate" : "claim"));
    if (this.next("child") === "started") await this.take(step("childTakes"));
  }

  /** More steps than any queue needs were taken: an event does not leave, or a hand does not end. */
  private endless(): never {
    throw new Error(`no end after ${this.done.join("; ")}`);
  }

  /** Every hand ends its attempt, a child without a worker first. */
  async rest(): Promise<void> {
    for (let n = 0; n < STEPS_MAX; n += 1) {
      const hand = this.next("child") !== "idle" ? "child" : "worker";
      if (this.next(hand) === "idle") return;
      // oxlint-disable-next-line no-await-in-loop -- one step after the other
      await this.advance(hand);
    }
    this.endless();
  }

  /** The open store and idle hands: where a template begins. */
  async calm(): Promise<void> {
    await this.store(true);
    await this.rest();
  }

  /** Take events until `event` is the oldest that waits, or until none waits. */
  async drain(event?: EventName): Promise<void> {
    await this.calm();
    for (let n = 0; n < STEPS_MAX; n += 1) {
      const oldest = this.session.waiting()[0]?.event;
      if (oldest === undefined || oldest === event) return;
      // oxlint-disable-next-line no-await-in-loop -- one event after the other
      await this.claim();
      // oxlint-disable-next-line no-await-in-loop -- one event after the other
      await this.rest();
    }
    this.endless();
  }

  /** Write the first of `events` that can still be written, and take what is older. */
  async begin(...events: ReadonlyArray<EventName>): Promise<EventName | undefined> {
    await this.calm();
    const event = events.find((e) => this.waits(e)) ?? events.find((e) => this.mayWrite(e));
    if (event === undefined) return undefined;
    await this.write(event);
    await this.drain(event);
    return event;
  }

  /** The capture goes on to the step `pc`, or as far as it gets. */
  async until(pc: string): Promise<void> {
    for (let n = 0; n < STEPS_MAX; n += 1) {
      const next = this.next(this.capturer);
      if (next === pc || next === "idle" || next === "settle") return;
      // oxlint-disable-next-line no-await-in-loop -- one step after the other
      await this.advance(this.capturer);
    }
    this.endless();
  }

  /** `event` fails `times` attempts, each at a drawn step. */
  async fail(event: EventName, times: number): Promise<void> {
    for (let n = 0; n < times && this.waits(event); n += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one attempt after the other
      await this.claim();
      // oxlint-disable-next-line no-await-in-loop -- one attempt after the other
      if (this.pick(3) === 0) await this.advance("worker");
      // oxlint-disable-next-line no-await-in-loop -- one attempt after the other
      await this.crash("worker");
    }
  }

  /** `event` is refused `times` times: the closed store meets it at once, or behind the claim. */
  async refuse(times: number): Promise<void> {
    for (let n = 0; n < times; n += 1) {
      const late = this.pick(2) === 0;
      // oxlint-disable-next-line no-await-in-loop -- one attempt after the other
      await this.store(late);
      // oxlint-disable-next-line no-await-in-loop -- one attempt after the other
      await this.claim();
      // oxlint-disable-next-line no-await-in-loop -- one attempt after the other
      await this.store(false);
      // oxlint-disable-next-line no-await-in-loop -- one attempt after the other
      await this.rest();
    }
  }
}

interface Template {
  readonly from: ReadonlyArray<string>;
  readonly run: (world: World) => Promise<void>;
}

/** Both firings of the first end, a parked or lost start, and the end behind it. */
const endBehindStart =
  (lose: boolean) =>
  async (w: World): Promise<void> => {
    await w.begin("end", "echo");
    await w.drain();
    if (lose) {
      if (w.mayWrite("resume")) await w.take(step("lose"));
    } else {
      await w.begin("resume");
      await w.fail("resume", MAX_ATTEMPTS);
      if (w.waits("resume")) await w.claim();
    }
    if (w.pick(2) === 0) await w.write("echo");
    await w.write("end2");
    await w.drain();
  };

const TEMPLATES: Readonly<Record<Invariant, ReadonlyArray<Template>>> = {
  noEventLost: [
    {
      // An event is refused at a drawn step, and captured later.
      from: ["fresh", "refused", "echoed", "aside"],
      run: async (w) => {
        const event = await w.begin("end", "resume", "end2", "echo");
        if (event === undefined) return;
        await w.claim(w.pick(2) === 0);
        for (let n = w.pick(4); n > 0; n -= 1) await w.advance(w.capturer);
        await w.store(false);
        await w.rest();
        await w.drain();
      },
    },
    {
      // A capture dies at a drawn step, and the next worker goes on.
      from: ["fresh", "ended", "echoed", "worn", "orphaned"],
      run: async (w) => {
        const event = await w.begin("end", "resume", "end2", "echo");
        if (event === undefined) return;
        await w.claim(w.pick(2) === 0);
        for (let n = w.pick(5); n > 0; n -= 1) await w.advance(w.capturer);
        await w.crash(w.capturer);
        await w.drain();
      },
    },
    { from: ["fresh", "ended", "aside", "worn"], run: endBehindStart(false) },
    { from: ["fresh", "ended", "refused"], run: endBehindStart(true) },
  ],
  oneLinePerEvent: [
    {
      // A worker dies behind the line, at a drawn part.
      from: ["fresh", "refused", "echoed", "aside"],
      run: async (w) => {
        const event = await w.begin("end", "resume", "end2", "echo");
        if (event === undefined) return;
        await w.claim(w.pick(2) === 0);
        await w.until("pulse");
        if (w.pick(2) === 0) await w.advance(w.capturer);
        await w.crash(w.capturer);
        await w.drain();
      },
    },
    {
      // The store refuses a part behind the line, so the attempt is given back.
      from: ["fresh", "ended", "orphaned"],
      run: async (w) => {
        const event = await w.begin("end", "echo", "end2");
        if (event === undefined) return;
        await w.claim(w.pick(2) === 0);
        await w.until("pulse");
        await w.store(false);
        await w.rest();
        await w.drain();
      },
    },
    {
      // Both firings of an end wait at once, or the later one is captured first.
      from: ["fresh", "echoed"],
      run: async (w) => {
        await w.calm();
        if (w.pick(4) === 0) await w.write("end");
        await w.write("echo");
        await w.drain();
        await w.write("end");
        await w.drain();
      },
    },
    {
      // The second firing, or a late first one, meets a child that outlived its worker.
      from: ["fresh", "worn"],
      run: async (w) => {
        await w.drain();
        const [first, other] = (w.pick(2) === 0 ? ["end", "echo"] : ["echo", "end"]) as [
          EventName,
          EventName,
        ];
        await w.write(first);
        await w.claim(true);
        for (let n = w.pick(2); n > 0; n -= 1) await w.advance("child");
        await w.crash("worker");
        await w.write(other);
        await w.claim();
        for (let n = 0; n < 6; n += 1) {
          await w.advance("worker");
          await w.advance("child");
        }
        await w.drain();
      },
    },
  ],
  refusalParksNothing: [
    {
      // More refusals than an event has attempts.
      from: ["fresh", "refused", "ended", "echoed"],
      run: async (w) => {
        const event = await w.begin("resume", "end", "end2", "echo");
        if (event === undefined) return;
        await w.refuse(MAX_ATTEMPTS + w.pick(2));
        await w.claim();
        await w.drain();
      },
    },
    {
      from: ["fresh", "ended", "echoed", "orphaned"],
      run: async (w) => {
        const event = await w.begin("resume", "end", "end2", "echo");
        if (event === undefined) return;
        await w.fail(event, MAX_ATTEMPTS);
        if (w.waits(event)) await w.claim();
      },
    },
    {
      // Refusals between the crashes: only the crashes count.
      from: ["fresh", "refused", "ended", "worn"],
      run: async (w) => {
        const event = await w.begin("resume", "end", "end2", "echo");
        if (event === undefined) return;
        for (let n = 0; n < MAX_ATTEMPTS && w.waits(event); n += 1) {
          await w.refuse(1 + w.pick(2));
          await w.store(true);
          await w.fail(event, 1);
        }
        if (w.waits(event)) await w.claim();
      },
    },
  ],
  endPartsRun: [
    {
      // A capture of an end dies between its line and its removal.
      from: ["fresh", "refused", "echoed", "behindLost"],
      run: async (w) => {
        const event = await w.begin("end", "echo", "end2");
        if (event === undefined) return;
        await w.claim(w.pick(2) === 0);
        await w.until("pulse");
        if (w.pick(2) === 0) await w.advance(w.capturer);
        await w.crash(w.capturer);
        await w.drain();
      },
    },
    {
      // The store refuses one part of an end, or both.
      from: ["fresh", "ended", "orphaned", "behindParked"],
      run: async (w) => {
        const event = await w.begin("end", "echo", "end2");
        if (event === undefined) return;
        await w.claim(w.pick(2) === 0);
        await w.until("pulse");
        if (w.pick(2) === 0) await w.advance(w.capturer);
        await w.store(false);
        await w.rest();
        await w.drain();
      },
    },
    {
      // The second firing waits while the end before it is captured.
      from: ["fresh", "refused"],
      run: async (w) => {
        await w.calm();
        await w.write("end");
        await w.write("echo");
        await w.drain();
      },
    },
    {
      // The session is resumed before its end is captured.
      from: ["fresh", "refused", "orphaned"],
      run: async (w) => {
        await w.write("end");
        await w.write("resume");
        await w.drain();
        await w.write("echo");
        await w.drain();
      },
    },
  ],
  runningSessionKept: [
    {
      from: ["fresh", "refused", "echoed"],
      run: async (w) => {
        await w.calm();
        await w.write("resume");
        await w.write(w.pick(2) === 0 ? "end" : "echo");
        await w.drain();
      },
    },
    {
      // An end that comes late, behind a start that was parked.
      from: ["aside", "behindParked", "worn"],
      run: async (w) => {
        await w.begin("resume");
        await w.fail("resume", MAX_ATTEMPTS);
        if (w.waits("resume")) await w.claim();
        await w.write(w.pick(2) === 0 || w.written("end") ? "echo" : "end");
        await w.drain();
      },
    },
    {
      // An end that comes late, behind a start that was captured.
      from: ["fresh", "ended", "echoed"],
      run: async (w) => {
        await w.begin("resume");
        await w.drain();
        await w.write("end");
        await w.write("echo");
        await w.drain();
      },
    },
    {
      // The start arrives between the look of a capture and its pulse part.
      from: ["fresh", "refused", "ended", "echoed"],
      run: async (w) => {
        const event = await w.begin("end", "echo");
        if (event === undefined) return;
        await w.claim(w.pick(2) === 0);
        for (let n = w.pick(3); n > 0 && w.next(w.capturer) !== "pulse"; n -= 1) {
          await w.advance(w.capturer);
        }
        await w.write("resume");
        await w.drain();
      },
    },
    {
      from: ["fresh", "refused"],
      run: async (w) => {
        await w.calm();
        await w.write("end");
        await w.write("echo");
        await w.drain();
      },
    },
  ],
};

export interface History {
  readonly initial: string;
  /** Each number stands for one of the steps that are allowed when it is met. */
  readonly before: ReadonlyArray<number>;
  readonly after: ReadonlyArray<number>;
  readonly drawn: ReadonlyArray<number>;
}

const historyArb = (template: Template): fc.Arbitrary<History> =>
  fc.record({
    initial: fc.constantFrom(...template.from),
    before: fc.array(fc.nat(), { maxLength: BEFORE_MAX }),
    after: fc.array(fc.nat(), { maxLength: AFTER_MAX }),
    drawn: fc.array(fc.nat(), { minLength: DRAWS, maxLength: DRAWS }),
  });

/** Run one history, judge the invariant after every step, and return the situations it reached. */
export async function runHistory(
  invariant: Invariant,
  { initial, before, after, drawn }: History,
  template: (world: World) => Promise<void> = async () => {},
  options: SessionOptions = {},
): Promise<ReadonlySet<string>> {
  const session = await ConformanceSession.create("fresh", options);
  try {
    const world = new World(invariant, session, drawn);
    const random = async (numbers: ReadonlyArray<number>): Promise<void> => {
      for (const number of numbers) {
        const steps = world.allowed();
        // oxlint-disable-next-line no-await-in-loop -- one step after the other
        await world.take(steps[number % steps.length]!);
      }
    };
    const reach = SCHEDULES.find((schedule) => schedule.name === REACHES[initial]);
    if (reach === undefined && initial !== "fresh") throw new Error(`no trace reaches ${initial}`);
    // oxlint-disable-next-line no-await-in-loop -- one step after the other
    for (const reaching of reach?.steps ?? []) await world.take(reaching);
    await random(before);
    await template(world);
    await random(after);
    return world.reached;
  } finally {
    await session.cleanup();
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
  // Side by side: a history waits for its processes most of the time.
  const templates = TEMPLATES[invariant].map((template, index) =>
    fc.assert(
      fc.asyncProperty(historyArb(template), async (history) => {
        for (const name of await runHistory(invariant, history, template.run)) {
          counts[name] = (counts[name] ?? 0) + 1;
        }
      }),
      { seed: PROPERTY_SEED + index, numRuns: perTemplate, endOnFailure: true },
    ),
  );
  // Every template ends and removes its folders before a failure is told.
  for (const ended of await Promise.allSettled(templates)) {
    if (ended.status === "rejected") throw ended.reason;
  }
  const problems = counterProblems(invariant, counts);
  if (problems.length > 0) throw new Error(problems.join("; "));
  return counts;
}
