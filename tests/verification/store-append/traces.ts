/**
 * The kept traces of the store append model and their manifest (design
 * decision 6 of the change `store-door`, "Trace reproducibility").
 * `verification/store-append/traces/manifest.json` lists one entry per
 * kept ITF file: the file, the model, the entry module, the seed, the step
 * bound and the ordered extra options of `quint run`, the sample count and
 * the backend among them. A trace is re-derived with the pinned local
 * Quint on the TypeScript simulator, which downloads nothing, into a
 * temporary file, and compared with the kept one as data (`itf.ts`)
 * before anything replays it.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readProtocol, type Check } from "../../../scripts/verification/checks.ts";
import { QUINT_CLI } from "../../../scripts/verify-models.ts";
import { checkerEnv } from "../../../scripts/verification/runner.ts";
import { assertSameTrace, NON_SEMANTIC_META, parseItf } from "./itf.ts";

export const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
/** The protocol folder, as a repository path and as a native path. */
export const PROTOCOL_PATH = "verification/store-append";
export const PROTOCOL_DIR = join(REPO_ROOT, ...PROTOCOL_PATH.split("/"));
export const TRACES_DIR = join(PROTOCOL_DIR, "traces");
export const MANIFEST_FILE = "manifest.json";
export const TRACE_SUFFIX = ".itf.json";
/** The exact keys of a manifest entry, in code unit order. */
export const ENTRY_KEYS: ReadonlyArray<string> = [
  "args",
  "file",
  "main",
  "maxSteps",
  "model",
  "seed",
];
/** Options the entry's own keys set, or the derivation sets; `args` may not repeat them. */
export const RESERVED_OPTIONS: ReadonlySet<string> = new Set([
  "--main",
  "--max-steps",
  "--out",
  "--out-itf",
  "--seed",
]);
/** The backend every trace is derived on, on every platform. */
export const PINNED_BACKEND = "--backend=typescript";
/** The exit code of a `quint run` that reached the invariant it was asked to break. */
const WITNESS_EXIT = 1;
/** How long one derivation may run. */
export const DERIVE_TIMEOUT_MS = 60_000;
/**
 * How long a test that awaits derivations may run: past the kill of a
 * derivation, so a slow run surfaces as its own refusal and its temporary
 * directory is removed before the test ends.
 */
export const DERIVE_TEST_TIMEOUT_MS = DERIVE_TIMEOUT_MS + 15_000;

/** A refusal of the manifest or of a derivation. */
export class TraceError extends Error {}

export interface ManifestEntry {
  readonly file: string;
  readonly model: string;
  readonly main: string;
  readonly seed: string;
  readonly maxSteps: number;
  readonly args: ReadonlyArray<string>;
}

const FILE_RE = /^[a-z][A-Za-z0-9-]*\.itf\.json$/;
const MODEL_RE = /^verification\/store-append\/[a-z][A-Za-z0-9-]*\.qnt$/;
const MAIN_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SEED_RE = /^(0|[1-9][0-9]*)$/;
const OPTION_RE = /^(--[a-z][a-z-]*)(=.+)?$/;

/** The option name of an argument such as `--max-samples=10`. */
function optionName(arg: string): string | null {
  const match = OPTION_RE.exec(arg);
  return match === null ? null : match[1]!;
}

/** The checks of the store append protocol, as `checks.json` lists them. */
export function protocolChecks(): ReadonlyArray<Check> {
  return readProtocol(REPO_ROOT, PROTOCOL_PATH.split("/")[1]!).checks;
}

/**
 * The witness check a trace file is kept for: its name without the suffix
 * is the check's id. The entry's model, module, invariant and bound are
 * that check's, so a copied entry cannot keep another check's run under
 * the file's name; the seed and the other options stay the entry's own.
 */
function assertWitnessOf(at: string, entry: ManifestEntry, checks: ReadonlyArray<Check>): void {
  const id = entry.file.slice(0, -TRACE_SUFFIX.length);
  const check = checks.find((c) => c.id === id);
  if (check === undefined || check.kind !== "witness") {
    throw new TraceError(`${at}: ${entry.file} names no witness check of ${PROTOCOL_PATH}`);
  }
  if (entry.model !== `${PROTOCOL_PATH}/${check.file}`) {
    throw new TraceError(`${at}: the model is not the one of the check ${id}`);
  }
  if (entry.main !== check.main) {
    throw new TraceError(`${at}: main is not the module of the check ${id}`);
  }
  if (entry.maxSteps !== check.maxSteps) {
    throw new TraceError(`${at}: maxSteps is not the bound of the check ${id}`);
  }
  const invariants = entry.args.filter((a) => optionName(a) === "--invariant");
  if (invariants.length !== 1 || invariants[0] !== `--invariant=${check.name}`) {
    throw new TraceError(`${at}: the invariant is not the one of the check ${id}`);
  }
}

/**
 * Validate a parsed manifest; `present` is the list of ITF files in the
 * traces folder and `checks` the protocol's checks (`checks.json`).
 */
export function validateManifest(
  value: unknown,
  present: ReadonlyArray<string>,
  checks: ReadonlyArray<Check> = protocolChecks(),
): ReadonlyArray<ManifestEntry> {
  if (!Array.isArray(value)) throw new TraceError("the manifest is not an array");
  const entries: ManifestEntry[] = [];
  value.forEach((raw, index) => {
    const at = `manifest entry ${index}`;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new TraceError(`${at} is not an object`);
    }
    const keys = Object.keys(raw).toSorted();
    if (keys.join(",") !== ENTRY_KEYS.join(",")) {
      throw new TraceError(`${at} has the keys ${keys.join(", ")}, not ${ENTRY_KEYS.join(", ")}`);
    }
    const e = raw as Record<string, unknown>;
    if (typeof e["file"] !== "string" || !FILE_RE.test(e["file"])) {
      throw new TraceError(`${at}: file is not a trace file name`);
    }
    if (typeof e["model"] !== "string" || !MODEL_RE.test(e["model"])) {
      throw new TraceError(`${at}: model is not a model of ${PROTOCOL_PATH}`);
    }
    if (typeof e["main"] !== "string" || !MAIN_RE.test(e["main"])) {
      throw new TraceError(`${at}: main is not a module name`);
    }
    if (typeof e["seed"] !== "string" || !SEED_RE.test(e["seed"])) {
      throw new TraceError(`${at}: seed is not a decimal string`);
    }
    const steps = e["maxSteps"];
    if (typeof steps !== "number" || !Number.isSafeInteger(steps) || steps < 1) {
      throw new TraceError(`${at}: maxSteps is not a positive integer`);
    }
    const args = e["args"];
    if (!Array.isArray(args) || !args.every((a) => typeof a === "string")) {
      throw new TraceError(`${at}: args is not a list of options`);
    }
    const seen = new Set<string>();
    for (const arg of args as string[]) {
      const name = optionName(arg);
      if (name === null) throw new TraceError(`${at}: ${arg} is not an option`);
      if (RESERVED_OPTIONS.has(name)) throw new TraceError(`${at}: ${arg} conflicts with a key`);
      if (seen.has(name)) throw new TraceError(`${at}: ${name} is given twice`);
      seen.add(name);
    }
    if (!(args as string[]).includes(PINNED_BACKEND)) {
      throw new TraceError(`${at}: the backend is not pinned to ${PINNED_BACKEND}`);
    }
    if (!seen.has("--max-samples")) throw new TraceError(`${at}: no sample count`);
    const entry: ManifestEntry = {
      file: e["file"],
      model: e["model"],
      main: e["main"],
      seed: e["seed"],
      maxSteps: steps,
      args: args as string[],
    };
    assertWitnessOf(at, entry, checks);
    entries.push(entry);
  });
  const files = entries.map((e) => e.file);
  for (let i = 1; i < files.length; i += 1) {
    if (files[i - 1]! >= files[i]!) {
      throw new TraceError(`the manifest is not sorted by file, or lists ${files[i]} twice`);
    }
  }
  const listed = new Set(files);
  for (const file of files) {
    if (!present.includes(file)) throw new TraceError(`${file} is listed but missing`);
  }
  for (const file of present) {
    if (!listed.has(file)) throw new TraceError(`${file} is kept but not listed`);
  }
  return entries;
}

/** The ITF files of a traces folder, in code unit order. */
export function keptFiles(dir: string = TRACES_DIR): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(TRACE_SUFFIX))
    .toSorted();
}

/** The validated manifest of a traces folder. */
export function readManifest(dir: string = TRACES_DIR): ReadonlyArray<ManifestEntry> {
  const text = readFileSync(join(dir, MANIFEST_FILE), "utf8");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new TraceError(`the manifest is not JSON (${(error as Error).message})`);
  }
  return validateManifest(value, keptFiles(dir));
}

/**
 * The kept traces re-derive in two test files, so neither runs long on a
 * slow runner; every entry belongs to exactly one group by the property
 * its file name starts with.
 */
export const DERIVE_GROUPS: Readonly<Record<string, ReadonlyArray<string>>> = {
  clock: ["concurrentStamps", "restartStamps"],
  admission: ["pendingBody", "replyOrder", "unheldBatch"],
};

/** The property a trace file belongs to. */
export function propertyOf(file: string): string {
  return file.split("-")[0]!;
}

/** The entries of the manifest whose property is in `group`. */
export function entriesOfGroup(group: string): ReadonlyArray<ManifestEntry> {
  const properties = DERIVE_GROUPS[group];
  if (properties === undefined) throw new TraceError(`no derivation group ${group}`);
  return readManifest().filter((e) => properties.includes(propertyOf(e.file)));
}

/** The arguments of `quint run` for one entry, its model read from `modelDir`. */
export function runArguments(entry: ManifestEntry, modelDir: string, itfPath: string): string[] {
  const model = join(modelDir, entry.model.slice(PROTOCOL_PATH.length + 1));
  return [
    "run",
    model,
    `--main=${entry.main}`,
    `--seed=${entry.seed}`,
    `--max-steps=${entry.maxSteps}`,
    ...entry.args,
    `--out-itf=${itfPath}`,
  ];
}

/**
 * The ITF text of a fresh derivation of `entry`, from the model in
 * `modelDir` (the protocol folder unless a probe gives a copy), written to
 * a temporary directory that is removed on every outcome. A kept trace is
 * a run to its witness: the run must reach it, exiting 1 by design with a
 * trace whose status is `violation`. A run that ends `ok` without reaching
 * it, any other exit, a timeout or a missing output is a refusal, so the
 * `--write` command never replaces a kept witness with a run that missed it.
 */
export async function deriveTrace(
  entry: ManifestEntry,
  modelDir: string = PROTOCOL_DIR,
): Promise<string> {
  const work = mkdtempSync(join(tmpdir(), "o2b-store-append-trace-"));
  try {
    const itfPath = join(work, entry.file);
    const proc = Bun.spawn(
      [process.execPath, QUINT_CLI, ...runArguments(entry, modelDir, itfPath)],
      {
        cwd: work,
        env: checkerEnv(process.env),
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const timer = setTimeout(() => proc.kill("SIGKILL"), DERIVE_TIMEOUT_MS);
    let code: number;
    let output: string;
    try {
      const [stdout, stderr, exited] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      code = exited;
      output = `${stdout}${stderr}`.trim();
    } finally {
      clearTimeout(timer);
    }
    if (proc.signalCode !== null || code !== WITNESS_EXIT) {
      throw new TraceError(
        `${entry.file}: quint run ended with ${String(code)}, not with a reached witness: ${output}`,
      );
    }
    if (!existsSync(itfPath)) throw new TraceError(`${entry.file}: quint run wrote no trace`);
    const text = readFileSync(itfPath, "utf8");
    let status: unknown;
    try {
      status = (JSON.parse(text) as { "#meta"?: { status?: unknown } })["#meta"]?.status;
    } catch (error) {
      throw new TraceError(`${entry.file}: the trace is not JSON (${(error as Error).message})`);
    }
    if (status !== "violation") {
      throw new TraceError(`${entry.file}: the trace ends with ${String(status)}, not a violation`);
    }
    return text;
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/** The two modes of the command line, `--write` and `--check`. */
export const WRITE_MODE = "--write";
export const CHECK_MODE = "--check";
export type TraceMode = typeof WRITE_MODE | typeof CHECK_MODE;
export const TRACES_USAGE = `usage: bun tests/verification/store-append/traces.ts ${WRITE_MODE} | ${CHECK_MODE}`;

/** The mode the arguments name; anything but one of the two modes is a usage error. */
export function traceMode(argv: ReadonlyArray<string>): TraceMode {
  const [mode, ...rest] = argv;
  if (rest.length === 0 && (mode === WRITE_MODE || mode === CHECK_MODE)) return mode;
  throw new TraceError(TRACES_USAGE);
}

/**
 * Re-derive every kept trace of the manifest and compare it with the kept
 * file as data; the text of each difference or refusal, empty when every
 * kept trace re-derives to itself. It writes nothing.
 */
export async function checkKeptTraces(): Promise<string[]> {
  const entries = readManifest();
  const fresh = await Promise.allSettled(entries.map((entry) => deriveTrace(entry)));
  const problems: string[] = [];
  entries.forEach((entry, index) => {
    const outcome = fresh[index]!;
    try {
      if (outcome.status === "rejected") throw outcome.reason;
      const kept = parseItf(readFileSync(join(TRACES_DIR, entry.file), "utf8"), entry.file);
      assertSameTrace(kept, parseItf(outcome.value, "fresh"), entry.file);
    } catch (error) {
      problems.push((error as Error).message);
    }
  });
  return problems;
}

/**
 *   bun tests/verification/store-append/traces.ts --write   rewrite every kept trace from its entry
 *   bun tests/verification/store-append/traces.ts --check   rederive every kept trace and compare it
 *
 * `--write` is only for a change of the model or of the manifest; a kept
 * trace is never edited by hand. The text is written as indented JSON,
 * which the repository's formatter then lays out, without the
 * non-semantic `#meta` keys of the run (its time and the machine's path
 * to the model); the comparison reads data and leaves both out, so
 * neither matters. `--check` writes nothing and exits 1 on any
 * difference, as the protocol leg of the CI verification runs it.
 */
if (import.meta.main) {
  let mode: TraceMode;
  try {
    mode = traceMode(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(2);
  }
  if (mode === CHECK_MODE) {
    const problems = await checkKeptTraces();
    for (const problem of problems) console.error(problem);
    if (problems.length > 0) process.exit(1);
    console.log(`every kept trace of ${PROTOCOL_PATH} re-derives to itself`);
    process.exit(0);
  }
  const listed = JSON.parse(
    readFileSync(join(TRACES_DIR, MANIFEST_FILE), "utf8"),
  ) as ManifestEntry[];
  const entries = validateManifest(
    listed,
    listed.map((e) => e.file),
  );
  const texts = await Promise.all(entries.map((entry) => deriveTrace(entry)));
  entries.forEach((entry, index) => {
    const value = JSON.parse(texts[index]!) as { "#meta"?: Record<string, unknown> };
    const meta = value["#meta"] ?? {};
    for (const key of NON_SEMANTIC_META) delete meta[key];
    writeFileSync(join(TRACES_DIR, entry.file), `${JSON.stringify(value, null, 2)}\n`);
    console.log(`wrote ${entry.file}`);
  });
}
