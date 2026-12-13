/**
 * Per-file test durations: independent run files and the staged map every
 * timing consumer reads.
 *
 *   bun scripts/test-timings.ts fold --platform <linux|windows> --run <id> [--root <dir>] <file|dir>...
 *   bun scripts/test-timings.ts stage --platform <linux|windows> --out <file> [--root <dir>]
 *
 * `fold` combines the shard measurements of one CI run (every `.json` file
 * below each directory argument) into `.github/test-timings/<platform>/<id>.json`.
 * It records raw samples, whatever the checkout tracks, and never touches
 * the starting map `.github/<platform>-test-timings.json`. An identical
 * retry leaves the file alone; a different one fails and keeps the first.
 *
 * `stage` replays the platform's run files over its starting map in
 * increasing run order and keeps the tests the checkout tracks. The test
 * selector cuts its slices by this map and every shard hands Bun a copy of
 * it, so the selector and the shards of one revision read the same bytes.
 *
 * Both operations validate every input before they publish anything, and
 * write version 1 JSON: `version` before `files`, paths sorted by code
 * unit, two-space indentation, one final LF.
 */

import {
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

export const TIMING_PLATFORMS = ["linux", "windows"] as const;
export type TimingPlatform = (typeof TIMING_PLATFORMS)[number];

/** A canonical run ID: a positive decimal integer with no leading zero. */
export const RUN_ID = /^[1-9][0-9]*$/;
const RUN_FILE = /^([1-9][0-9]*)\.json$/;
/** The bound on `git ls-files`, in milliseconds. */
const GIT_TIMEOUT_MS = 60_000;

/** A timing input that cannot be used, naming the input. */
export class TimingError extends Error {
  constructor(
    readonly input: string,
    detail: string,
  ) {
    super(`${input}: ${detail}`);
  }
}

/** The text of one timing input and the name a diagnostic gives it. */
export interface TimingInput {
  readonly input: string;
  readonly text: string;
}

/** One run's measurements, by its decimal ID. */
export interface TimingRun {
  readonly id: string;
  readonly files: ReadonlyMap<string, number>;
}

/** The checked platform, or a diagnostic naming it. */
export function timingPlatform(value: string): TimingPlatform {
  if (!(TIMING_PLATFORMS as ReadonlyArray<string>).includes(value))
    throw new TimingError("platform", `${JSON.stringify(value)} is neither linux nor windows`);
  return value as TimingPlatform;
}

/** The repository path of a platform's starting map. */
export function basePath(platform: TimingPlatform): string {
  return `.github/${platform}-test-timings.json`;
}

/** The repository path of a platform's run files. */
export function runDirectory(platform: TimingPlatform): string {
  return `.github/test-timings/${platform}`;
}

function nativePath(root: string, path: string): string {
  return join(root, ...path.split("/"));
}

/** Why a normalized key is no test path, or `null`. */
export function testPathProblem(key: string): string | null {
  if (key.startsWith("/") || /^[A-Za-z]:/.test(key)) return "is an absolute path";
  const segments = key.split("/");
  if (segments.some((segment) => segment === "")) return "has an empty component";
  if (segments.some((segment) => segment === "." || segment === "..")) return "has a dot component";
  if (segments[0] !== "tests" || segments.length < 2) return "is not under tests/";
  if (!key.endsWith(".test.ts")) return "does not end in .test.ts";
  return null;
}

/**
 * Parse one version 1 map. Backslashes become slashes; a key two spellings
 * share, an invalid path or a duration that is not a nonnegative safe
 * integer fails, naming the input.
 */
export function parseTimings({ input, text }: TimingInput): Map<string, number> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new TimingError(input, `is not JSON (${(error as Error).message})`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new TimingError(input, "is not a JSON object");
  const record = parsed as Record<string, unknown>;
  if (record["version"] !== 1) throw new TimingError(input, "is not version 1");
  const files = record["files"];
  if (typeof files !== "object" || files === null || Array.isArray(files))
    throw new TimingError(input, "has no files map");
  const out = new Map<string, number>();
  for (const [raw, value] of Object.entries(files as Record<string, unknown>)) {
    const key = raw.replaceAll("\\", "/");
    const problem = testPathProblem(key);
    if (problem !== null) throw new TimingError(input, `${JSON.stringify(raw)} ${problem}`);
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
      throw new TimingError(
        input,
        `${JSON.stringify(raw)} has ${JSON.stringify(value) ?? String(value)}, not a nonnegative safe integer of milliseconds`,
      );
    if (out.has(key)) throw new TimingError(input, `${key} appears twice after normalization`);
    out.set(key, value);
  }
  return out;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The canonical bytes of a map. */
export function serializeTimings(map: ReadonlyMap<string, number>): string {
  const files: Record<string, number> = {};
  for (const key of [...map.keys()].toSorted(compareCodeUnits)) files[key] = map.get(key)!;
  return `${JSON.stringify({ version: 1, files }, null, 2)}\n`;
}

/** The union of one run's shard measurements; a path two shards name fails. */
export function combineShards(shards: ReadonlyArray<TimingInput>): Map<string, number> {
  if (shards.length === 0) throw new TimingError("shards", "no shard measurements were found");
  const out = new Map<string, number>();
  const from = new Map<string, string>();
  for (const shard of shards) {
    for (const [key, value] of parseTimings(shard)) {
      const earlier = from.get(key);
      if (earlier !== undefined)
        throw new TimingError(shard.input, `${key} was also measured by ${earlier}`);
      from.set(key, shard.input);
      out.set(key, value);
    }
  }
  if (out.size === 0) throw new TimingError("shards", "the shards measured no test file");
  return out;
}

/**
 * Replay runs over a starting map in increasing numeric ID order: a first
 * sample sets the weight, a later one moves it to the mean rounded half up.
 */
export function replayRuns(
  base: ReadonlyMap<string, number>,
  runs: ReadonlyArray<TimingRun>,
): Map<string, number> {
  const out = new Map(base);
  const ordered = runs.toSorted((a, b) => {
    const x = BigInt(a.id);
    const y = BigInt(b.id);
    return x < y ? -1 : x > y ? 1 : 0;
  });
  for (const run of ordered) {
    for (const [key, sample] of run.files) {
      const old = out.get(key);
      out.set(key, old === undefined ? sample : Number((BigInt(old) + BigInt(sample) + 1n) / 2n));
    }
  }
  return out;
}

/** The test files the checkout's index tracks, exactly as git lists them. */
export function trackedTests(root: string): string[] {
  const proc = Bun.spawnSync(["git", "ls-files", "-z", "--", "tests/*.test.ts"], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
    timeout: GIT_TIMEOUT_MS,
  });
  if (proc.exitCode !== 0)
    throw new TimingError(
      "git ls-files",
      `failed: ${proc.stderr.toString().trim() || `exit ${proc.exitCode ?? "none"}`}`,
    );
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(proc.stdout);
  } catch {
    throw new TimingError("git ls-files", "listed a path that is not UTF-8");
  }
  return text.split("\u0000").filter((path) => path !== "");
}

/** Every run file of a platform, each entry checked without following links. */
export function readRuns(root: string, platform: TimingPlatform): TimingRun[] {
  const dir = runDirectory(platform);
  const full = nativePath(root, dir);
  let stat;
  try {
    stat = lstatSync(full);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new TimingError(dir, `cannot be read (${(error as Error).message})`);
  }
  if (!stat.isDirectory()) throw new TimingError(dir, "is not a directory");
  let names: string[];
  try {
    names = readdirSync(full);
  } catch (error) {
    throw new TimingError(dir, `cannot be listed (${(error as Error).message})`);
  }
  const runs: TimingRun[] = [];
  for (const name of names.toSorted(compareCodeUnits)) {
    const input = `${dir}/${name}`;
    const entry = lstatSync(join(full, name));
    if (entry.isSymbolicLink()) throw new TimingError(input, "is a link");
    if (!entry.isFile()) throw new TimingError(input, "is not a regular file");
    const id = RUN_FILE.exec(name)?.[1];
    if (id === undefined)
      throw new TimingError(input, "is not named <canonical positive decimal run ID>.json");
    let text: string;
    try {
      text = readFileSync(join(full, name), "utf8");
    } catch (error) {
      throw new TimingError(input, `cannot be read (${(error as Error).message})`);
    }
    runs.push({ id, files: parseTimings({ input, text }) });
  }
  return runs;
}

/** The staged bytes of a platform for the checkout at `root`. */
export function stageTimings(root: string, platformName: string): string {
  const platform = timingPlatform(platformName);
  const input = basePath(platform);
  let text: string;
  try {
    text = readFileSync(nativePath(root, input), "utf8");
  } catch (error) {
    throw new TimingError(input, `cannot be read (${(error as Error).message})`);
  }
  const base = parseTimings({ input, text });
  const replayed = replayRuns(base, readRuns(root, platform));
  const kept = new Map<string, number>();
  for (const path of trackedTests(root)) {
    const value = replayed.get(path);
    if (value !== undefined) kept.set(path, value);
  }
  return serializeTimings(kept);
}

/** Stage into `out`, replacing it only once the whole map is valid. */
export function stageToFile(root: string, platformName: string, out: string): string {
  const bytes = stageTimings(root, platformName);
  mkdirSync(dirname(out), { recursive: true });
  const temporary = `${out}.${process.pid}.tmp`;
  writeFileSync(temporary, bytes);
  renameSync(temporary, out);
  return bytes;
}

export interface FoldResult {
  /** The repository path of the run file. */
  readonly path: string;
  /** False when an identical file was already there. */
  readonly written: boolean;
}

function sameFile(full: string, bytes: string, path: string): boolean {
  const entry = lstatSync(full);
  if (entry.isSymbolicLink() || !entry.isFile())
    throw new TimingError(path, "exists and is not a regular file");
  return readFileSync(full, "utf8") === bytes;
}

/**
 * Publish one run's measurements once. A file already there with the same
 * bytes is a retry and stays; any other content is a conflict.
 */
export function foldRun(options: {
  readonly root: string;
  readonly platform: string;
  readonly runId: string;
  readonly shards: ReadonlyArray<TimingInput>;
}): FoldResult {
  const platform = timingPlatform(options.platform);
  if (!RUN_ID.test(options.runId))
    throw new TimingError(
      "run",
      `${JSON.stringify(options.runId)} is not a canonical positive decimal ID`,
    );
  const bytes = serializeTimings(combineShards(options.shards));
  const dir = runDirectory(platform);
  const path = `${dir}/${options.runId}.json`;
  const full = nativePath(options.root, path);
  const conflict = (): never => {
    throw new TimingError(path, "already holds other measurements for this run; it is kept");
  };
  if (lstatExists(full)) {
    if (sameFile(full, bytes, path)) return { path, written: false };
    return conflict();
  }
  mkdirSync(nativePath(options.root, dir), { recursive: true });
  // Written beside the run directory and linked into place: a reader never
  // sees a partial file, and a concurrent winner is never overwritten.
  const temporary = join(
    nativePath(options.root, ".github/test-timings"),
    `.${platform}-${options.runId}.${process.pid}.tmp`,
  );
  writeFileSync(temporary, bytes);
  try {
    linkSync(temporary, full);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    if (sameFile(full, bytes, path)) return { path, written: false };
    return conflict();
  } finally {
    rmSync(temporary, { force: true });
  }
  return { path, written: true };
}

function lstatExists(full: string): boolean {
  try {
    lstatSync(full);
    return true;
  } catch {
    return false;
  }
}

/** Every `.json` file of the arguments: files as given, directories walked. */
export function shardInputs(paths: ReadonlyArray<string>): TimingInput[] {
  const found: string[] = [];
  const walk = (path: string): void => {
    const entry = lstatSync(path);
    if (entry.isDirectory()) {
      for (const name of readdirSync(path).toSorted(compareCodeUnits)) walk(join(path, name));
    } else if (entry.isFile() && (path.endsWith(".json") || paths.includes(path))) {
      found.push(path);
    }
  };
  for (const path of paths) {
    try {
      walk(path);
    } catch (error) {
      throw new TimingError(path, `cannot be read (${(error as Error).message})`);
    }
  }
  return found.map((input) => ({ input, text: readFileSync(input, "utf8") }));
}

function main(argv: ReadonlyArray<string>): number {
  const [command, ...rest] = argv;
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]!;
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const value = rest[i + 1];
    if (value === undefined) throw new TimingError(arg, "needs a value");
    if (flags.has(arg.slice(2))) throw new TimingError(arg, "is given twice");
    flags.set(arg.slice(2), value);
    i += 1;
  }
  const need = (name: string): string => {
    const value = flags.get(name);
    if (value === undefined) throw new TimingError(`--${name}`, "is required");
    return value;
  };
  const root = flags.get("root") ?? process.cwd();
  switch (command) {
    case "fold": {
      const result = foldRun({
        root,
        platform: need("platform"),
        runId: need("run"),
        shards: shardInputs(positional),
      });
      process.stdout.write(`${result.written ? "wrote" : "kept the identical"} ${result.path}\n`);
      return 0;
    }
    case "stage": {
      if (positional.length > 0) throw new TimingError(positional[0]!, "is not an option of stage");
      const out = need("out");
      const bytes = stageToFile(root, need("platform"), out);
      const count = Object.keys((JSON.parse(bytes) as { files: object }).files).length;
      process.stdout.write(`staged ${count} test files into ${out}\n`);
      return 0;
    }
    default:
      process.stderr.write("usage: test-timings.ts <fold|stage> ...\n");
      return 2;
  }
}

if (import.meta.main) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`test-timings: ${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}
