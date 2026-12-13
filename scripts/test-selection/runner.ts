/**
 * Runs one slice of an affected plan with the pinned runner: exact paths
 * as separate arguments, in as many bounded invocations as the platform's
 * command length allows, every batch run even after a failure, and each
 * batch's JUnit report and timings kept apart so nothing is counted twice
 * or lost.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "./plan.ts";

/** Windows' limit on one command line, in UTF-16 code units. */
export const WINDOWS_COMMAND_LIMIT = 32_767;
/** Linux's limit on one argument string. */
export const POSIX_ARGUMENT_LIMIT = 131_072;
/** A margin for what the runner adds to the command line it starts. */
const MARGIN = 2_048;

/** The encoded length one argument adds to a command line on `platform`. */
export function argumentCost(argument: string, platform: NodeJS.Platform): number {
  if (platform === "win32") {
    // Quoted, with every quote and backslash run before it escaped, and a separating space.
    return argument.length + 3 + (argument.match(/["\\]/g)?.length ?? 0);
  }
  return Buffer.byteLength(argument, "utf8") + 1;
}

/** The command length budget for one invocation on `platform`. */
export function commandBudget(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv = process.env,
): number {
  if (platform === "win32") return WINDOWS_COMMAND_LIMIT - MARGIN;
  const argMax = Number(Bun.spawnSync(["getconf", "ARG_MAX"]).stdout.toString().trim()) || 131_072;
  const envBytes = Object.entries(env).reduce(
    (sum, [key, value]) => sum + Buffer.byteLength(`${key}=${value ?? ""}`) + 1 + 8,
    0,
  );
  return Math.max(4_096, argMax - envBytes - MARGIN);
}

/**
 * Split `files` into batches whose whole command (`fixed` arguments plus
 * the files, each `./<path>`) stays within `budget`. A single file over the
 * budget cannot run safely and throws.
 */
export function batchFiles(
  fixed: ReadonlyArray<string>,
  files: ReadonlyArray<string>,
  budget: number,
  platform: NodeJS.Platform,
): string[][] {
  const base = fixed.reduce((sum, arg) => sum + argumentCost(arg, platform), 0);
  const batches: string[][] = [];
  let current: string[] = [];
  let used = base;
  for (const file of files) {
    const arg = `./${file}`;
    const cost = argumentCost(arg, platform);
    if (platform !== "win32" && Buffer.byteLength(arg) >= POSIX_ARGUMENT_LIMIT)
      throw new Error(`${file} is longer than one argument may be`);
    if (base + cost > budget) throw new Error(`${file} does not fit one command line`);
    if (used + cost > budget && current.length > 0) {
      batches.push(current);
      current = [];
      used = base;
    }
    current.push(file);
    used += cost;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export interface RunOptions {
  readonly files: ReadonlyArray<string>;
  readonly junitDir: string;
  readonly timingsIn: string | null;
  readonly timingsOut: string;
  readonly extra: ReadonlyArray<string>;
  readonly budget: number;
  readonly platform: NodeJS.Platform;
  readonly bun: string;
  readonly cwd: string;
}

export interface RunResult {
  readonly exitCode: number;
  readonly batches: number;
  readonly observed: string[];
  readonly failedBatches: number[];
}

/** The test files a JUnit report names, as repository paths. */
export function junitFiles(xml: string): string[] {
  const out: string[] = [];
  for (const match of xml.matchAll(/<testsuite\b[^>]*\bname="([^"]*)"/g)) {
    const name = decodeXml(match[1]!).replaceAll("\\", "/").replace(/^\.\//, "");
    if (name.endsWith(".test.ts")) out.push(name);
  }
  return out;
}

function decodeXml(text: string): string {
  return text
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replaceAll("&amp;", "&");
}

/** Run every batch; the first failing batch's code is the result. */
export function runSlice(options: RunOptions): RunResult {
  mkdirSync(options.junitDir, { recursive: true });
  const fixedFor = (n: number): string[] => [
    options.bun,
    "test",
    ...options.extra,
    "--reporter=junit",
    `--reporter-outfile=${join(options.junitDir, `batch-${n}.xml`)}`,
    `--timings=${join(options.junitDir, `timings-${n}.json`)}`,
    ...(options.timingsIn === null ? [] : [`--timings=${options.timingsIn}`]),
    "--update-timings",
    "--shard=1/1",
  ];
  const batches = batchFiles(fixedFor(9999), options.files, options.budget, options.platform);
  const merged: Record<string, number> = {};
  const observed: string[] = [];
  const failed: number[] = [];
  let exitCode = 0;
  for (const [index, batch] of batches.entries()) {
    const n = index + 1;
    const timings = join(options.junitDir, `timings-${n}.json`);
    writeFileSync(timings, `${JSON.stringify({ version: 1, files: {} })}\n`);
    const proc = Bun.spawnSync([...fixedFor(n), ...batch.map((file) => `./${file}`)], {
      cwd: options.cwd,
      stdout: "inherit",
      stderr: "inherit",
      env: process.env,
    });
    const code = proc.exitCode ?? 1;
    if (code !== 0) {
      failed.push(n);
      if (exitCode === 0) exitCode = code;
    }
    const report = join(options.junitDir, `batch-${n}.xml`);
    if (existsSync(report)) observed.push(...junitFiles(readFileSync(report, "utf8")));
    else if (exitCode === 0) exitCode = 1;
    try {
      const fresh = JSON.parse(readFileSync(timings, "utf8")) as { files?: Record<string, number> };
      for (const [key, value] of Object.entries(fresh.files ?? {}))
        merged[key.replaceAll("\\", "/")] = value;
    } catch {
      // A batch that wrote no timings contributes none; its report still decides coverage.
    }
  }
  // Only what the batches measured: a staged timings input is never counted as execution.
  writeFileSync(options.timingsOut, `${JSON.stringify({ version: 1, files: merged }, null, 2)}\n`);
  writeFileSync(
    join(options.junitDir, "observed.txt"),
    observed.map((file) => `${file}\n`).join(""),
  );
  return {
    exitCode,
    batches: batches.length,
    observed: observed.toSorted(compareCodeUnits),
    failedBatches: failed,
  };
}
