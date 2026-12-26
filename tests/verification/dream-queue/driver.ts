/**
 * Runs a list of model actions on one device (`adapter.ts`) and tells the
 * caller, after every action, what can be observed then. An action that falls
 * inside a pass is made while the pass is stopped at the write before it, so
 * the order of the model is the order of the run.
 */
import { ProcessLost, World, type Item, type RuleFact } from "./adapter.ts";
import type { Action } from "./schedules.ts";

/** One action; `rule` and `how` say which rule an environment action changes, and how it goes. */
export interface Step {
  readonly act: Action;
  readonly rule?: number;
  readonly how?: "retire" | "delete";
}

/** What is observed after an action, in the words of the model. */
export interface Observation {
  /** The rules behind the item: gone when one is, private when one is. */
  readonly source: RuleFact;
  readonly work: Item["state"];
  readonly itemPrivate: boolean;
  readonly records: number;
  readonly notes: number;
  readonly notePrivate: boolean;
  readonly noteFrom: RuleFact | "none";
  readonly noteAt: RuleFact | "none";
  readonly began: RuleFact | "none";
  readonly pass: "none" | "begun" | "noted" | "done";
  readonly up: boolean;
}

export interface DriveOptions {
  /** How many rules the item is written from; one unless given. */
  readonly rules?: number;
  /** Pass over an action that is not possible at its turn, instead of refusing it. */
  readonly skipDisabled?: boolean;
  /** The state before the first action. */
  readonly onStart?: (seen: Observation) => void;
  readonly onStep?: (step: Step, seen: Observation, run: Run) => void;
}

/** The run ended inside a pass because its list of actions did. */
class ListEnded extends ProcessLost {}

export class Run {
  readonly world = new World();
  readonly slugs: ReadonlyArray<string>;
  private readonly first: string;
  private readonly steps: Step[];
  private noteFrom: Observation["noteFrom"] = "none";
  private noteAt: Observation["noteAt"] = "none";
  private began: Observation["began"] = "none";
  private phase: Observation["pass"] = "none";
  private up = true;

  constructor(
    steps: ReadonlyArray<Step>,
    private readonly options: DriveOptions = {},
  ) {
    this.steps = [...steps];
    this.slugs = ["alpha", "beta", "gamma"].slice(0, options.rules ?? 1);
    try {
      for (const slug of this.slugs) this.world.writeRule(slug);
      this.first = this.world.produce(
        "fact",
        this.slugs.map((slug) => `pref-${slug}`),
      );
    } catch (error) {
      this.world.close();
      throw error;
    }
  }

  close(): void {
    this.world.close();
  }

  /** The item, or the one that took its place. */
  item(): Item {
    return this.world.current(this.first);
  }

  private factOf(item: Item): RuleFact {
    const facts = item.body.evidence.map((id) => this.world.ruleFact(id.slice("pref-".length)));
    return facts.find((f) => f === "gone") ?? facts.find((f) => f === "private") ?? "there";
  }

  observe(): Observation {
    const item = this.item();
    return {
      source: this.factOf(item),
      work: item.state,
      itemPrivate: item.partition === "private",
      records: this.world.records(item.id),
      notes: this.world.noteWrites().size,
      notePrivate: this.world.note(item.id)?.private ?? false,
      noteFrom: this.noteFrom,
      noteAt: this.noteAt,
      began: this.began,
      pass: this.phase,
      up: this.up,
    };
  }

  private done(step: Step): void {
    this.options.onStep?.(step, this.observe(), this);
  }

  /** Whether the environment, or the device between two passes, can do `step` now. */
  private possible(step: Step): boolean {
    const slug = this.slugs[step.rule ?? 0];
    switch (step.act) {
      case "makePrivate":
        return slug !== undefined && this.world.ruleFact(slug) === "there";
      case "remove":
        return slug !== undefined && this.world.ruleFact(slug) !== "gone";
      case "crash":
        return this.up;
      case "restart":
        return !this.up;
      case "accept":
        return this.up && this.item().state === "waiting";
      case "beginApply":
        return this.up && this.item().state === "accepted";
      default:
        return false;
    }
  }

  private refuse(step: Step): void {
    if (this.options.skipDisabled !== true) throw new Error(`${step.act} is not possible here`);
  }

  private environment(step: Step): void {
    const slug = this.slugs[step.rule ?? 0]!;
    if (step.act === "makePrivate") this.world.writeRule(slug, true);
    else if (step.how === "delete") this.world.deleteRule(slug);
    else this.world.retireRule(slug);
    this.done(step);
  }

  /** The actions that fall before the pass makes its write `next`; ends with that action. */
  private until(next: Action): Step {
    for (let step = this.steps.shift(); step !== undefined; step = this.steps.shift()) {
      if (step.act === next) return step;
      if (step.act === "crash") throw new ProcessLost();
      if ((step.act === "makePrivate" || step.act === "remove") && this.possible(step)) {
        this.environment(step);
      } else this.refuse(step);
    }
    throw new ListEnded();
  }

  private pass(step: Step): void {
    const accepted = this.item();
    let ended = false;
    let entered = false;
    let written = 0;
    let record: Step | null = null;
    const writes = (): number => [...this.world.noteWrites().values()].reduce((n, k) => n + k, 0);
    const turn = (next: Action): Step => {
      try {
        return this.until(next);
      } catch (err) {
        ended = err instanceof ListEnded;
        throw err;
      }
    };
    const began = this.factOf(accepted);
    let at: RuleFact = began;
    let noting: Step = step;
    const summary = this.world.pass({
      begun: (item) => {
        entered = true;
        this.began = this.factOf(item);
        this.phase = "begun";
        this.done(step);
        noting = turn("writeNote");
        at = this.factOf(item);
        written = writes();
      },
      noted: () => {
        if (writes() > written) [this.noteFrom, this.noteAt] = [this.began, at];
        this.phase = "noted";
        this.done(noting);
        record = turn("writeRecord");
      },
    });
    if (summary === null) {
      if (ended) return;
      this.crash({ act: "crash" });
      return;
    }
    this.phase = "done";
    if (!entered) this.began = began;
    this.done(record ?? step);
  }

  private crash(step: Step): void {
    this.up = false;
    this.phase = "none";
    this.done(step);
  }

  /** Make every action of the list. */
  go(): void {
    this.options.onStart?.(this.observe());
    for (let step = this.steps.shift(); step !== undefined; step = this.steps.shift()) {
      if (!this.possible(step)) {
        this.refuse(step);
        continue;
      }
      if (step.act === "accept") {
        // The first take may only replace the item by one over its present input.
        if (this.world.answer() === null && this.item().state === "waiting") this.world.answer();
        this.done(step);
      } else if (step.act === "beginApply") this.pass(step);
      else if (step.act === "crash") this.crash(step);
      else if (step.act === "restart") {
        this.up = true;
        this.done(step);
      } else this.environment(step);
    }
  }
}

/** Run `steps` on a device of its own, which is gone afterwards. */
export function drive(steps: ReadonlyArray<Step>, options: DriveOptions = {}): void {
  const run = new Run(steps, options);
  try {
    run.go();
  } finally {
    run.close();
  }
}
