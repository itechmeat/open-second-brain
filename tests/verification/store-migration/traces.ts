/**
 * The kept traces of the store migration model. Each schedule of
 * `schedules.ts` runs through the guided instance of its row's machine on
 * Quint's TypeScript simulator, which downloads nothing and needs no solver.
 * A run must have exactly one state per scheduled action plus the initial
 * one, and every step must take the scheduled action.
 *
 *   bun tests/verification/store-migration/traces.ts --out <empty dir>   write every trace
 *   bun tests/verification/store-migration/traces.ts --check             rederive and compare with the kept traces
 *   bun tests/verification/store-migration/traces.ts --check --dir <d>   compare with the traces in <d>
 *
 * Exit 0 when every trace agrees, 1 on any difference or refusal, 2 on a
 * usage error.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { QUINT_CLI } from "../../../scripts/verify-models.ts";
import { checkerEnv } from "../../../scripts/verification/runner.ts";
import { runWithin } from "../pulse/spawn.ts";
import { BOUNDS, SCHEDULES, type Schedule } from "./schedules.ts";
import {
  compareTraces,
  KEPT_DIR,
  readTraces,
  REPO_ROOT,
  STORE_MIGRATION_DIR,
  traceText,
  TraceError,
  TRACE_EXTENSION,
  TRACE_VERSION,
  type Json,
  type Trace,
  type TraceState,
} from "./trace-files.ts";

export {
  compareTraces,
  firstDifference,
  KEPT_DIR,
  readTraces,
  REPO_ROOT,
  STORE_MIGRATION_DIR,
  traceText,
  TraceError,
  TRACE_EXTENSION,
  TRACE_VERSION,
} from "./trace-files.ts";
export type { Json, Trace, TraceState } from "./trace-files.ts";

export const EXPORT_CONCURRENCY = 4;
export const EXPORT_TIMEOUT_MS = 120_000;

const GUIDED_MODULE = "guided";
const GUIDED_FILE = "guided.qnt";
const ROWS_DIR = "rows";
const ITF_FILE = "run.itf.json";
const ACTION_TAKEN = "mbt::actionTaken";
const INIT_ACTION = "init";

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

export type Exporter = (run: QuintRun) => Promise<QuintOutcome>;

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

export function guidedModule(schedule: Schedule): string {
  const steps = schedule.steps
    .map((s) => `{ act: ${quoted(s.act)}, choice: ${quoted(s.choice)} }`)
    .join(", ");
  return [
    `module ${GUIDED_MODULE} {`,
    `  import ${schedule.row}Machine(rule = "none", guided = true, INITIAL = ${quoted(schedule.initial)}, SCHEDULE = [${steps}]).* from "./${ROWS_DIR}/${schedule.row}"`,
    "}",
    "",
  ].join("\n");
}

export function inventoryRefusals(schedules: ReadonlyArray<Schedule>): string[] {
  const refusals: string[] = [];
  const seen = new Set<string>();
  for (const s of schedules) {
    if (seen.has(s.name)) refusals.push(`the schedule ${s.name} is listed twice`);
    seen.add(s.name);
    if (s.steps.length === 0) refusals.push(`the schedule ${s.name} has no step`);
    if (s.steps.length > s.maxSteps) {
      refusals.push(
        `the schedule ${s.name} has ${s.steps.length} steps, beyond the bound ${s.maxSteps}`,
      );
    }
    if (BOUNDS[s.row] !== s.maxSteps) {
      refusals.push(`the schedule ${s.name} carries another bound than the row's`);
    }
  }
  return refusals;
}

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

function variable(state: Record<string, unknown>, name: string): Json {
  const key = Object.keys(state).find((k) => k === name || k.endsWith(`::${name}`));
  if (key === undefined) throw new TraceError(`the run has no variable ${name}`);
  return decodeItf(state[key]);
}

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
    const taken = state[ACTION_TAKEN];
    const scheduled =
      index === 0 ? { act: INIT_ACTION, choice: schedule.initial } : schedule.steps[index - 1]!;
    if (taken !== scheduled.act) {
      throw new TraceError(`${where(index)}: took ${String(taken)}, scheduled ${scheduled.act}`);
    }
    const picked = variable(state, "choice");
    if (picked !== scheduled.choice) {
      throw new TraceError(
        `${where(index)}: chose ${String(picked)}, scheduled ${JSON.stringify(scheduled.choice)}`,
      );
    }
    const vars: Record<string, Json> = {};
    for (const name of schedule.variables) vars[name] = variable(state, name);
    return { action: scheduled.act, choice: scheduled.choice, vars };
  });
  return {
    version: TRACE_VERSION,
    schedule: schedule.name,
    row: schedule.row,
    maxSteps: schedule.maxSteps,
    initial: schedule.initial,
    steps: schedule.steps,
    states: out,
  };
}

export async function exportSchedule(
  schedule: Schedule,
  exporter: Exporter,
  modelDir: string,
  workRoot: string,
): Promise<Trace> {
  const cwd = mkdtempSync(join(workRoot, `${schedule.name}-`));
  mkdirSync(join(cwd, ROWS_DIR));
  cpSync(
    join(modelDir, ROWS_DIR, `${schedule.row}.qnt`),
    join(cwd, ROWS_DIR, `${schedule.row}.qnt`),
  );
  cpSync(join(modelDir, ROWS_DIR, "domain.qnt"), join(cwd, ROWS_DIR, "domain.qnt"));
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

export async function exportTraces(
  schedules: ReadonlyArray<Schedule>,
  exporter: Exporter,
  modelDir: string = STORE_MIGRATION_DIR,
): Promise<Trace[]> {
  const refusals = inventoryRefusals(schedules);
  if (refusals.length > 0) throw new TraceError(refusals.join("; "));
  const workRoot = mkdtempSync(join(tmpdir(), "o2b-store-migration-traces-"));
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

/** Refuse a destination that is no directory, or one that already holds files. */
function requireFreshDirectory(dir: string): void {
  if (!existsSync(dir)) return;
  if (!statSync(dir).isDirectory()) {
    throw new TraceError(
      `${dir} is not a directory; traces are written into a fresh directory only`,
    );
  }
  if (readdirSync(dir).length > 0) {
    throw new TraceError(`${dir} is not empty; traces are written into a fresh directory only`);
  }
}

export function writeTraces(dir: string, traces: ReadonlyArray<Trace>): void {
  requireFreshDirectory(dir);
  mkdirSync(dir, { recursive: true });
  for (const trace of traces)
    writeFileSync(join(dir, `${trace.schedule}${TRACE_EXTENSION}`), traceText(trace));
}

interface Options {
  readonly out: string | null;
  readonly check: boolean;
  readonly dir: string;
  readonly model: string;
}

export class UsageError extends Error {}

export function parseOptions(argv: ReadonlyArray<string>, cwd: string): Options {
  let out: string | null = null;
  let check = false;
  let dir = KEPT_DIR;
  let model = STORE_MIGRATION_DIR;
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
    if (options.out !== null) requireFreshDirectory(options.out);
    const traces = await exportTraces(schedules, exporter, options.model);
    if (options.out !== null) {
      writeTraces(options.out, traces);
      return { code: 0, lines: [`wrote ${traces.length} traces to ${options.out}`] };
    }
    const problems = compareTraces(traces, readTraces(options.dir));
    if (problems.length > 0) return { code: 1, lines: problems };
    return { code: 0, lines: [`${traces.length} traces agree with ${options.dir}`] };
  } catch (error) {
    if (error instanceof TraceError || error instanceof SyntaxError) {
      return { code: 1, lines: [error.message] };
    }
    throw error;
  }
}

if (import.meta.main) {
  const { code, lines } = await runTraces(process.argv.slice(2));
  for (const line of lines) (code === 0 ? console.log : console.error)(line);
  process.exit(code);
}
