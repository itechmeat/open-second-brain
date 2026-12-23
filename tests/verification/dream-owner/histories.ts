/**
 * Generated histories of three devices, with a fixed seed: each step acts
 * through the door (`adapter.ts`) and is compared with what the model's fold
 * gives for the records the devices hold. A history counts the situations it
 * reached, so the tests can require each of them.
 */
import { DEVICE_IDS, World } from "./adapter.ts";
import { foldModel, modelFold, type ModelRecord } from "./model-fold.ts";

export type Situation =
  | "one set received in two orders"
  | "a repeated record"
  | "first look after an own claim"
  | "second look after an own claim"
  | "gate after a forced claim"
  | "gate after a request without an owner"
  | "gate after a named release"
  | "gate of an unbound brain"
  | "gate over unreadable records"
  | "fold changed before the recheck"
  | "a superseded request"
  | "a relinquishment with a request pending"
  | "a forced take with a request pending"
  | "a request ordered after the release"
  | "a look that finds the lock held"
  | "coverage missing"
  | "admission missing"
  | "offset short"
  | "a forced take behind the newest coverage";

export type Counters = Map<Situation, number>;

export interface Difference {
  readonly seed: number;
  readonly step: string;
  readonly actual: unknown;
  readonly expected: unknown;
}

/** A small generator of numbers in [0, 1) with a fixed seed. */
export function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEVICES = DEVICE_IDS.map((_, device) => device);
const REQUESTERS = [1, 2] as const;

interface Written {
  readonly record: ModelRecord;
  readonly sender: number;
  /** The place in the store's order. */
  readonly order: number;
}

/** The owner records as the model has them, beside the devices that hold them. */
class OwnerHistory {
  private readonly shards: Written[][] = DEVICES.map(() => []);
  /** By holder and sender, how many records of the sender's shard the holder has. */
  private readonly held: number[][] = DEVICES.map(() => DEVICES.map(() => 0));
  /** By holder, the records in the order they reached it. */
  private readonly arrivals: Written[][] = DEVICES.map(() => []);
  private readonly noted = DEVICES.map(() => false);
  private readonly touched = DEVICES.map(() => false);
  private order = 0;
  private locked = -1;
  readonly differences: Difference[] = [];

  constructor(
    private readonly world: World,
    private readonly seed: number,
    private readonly random: () => number,
    private readonly counters: Counters,
  ) {}

  private count(situation: Situation): void {
    this.counters.set(situation, (this.counters.get(situation) ?? 0) + 1);
  }

  private compare(step: string, actual: unknown, expected: unknown): void {
    if (!Bun.deepEquals(actual, expected)) {
      this.differences.push({ seed: this.seed, step, actual, expected });
    }
  }

  private pick<T>(from: ReadonlyArray<T>): T {
    return from[Math.floor(this.random() * from.length)]!;
  }

  private records(device: number): ModelRecord[] {
    return this.arrivals[device]!.toSorted((a, b) => a.order - b.order).map((w) => w.record);
  }

  private note(record: ModelRecord, early = false): void {
    this.order += 1;
    const sender = record.device;
    const written = { record, sender, order: early ? this.order - 1_000 : this.order };
    this.shards[sender]!.push(written);
    this.arrivals[sender]!.push(written);
    this.held[sender]![sender]! += 1;
  }

  private wrote(device: number, kind: ModelRecord["kind"]): number {
    return this.shards[device]!.filter((w) => w.record.kind === kind).length;
  }

  /** Compare what `device` says with the fold of what it holds. */
  private look(device: number, step: string): void {
    const { owner, pending, via, outcomes } = this.world.view(device);
    this.compare(step, { owner, pending, via, outcomes }, modelFold(this.records(device)));
  }

  create(): void {
    this.world.create(0);
    this.note({ kind: "claim", device: 0 });
  }

  /** The owner settles its claim and gets a request while its lock is held, as in a running pass. */
  busyOwner(): void {
    this.gateOf(0);
    this.gateOf(0);
    this.setLock(0);
    const device = this.pick(REQUESTERS);
    this.requestOf(device);
    this.reach(0, device);
    this.lookOf(0);
    this.lock();
    this.lookOf(0);
    this.reach(device, 0);
    this.gateOf(device);
  }

  /** The owner's claim is settled when a forced claim meets its pass. */
  settledOwner(): void {
    this.gateOf(0);
    this.gateOf(0);
    this.race();
  }

  /** The owner gives the role up over a pending request, and a device asks for it again. */
  noOwner(): void {
    const device = this.pick(REQUESTERS);
    this.requestOf(device);
    this.reach(0, device);
    this.relinquish();
    this.reach(device, 0);
    this.requestOf(device);
    this.gateOf(device);
  }

  // One step of each kind; `false` when it cannot be made now.

  claim(): boolean {
    const device = this.pick(REQUESTERS);
    if (this.shards[device]!.length > 0) return false;
    const early = !this.touched[device] && this.random() < 0.5;
    this.world.write(device, "claim", [], { early });
    this.note({ kind: "claim", device }, early);
    this.look(device, `claim ${device}`);
    return true;
  }

  request(): boolean {
    this.requestOf(this.pick(REQUESTERS));
    return true;
  }

  private requestOf(device: number): void {
    this.world.write(device, "request", [0]);
    this.note({ kind: "request", device, nth: this.wrote(device, "request") + 1 });
    this.look(device, `request ${device}`);
  }

  force(): boolean {
    const device = this.pick(REQUESTERS);
    if (this.wrote(device, "force") > 0) return false;
    this.world.write(device, "force", [0]);
    this.note({ kind: "force", device });
    this.look(device, `force ${device}`);
    return true;
  }

  relinquish(): boolean {
    const before = foldModel(this.records(0));
    if (before.owner !== 0 || this.locked === 0) return false;
    if (before.pending !== -1) this.count("a relinquishment with a request pending");
    this.compare("relinquish", this.world.relinquish(0), "released");
    this.note({ kind: "relinquish", device: 0 });
    this.look(0, "relinquish");
    return true;
  }

  deliver(): boolean {
    const to = this.pick(DEVICES);
    const from = this.pick(DEVICES.filter((device) => device !== to));
    const next = this.shards[from]![this.held[to]![from]!];
    if (next === undefined) return false;
    const before = foldModel(this.records(to));
    this.world.deliver(to, from);
    this.held[to]![from]! += 1;
    this.arrivals[to]!.push(next);
    this.situationsOf(to, next, before.pending !== -1);
    this.look(to, `deliver ${next.record.kind} of ${from} to ${to}`);
    return true;
  }

  private situationsOf(device: number, last: Written, hadPending: boolean): void {
    const { record } = last;
    const after = foldModel(this.records(device));
    if (hadPending && record.kind === "force" && after.owner === record.device) {
      this.count("a forced take with a request pending");
    }
    if (record.kind === "request" && hadPending && after.pending === record.device) {
      this.count("a superseded request");
    }
    const relinquished = this.arrivals[device]!.find((w) => w.record.kind === "relinquish");
    if (
      record.kind === "request" &&
      relinquished !== undefined &&
      relinquished.order < last.order
    ) {
      this.count("a request ordered after the release");
    }
    for (const other of DEVICES) {
      if (other === device || !Bun.deepEquals(this.held[other], this.held[device])) continue;
      if (!Bun.deepEquals(this.arrivals[other], this.arrivals[device])) {
        this.count("one set received in two orders");
      }
    }
  }

  repeat(): boolean {
    const to = this.pick(DEVICES);
    const from = this.pick(DEVICES.filter((device) => device !== to));
    if (this.held[to]![from] === 0) return false;
    this.world.repeat(to, from);
    this.count("a repeated record");
    this.look(to, `repeat ${from} to ${to}`);
    return true;
  }

  lock(): boolean {
    if (this.locked !== -1) {
      this.world.setLock(this.locked, "none");
      this.locked = -1;
      return true;
    }
    this.setLock(this.pick(DEVICES));
    return true;
  }

  private setLock(device: number): void {
    this.locked = device;
    this.world.setLock(device, "live");
  }

  /** What a look of `device` does by the model: the successor it names, and whether it may pass. */
  private modelLook(device: number): { readonly to: number; readonly settled: boolean } {
    const before = foldModel(this.records(device));
    this.touched[device] = true;
    let to = -1;
    if (before.owner === device && before.pending !== -1) {
      if (this.locked === device) this.count("a look that finds the lock held");
      else {
        to = before.pending;
        this.note({ kind: "release", device, to, nth: before.pendingNth });
      }
    }
    const after = foldModel(this.records(device));
    if (after.owner !== device || after.via !== "claim") return { to, settled: true };
    const settled = this.noted[device]!;
    this.count(settled ? "second look after an own claim" : "first look after an own claim");
    this.noted[device] = true;
    return { to, settled };
  }

  maintain(): boolean {
    this.lookOf(this.pick(DEVICES));
    return true;
  }

  private lookOf(device: number): void {
    const to = this.world.look(device);
    const owns = foldModel(this.records(device)).owner === device;
    this.touched[device] = true;
    this.compare(`look ${device}`, to, owns ? this.modelLook(device).to : -1);
    this.look(device, `look ${device}`);
  }

  gate(): boolean {
    const device = this.pick(DEVICES);
    this.gateOf(device);
    return true;
  }

  private gateOf(device: number): boolean {
    const answer = this.world.gate(device);
    const { to, settled } = this.modelLook(device);
    const { owner, via } = foldModel(this.records(device));
    let why = "owner";
    if (owner === -1) why = "unbound";
    else if (to !== -1) why = "released";
    else if (owner !== device) why = "elsewhere";
    else if (!settled) why = "unsettled";
    const passed = why === "owner" || why === "unbound";
    if (why === "unbound") this.count("gate of an unbound brain");
    if (why === "owner" && via === "force") this.count("gate after a forced claim");
    if (why === "owner" && via === "request") this.count("gate after a request without an owner");
    if (why === "owner" && via === "release") this.count("gate after a named release");
    this.compare(`gate ${device}`, answer, { passed, why });
    this.look(device, `gate ${device}`);
    return passed;
  }

  /** The owner's records cannot be read: the gate refuses, and answers as before once they can. */
  unreadable(): boolean {
    const device = this.pick(DEVICES);
    if (this.shards[device]!.length === 0) return false;
    this.world.setSettingsUnreadable(device, true);
    this.compare(`unreadable ${device}`, this.world.gate(device), {
      passed: false,
      why: "unreadable",
    });
    this.count("gate over unreadable records");
    this.world.setSettingsUnreadable(device, false);
    this.look(device, `readable again ${device}`);
    return true;
  }

  /** A forced claim arrives after the gate of a pass and before its second look. */
  race(): boolean {
    const { owner } = foldModel(this.records(0));
    if (owner !== 0 || this.locked === 0 || !this.gateOf(0)) return false;
    const rival = REQUESTERS.find((device) => this.wrote(device, "force") === 0);
    if (rival === undefined) return false;
    this.world.write(rival, "force", [0]);
    this.note({ kind: "force", device: rival });
    const answer = this.world.pass(0, 0, () => this.reach(0, rival));
    this.count("fold changed before the recheck");
    this.compare("race", [answer.passed, answer.why], [false, "ownership-changed"]);
    this.look(0, "race");
    return true;
  }

  /** Every record of `from` reaches `to`. */
  private reach(to: number, from: number): void {
    while (this.held[to]![from]! < this.shards[from]!.length) {
      this.world.deliver(to, from);
      this.arrivals[to]!.push(this.shards[from]![this.held[to]![from]!]!);
      this.held[to]![from]! += 1;
    }
  }

  /** Deliver everything and let every owner look until nothing changes: all say the same. */
  settle(): void {
    if (this.locked !== -1) this.lock();
    const seen = (): number => this.held.flat().reduce((sum, n) => sum + n, 0);
    for (let before = -1; before !== seen();) {
      before = seen();
      for (const to of DEVICES) {
        for (const from of DEVICES) this.reach(to, from);
      }
      for (const device of DEVICES) {
        if (foldModel(this.records(device)).owner !== device) continue;
        this.compare(`settle ${device}`, this.world.look(device), this.modelLook(device).to);
      }
    }
    const views = DEVICES.map((device) => this.world.view(device));
    const words = views.map(({ owner, pending, outcomes }) => ({ owner, pending, outcomes }));
    this.compare("agreement", words, [words[0], words[0], words[0]]);
    this.compare("nothing pending", words[0]!.pending, -1);
    this.look(0, "settled");
  }
}

type OwnerStep = Exclude<
  {
    [K in keyof OwnerHistory]: OwnerHistory[K] extends () => boolean ? K : never;
  }[keyof OwnerHistory],
  never
>;
/** How often each step is drawn. */
const WEIGHTS: ReadonlyArray<readonly [OwnerStep, number]> = [
  ["deliver", 14],
  ["request", 5],
  ["gate", 3],
  ["maintain", 2],
  ["claim", 1],
  ["force", 1],
  ["relinquish", 1],
  ["repeat", 1],
  ["lock", 2],
  ["unreadable", 1],
  ["race", 1],
];
const DRAWN = WEIGHTS.flatMap(([step, weight]) => Array.from({ length: weight }, () => step));

/** How a history begins; one in four begins with no more than the brain. */
const OPENINGS = ["busyOwner", "settledOwner", "noOwner"] as const;

/** One generated history of the owner records (I1, I2 and I3). */
export function ownerHistory(seed: number, steps: number, counters: Counters): Difference[] {
  const random = rng(seed * 7_919);
  const world = new World();
  try {
    const history = new OwnerHistory(world, seed, random, counters);
    history.create();
    const opening = OPENINGS[seed % (OPENINGS.length + 1)];
    if (opening !== undefined) history[opening]();
    let made = 0;
    for (let drawn = 0; made < steps && drawn < steps * 10; drawn += 1) {
      if (history[DRAWN[Math.floor(random() * DRAWN.length)]!]()) made += 1;
      if (history.differences.length > 0) return history.differences;
    }
    history.settle();
    return history.differences;
  } finally {
    world.close();
  }
}

/** One generated history of a hand-over with its replay (I4). */
export function handoverHistory(seed: number, counters: Counters): Difference[] {
  const random = rng(seed * 104_729);
  const world = new World();
  const differences: Difference[] = [];
  const compare = (step: string, actual: unknown, expected: unknown): void => {
    if (!Bun.deepEquals(actual, expected)) differences.push({ seed, step, actual, expected });
  };
  const count = (situation: Situation): void => {
    counters.set(situation, (counters.get(situation) ?? 0) + 1);
  };
  try {
    const last = Math.floor(random() * 2);
    const forced = random() < 0.4;
    world.create(0);
    world.gate(0);
    world.writeSource(0);
    for (let day = 0; day <= last; day += 1) compare("owner", world.pass(0, day).passed, true);
    world.deliver(1, 0);
    world.write(1, forced ? "force" : "request", [0]);
    if (!forced) {
      world.deliver(0, 1);
      compare("release", world.look(0), 1);
      compare("named window", world.releases(0), [{ to: 1, covered: last }]);
      world.deliver(1, 0);
    }
    /** What has reached the next owner: 0 nothing, 1 the coverage, 2 the admission, 3 the shards. */
    let level = 0;
    let covered = -1;
    for (let round = 0; round < 4; round += 1) {
      const day = last + 1;
      if (!forced) {
        if (level === 0) count("coverage missing");
        if (level === 1) count("admission missing");
        if (level === 2) count("offset short");
        const { passed, waits } = world.pass(1, day);
        compare(`wait ${level}`, [passed, waits], [true, level < 3]);
        compare(`covered ${level}`, world.replay(1).covered, level < 3 ? covered : day);
      } else if (covered >= 0) {
        count("a forced take behind the newest coverage");
        const { passed, waits } = world.pass(1, covered);
        compare(`forced ${level}`, [passed, waits], [true, false]);
        compare(`newest ${level}`, world.replay(1).covered, covered);
      }
      if (level === 3) return differences;
      level = forced ? 3 : level + 1 + Math.floor(random() * (3 - level) * 0.6);
      world.deliverReplay(1, 0, level >= 2);
      covered = last;
      if (level === 2 && random() < 0.5) world.deliverSources(1, 0, { short: true });
      if (level === 3) world.deliverSources(1, 0);
    }
    return differences;
  } finally {
    world.close();
  }
}
