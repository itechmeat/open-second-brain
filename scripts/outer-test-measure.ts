#!/usr/bin/env bun
/**
 * How often the tests start a process, and how much of the outer tests
 * repeats what the core tests already assert.
 *
 * The measure reads the test tree of the working directory as text. A
 * test file starts a process when its text holds a start token, asks
 * `runCli` for a child (`subprocess: true`, or a `stdin` text), or imports,
 * directly or through other helper files, a helper file whose text holds
 * a start token. It reports the starting files by rule and by area, the
 * share of the recorded test time they take on Linux and on Windows (the
 * timing files of the CI shards), and an estimate of the outer tests (the
 * CLI and MCP suites) that repeat their core pair, scaled from a judged
 * sample.
 *
 * The rules are text rules on purpose: the number means the same on every
 * tree. A start token in a comment counts, and a process started through
 * a name the rules do not know is missed.
 *
 * Every path is relative to the root with forward slashes and every list
 * is sorted by code unit, and a carriage return before a line feed
 * changes nothing, so the report of one tree is the same on Linux and on
 * Windows, the date apart.
 *
 * Usage:
 *   bun run outer-tests:measure           # print the report
 *   bun run outer-tests:measure --write   # record it in the baseline file
 *
 * Exit codes:
 *   0  the report was printed or recorded
 *   1  an input is invalid (a timing file, an excluded helper, the
 *      previous baseline): one line per problem on stderr, nothing on
 *      stdout, no baseline written
 *   2  an unknown argument
 *
 * The baseline is a dated record of one tree. Nothing compares it with a
 * fresh measurement, so a later change that adds a test does not touch it;
 * a sample entry keeps the verdict written after reading both of its
 * files only while its pair stays the same.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";

/** The record file, relative to the root. */
export const BASELINE_PATH = ".github/outer-test-baseline.json";

/** The timing files of the CI shards, relative to the root. */
export const TIMING_PATHS = Object.freeze({
  linux: ".github/linux-test-timings.json",
  windows: ".github/windows-test-timings.json",
});

/** The identifiers that start a process when called. */
export const START_TOKENS: ReadonlyArray<string> = Object.freeze([
  "Bun.spawn(",
  "Bun.spawnSync(",
  "spawn(",
  "spawnSync(",
  "execFileSync(",
  "execSync(",
  "execFile(",
  "fork(",
  "spawnWithLimit(",
]);

const START_TOKEN_RE = new RegExp(
  `(?<![A-Za-z0-9_$])(?:${START_TOKENS.map((t) => t.slice(0, -1).replace(".", "\\.")).join("|")})\\(`,
);

/**
 * Helper files whose start token is not counted for the files that import
 * them, and are not followed, each with the reason.
 */
export const NOT_STARTERS: Readonly<Record<string, string>> = Object.freeze({
  "tests/helpers/run-cli.ts":
    "Its callers start a child through the options the rules subprocess and stdin count, or through spawnWithLimit, a start token.",
  "tests/helpers/windows-process-probe.ts":
    "Windows diagnostics for a stalled child. Tests reach the probe through tests/helpers/cli-timeout.ts for a timeout constant.",
});

/** The shortest reason an excluded helper may carry. */
export const MIN_REASON_LENGTH = 20;

/** The largest sample of candidates that is judged. */
export const SAMPLE_SIZE = 20;

export const RULES = ["direct", "subprocess", "stdin", "helper"] as const;
export type Rule = (typeof RULES)[number];

export const AREAS = ["cli", "mcp", "hooks", "core", "other"] as const;
export type Area = (typeof AREAS)[number];

export const VERDICTS = ["repeats", "mixed", "surface", "unjudged"] as const;
export type Verdict = (typeof VERDICTS)[number];

const NAME_KEY_SUFFIXES = ["-cli", "-tool", "-tools", "-mcp", "-verb", "-command", "-reach"];

export interface PlatformTime {
  readonly listed: number;
  readonly unlisted: number;
  readonly total_ms: number;
  readonly starting_ms: number;
  readonly share: number;
}

export interface SampleEntry {
  readonly outer: string;
  readonly core: string;
  readonly verdict: Verdict;
  readonly reason: string;
}

export interface Report {
  readonly version: 1;
  readonly measured: string;
  readonly files: {
    readonly tests: number;
    readonly starting: number;
    readonly share: number;
    readonly by_rule: Record<Rule, number>;
    readonly stdin_only: number;
    readonly by_area: Record<Area, { readonly tests: number; readonly starting: number }>;
  };
  readonly time: { readonly linux: PlatformTime; readonly windows: PlatformTime };
  readonly repeat: {
    readonly outer: number;
    readonly candidates: ReadonlyArray<readonly [string, string]>;
    readonly sample: ReadonlyArray<SampleEntry>;
    readonly judged: { readonly repeats: number; readonly mixed: number; readonly surface: number };
    readonly estimate: { readonly low: number; readonly high: number } | null;
  };
}

/** Everything the measure reads, as the tree gave it. */
export interface MeasureInput {
  /** Every `.ts` file under `tests/`, by path relative to the root. */
  readonly texts: ReadonlyMap<string, string>;
  /** The text of each timing file, or null when it is missing. */
  readonly timings: { readonly linux: string | null; readonly windows: string | null };
  /** The text of the previous baseline, or null when there is none. */
  readonly previous: string | null;
  /** The UTC day of the measure, `YYYY-MM-DD`. */
  readonly date: string;
  /** The excluded helpers (default {@link NOT_STARTERS}). */
  readonly notStarters?: Readonly<Record<string, string>>;
}

export type MeasureOutcome =
  | { readonly ok: true; readonly report: Report }
  | { readonly ok: false; readonly problems: ReadonlyArray<string> };

/** A path relative to the root with forward slashes. */
export function normalPath(path: string): string {
  return path.replaceAll("\\", "/");
}

/** A text with every carriage return before a line feed dropped. */
function normalText(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function isTestFile(path: string): boolean {
  return path.startsWith("tests/") && path.endsWith(".test.ts");
}

export function isHelperFile(path: string): boolean {
  return path.startsWith("tests/") && path.endsWith(".ts") && !path.endsWith(".test.ts");
}

export function hasStartToken(text: string): boolean {
  return START_TOKEN_RE.test(text);
}

export function areaOf(path: string): Area {
  const second = path.split("/")[1];
  return second === "cli" || second === "mcp" || second === "hooks" || second === "core"
    ? second
    : "other";
}

/** The relative imports of a file, resolved to paths relative to the root. */
export function importsOf(path: string, text: string): ReadonlyArray<string> {
  const dir = posix.dirname(path);
  const found: string[] = [];
  const forms = [
    /\bfrom\s*(["'])(\.{1,2}\/[^"'\n]*)\1/g,
    /\bimport\s*\(\s*(["'])(\.{1,2}\/[^"'\n]*)\1\s*\)/g,
  ];
  for (const form of forms) {
    for (const match of text.matchAll(form)) {
      found.push(posix.normalize(posix.join(dir, match[2] as string)));
    }
  }
  return found;
}

/**
 * The name key of a test file: its base name without `.test.ts`, then
 * without a leading `brain-`, then without one trailing suffix of the
 * surfaces.
 */
export function nameKey(path: string): string {
  let key = posix.basename(path).replace(/\.test\.ts$/, "");
  if (key.startsWith("brain-")) key = key.slice("brain-".length);
  for (const suffix of NAME_KEY_SUFFIXES) {
    if (key.endsWith(suffix)) return key.slice(0, -suffix.length);
  }
  return key;
}

/** The positions of the sample among `n` candidates in path order. */
export function samplePositions(n: number): ReadonlyArray<number> {
  if (n <= SAMPLE_SIZE) return Array.from({ length: n }, (_, i) => i);
  return Array.from({ length: SAMPLE_SIZE }, (_, i) => Math.floor((i * n) / SAMPLE_SIZE));
}

/** The repetition estimate of `n` candidates from the verdicts of the sample. */
export function estimateOf(
  n: number,
  sample: ReadonlyArray<{ readonly verdict: Verdict }>,
): { readonly low: number; readonly high: number } | null {
  const size = sample.length;
  if (size === 0) return { low: 0, high: 0 };
  if (sample.some((entry) => entry.verdict === "unjudged")) return null;
  const repeats = sample.filter((entry) => entry.verdict === "repeats").length;
  const mixed = sample.filter((entry) => entry.verdict === "mixed").length;
  return {
    low: Math.round((n * repeats) / size),
    high: Math.round((n * (repeats + mixed)) / size),
  };
}

/** A share rounded to three decimals, 0 for a zero divisor. */
export function shareOf(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 1000) / 1000;
}

/** The problems of the excluded helpers, one per invalid entry, naming its key. */
export function notStarterProblems(
  notStarters: Readonly<Record<string, string>>,
  texts: ReadonlyMap<string, string>,
): ReadonlyArray<string> {
  const problems: string[] = [];
  for (const [key, reason] of Object.entries(notStarters).toSorted(([a], [b]) =>
    byCodeUnit(a, b),
  )) {
    const text = texts.get(key);
    if (!isHelperFile(key) || text === undefined) {
      problems.push(`NOT_STARTERS: ${key} is no helper file of the tree`);
    } else if (!hasStartToken(text)) {
      problems.push(`NOT_STARTERS: ${key} holds no start token, so its entry is stale`);
    }
    if (reason.length < MIN_REASON_LENGTH) {
      problems.push(
        `NOT_STARTERS: ${key} has a reason shorter than ${MIN_REASON_LENGTH} characters`,
      );
    }
  }
  return problems;
}

/** A timing file read into its map, or the one problem that names it. */
export function readTimings(
  path: string,
  text: string | null,
): { readonly files: ReadonlyMap<string, number> } | { readonly problem: string } {
  if (text === null) return { problem: `${path}: the timing file is missing` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { problem: `${path}: not JSON (${(err as Error).message})` };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { problem: `${path}: not a JSON object` };
  }
  const record = parsed as Record<string, unknown>;
  if (record["version"] !== 1) {
    return { problem: `${path}: version is ${JSON.stringify(record["version"])}, expected 1` };
  }
  const files = record["files"];
  if (typeof files !== "object" || files === null || Array.isArray(files)) {
    return { problem: `${path}: "files" is not an object of paths to milliseconds` };
  }
  const out = new Map<string, number>();
  const bad: string[] = [];
  for (const [key, value] of Object.entries(files as Record<string, unknown>)) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      out.set(normalPath(key), value);
    } else {
      bad.push(key);
    }
  }
  if (bad.length > 0) {
    return {
      problem:
        `${path}: ${bad.length} duration(s) are not finite nonnegative numbers, ` +
        `the first for ${JSON.stringify(bad[0])}`,
    };
  }
  return { files: out };
}

/** The sample entries of a previous baseline, or the problem that names it. */
function previousSample(
  text: string | null,
): { readonly sample: ReadonlyArray<SampleEntry> } | { readonly problem: string } {
  if (text === null) return { sample: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { problem: `${BASELINE_PATH}: not JSON (${(err as Error).message})` };
  }
  const sample = (parsed as { repeat?: { sample?: unknown } } | null)?.repeat?.sample;
  if (!Array.isArray(sample)) {
    return { problem: `${BASELINE_PATH}: it holds no repeat.sample list` };
  }
  const entries: SampleEntry[] = [];
  for (const entry of sample as unknown[]) {
    const e = entry as Partial<Record<keyof SampleEntry, unknown>> | null;
    if (
      typeof e?.outer === "string" &&
      typeof e.core === "string" &&
      typeof e.reason === "string" &&
      (VERDICTS as ReadonlyArray<unknown>).includes(e.verdict)
    ) {
      entries.push({
        outer: e.outer,
        core: e.core,
        verdict: e.verdict as Verdict,
        reason: e.reason,
      });
    }
  }
  return { sample: entries };
}

/** The rules that hold for each test file, by path. */
export function classify(
  texts: ReadonlyMap<string, string>,
  notStarters: Readonly<Record<string, string>> = NOT_STARTERS,
): ReadonlyMap<string, ReadonlySet<Rule>> {
  const helperImports = new Map<string, ReadonlyArray<string>>();
  const helperStarts = new Map<string, boolean>();
  for (const [path, text] of texts) {
    if (!isHelperFile(path) || path in notStarters) continue;
    helperImports.set(path, importsOf(path, text));
    helperStarts.set(path, hasStartToken(text));
  }
  /** Whether a helper reachable from `roots` starts a process. */
  const reachesStarter = (roots: ReadonlyArray<string>): boolean => {
    const seen = new Set<string>();
    const queue = roots.filter((p) => helperImports.has(p));
    while (queue.length > 0) {
      const path = queue.pop() as string;
      if (seen.has(path)) continue;
      seen.add(path);
      if (helperStarts.get(path) === true) return true;
      for (const next of helperImports.get(path) ?? []) {
        if (helperImports.has(next) && !seen.has(next)) queue.push(next);
      }
    }
    return false;
  };
  const out = new Map<string, ReadonlySet<Rule>>();
  for (const [path, text] of texts) {
    if (!isTestFile(path)) continue;
    const rules = new Set<Rule>();
    if (hasStartToken(text)) rules.add("direct");
    if (/subprocess:\s*true/.test(text)) rules.add("subprocess");
    if (text.includes("runCli(") && text.includes("stdin:")) rules.add("stdin");
    if (reachesStarter(importsOf(path, text))) rules.add("helper");
    out.set(path, rules);
  }
  return out;
}

function platformTime(
  tests: ReadonlyArray<string>,
  starting: ReadonlySet<string>,
  files: ReadonlyMap<string, number>,
): PlatformTime {
  let listed = 0;
  let total = 0;
  let startingMs = 0;
  for (const path of tests) {
    const ms = files.get(path);
    if (ms === undefined) continue;
    listed += 1;
    total += ms;
    if (starting.has(path)) startingMs += ms;
  }
  return {
    listed,
    unlisted: tests.length - listed,
    total_ms: total,
    starting_ms: startingMs,
    share: shareOf(startingMs, total),
  };
}

/** The candidates in path order, each outer test file with its core pair. */
export function candidatesOf(
  tests: ReadonlyArray<string>,
): ReadonlyArray<readonly [string, string]> {
  const coreByKey = new Map<string, string>();
  for (const path of tests) {
    if (!path.startsWith("tests/core/")) continue;
    const key = nameKey(path);
    if (!coreByKey.has(key)) coreByKey.set(key, path);
  }
  const out: Array<readonly [string, string]> = [];
  for (const path of tests) {
    if (!path.startsWith("tests/cli/") && !path.startsWith("tests/mcp/")) continue;
    const core = coreByKey.get(nameKey(path));
    if (core !== undefined) out.push([path, core]);
  }
  return out;
}

/** Measures one tree. Reads nothing: the caller hands every text in. */
export function measure(input: MeasureInput): MeasureOutcome {
  const texts = new Map<string, string>();
  for (const [path, text] of input.texts) texts.set(normalPath(path), normalText(text));
  const notStarters = input.notStarters ?? NOT_STARTERS;
  const problems: string[] = [...notStarterProblems(notStarters, texts)];
  const linux = readTimings(TIMING_PATHS.linux, input.timings.linux);
  const windows = readTimings(TIMING_PATHS.windows, input.timings.windows);
  const previous = previousSample(input.previous === null ? null : normalText(input.previous));
  for (const read of [linux, windows, previous]) {
    if ("problem" in read) problems.push(read.problem);
  }
  if (problems.length > 0 || "problem" in linux || "problem" in windows || "problem" in previous) {
    return { ok: false, problems };
  }

  const rules = classify(texts, notStarters);
  const tests = [...rules.keys()].toSorted(byCodeUnit);
  const starting = new Set(tests.filter((path) => (rules.get(path)?.size ?? 0) > 0));
  const byRule = Object.fromEntries(RULES.map((rule) => [rule, 0])) as Record<Rule, number>;
  let stdinOnly = 0;
  const byArea = Object.fromEntries(
    AREAS.map((area) => [area, { tests: 0, starting: 0 }]),
  ) as Record<Area, { tests: number; starting: number }>;
  for (const path of tests) {
    const held = rules.get(path) ?? new Set<Rule>();
    for (const rule of held) byRule[rule] += 1;
    if (held.size === 1 && held.has("stdin")) stdinOnly += 1;
    const area = byArea[areaOf(path)];
    area.tests += 1;
    if (held.size > 0) area.starting += 1;
  }

  const candidates = candidatesOf(tests);
  const judgedBefore = new Map(
    previous.sample.map((entry) => [`${entry.outer}\n${entry.core}`, entry] as const),
  );
  const sample: SampleEntry[] = samplePositions(candidates.length).map((i) => {
    const [outer, core] = candidates[i] as readonly [string, string];
    const kept = judgedBefore.get(`${outer}\n${core}`);
    return kept !== undefined && kept.verdict !== "unjudged"
      ? { outer, core, verdict: kept.verdict, reason: kept.reason }
      : { outer, core, verdict: "unjudged", reason: "" };
  });
  const count = (verdict: Verdict): number => sample.filter((e) => e.verdict === verdict).length;

  return {
    ok: true,
    report: {
      version: 1,
      measured: input.date,
      files: {
        tests: tests.length,
        starting: starting.size,
        share: shareOf(starting.size, tests.length),
        by_rule: byRule,
        stdin_only: stdinOnly,
        by_area: byArea,
      },
      time: {
        linux: platformTime(tests, starting, linux.files),
        windows: platformTime(tests, starting, windows.files),
      },
      repeat: {
        outer: tests.filter((p) => p.startsWith("tests/cli/") || p.startsWith("tests/mcp/")).length,
        candidates,
        sample,
        judged: { repeats: count("repeats"), mixed: count("mixed"), surface: count("surface") },
        estimate: estimateOf(candidates.length, sample),
      },
    },
  };
}

/** The repository's line width, which the format check holds JSON to. */
const PRINT_WIDTH = 100;

/**
 * A JSON value in the layout of the repository formatter: every object
 * broken one member per line, an array on one line when it holds no
 * object and the line fits, else one element per line.
 */
export function formatJson(value: unknown): string {
  return `${layout(value, 0, 0, 0)}\n`;
}

function flat(value: unknown): string | null {
  if (Array.isArray(value)) {
    const parts = value.map(flat);
    return parts.every((p): p is string => p !== null) ? `[${parts.join(", ")}]` : null;
  }
  if (typeof value === "object" && value !== null) {
    return Object.keys(value).length === 0 ? "{}" : null;
  }
  return JSON.stringify(value);
}

/**
 * `value` laid out at `indent`, starting at column `column`, with
 * `trailing` characters after it on its last line.
 */
function layout(value: unknown, indent: number, column: number, trailing: number): string {
  const pad = " ".repeat(indent + 2);
  const close = " ".repeat(indent);
  if (Array.isArray(value)) {
    const one = flat(value);
    if (one !== null && (value.length === 0 || column + one.length + trailing <= PRINT_WIDTH)) {
      return one;
    }
    const lines = value.map((item, i) => {
      const comma = i < value.length - 1 ? 1 : 0;
      return `${pad}${layout(item, indent + 2, indent + 2, comma)}`;
    });
    return `[\n${lines.join(",\n")}\n${close}]`;
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value);
    if (entries.length === 0) return "{}";
    const lines = entries.map(([key, item], i) => {
      const head = `${pad}${JSON.stringify(key)}: `;
      const comma = i < entries.length - 1 ? 1 : 0;
      return `${head}${layout(item, indent + 2, head.length, comma)}`;
    });
    return `{\n${lines.join(",\n")}\n${close}}`;
  }
  return JSON.stringify(value);
}

/** Every `.ts` file under `tests/` of `root`, by path relative to it. */
export function readTestTree(root: string): Map<string, string> {
  const texts = new Map<string, string>();
  const walk = (rel: string): void => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const child = posix.join(rel, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(child);
      } else if (entry.isFile() && entry.name.endsWith(".ts")) {
        texts.set(child, readFileSync(join(root, child), "utf8"));
      }
    }
  };
  if (existsSync(join(root, "tests"))) walk("tests");
  return texts;
}

function readOrNull(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

export async function main(argv: ReadonlyArray<string>): Promise<number> {
  const unknown = argv.filter((arg) => arg !== "--write");
  if (unknown.length > 0) {
    process.stderr.write(
      `outer-test-measure: unknown argument ${JSON.stringify(unknown[0])}; usage: [--write]\n`,
    );
    return 2;
  }
  const root = process.cwd();
  const outcome = measure({
    texts: readTestTree(root),
    timings: {
      linux: readOrNull(join(root, TIMING_PATHS.linux)),
      windows: readOrNull(join(root, TIMING_PATHS.windows)),
    },
    previous: readOrNull(join(root, BASELINE_PATH)),
    date: new Date().toISOString().slice(0, 10),
  });
  if (!outcome.ok) {
    for (const problem of outcome.problems)
      process.stderr.write(`outer-test-measure: ${problem}\n`);
    return 1;
  }
  const text = formatJson(outcome.report);
  if (argv.includes("--write")) {
    mkdirSync(join(root, ".github"), { recursive: true });
    writeFileSync(join(root, BASELINE_PATH), text);
    process.stderr.write(`outer-test-measure: wrote ${BASELINE_PATH}\n`);
  } else {
    process.stdout.write(text);
  }
  return 0;
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
