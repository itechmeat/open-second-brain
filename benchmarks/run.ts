#!/usr/bin/env bun
/**
 * Runs a level of the benchmark.
 *
 * Usage: bun benchmarks/run.ts free --build <folder> [--arm <name>]
 *          [--metric <id>]... [--repeats <n>] [--round <n>] [--work <folder>]
 *        bun benchmarks/run.ts paid --run-ceiling <usd> --session-ceiling <usd>
 *          [--plan <file>] [--base <folder>] [--candidate <folder>] [--control]
 *          [--model <id>] [--scenario <id>]... [--rounds <n>]
 *          [--sample first|confirmation] [--workers <n>] [--work <folder>] [--keep]
 *        bun benchmarks/run.ts list
 *
 * An option given here wins over the same field of the plan file. The same
 * paid command run again goes on where the last one stopped; the free
 * level is taken anew and adds its figures to the results. Exit code 1: a
 * session has no verdict; 2: nothing was started; 3: the run stopped at
 * its ceiling, at a limit of the account or at a login that ends too soon.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { RESULTS_FILE, runMetrics } from "./lib/free.ts";
import { buildFault, readPlan, Refused } from "./lib/plan.ts";
import { loadParts, PartFault, PARTS_ROOT } from "./lib/registry.ts";
import { isId } from "./lib/result.ts";
import { runSessions } from "./lib/sessions.ts";
import { defaultWork, insideRepository } from "./lib/work.ts";

const say = (line: string): void => console.log(line);

const numberOf = (name: string, value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (value.trim() === "" || !Number.isFinite(number)) throw new Refused(`--${name} is no number`);
  return number;
};

/** The number of an option that counts something. */
function countOf(name: string, value: string): number {
  const number = numberOf(name, value)!;
  if (Number.isSafeInteger(number) && number >= 1) return number;
  throw new Refused(`--${name} is no whole number above 0`);
}

function planIn(file: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch (error) {
    throw new Refused(`the plan file cannot be read: ${(error as Error).message}`);
  }
}

/** `fields` without the ones that were not given. */
const given = (fields: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

function mustRun(name: string, build: string): void {
  const fault = buildFault(build);
  if (fault !== null) throw new Refused(`the build of the arm ${name} cannot run: ${fault}`);
}

async function free(args: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      build: { type: "string" },
      arm: { type: "string", default: "base" },
      metric: { type: "string", multiple: true },
      repeats: { type: "string", default: "20" },
      round: { type: "string", default: "1" },
      work: { type: "string", default: defaultWork() },
    },
  });
  if (values.build === undefined) throw new Refused("--build <folder> is missing");
  if (insideRepository(values.work)) throw new Refused("--work lies in the repository");
  if (!isId(values.arm)) throw new Refused("--arm is no name of letters, digits, dots and dashes");
  const counts = {
    repeats: countOf("repeats", values.repeats),
    round: countOf("round", values.round),
  };
  const build = resolve(values.build);
  mustRun(values.arm, build);
  const parts = await loadParts(PARTS_ROOT);
  const lines = await runMetrics(parts, {
    work: resolve(values.work),
    metrics: values.metric ?? [...parts.metrics.keys()],
    arm: values.arm,
    build,
    ...counts,
    report: say,
  });
  say(`${lines.length} figures added to ${RESULTS_FILE}`);
  return 0;
}

async function paid(args: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      plan: { type: "string" },
      base: { type: "string" },
      candidate: { type: "string" },
      control: { type: "boolean" },
      model: { type: "string" },
      scenario: { type: "string", multiple: true },
      rounds: { type: "string" },
      sample: { type: "string" },
      workers: { type: "string" },
      work: { type: "string" },
      keep: { type: "boolean", default: false },
      "run-ceiling": { type: "string" },
      "session-ceiling": { type: "string" },
    },
  });
  const file = values.plan === undefined ? {} : planIn(values.plan);
  const plan = readPlan({
    ...file,
    ...given({
      base: values.base,
      candidate: values.candidate,
      control: values.control,
      model: values.model,
      scenarios: values.scenario,
      rounds: numberOf("rounds", values.rounds),
      sample: values.sample,
      workers: numberOf("workers", values.workers),
      work: values.work,
      runCeiling: numberOf("run-ceiling", values["run-ceiling"]),
      sessionCeiling: numberOf("session-ceiling", values["session-ceiling"]),
    }),
  });
  const parts = await loadParts(PARTS_ROOT);
  const { left, stopped } = await runSessions(parts, plan, { report: say, keep: values.keep });
  if (stopped !== null) {
    say(
      stopped === "ceiling"
        ? "stopped: another session could pass the ceiling of the run"
        : "stopped: the host starts no session with this account now; run the same command again later",
    );
    return 3;
  }
  return left > 0 ? 1 : 0;
}

async function list(): Promise<number> {
  const parts = await loadParts(PARTS_ROOT);
  for (const kind of ["scenarios", "metrics", "hosts", "models"] as const) {
    say(`${kind}:`);
    for (const { id, part } of parts[kind].values()) say(`  ${id}: ${part.title}`);
  }
  return 0;
}

const LEVELS: Readonly<Record<string, (args: readonly string[]) => Promise<number>>> = {
  free,
  paid,
  list,
};
const [level = "", ...args] = process.argv.slice(2);
try {
  const start = LEVELS[level];
  if (start === undefined) throw new Refused("name what to run: free, paid or list");
  process.exit(await start(args));
} catch (error) {
  const isOption = String((error as NodeJS.ErrnoException).code).startsWith("ERR_PARSE_ARGS");
  if (!(error instanceof Refused || error instanceof PartFault || isOption)) throw error;
  console.error((error as Error).message);
  process.exit(2);
}
