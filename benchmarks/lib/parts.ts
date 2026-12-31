/**
 * The four kinds of part the benchmark is made of. Each part is one file
 * in the folder of its kind; the file name is its id, and `registry.ts`
 * finds it by reading the folder.
 */
import type { Facts } from "./facts.ts";
import type { Isolation, Place } from "./place.ts";
import type { ResultUnit } from "./result.ts";

export const SCENARIO_CLASSES = ["regression", "new", "timing"] as const;
export type ScenarioClass = (typeof SCENARIO_CLASSES)[number];

/** What a check says about one result: each required outcome, reached or not. */
export interface Judgement {
  readonly outcomes: Readonly<Record<string, boolean>>;
  /** A few words for the reader of a failure. */
  readonly note?: string;
}

export interface Check {
  readonly id: string;
  /** Every outcome the scenario requires; each has a bad result of its own. */
  readonly outcomes: readonly string[];
  judge(facts: Facts): Judgement;
}

/** A result made by hand that every check of the scenario accepts. */
export interface GoodResult {
  readonly name: string;
  facts(): Facts;
}

/** A result made by hand in which one check misses one outcome. */
export interface BadResult extends GoodResult {
  readonly check: string;
  readonly misses: string;
}

/** Something a scenario runs without, and why. */
export type SwitchedOff = { readonly reason: string } & (
  | { readonly what: "hooks" }
  | { readonly what: "server"; readonly server: string }
  | { readonly what: "variable"; readonly name: string; readonly value: string }
);

/** The starting state of a scenario: a project, a brain, a board. */
export interface Seed {
  /** What the state is, for a person who reads the list. */
  readonly name: string;
  /** Fills `place` and returns what the turns and the checks need to know. */
  prepare(place: Place): Promise<Record<string, string>>;
}

export interface Scenario {
  readonly class: ScenarioClass;
  readonly title: string;
  /** A scenario of the pulse accepts no loss. */
  readonly pulse?: boolean;
  readonly seed: Seed;
  /** What the person writes, in order; `{name}` stands for a value of the seed. */
  readonly turns: readonly string[];
  /** Started as a headless executor: one prompt, no conversation. */
  readonly headless?: boolean;
  readonly env?: Readonly<Record<string, string>>;
  readonly off?: readonly SwitchedOff[];
  /** Commands run in the project after the session; a check reads what they print. */
  readonly probes?: Readonly<Record<string, readonly string[]>>;
  /**
   * The same for what a session wrote and nobody has read: each runs in a
   * copy of the project, without the network, and can write nothing else.
   */
  readonly trials?: Readonly<Record<string, readonly string[]>>;
  /** The longest a turn may take. */
  readonly turnSeconds?: number;
  /** The context, in tokens, at which the host compacts by itself. */
  readonly window?: number;
  readonly checks: readonly Check[];
  readonly good: readonly GoodResult[];
  readonly bad: readonly BadResult[];
}

export const STORE_SIZES = ["small", "medium", "large"] as const;
export type StoreSize = (typeof STORE_SIZES)[number];

export interface Figure {
  readonly name: string;
  readonly value: number;
}

export interface MetricContext {
  /** The build that is measured. */
  readonly build: string;
  /** A place with a synthetic brain of `size`, new for this metric. */
  brain(size: StoreSize): Promise<Place>;
  /** How often a time is taken again. */
  readonly repeats: number;
}

export interface Metric {
  readonly dimension: "cost" | "time";
  readonly title: string;
  readonly unit: ResultUnit;
  /** The sizes of the brain it is taken on. */
  readonly stores: readonly StoreSize[];
  measure(context: MetricContext): Promise<readonly Figure[]>;
}

/** What a session is started with. Paths are the ones inside its place. */
export interface SessionRequest {
  readonly place: Place;
  readonly model: string;
  /** The arguments by which the host itself enforces the ceiling. */
  readonly ceiling: readonly string[];
  readonly turns: readonly string[];
  readonly headless: boolean;
  readonly env: Readonly<Record<string, string>>;
  readonly off: readonly SwitchedOff[];
  readonly window: number | null;
  readonly turnSeconds: number;
}

/** The parts a session says it was started with. */
export interface SessionParts {
  readonly servers: readonly string[];
  readonly plugins: readonly string[];
  readonly instructions: readonly string[];
}

export interface SessionUse {
  readonly requests: number;
  readonly input: number;
  readonly cacheWrite: number;
  readonly cacheRead: number;
  readonly output: number;
}

/** What the host read of a finished session. */
export interface SessionRecord {
  /**
   * `done`: every turn ended. `error`: the session broke off. `refused`:
   * the account allows no session now, so the run stops.
   */
  readonly ended: "done" | "error" | "refused";
  readonly why?: string;
  /** What the host charged, in US dollars; `null` when it did not say. */
  readonly charge: number | null;
  readonly parts: SessionParts;
  /** The parts the run configured; any other makes the result invalid. */
  readonly expected: SessionParts;
  readonly use: SessionUse | null;
  /** Seconds the turns took, waiting for background work included. */
  readonly seconds: number;
  readonly turns: Facts["turns"];
  readonly calls: Facts["calls"];
  readonly deliveries: Facts["deliveries"];
  readonly summaries: Facts["summaries"];
  readonly notifications: Facts["notifications"];
  readonly servers: Facts["servers"];
  readonly cutHooks: Facts["cutHooks"];
}

export interface Host {
  readonly title: string;
  readonly isolation: Isolation;
  /** The arguments that make the host stop a session at `usd` US dollars. */
  ceiling(usd: number): readonly string[];
  /** Why no session of up to `seconds` can be started here, or `null`. */
  unavailable(seconds: number): string | null;
  /** Removes what a killed run of this user left outside its work folder. */
  tidy?(): void;
  /** Why the host cannot run this build, or `null`. */
  refuses?(build: string): string | null;
  /** `text` without the names of the account the host is logged in with. */
  redact?(text: string): string;
  session(request: SessionRequest): Promise<SessionRecord>;
}

export interface Model {
  readonly title: string;
  /** The id of the host file that runs it. */
  readonly host: string;
  /** The name the host knows it by. */
  readonly name: string;
}

/** A part with the file it was read from, relative to the parts folder. */
export interface Named<T> {
  readonly id: string;
  readonly path: string;
  readonly part: T;
}

export interface Parts {
  /** The folder the parts were read from. */
  readonly root: string;
  readonly scenarios: ReadonlyMap<string, Named<Scenario>>;
  readonly metrics: ReadonlyMap<string, Named<Metric>>;
  readonly hosts: ReadonlyMap<string, Named<Host>>;
  readonly models: ReadonlyMap<string, Named<Model>>;
}
