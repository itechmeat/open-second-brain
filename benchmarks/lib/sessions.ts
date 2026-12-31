/**
 * Runs the sessions of a plan and judges each. A session gets a place of
 * its own, is counted before it starts, and leaves one line for each check
 * of its scenario. A finished one is found again by those lines, so a
 * second start goes on where the first one stopped.
 */
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { collectFacts, lookBefore } from "./evidence.ts";
import type { Facts } from "./facts.ts";
import { RESULTS_FILE } from "./free.ts";
import { buildHash, partHashes, type PartHashes } from "./hashes.ts";
import { judge } from "./judge.ts";
import { openLedger, type Ledger } from "./ledger.ts";
import type { Host, Model, Named, Parts, SessionRecord } from "./parts.ts";
import { hostOf, permit, Refused, sessionsOf, type Plan, type PlannedSession } from "./plan.ts";
import {
  appendResults,
  plainNote,
  readResults,
  type FigureLine,
  type QualityLine,
  type ResultLine,
  type ResultUnit,
} from "./result.ts";
import { REPEATS } from "./rule.ts";
import { partFaults } from "./validity.ts";

const DEFAULT_TURN_SECONDS = 300;
const ATTEMPTS = 1 + REPEATS;
const LOCK = "run.lock";
/** The clock of a file system runs a little behind the one a program reads. */
const FILE_CLOCK_MS = 1000;

export interface RunOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly report?: (line: string) => void;
  /** Leaves the place of each session where it is, transcripts included. */
  readonly keep?: boolean;
  /** Milliseconds before a failed read of the board is tried again. */
  readonly pause?: number;
}

export interface Outcome {
  readonly lines: readonly ResultLine[];
  /** Sessions of the plan that have no verdict. */
  readonly left: number;
  /** What ended the run before its plan was done. */
  readonly stopped: "ceiling" | "account" | null;
}

type Base = Omit<
  QualityLine,
  "dimension" | "part" | "class" | "pulse" | "verdict" | "missed" | "note"
>;

interface Job extends PlannedSession {
  readonly key: string;
  readonly base: Base;
}

const keyOf = (line: Base): string =>
  [line.id, line.arm, line.host, line.model, line.sample, line.round, line.build, line.seed]
    .concat(line.check)
    .join(" ");

export const fill = (text: string, values: Readonly<Record<string, string>>): string =>
  text.replaceAll(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);

/** Holds the work folder for this run alone; a lock whose run is gone counts for nothing. */
function lock(work: string): () => void {
  const file = join(work, LOCK);
  mkdirSync(work, { recursive: true });
  for (let tries = 0; ; tries += 1) {
    try {
      const handle = openSync(file, "wx");
      writeFileSync(handle, String(process.pid));
      closeSync(handle);
      return () => rmSync(file, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || tries > 0) throw error;
      const owner = Number(readFileSync(file, "utf8"));
      if (owner > 0 && isAlive(owner)) throw new Refused("another run uses this --work folder");
      rmSync(file, { force: true });
    }
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

const longestOf = (sessions: readonly PlannedSession[]): number =>
  Math.max(
    0,
    ...sessions.map(
      ({ scenario: { part } }) => part.turns.length * (part.turnSeconds ?? DEFAULT_TURN_SECONDS),
    ),
  );

const redacted = (host: Host, text: string): string => host.redact?.(text) ?? text;

/**
 * Takes the names of the account out of every file of a place that is kept.
 * What the seed left untouched since before `since` was made without the
 * account. It is not read: a compiled tool among it would hold up the
 * sessions beside this one for seconds. A file they cannot be taken out of
 * is removed; returns how many were, and how many could not be.
 */
function redactFolder(host: Host, folder: string, since: number) {
  let removed = 0;
  let left = 0;
  if (host.redact === undefined) return { removed, left };
  for (const name of readdirSync(folder, { recursive: true })) {
    const path = join(folder, String(name));
    const found = lstatSync(path);
    if (!found.isFile() || found.mtimeMs < since) continue;
    try {
      const text = readFileSync(path, "utf8");
      const without = host.redact(text);
      if (without !== text) writeFileSync(path, without);
    } catch {
      try {
        rmSync(path, { force: true });
        removed += 1;
      } catch {
        left += 1;
      }
    }
  }
  return { removed, left };
}

function verdictLines({ scenario, checks, base }: Job, host: Host, facts: Facts): QualityLine[] {
  return checks.map((check) => {
    const { passed, missed, note } = judge(check, facts);
    return {
      dimension: "quality",
      ...base,
      part: check.id,
      class: scenario.part.class,
      pulse: scenario.part.pulse ?? false,
      verdict: passed ? "pass" : "fail",
      missed,
      note: plainNote(redacted(host, note)),
    };
  });
}

function withoutVerdict({ scenario, checks, base }: Job, why: readonly string[]): QualityLine[] {
  return checks.map((check) => ({
    dimension: "quality",
    ...base,
    part: check.id,
    class: scenario.part.class,
    pulse: scenario.part.pulse ?? false,
    verdict: "none",
    missed: why.map(plainNote),
    note: "",
  }));
}

function figureLines({ base }: Job, { use, seconds }: SessionRecord): FigureLine[] {
  const figure = (
    dimension: "cost" | "time",
    part: string,
    unit: ResultUnit,
    value: number,
  ): FigureLine => ({ dimension, ...base, part: `session/${part}`, unit, value });
  return [
    figure("time", "seconds", "s", seconds),
    ...(use === null
      ? []
      : [
          figure("cost", "requests", "requests", use.requests),
          figure("cost", "input", "tokens", use.input),
          figure("cost", "cache-write", "tokens", use.cacheWrite),
          figure("cost", "cache-read", "tokens", use.cacheRead),
          figure("cost", "output", "tokens", use.output),
        ]),
  ];
}

class Run {
  readonly lines: ResultLine[] = [];
  readonly #ledger: Ledger;
  #sessions = 0;

  constructor(
    readonly plan: Plan,
    readonly ceilings: { readonly run: number; readonly session: number },
    readonly host: Host,
    readonly model: Named<Model>,
    readonly options: RunOptions,
  ) {
    this.#ledger = openLedger(plan.work);
  }

  hasRoom(): boolean {
    return this.#ledger.counted() + this.ceilings.session <= this.ceilings.run;
  }

  /** One session from its seed to its lines; `null` when the account allows none now. */
  async session(job: Job, reservation: number): Promise<QualityLine[] | null> {
    const { scenario, arm, round } = job;
    const { part } = scenario;
    this.#sessions += 1;
    const name = `${scenario.id}-${arm.name}-${round}-${process.pid}-${this.#sessions}`;
    const outside = join(this.plan.work, "sessions", name);
    mkdirSync(outside, { recursive: true });
    let launched = false;
    let since = 0;
    try {
      const place = this.host.isolation.enter(outside, arm.build);
      const seeded = await part.seed.prepare(place);
      const before = lookBefore(place);
      since = before.at - FILE_CLOCK_MS;
      launched = true;
      const record = await this.host.session({
        place,
        model: this.model.part.name,
        ceiling: this.host.ceiling(this.ceilings.session),
        turns: part.turns.map((turn) => fill(turn, seeded)),
        headless: part.headless ?? false,
        env: { ...part.env, ...arm.env },
        off: part.off ?? [],
        window: part.window ?? null,
        turnSeconds: part.turnSeconds ?? DEFAULT_TURN_SECONDS,
      });
      if (record.charge !== null) this.#ledger.charge(reservation, record.charge);
      const why = redacted(this.host, record.why ?? "");
      if (record.ended === "refused") {
        this.options.report?.(`the account allows no session now: ${why}`);
        return null;
      }
      const faults = record.ended === "error" ? [why || "the session broke off"] : [];
      faults.push(...partFaults(record));
      if (faults.length > 0) return withoutVerdict(job, faults);
      const facts = await collectFacts(place, part, record, seeded, before, this.options.pause);
      this.#remember(name, facts);
      const lines = verdictLines(job, this.host, facts);
      this.#write([...lines, ...figureLines(job, record)]);
      return lines;
    } catch (error) {
      // Nothing was started, so nothing was charged.
      if (!launched) this.#ledger.charge(reservation, 0);
      return withoutVerdict(job, [redacted(this.host, (error as Error).message)]);
    } finally {
      try {
        if (this.options.keep === true) this.#clean(name, outside, since);
        else rmSync(outside, { recursive: true, force: true });
      } catch (error) {
        const { message } = error as Error;
        this.options.report?.(
          `the place ${name} is left as it is and may name the account: ${message}`,
        );
      }
    }
  }

  /** Reserves the ceiling of one session and runs it, or says that there is no room. */
  async start(job: Job): Promise<"ceiling" | "account" | null> {
    if (!this.hasRoom()) return "ceiling";
    const reservation = this.#ledger.reserve(job.key, this.ceilings.session);
    const lines = await this.session(job, reservation);
    if (lines === null) return "account";
    if (lines.some((line) => line.verdict === "none")) this.#write(lines);
    const said = lines.map(({ part, verdict, missed }) =>
      [part, verdict, missed.join(", ")].filter((word) => word !== "").join(" "),
    );
    this.options.report?.(`${job.scenario.id} ${job.arm.name} ${job.round}: ${said.join("; ")}`);
    return null;
  }

  #clean(name: string, outside: string, since: number): void {
    const { removed, left } = redactFolder(this.host, outside, since);
    const tell = (count: number, what: string): void => {
      if (count === 0) return;
      const files = `${count} ${count === 1 ? "file" : "files"} of the place ${name}`;
      this.options.report?.(`${files} ${what}`);
    };
    tell(removed, "removed: the names of the account could not be taken out");
    tell(left, "may still name the account: neither cleaned nor removed");
  }

  #write(lines: readonly ResultLine[]): void {
    appendResults(join(this.plan.work, RESULTS_FILE), lines);
    this.lines.push(...lines);
  }

  /** Keeps what was judged, so that a failure can be read without its place. */
  #remember(name: string, facts: Facts): void {
    const folder = join(this.plan.work, "facts");
    mkdirSync(folder, { recursive: true });
    const text = redacted(this.host, JSON.stringify(facts, null, 1));
    writeFileSync(join(folder, `${name}.json`), text, { mode: 0o600 });
  }
}

/** The sessions that still need a verdict and have an attempt left. */
function openJobs(jobs: readonly Job[], work: string): { again: Job[]; left: number } {
  const verdicts = new Set<string>();
  const attempts = new Map<string, number>();
  const lines = readResults(join(work, RESULTS_FILE));
  for (const line of lines) {
    if (line.dimension !== "quality") continue;
    const key = `${keyOf(line)} ${line.part}`;
    if (line.verdict !== "none") verdicts.add(key);
    else attempts.set(key, (attempts.get(key) ?? 0) + 1);
  }
  const unjudged = ({ key, checks }: Job): string[] =>
    checks.map((check) => `${key} ${check.id}`).filter((one) => !verdicts.has(one));
  const open = jobs.filter((job) => unjudged(job).length > 0);
  const hasTry = (job: Job): boolean =>
    unjudged(job).some((one) => (attempts.get(one) ?? 0) < ATTEMPTS);
  return { again: open.filter(hasTry), left: open.length };
}

function jobsOf(parts: Parts, plan: Plan, model: Named<Model>): Job[] {
  const builds = new Map(plan.arms.map((arm) => [arm.build, buildHash(arm.build)]));
  const hashes = new Map<string, PartHashes>();
  return sessionsOf(parts, plan).map((session) => {
    const { scenario, arm, round } = session;
    const own = hashes.get(scenario.id) ?? partHashes(join(parts.root, scenario.path), parts.root);
    hashes.set(scenario.id, own);
    const base: Base = {
      id: scenario.id,
      arm: arm.name,
      host: model.part.host,
      model: model.id,
      round,
      sample: plan.sample,
      build: builds.get(arm.build)!,
      ...own,
    };
    return { ...session, base, key: keyOf(base) };
  });
}

/** Runs what is left of `plan`, or throws a `Refused` before anything starts. */
export async function runSessions(
  parts: Parts,
  plan: Plan,
  options: RunOptions = {},
): Promise<Outcome> {
  const { host, model } = hostOf(parts, plan);
  host.tidy?.();
  const ceilings = permit(
    plan,
    host,
    options.env ?? process.env,
    longestOf(sessionsOf(parts, plan)),
  );
  const jobs = jobsOf(parts, plan, model);
  const unlock = lock(plan.work);
  try {
    const run = new Run(plan, ceilings, host, model, options);
    let stopped: Outcome["stopped"] = null;
    for (;;) {
      const { again, left } = openJobs(jobs, plan.work);
      options.report?.(`${jobs.length - left} of ${jobs.length} sessions have a verdict`);
      if (again.length === 0 || stopped !== null) return { lines: run.lines, left, stopped };
      const queue = [...again];
      const faults: unknown[] = [];
      const work = async (): Promise<void> => {
        while (stopped === null && faults.length === 0) {
          const job = queue.shift();
          if (job === undefined) return;
          try {
            // oxlint-disable-next-line no-await-in-loop -- a worker runs one session at a time
            stopped = (await run.start(job)) ?? stopped;
          } catch (error) {
            // The sessions beside this one were paid for and end first.
            faults.push(error);
          }
        }
      };
      // oxlint-disable-next-line no-await-in-loop -- the next pass repeats what this one left open
      await Promise.all(Array.from({ length: plan.workers }, work));
      if (faults.length > 0) throw faults[0];
    }
  } finally {
    unlock();
  }
}
