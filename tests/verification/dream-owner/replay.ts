/**
 * Replay of the kept traces of the dream owner through the door: every
 * action of a trace is made on three devices (`adapter.ts`), and after each
 * step the role as the devices see it is compared with the state of the
 * trace.
 *
 * Two pairs of actions of the model fall inside one call of the door: the
 * two reads of a release, and the gate and the start of a pass. The steps a
 * schedule puts between them run while that call takes the pass lock.
 */
import { World, type OwnerView } from "./adapter.ts";
import { modelFold, type ModelFold, type ModelRecord } from "./model-fold.ts";
import type { DreamRow } from "./schedules.ts";
import type { Trace } from "../rule-lifecycle/trace-tool.ts";

type Values = Record<string, number | boolean | Readonly<Record<string, number>>>;
type Facts = Record<string, unknown>;

export interface StepCheck {
  readonly trace: string;
  readonly step: number;
  readonly action: string;
  readonly actual: Facts;
  readonly expected: Facts;
}

interface Step {
  readonly index: number;
  readonly action: string;
  readonly who: number;
  readonly a: number;
  readonly b: number;
  readonly record: string;
  readonly st: Values;
}

function stepsOf(trace: Trace): Step[] {
  return trace.states.map((state, index) => {
    const vars = state.vars as { st: Values; record: string };
    const picks = state.picks as Record<string, number | null>;
    return {
      index,
      action: state.action,
      who: picks["who"] ?? 0,
      a: picks["a"] ?? 0,
      b: picks["b"] ?? 0,
      record: vars.record,
      st: vars.st,
    };
  });
}

const C0: ModelRecord = { kind: "claim", device: 0 };
const C1: ModelRecord = { kind: "claim", device: 1 };
const F1: ModelRecord = { kind: "force", device: 1 };
const R1: ModelRecord = { kind: "request", device: 1, nth: 1 };
const R2: ModelRecord = { kind: "request", device: 1, nth: 2 };
const R_OF_2: ModelRecord = { kind: "request", device: 2, nth: 1 };
const L0: ModelRecord = { kind: "relinquish", device: 0 };
const L1: ModelRecord = { kind: "release", device: 0, to: 1, nth: 1 };
const L2: ModelRecord = { kind: "release", device: 0, to: 1, nth: 2 };
const L_TO_2: ModelRecord = { kind: "release", device: 0, to: 2, nth: 1 };

const when = (held: boolean, record: ModelRecord): ModelRecord[] => (held ? [record] : []);
const num = (st: Values, name: string): number => st[name] as number;
const is = (st: Values, name: string): boolean => st[name] === true;

/** What a device says, in the words of {@link ModelFold}. */
const roleOf = (view: OwnerView): ModelFold => ({
  owner: view.owner,
  pending: view.pending,
  via: view.via,
  outcomes: view.outcomes,
});

interface Seen {
  readonly actual: Facts;
  readonly expected: Facts;
}

/** One row: how its devices start, act and are looked at. */
interface Driver {
  start(world: World, initial: string): void;
  /** Make the action of the step `at`, and compare; the index of the last step it made. */
  act(run: Run, at: number): number;
  look(world: World, st: Values, initial: string): Seen;
}

class Run {
  readonly checks: StepCheck[] = [];
  readonly steps: ReadonlyArray<Step>;

  constructor(
    readonly world: World,
    readonly trace: Trace,
    private readonly driver: Driver,
  ) {
    this.steps = stepsOf(trace);
  }

  /** Compare the devices with the state after `at`, and what the action itself answered. */
  check(at: number, answer: Facts = {}, wanted: Facts = {}): number {
    const step = this.steps[at]!;
    const { actual, expected } = this.driver.look(this.world, step.st, this.trace.initial);
    this.checks.push({
      trace: this.trace.schedule,
      step: at,
      action: step.action,
      actual: { ...answer, ...actual },
      expected: { ...wanted, ...expected },
    });
    return at;
  }

  /** Compare what an action answered while the devices are between two states. */
  compare(at: number, actual: Facts, expected: Facts): void {
    const { action } = this.steps[at]!;
    this.checks.push({ trace: this.trace.schedule, step: at, action, actual, expected });
  }

  agrees(): boolean {
    return this.checks.every(({ actual, expected }) => Bun.deepEquals(actual, expected));
  }

  /** Make the steps from `from` to before `to`. */
  play(from: number, to: number): void {
    for (let at = from; at < to; at += 1) at = this.driver.act(this, at);
  }
}

function roles(world: World, held: ReadonlyArray<ReadonlyArray<ModelRecord>>): Seen {
  return {
    actual: { roles: held.map((_, device) => roleOf(world.view(device))) },
    expected: { roles: held.map((records) => modelFold(records)) },
  };
}

const CONVERGENCE: Driver = {
  start(world) {
    world.create(0);
    world.deliver(1, 0);
    world.deliver(2, 0);
  },
  act(run, at) {
    const step = run.steps[at]!;
    if (step.action === "deliver") run.world.deliver(step.who, step.a);
    else if (step.record === "C1") {
      run.world.write(1, "claim", [], { early: run.trace.initial === "b-first" });
    } else throw new Error(`no schedule of the convergence row writes ${step.record}`);
    return run.check(at);
  },
  look(world, st, initial) {
    const held = [
      [num(st, "w0"), num(st, "p01")],
      [num(st, "p10"), num(st, "w1")],
      [num(st, "p20"), num(st, "p21")],
    ] as const;
    return roles(
      world,
      held.map(([zero, one]) => {
        const claims = [...when(zero > 0, C0), ...when(one > 0, C1)];
        return initial === "b-first" ? claims.toReversed() : claims;
      }),
    );
  },
};

/** The records of the arrival row by their name in its devices, in the order of the store. */
const ARRIVAL_ORDER: ReadonlyArray<readonly [string, ModelRecord]> = [
  ["c0", C0],
  ["c1", C1],
  ["r1", R1],
  ["r2", R_OF_2],
  ["l0", L0],
];

const ARRIVAL: Driver = {
  start(world) {
    world.create(0);
    // Its clock runs ahead: the store orders the relinquishment last.
    world.relinquish(0, { late: true });
  },
  act(run, at) {
    const { world } = run;
    const step = run.steps[at]!;
    if (step.action === "deliver") {
      if (step.b === 1) world.repeat(step.who, step.a);
      else world.deliver(step.who, step.a);
    } else if (step.record === "C1") {
      world.write(1, "claim", [], { early: run.trace.initial === "b-first" });
    } else world.write(step.who, "request", [0]);
    return run.check(at);
  },
  look(world, st, initial) {
    const [first, second, ...rest] = ARRIVAL_ORDER;
    const order = initial === "b-first" ? [second!, first!, ...rest] : ARRIVAL_ORDER;
    const receivers = ["d1", "d2"].map((name) => {
      const places = st[name] as Readonly<Record<string, number>>;
      return order.filter(([record]) => places[record]! > 0).map(([, record]) => record);
    });
    return roles(world, [[C0, L0], ...receivers]);
  },
};

const GATE_WRITES: Readonly<
  Record<number, readonly ["claim" | "force" | "request", ReadonlyArray<number>]>
> = { 1: ["claim", []], 3: ["force", [0]], 5: ["request", [0]], 7: ["request", [0]] };
const LOCKS = ["none", "live", "gone"] as const;

/** The records device 1 wrote in the gate row, in the order it wrote them. */
const gateWritten = (st: Values): ModelRecord[] =>
  [1, 2, 3].flatMap((place) => [
    ...when(is(st, "wc1") && num(st, "oc1") === place, C1),
    ...when(is(st, "wf1") && num(st, "of1") === place, F1),
    ...when(is(st, "wr1") && num(st, "or1") === place, R1),
  ]);

/** The start the gate at `at` let through, when steps other than a gate lie between them. */
function startAfter(steps: ReadonlyArray<Step>, at: number): number | null {
  const start = steps.findIndex((s) => s.index > at && s.action === "startPass");
  if (start <= at + 1 || steps[start]!.who !== steps[at]!.who) return null;
  return steps.slice(at + 1, start).some((s) => s.action === "gate") ? null : start;
}

const GATE: Driver = {
  start(world, initial) {
    world.create(0);
    if (initial === "noted") world.gate(0);
  },
  act(run, at) {
    const { world, steps } = run;
    const step = steps[at]!;
    const passed = { passed: step.record === "pass" };
    if (step.action === "gate") {
      const gate = world.gate(step.who);
      const unbound = num(step.st, `ticket${step.who}`) === 2;
      run.check(
        at,
        { passed: gate.passed, unbound: gate.why === "unbound" },
        { ...passed, unbound },
      );
      const start = startAfter(steps, at);
      if (start === null) return at;
      const pass = world.pass(step.who, 0, () => run.play(at + 1, start));
      return run.check(start, { passed: pass.passed }, { passed: steps[start]!.record === "pass" });
    }
    if (step.action === "startPass") {
      return run.check(at, { passed: world.pass(step.who, 0).passed }, passed);
    }
    if (step.action === "write") {
      const [what, saw] = GATE_WRITES[step.a]!;
      world.write(step.who, what, saw);
    } else if (step.action === "deliver") world.deliver(step.who, step.a);
    else if (step.action === "setLock") world.setLock(step.who, LOCKS[step.a]!);
    else if (step.action === "setUnreadable") world.setSettingsUnreadable(step.who, step.a === 1);
    else if (step.action === "crash") world.crash(step.who);
    else throw new Error(`the gate row has no action ${step.action}`);
    return run.check(at);
  },
  look(world, st) {
    const written = gateWritten(st);
    const second = num(st, "p02") >= 1;
    const early = is(st, "r2BeforeRel");
    const folds = [
      [
        C0,
        ...written.slice(0, num(st, "p01")),
        ...when(second && early, R_OF_2),
        ...when(is(st, "relL1"), L1),
        ...when(second && !early, R_OF_2),
        ...when(is(st, "relL2"), L_TO_2),
      ],
      [...when(num(st, "p10") >= 1, C0), ...written, ...when(num(st, "p10") >= 2, L1)],
      when(is(st, "wr2"), R_OF_2),
    ].map((records) => modelFold(records));
    const blind = is(st, "unread0");
    const views = folds.map((_, device) => world.view(device));
    return {
      actual: {
        readable: views[0]!.readable,
        roles: views.map((view, device) => (blind && device === 0 ? null : roleOf(view))),
        unsettled: views.map((view) => view.unsettled),
        ...(blind ? {} : { released: world.releases(0).length }),
      },
      expected: {
        readable: !blind,
        roles: folds.map((fold, device) => (blind && device === 0 ? null : fold)),
        // `seen` holds the number of the claim a device noted: 1 for C0, 2 for C1.
        unsettled: folds.map(
          (fold, device) =>
            !(blind && device === 0) &&
            fold.via === "claim" &&
            fold.owner === device &&
            num(st, `seen${device}`) !== device + 1,
        ),
        ...(blind ? {} : { released: (is(st, "relL1") ? 1 : 0) + (is(st, "relL2") ? 1 : 0) }),
      },
    };
  },
};

const QUIESCENCE: Driver = {
  start(world, initial) {
    world.create(0);
    world.deliver(1, 0);
    world.deliver(2, 0);
    world.write(1, "request", [0], { agent: "first" });
    if (initial === "split") world.write(2, "request", [0]);
    else world.write(1, "request", [0], { agent: "second" });
  },
  act(run, at) {
    const { world } = run;
    const step = run.steps[at]!;
    if (step.action === "look") {
      const to = world.look(step.who);
      return run.check(at, { handedOver: to !== -1 }, { handedOver: step.record !== "look" });
    }
    if (step.action === "deliver") world.deliver(step.who, step.a);
    else if (step.action === "write") world.write(1, "force", [0]);
    else if (step.action === "relinquish") world.relinquish(0);
    else if (step.action === "setLock") world.setLock(0, LOCKS[step.a]!);
    else if (step.action === "crash") world.crash(0);
    else throw new Error(`the quiescence row has no action ${step.action}`);
    return run.check(at);
  },
  look(world, st) {
    const split = num(st, "w2") === 1;
    const releases = [[], [L0], [L1], [split ? L_TO_2 : L2]];
    const own = split ? [R1, F1] : [R1, R2, F1];
    const held = [
      [num(st, "w0"), num(st, "p01"), num(st, "p02")],
      [num(st, "p10"), num(st, "w1"), num(st, "p12")],
      [num(st, "p20"), num(st, "p21"), num(st, "w2")],
    ] as const;
    return roles(
      world,
      held.map(([zero, one, two]) => {
        const first = own.slice(0, one);
        return [
          C0,
          ...first.filter((r) => r !== F1),
          ...when(two === 1, R_OF_2),
          ...first.filter((r) => r === F1),
          ...(zero === 2 ? releases[num(st, "rel")]! : []),
        ];
      }),
    );
  },
};

const HANDOVER: Driver = {
  start(world, initial) {
    world.create(0);
    // The look its fresh claim waits, and a source for the first window to read.
    world.gate(0);
    world.writeSource(0);
    for (const day of initial === "warm" ? [0, 1] : [0]) {
      const pass = world.pass(0, day);
      if (!pass.passed) throw new Error(`the owner's pass was refused: ${pass.why}`);
    }
    world.write(1, "request", [0], { agent: "first" });
    world.write(1, "request", [0], { agent: "second" });
    world.deliver(0, 1);
    world.deliver(0, 1);
  },
  act(run, at) {
    const { world, steps } = run;
    const step = steps[at]!;
    if (step.action === "release") {
      // The first read and the append are one look; what lies between them runs under its lock.
      const end = steps.findIndex(
        (s) => s.index > at && (s.action === "release" || s.action === "crash"),
      );
      if (end === -1) throw new Error("the schedule ends inside a release");
      const between = (): void => {
        run.check(at);
        run.play(at + 1, end);
      };
      if (steps[end]!.action === "crash") {
        world.lookAndCrash(0, between);
        return run.check(end);
      }
      const to = world.look(0, between);
      return run.check(
        end,
        { handedOver: to !== -1 },
        { handedOver: steps[end]!.record === "release-append" },
      );
    }
    if (step.action === "runWindow") {
      const before = steps[at - 1]!.st;
      const waited = step.record === "waits" && is(step.st, "d1Rel");
      if (step.record === "ran" && num(before, "offset1") < num(before, "offset0")) {
        // After a forced take nothing waits for what the previous owner read. A shard that
        // is not here is a gap of the window, as on any device, and stops it for a while.
        const stopped = world.pass(1, step.a);
        run.compare(at, { waits: stopped.waits, gap: stopped.gap }, { waits: false, gap: true });
        world.deliverSources(1, 0);
      }
      const { passed, waits } = world.pass(1, step.a);
      return run.check(at, { passed, waits }, { passed: true, waits: waited });
    }
    if (step.action === "write") world.write(1, "force", [0]);
    else if (step.action === "deliver") world.deliver(step.who, step.a);
    else if (step.action === "deliverReplay") world.deliverReplay(1, 0, step.a === 0);
    else if (step.action === "deliverShard") {
      if (step.a === 1) world.deliverSources(1, 0);
    } else if (step.action === "setUnreadable") world.setCoverageUnreadable(0, step.a === 1);
    else if (step.action === "crash") world.crash(0);
    else throw new Error(`the handover row has no action ${step.action}`);
    return run.check(at);
  },
  look(world, st) {
    const zero = modelFold([
      C0,
      ...when(is(st, "d0F1"), F1),
      R1,
      R2,
      ...when(is(st, "released"), L2),
    ]);
    const one = modelFold([
      ...when(is(st, "d1C0"), C0),
      ...when(is(st, "wF1"), F1),
      R1,
      R2,
      ...when(is(st, "d1Rel"), L2),
    ]);
    const releases = world.releases(0);
    return {
      actual: {
        owners: [world.view(0).owner, world.view(1).owner],
        released: releases.length === 1,
        releaseCovered: releases[0]?.covered ?? -1,
        coverage1: world.replay(1).covered,
      },
      expected: {
        owners: [zero.owner, one.owner],
        released: is(st, "released"),
        releaseCovered: num(st, "releaseCovered"),
        coverage1: num(st, "coverage1"),
      },
    };
  },
};

const DRIVERS: Readonly<Record<DreamRow, Driver>> = {
  convergence: CONVERGENCE,
  gate: GATE,
  quiescence: QUIESCENCE,
  handover: HANDOVER,
  arrival: ARRIVAL,
};

/**
 * Replay one kept trace; one comparison for each of its states. It stops
 * after the first action whose comparison differs: what the devices do from
 * there on is another history.
 */
export function replayTrace(trace: Trace): StepCheck[] {
  const driver = DRIVERS[trace.row as DreamRow];
  const world = new World();
  try {
    const run = new Run(world, trace, driver);
    driver.start(world, trace.initial);
    run.check(0);
    for (let at = 1; at < run.steps.length && run.agrees(); at += 1) at = driver.act(run, at);
    return run.checks;
  } finally {
    world.close();
  }
}
