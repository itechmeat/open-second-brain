/**
 * The kept traces of the pulse model (design decision 5 of the change
 * `pulse-verification-pilot`). Each named schedule of `schedules.ts` runs
 * through the guided instance of its row's own machine on Quint's
 * TypeScript simulator, which downloads nothing and needs no solver. A run
 * must have exactly one state per step plus the initial one, and every
 * step must take the scheduled action and choices; the trace keeps the
 * row's inputs and every reader's deliveries, time and observation after
 * every step.
 *
 *   bun tests/verification/pulse/traces.ts --out <empty dir>   write every trace
 *   bun tests/verification/pulse/traces.ts --check             rederive and compare with the kept traces
 *   bun tests/verification/pulse/traces.ts --check --dir <d>   compare with the traces in <d>
 *
 * `--model <dir>` reads the model from another protocol folder (a probe on
 * a temporary copy). Exit 0 when every trace agrees, 1 on any difference or
 * refusal, 2 on a usage error.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { QUINT_CLI } from "../../../scripts/verify-models.ts";
import { checkerEnv } from "../../../scripts/verification/runner.ts";
import { inputsOf, type InputSpec } from "./dictionary.ts";
import { stepsOf, type PulseRow } from "./matrix.ts";
import { DELIVER, SCHEDULES, type Schedule } from "./schedules.ts";
import { runWithin } from "./spawn.ts";

/** The format of a kept trace. */
export const TRACE_VERSION = 1;
export const TRACE_EXTENSION = ".json";
/** How many guided runs go at once; the traces and their order do not depend on it. */
export const EXPORT_CONCURRENCY = 4;
/** How long one guided run may take. */
export const EXPORT_TIMEOUT_MS = 120_000;

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
/** The protocol folder of the model and its kept traces. */
export const PULSE_DIR = join(REPO_ROOT, "verification", "pulse");
export const KEPT_DIR = join(PULSE_DIR, "traces");

/** The module and file of a guided instance. */
const GUIDED_MODULE = "guided";
const GUIDED_FILE = "guided.qnt";
const MODEL_FILES = ["merge.qnt", "records.qnt"] as const;
const ROWS_DIR = "rows";
const ITF_FILE = "run.itf.json";

/** The metadata `--mbt` adds to every state. */
const ACTION_TAKEN = "mbt::actionTaken";
const NONDET_PICKS = "mbt::nondetPicks";
const INIT_ACTION = "init";
const SOME = "Some";
const NONE = "None";

/** A refusal or a difference, named by its trace and, where there is one, its step. */
export class TraceError extends Error {}

/** One reader after a step: what it holds, its time and its board. */
export interface ReaderState {
  readonly deliveries: ReadonlyArray<string>;
  readonly clock: number;
  readonly obs: unknown;
}

/** One state of a trace: the step that led to it and every reader after it. */
export interface TraceState {
  readonly action: string;
  readonly reader: number;
  readonly record: string;
  readonly readers: Readonly<Record<string, ReaderState>>;
}

export interface Trace {
  readonly version: number;
  readonly schedule: string;
  readonly row: PulseRow;
  readonly property: string;
  readonly maxSteps: number;
  readonly variant: string;
  readonly inputs: Readonly<Record<string, InputSpec>>;
  readonly states: ReadonlyArray<TraceState>;
}

/** One guided run: the arguments of `quint`, where it runs and the schedule it follows. */
export interface QuintRun {
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly itfPath: string;
  readonly schedule: Schedule;
}

export interface QuintOutcome {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs one guided run; the unit tests give a stand-in so that no test shard starts Quint. */
export type Exporter = (run: QuintRun) => Promise<QuintOutcome>;

/** The arguments of one guided run of `steps` steps. */
export function quintRunArguments(steps: number, itfPath: string, file: string): string[] {
  return [
    "run",
    "--backend",
    "typescript",
    "--mbt",
    "--max-samples=1",
    `--max-steps=${steps}`,
    `--out-itf=${itfPath}`,
    "--main",
    GUIDED_MODULE,
    file,
  ];
}

/** The real exporter: `quint run` under the running Bun, without a shell. */
export const quintExporter: Exporter = async (run) => {
  try {
    const done = await runWithin(
      [process.execPath, QUINT_CLI, ...run.args],
      { cwd: run.cwd, env: run.env },
      EXPORT_TIMEOUT_MS,
    );
    return { exitCode: done.exitCode, stdout: done.stdout, stderr: done.stderr };
  } catch (error) {
    return { exitCode: null, stdout: "", stderr: (error as Error).message };
  }
};

const quoted = (value: string): string => JSON.stringify(value);

/** The guided instance of a schedule's row: its own machine narrowed to the schedule. */
export function guidedModule(schedule: Schedule): string {
  const steps = schedule.steps
    .map((s) => `{ act: ${quoted(s.act)}, reader: ${s.reader}, record: ${quoted(s.record)} }`)
    .join(", ");
  return [
    `module ${GUIDED_MODULE} {`,
    `  import merge.* from "./merge"`,
    `  import ${schedule.row}Machine(rule = NO_RULE, guided = true, INITIAL = ${quoted(schedule.initial)}, SCHEDULE = [${steps}]).* from "./${ROWS_DIR}/${schedule.row}"`,
    "}",
    "",
  ].join("\n");
}

/** Every schedule name once, each naming a row step bound it fits. */
export function inventoryRefusals(schedules: ReadonlyArray<Schedule>): string[] {
  const refusals: string[] = [];
  const seen = new Set<string>();
  for (const s of schedules) {
    if (seen.has(s.name)) refusals.push(`the schedule ${s.name} is listed twice`);
    seen.add(s.name);
    if (!s.name.startsWith(`${s.row}-`))
      refusals.push(`the schedule ${s.name} does not name its row ${s.row}`);
    if (s.steps.length === 0) refusals.push(`the schedule ${s.name} has no step`);
    if (s.steps.length > stepsOf(s.row)) {
      refusals.push(
        `the schedule ${s.name} has ${s.steps.length} steps, beyond the bound ${stepsOf(s.row)}`,
      );
    }
  }
  return refusals;
}

// ---- reading a run

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** An ITF value as plain JSON: integers as numbers, maps as objects by key, sets sorted. */
export function decodeItf(value: unknown): Json {
  if (Array.isArray(value)) return value.map(decodeItf);
  if (value === null || typeof value !== "object") return value as Json;
  const object = value as Record<string, unknown>;
  if ("#bigint" in object) return Number(object["#bigint"]);
  if ("#map" in object) {
    const pairs = object["#map"] as Array<[unknown, unknown]>;
    return Object.fromEntries(pairs.map(([k, v]) => [String(decodeItf(k)), decodeItf(v)]));
  }
  if ("#set" in object) return (object["#set"] as unknown[]).map(decodeItf).toSorted();
  if ("#tup" in object) return (object["#tup"] as unknown[]).map(decodeItf);
  return Object.fromEntries(Object.entries(object).map(([k, v]) => [k, decodeItf(v)]));
}

/** The value of state variable `name` of a state, whatever module path prefixes it. */
function variable(state: Record<string, unknown>, name: string): Json {
  const key = Object.keys(state).find((k) => k === name || k.endsWith(`::${name}`));
  if (key === undefined) throw new TraceError(`the run has no variable ${name}`);
  return decodeItf(state[key]);
}

/** A nondeterministic pick as `--mbt` records it: the value, or `null` for no pick. */
function pick(picks: Record<string, unknown>, name: string): Json {
  const entry = picks[name] as { tag?: string; value?: unknown } | undefined;
  if (entry === undefined || entry.tag === NONE) return null;
  if (entry.tag !== SOME) throw new TraceError(`the pick ${name} is neither ${SOME} nor ${NONE}`);
  return decodeItf(entry.value);
}

/** The trace of `schedule` from the ITF text of its guided run, refused unless the run followed it. */
export function traceOfRun(schedule: Schedule, itfText: string): Trace {
  const where = (index: number) => `trace ${schedule.name}, state ${index}`;
  const itf = JSON.parse(itfText) as { states?: Array<Record<string, unknown>> };
  const states = itf.states ?? [];
  const wanted = schedule.steps.length + 1;
  if (states.length !== wanted) {
    throw new TraceError(
      `trace ${schedule.name}: the guided run has ${states.length} states, expected ${wanted} (an action of the schedule was not enabled)`,
    );
  }
  const out: TraceState[] = states.map((state, index) => {
    const picks = (state[NONDET_PICKS] ?? {}) as Record<string, unknown>;
    const taken = state[ACTION_TAKEN];
    const step = index === 0 ? null : schedule.steps[index - 1]!;
    const action = step === null ? INIT_ACTION : step.act;
    if (taken !== action)
      throw new TraceError(`${where(index)}: took ${String(taken)}, scheduled ${action}`);
    if (step === null) {
      if (
        pick(picks, "picked") !== schedule.initial ||
        variable(state, "choice") !== schedule.initial
      ) {
        throw new TraceError(
          `${where(index)}: started with another variant than ${schedule.initial}`,
        );
      }
    } else {
      const reader = pick(picks, "r");
      const record = pick(picks, "x");
      const wantedRecord = step.act === DELIVER ? step.record : null;
      if (reader !== step.reader || record !== wantedRecord) {
        throw new TraceError(
          `${where(index)}: chose reader ${String(reader)} and record ${String(record)}, scheduled ${step.reader} and ${String(wantedRecord)}`,
        );
      }
    }
    const deliveries = variable(state, "deliveries") as Record<string, string[]>;
    const clock = variable(state, "clock") as Record<string, number>;
    const obs = variable(state, "obs") as Record<string, Json>;
    const readers: Record<string, ReaderState> = {};
    for (const key of Object.keys(deliveries).toSorted()) {
      readers[key] = { deliveries: deliveries[key]!, clock: clock[key]!, obs: obs[key]! };
    }
    return {
      action,
      reader: variable(state, "reader") as number,
      record: variable(state, "record") as string,
      readers,
    };
  });
  return {
    version: TRACE_VERSION,
    schedule: schedule.name,
    row: schedule.row,
    property: schedule.row,
    maxSteps: stepsOf(schedule.row),
    variant: schedule.initial,
    inputs: inputsOf(schedule.row, schedule.initial),
    states: out,
  };
}

// ---- exporting

/** The trace of one schedule, from a guided run in a fresh directory under `workRoot`. */
export async function exportSchedule(
  schedule: Schedule,
  exporter: Exporter,
  modelDir: string,
  workRoot: string,
): Promise<Trace> {
  const cwd = mkdtempSync(join(workRoot, `${schedule.name}-`));
  for (const file of MODEL_FILES) cpSync(join(modelDir, file), join(cwd, file));
  mkdirSync(join(cwd, ROWS_DIR));
  cpSync(
    join(modelDir, ROWS_DIR, `${schedule.row}.qnt`),
    join(cwd, ROWS_DIR, `${schedule.row}.qnt`),
  );
  writeFileSync(join(cwd, GUIDED_FILE), guidedModule(schedule));
  const itfPath = join(cwd, ITF_FILE);
  const outcome = await exporter({
    args: quintRunArguments(schedule.steps.length, itfPath, GUIDED_FILE),
    cwd,
    env: checkerEnv(process.env),
    itfPath,
    schedule,
  });
  if (outcome.exitCode !== 0) {
    throw new TraceError(
      `trace ${schedule.name}: the guided run exited ${String(outcome.exitCode)}: ${outcome.stderr || outcome.stdout}`.trim(),
    );
  }
  if (!existsSync(itfPath))
    throw new TraceError(`trace ${schedule.name}: the guided run wrote no trace`);
  return traceOfRun(schedule, readFileSync(itfPath, "utf8"));
}

/**
 * Every trace of `schedules`, in their order, `EXPORT_CONCURRENCY` runs at a
 * time. After the first failed run no new run starts, the active ones
 * finish, and that first failure is thrown; the work directory is removed
 * on every exit, only once no run uses it.
 */
export async function exportTraces(
  schedules: ReadonlyArray<Schedule>,
  exporter: Exporter,
  modelDir: string = PULSE_DIR,
): Promise<Trace[]> {
  const refusals = inventoryRefusals(schedules);
  if (refusals.length > 0) throw new TraceError(refusals.join("; "));
  const workRoot = mkdtempSync(join(tmpdir(), "o2b-pulse-traces-"));
  try {
    const out: Trace[] = Array.from({ length: schedules.length });
    const failures: unknown[] = [];
    let next = 0;
    const worker = async (): Promise<void> => {
      while (failures.length === 0 && next < schedules.length) {
        const index = next;
        next += 1;
        try {
          // oxlint-disable-next-line no-await-in-loop -- each worker runs its runs one at a time.
          out[index] = await exportSchedule(schedules[index]!, exporter, modelDir, workRoot);
        } catch (error) {
          failures.push(error);
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(EXPORT_CONCURRENCY, schedules.length) }, worker),
    );
    if (failures.length > 0) throw failures[0];
    return out;
  } finally {
    rmSync(workRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/** The text of a kept trace. */
export const traceText = (trace: Trace): string => `${JSON.stringify(trace, null, 2)}\n`;

/** Write every trace into `dir`, which must not exist or be empty; nothing is overwritten. */
export function writeTraces(dir: string, traces: ReadonlyArray<Trace>): void {
  if (existsSync(dir) && readdirSync(dir).length > 0) {
    throw new TraceError(`${dir} is not empty; traces are written into a fresh directory only`);
  }
  mkdirSync(dir, { recursive: true });
  for (const trace of traces)
    writeFileSync(join(dir, `${trace.schedule}${TRACE_EXTENSION}`), traceText(trace));
}

// ---- comparing

/**
 * The logical name of a trace file from a native path of either platform:
 * its base name without `.json`, spelled exactly as written, or `null`
 * for a file that is not a trace.
 */
export function traceNameOf(path: string): string | null {
  const base = path.split(/[\\/]/).at(-1) ?? "";
  return base.endsWith(TRACE_EXTENSION) && base.length > TRACE_EXTENSION.length
    ? base.slice(0, -TRACE_EXTENSION.length)
    : null;
}

/** The kept traces of `dir` by name, refused when one is empty, unreadable or of an unknown version. */
export function readTraces(dir: string): Map<string, Trace> {
  if (!existsSync(dir)) throw new TraceError(`no trace directory ${dir}`);
  const kept = new Map<string, Trace>();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = traceNameOf(entry.name);
    if (!entry.isFile() || name === null) throw new TraceError(`${entry.name} is not a trace file`);
    const text = readFileSync(join(dir, entry.name), "utf8");
    if (text.trim() === "") throw new TraceError(`trace ${name} is empty`);
    const trace = JSON.parse(text) as Trace;
    if (trace.version !== TRACE_VERSION) {
      throw new TraceError(`trace ${name} has the unknown version ${String(trace.version)}`);
    }
    if (trace.schedule !== name)
      throw new TraceError(`trace ${name} names the schedule ${String(trace.schedule)}`);
    kept.set(name, trace);
  }
  return kept;
}

/** The first path at which `a` and `b` differ, or `null`; arrays by order and length, objects by key set. */
export function firstDifference(a: unknown, b: unknown, path = ""): string | null {
  if (Object.is(a, b)) return null;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
      if (i >= a.length || i >= b.length) return `${path}[${i}]`;
      const d = firstDifference(a[i], b[i], `${path}[${i}]`);
      if (d !== null) return d;
    }
    return null;
  }
  if (
    a !== null &&
    b !== null &&
    typeof a === "object" &&
    typeof b === "object" &&
    !Array.isArray(a) &&
    !Array.isArray(b)
  ) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].toSorted();
    for (const key of keys) {
      if (!(key in a) || !(key in b)) return `${path}.${key}`;
      const d = firstDifference(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
        `${path}.${key}`,
      );
      if (d !== null) return d;
    }
    return null;
  }
  return path === "" ? "(root)" : path;
}

/** Every difference between the rederived traces and the kept ones: missing, extra, or the first differing state. */
export function compareTraces(
  rederived: ReadonlyArray<Trace>,
  kept: ReadonlyMap<string, Trace>,
): string[] {
  const problems: string[] = [];
  const names = new Set(rederived.map((t) => t.schedule));
  for (const name of kept.keys())
    if (!names.has(name)) problems.push(`trace ${name} is kept but no schedule derives it`);
  for (const trace of rederived) {
    const old = kept.get(trace.schedule);
    if (old === undefined) {
      problems.push(`trace ${trace.schedule} is missing from the kept traces`);
      continue;
    }
    const { states: newStates, ...newHead } = trace;
    const { states: oldStates = [], ...oldHead } = old;
    const head = firstDifference(oldHead, newHead);
    if (head !== null) {
      problems.push(`trace ${trace.schedule}: differs at ${head}`);
      continue;
    }
    for (let i = 0; i < Math.max(newStates.length, oldStates.length); i += 1) {
      const d = firstDifference(oldStates[i], newStates[i]);
      if (d !== null) {
        const step = newStates[i] ?? oldStates[i]!;
        problems.push(
          `trace ${trace.schedule}: step ${i} (${step.action}) differs at ${d === "(root)" ? "the whole state" : d}`,
        );
        break;
      }
    }
  }
  return problems;
}

// ---- the command

interface Options {
  readonly out: string | null;
  readonly check: boolean;
  readonly dir: string;
  readonly model: string;
}

/** A usage error of the command line. */
export class UsageError extends Error {}

export function parseOptions(argv: ReadonlyArray<string>, cwd: string): Options {
  let out: string | null = null;
  let check = false;
  let dir = KEPT_DIR;
  let model = PULSE_DIR;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--check") check = true;
    else if (arg === "--out" || arg === "--dir" || arg === "--model") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--"))
        throw new UsageError(`${arg} needs a value`);
      i += 1;
      if (arg === "--out") out = resolve(cwd, value);
      else if (arg === "--dir") dir = resolve(cwd, value);
      else model = resolve(cwd, value);
    } else throw new UsageError(`unknown argument ${arg}`);
  }
  if ((out === null) === !check)
    throw new UsageError("give exactly one of --out <dir> and --check");
  return { out, check, dir, model };
}

/** Run the command; returns its exit code and the lines it reports. */
export async function runTraces(
  argv: ReadonlyArray<string>,
  exporter: Exporter = quintExporter,
  schedules: ReadonlyArray<Schedule> = SCHEDULES,
  cwd: string = process.cwd(),
): Promise<{ readonly code: number; readonly lines: string[] }> {
  let options: Options;
  try {
    options = parseOptions(argv, cwd);
  } catch (error) {
    if (error instanceof UsageError) return { code: 2, lines: [`usage: ${error.message}`] };
    throw error;
  }
  try {
    if (options.out !== null && existsSync(options.out) && readdirSync(options.out).length > 0) {
      throw new TraceError(
        `${options.out} is not empty; traces are written into a fresh directory only`,
      );
    }
    const traces = await exportTraces(schedules, exporter, options.model);
    if (options.out !== null) {
      writeTraces(options.out, traces);
      return { code: 0, lines: [`wrote ${traces.length} traces to ${options.out}`] };
    }
    const problems = compareTraces(traces, readTraces(options.dir));
    if (problems.length > 0) return { code: 1, lines: problems };
    return { code: 0, lines: [`${traces.length} traces agree with ${options.dir}`] };
  } catch (error) {
    if (error instanceof TraceError || error instanceof SyntaxError)
      return { code: 1, lines: [error.message] };
    throw error;
  }
}

if (import.meta.main) {
  const { code, lines } = await runTraces(process.argv.slice(2));
  for (const line of lines) (code === 0 ? console.log : console.error)(line);
  process.exit(code);
}
