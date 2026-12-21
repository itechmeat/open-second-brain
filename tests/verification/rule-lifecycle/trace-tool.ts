/**
 * The shared trace export and re-derivation tool used by the rule
 * lifecycle, dream owner and secret custody protocols. Each protocol
 * supplies its named schedules, its guided module text, its model copy
 * step, its schedule inventory check and its trace decoder; the shared tool
 * runs the TypeScript simulator, writes traces into a fresh directory and
 * compares re-derived traces with the kept ones as data.
 */
import {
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
import { runWithin } from "../pulse/spawn.ts";

export const TRACE_VERSION = 1;
export const TRACE_EXTENSION = ".json";
export const EXPORT_CONCURRENCY = 4;
export const EXPORT_TIMEOUT_MS = 120_000;
export const GUIDED_MODULE = "guided";
export const GUIDED_FILE = "guided.qnt";
export const ITF_FILE = "run.itf.json";
export const ACTION_TAKEN = "mbt::actionTaken";
export const NONDET_PICKS = "mbt::nondetPicks";
export const SOME = "Some";
export const NONE = "None";

export class TraceError extends Error {}

export interface TraceState {
  readonly action: string;
  readonly picks: unknown;
  readonly vars: unknown;
}

export interface Trace {
  readonly version: number;
  readonly schedule: string;
  readonly row?: string;
  readonly initial: string;
  readonly maxSteps: number;
  readonly steps: ReadonlyArray<string>;
  readonly states: ReadonlyArray<TraceState>;
}

export interface QuintRun<S = unknown> {
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly itfPath: string;
  readonly schedule: S;
}

export interface QuintOutcome {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export type Exporter<S = unknown> = (run: QuintRun<S>) => Promise<QuintOutcome>;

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

export const quintExporter = async <S>(run: QuintRun<S>): Promise<QuintOutcome> => {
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

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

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

export function pick(picks: Record<string, unknown>, name: string): Json {
  const entry = picks[name] as { tag?: string; value?: unknown } | undefined;
  if (entry === undefined || entry.tag === NONE) return null;
  if (entry.tag !== SOME) throw new TraceError(`the pick ${name} is neither ${SOME} nor ${NONE}`);
  return decodeItf(entry.value);
}

export function stateVars(state: Record<string, unknown>): Json {
  const out: Record<string, Json> = {};
  for (const key of Object.keys(state).toSorted()) {
    if (key.startsWith("mbt::")) continue;
    const short = key.includes("::") ? key.slice(key.lastIndexOf("::") + 2) : key;
    out[short] = decodeItf(state[key]);
  }
  return out;
}

export const traceText = (trace: Trace): string => `${JSON.stringify(trace, null, 2)}\n`;

export function writeTraces(dir: string, traces: ReadonlyArray<Trace>): void {
  if (existsSync(dir) && readdirSync(dir).length > 0) {
    throw new TraceError(`${dir} is not empty; traces are written into a fresh directory only`);
  }
  mkdirSync(dir, { recursive: true });
  for (const trace of traces)
    writeFileSync(join(dir, `${trace.schedule}${TRACE_EXTENSION}`), traceText(trace));
}

/** Orders names by UTF-16 code unit so the result is the same in every locale and runtime. */
function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function readTraces(dir: string): Map<string, Trace> {
  if (!existsSync(dir)) throw new TraceError(`no trace directory ${dir}`);
  const kept = new Map<string, Trace>();
  for (const entry of readdirSync(dir, { withFileTypes: true }).toSorted((a, b) =>
    compareCodeUnits(a.name, b.name),
  )) {
    if (!entry.isFile() || !entry.name.endsWith(TRACE_EXTENSION)) {
      throw new TraceError(`${entry.name} is not a trace file`);
    }
    const name = entry.name.slice(0, -TRACE_EXTENSION.length);
    const text = readFileSync(join(dir, name + TRACE_EXTENSION), "utf8");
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

export class UsageError extends Error {}

export interface Options {
  readonly out: string | null;
  readonly check: boolean;
  readonly dir: string;
  readonly model: string;
}

export function parseOptions(
  argv: ReadonlyArray<string>,
  cwd: string,
  keptDir: string,
  protocolDir: string,
): Options {
  let out: string | null = null;
  let check = false;
  let dir = keptDir;
  let model = protocolDir;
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

export interface TraceToolConfig<
  S extends {
    readonly name: string;
    readonly initial: string;
    readonly steps: ReadonlyArray<unknown>;
  },
> {
  readonly protocolDir: string;
  readonly keptDir: string;
  readonly workPrefix: string;
  readonly schedules: ReadonlyArray<S>;
  readonly guidedModule: (schedule: S) => string;
  readonly inventoryRefusals: (schedules: ReadonlyArray<S>) => string[];
  readonly traceOfRun: (schedule: S, itfText: string) => Trace;
  readonly copyModel: (modelDir: string, cwd: string, schedule: S) => void;
}

export function makeTraceTool<
  S extends {
    readonly name: string;
    readonly initial: string;
    readonly steps: ReadonlyArray<unknown>;
  },
>(config: TraceToolConfig<S>) {
  const exportSchedule = async (
    schedule: S,
    exporter: Exporter<S>,
    modelDir: string,
    workRoot: string,
  ): Promise<Trace> => {
    const cwd = mkdtempSync(join(workRoot, `${schedule.name}-`));
    config.copyModel(modelDir, cwd, schedule);
    writeFileSync(join(cwd, GUIDED_FILE), config.guidedModule(schedule));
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
    return config.traceOfRun(schedule, readFileSync(itfPath, "utf8"));
  };

  const exportTraces = async (
    schedules: ReadonlyArray<S>,
    exporter: Exporter<S>,
    modelDir: string = config.protocolDir,
  ): Promise<Trace[]> => {
    const refusals = config.inventoryRefusals(schedules);
    if (refusals.length > 0) throw new TraceError(refusals.join("; "));
    const workRoot = mkdtempSync(join(tmpdir(), config.workPrefix));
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
  };

  const runTraces = async (
    argv: ReadonlyArray<string>,
    exporter: Exporter<S> = quintExporter,
    schedules: ReadonlyArray<S> = config.schedules,
    cwd: string = process.cwd(),
  ): Promise<{ readonly code: number; readonly lines: string[] }> => {
    let options: Options;
    try {
      options = parseOptions(argv, cwd, config.keptDir, config.protocolDir);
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
  };

  return { exportSchedule, exportTraces, runTraces };
}

export function runCli(tool: {
  runTraces: (argv: ReadonlyArray<string>) => Promise<{
    readonly code: number;
    readonly lines: string[];
  }>;
}): Promise<never> {
  return tool.runTraces(process.argv.slice(2)).then(({ code, lines }) => {
    for (const line of lines) (code === 0 ? console.log : console.error)(line);
    process.exit(code);
  }) as Promise<never>;
}
