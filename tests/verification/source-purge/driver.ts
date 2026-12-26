/**
 * Runs a list of model actions on one device (`adapter.ts`) and tells the
 * caller, after every action, what can be observed then. An action that falls
 * inside a confirmation is made while it is stopped at the append before it,
 * so the order of the model is the order of the run.
 */
import { heldOf, NAMES, ProcessLost, World, type Held } from "./adapter.ts";
import type { Action } from "./schedules.ts";

export interface Step {
  readonly act: Action;
}

type Phase = "none" | "previewed" | "refused" | "traced" | "shared" | "signals" | "done";

/** What is observed after an action, in the words of the model. */
export interface Observation {
  readonly entries: Held;
  readonly arrived: Held;
  readonly others: Held;
  readonly removed: Held;
  readonly shown: Held;
  readonly confirmed: Held;
  readonly wiped: Held;
  readonly phase: Phase;
  readonly up: boolean;
}

export interface DriveOptions {
  /** How many files of the folder the first signal cites; one unless given. */
  readonly files?: 1 | 2;
  /** Pass over an action that is not possible at its turn, instead of refusing it. */
  readonly skipDisabled?: boolean;
  /** The state before the first action. */
  readonly onStart?: (seen: Observation) => void;
  readonly onStep?: (step: Step, seen: Observation) => void;
}

/** The run ended inside a confirmation because its list of actions did. */
class ListEnded extends ProcessLost {}

export const NOTHING = heldOf(() => false);
export const either = (a: Held, b: Held): Held => heldOf((name) => a[name] || b[name]);
export const without = (a: Held, b: Held): Held => heldOf((name) => a[name] && !b[name]);
export const isNothing = (held: Held): boolean => NAMES.every((name) => !held[name]);

class Run {
  private readonly world: World;
  private readonly steps: Step[];
  private seen: Observation;

  constructor(
    steps: ReadonlyArray<Step>,
    private readonly options: DriveOptions,
  ) {
    this.steps = [...steps];
    this.world = new World(options.files ?? 1);
    const entries = this.world.entries();
    this.seen = {
      entries,
      arrived: entries,
      others: NOTHING,
      removed: NOTHING,
      shown: NOTHING,
      confirmed: NOTHING,
      wiped: NOTHING,
      phase: "none",
      up: true,
    };
  }

  close(): void {
    this.world.close();
  }

  /** Read the entries again, and tell what `step` did beside them. */
  private done(step: Step, facts: Partial<Observation> = {}): void {
    this.seen = { ...this.seen, entries: this.world.entries(), ...facts };
    this.options.onStep?.(step, this.seen);
  }

  /** Whether `step` can be made now by another process, or between two commands. */
  private possible(step: Step): boolean {
    const { entries, arrived, shown, up } = this.seen;
    switch (step.act) {
      case "arrive":
        return !arrived.late;
      case "takeIn":
        return !arrived.again;
      case "leave":
        return entries.page || entries.again;
      case "crash":
      case "preview":
        return up;
      case "restart":
        return !up;
      case "confirm":
        return up && !isNothing(shown);
      default:
        return false;
    }
  }

  private refuse(step: Step): void {
    if (this.options.skipDisabled !== true) throw new Error(`${step.act} is not possible here`);
  }

  /** An action of another process: what came and what went is read from the store. */
  private environment(step: Step): void {
    const { entries, arrived, others } = this.seen;
    if (step.act === "arrive") this.world.arrive();
    else if (step.act === "takeIn") this.world.takeIn();
    else this.world.leave();
    const now = this.world.entries();
    this.done(step, {
      arrived: either(arrived, now),
      others: either(others, without(entries, now)),
    });
  }

  /** The actions that fall before the forget makes its append `next`; ends with that action. */
  private until(next: Action): Step {
    for (let step = this.steps.shift(); step !== undefined; step = this.steps.shift()) {
      if (step.act === next) return step;
      if (step.act === "crash") throw new ProcessLost();
      if (["arrive", "takeIn", "leave"].includes(step.act) && this.possible(step)) {
        this.environment(step);
      } else this.refuse(step);
    }
    throw new ListEnded();
  }

  private async confirm(step: Step): Promise<void> {
    let ended = false;
    let next: Step = step;
    const turn = (act: Action): void => {
      try {
        next = this.until(act);
      } catch (err) {
        ended = err instanceof ListEnded;
        throw err;
      }
    };
    /** One append of the forget is made: what the store lost since the action before it. */
    const appended = (phase: Phase): void => {
      const { entries, removed, wiped } = this.seen;
      const gone = without(entries, this.world.entries());
      this.done(next, { phase, removed: either(removed, gone), wiped: either(wiped, gone) });
    };
    const answer = await this.world.confirm({
      traced: () => {
        this.done(step, { phase: "traced", confirmed: this.seen.shown, wiped: NOTHING });
        turn("appendShared");
      },
      shared: () => {
        appended("shared");
        turn("appendPrivate");
      },
      signals: () => {
        appended("signals");
        turn("appendRules");
      },
    });
    if (answer === "done") appended("done");
    else if (answer === "refused") this.done(step, { phase: "refused" });
    else if (!ended) this.crash({ act: "crash" });
  }

  private crash(step: Step): void {
    this.done(step, { up: false, phase: "none" });
  }

  /** Make every action of the list. */
  async go(): Promise<void> {
    this.options.onStart?.(this.seen);
    for (let step = this.steps.shift(); step !== undefined; step = this.steps.shift()) {
      if (!this.possible(step)) this.refuse(step);
      else if (step.act === "preview") {
        // oxlint-disable-next-line no-await-in-loop -- one device makes one action at a time.
        this.done(step, { shown: await this.world.preview(), phase: "previewed" });
        // oxlint-disable-next-line no-await-in-loop -- as above.
      } else if (step.act === "confirm") await this.confirm(step);
      else if (step.act === "crash") this.crash(step);
      else if (step.act === "restart") this.done(step, { up: true });
      else this.environment(step);
    }
  }
}

/** Run `steps` on a device of its own, which is gone afterwards. */
export async function drive(steps: ReadonlyArray<Step>, options: DriveOptions = {}): Promise<void> {
  const run = new Run(steps, options);
  try {
    await run.go();
  } finally {
    run.close();
  }
}
