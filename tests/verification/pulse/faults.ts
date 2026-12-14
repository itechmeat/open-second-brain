/**
 * The seeded faults of the pulse rows (design decision 6 of the change
 * `pulse-verification-pilot`). Each patch under `verification/pulse/faults/`
 * changes one rule of `src/core/pulse/fold.ts`. A proof stages only that
 * file in a disposable directory, applies the patch to the unmodified copy
 * (one target, exact context, confined to the directory), rewrites each of
 * its relative import specifiers to the `file://` URL of the checkout file
 * it resolves to, and loads the copy in a child process, which runs the
 * row's generated property and replays the row's kept traces against it.
 * The fault counts only when the row's own property fails with the row's
 * named wrong result and a replay of the row fails too; anything else,
 * a load error and a timeout included, fails the proof. No file of the
 * checkout changes.
 *
 *   bun tests/verification/pulse/faults.ts [--protocol <dir>]   prove every row's fault
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { PULSE_ROWS, WRONG_RESULTS, type PulseRow } from "./matrix.ts";
import { runWithin } from "./spawn.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
/** The one file a patch may change, as its logical path. */
export const FOLD_PATH = "src/core/pulse/fold.ts";
export const CHECKOUT_FOLD = join(REPO_ROOT, ...FOLD_PATH.split("/"));
export const PROTOCOL_DIR = join(REPO_ROOT, "verification", "pulse");
export const FAULTS_DIR_NAME = "faults";
export const PATCH_EXTENSION = ".patch";
/** The child that loads a staged copy and runs a row's checks against it. */
export const CHILD_ENTRY = join(import.meta.dir, "fault-child.ts");
/** How long one proof may run. */
export const FAULT_TIMEOUT_MS = 60_000;
/** How many proofs run at once. */
export const PROOF_CONCURRENCY = 4;

const OLD_HEADER = "--- a/";
const NEW_HEADER = "+++ b/";
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
/** The write flag that creates a file and refuses one that exists, a link included. */
const EXCLUSIVE_WRITE = "wx";
/** A relative import specifier of the staged file. */
const RELATIVE_SPECIFIER = /(\bfrom\s+|\bimport\s*\(\s*)"(\.{1,2}\/[^"]+)"/g;

/** A refusal of a patch, of a staged copy or of a proof. */
export class FaultError extends Error {}

const leavesRoot = (root: string): FaultError =>
  new FaultError(`the staged copy would leave ${root}`);

interface Hunk {
  readonly oldStart: number;
  readonly lines: ReadonlyArray<string>;
}

/** The hunks of a unified diff of exactly `FOLD_PATH`; any other target, or one that leaves it, is refused. */
export function parsePatch(text: string): ReadonlyArray<Hunk> {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const olds = lines.filter((l) => l.startsWith("--- "));
  const news = lines.filter((l) => l.startsWith("+++ "));
  if (olds.length !== 1 || news.length !== 1) {
    throw new FaultError(`a patch names exactly one file, this one ${olds.length}`);
  }
  for (const [header, prefix] of [
    [olds[0]!, OLD_HEADER],
    [news[0]!, NEW_HEADER],
  ] as const) {
    const path = header.startsWith(prefix) ? header.slice(prefix.length).split("\t")[0]! : null;
    if (path !== FOLD_PATH) {
      throw new FaultError(`a patch may change ${FOLD_PATH} only, not ${header.slice(4)}`);
    }
  }
  const hunks: Hunk[] = [];
  let current: { oldStart: number; lines: string[] } | null = null;
  for (const line of lines.slice(lines.indexOf(news[0]!) + 1)) {
    const head = HUNK.exec(line);
    if (head !== null) {
      current = { oldStart: Number(head[1]), lines: [] };
      hunks.push(current);
    } else if (current !== null && /^[ +-]/.test(line)) current.lines.push(line);
    else if (current !== null && line === "") continue;
    else if (line.startsWith("\\")) continue;
    else throw new FaultError(`an unexpected patch line: ${line}`);
  }
  if (hunks.length === 0) throw new FaultError("the patch has no hunk");
  return hunks;
}

/** `original` with the patch applied; each hunk's context must stand once, at its line. */
export function applyPatch(original: string, patch: string): string {
  const lines = original.split("\n");
  let shift = 0;
  for (const hunk of parsePatch(patch)) {
    const before = hunk.lines.filter((l) => !l.startsWith("+")).map((l) => l.slice(1));
    const after = hunk.lines.filter((l) => !l.startsWith("-")).map((l) => l.slice(1));
    const at = hunk.oldStart - 1 + shift;
    const matches = lines.flatMap((_l, i) =>
      before.every((b, k) => lines[i + k] === b) ? [i] : [],
    );
    if (matches.length === 0)
      throw new FaultError(`the context of hunk at line ${hunk.oldStart} is missing`);
    if (matches.length > 1) {
      throw new FaultError(
        `the context of hunk at line ${hunk.oldStart} stands ${matches.length} times`,
      );
    }
    if (matches[0] !== at)
      throw new FaultError(`the context of hunk at line ${hunk.oldStart} stands elsewhere`);
    lines.splice(at, before.length, ...after);
    shift += after.length - before.length;
  }
  return lines.join("\n");
}

/** Whether `path`, links resolved, stays inside `root`. */
export function inside(root: string, path: string): boolean {
  const rel = relative(realpathSync(root), realpathSync(path));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/**
 * `text` with each relative import specifier rewritten to the `file://` URL
 * of the checkout file it resolves to from the checkout's copy of
 * `fold.ts`; each rewritten target must be that same real file.
 */
export function rewriteSpecifiers(text: string): string {
  const base = dirname(CHECKOUT_FOLD);
  return text.replace(RELATIVE_SPECIFIER, (_match, head: string, specifier: string) => {
    const target = resolve(base, specifier);
    if (!existsSync(target)) throw new FaultError(`${specifier} resolves to no checkout file`);
    const url = pathToFileURL(realpathSync(target)).href;
    if (realpathSync(fileURLToPath(url)) !== realpathSync(resolve(base, specifier))) {
      throw new FaultError(`${specifier} would load another file than the checkout's`);
    }
    return `${head}"${url}"`;
  });
}

/** A staged copy of `fold.ts` under a fresh root, patched unless `patch` is `null`. */
export interface Staged {
  readonly root: string;
  readonly file: string;
}

/** The nearest of `path` and its ancestors that exists, links resolved. */
function nearestExisting(path: string): string {
  let at = path;
  while (!existsSync(at)) {
    const parent = dirname(at);
    if (parent === at) throw new FaultError(`no ancestor of ${path} exists`);
    at = parent;
  }
  return realpathSync(at);
}

/**
 * Stage `fold.ts` under `root` and apply `patch`; refuses a patch that
 * changes nothing, a directory that leads out of the root before anything
 * is created, and a staged file that already exists.
 */
export function stageFold(root: string, patch: string | null): Staged {
  const file = join(root, ...FOLD_PATH.split("/"));
  const existing = nearestExisting(dirname(file));
  if (existing !== realpathSync(root) && !inside(root, existing)) throw leavesRoot(root);
  mkdirSync(dirname(file), { recursive: true });
  if (lstatSync(file, { throwIfNoEntry: false }) !== undefined) {
    throw new FaultError(`${file} already exists`);
  }
  const original = readFileSync(CHECKOUT_FOLD, "utf8");
  const patched = patch === null ? original : applyPatch(original, patch);
  if (patch !== null && patched === original) throw new FaultError("the patch changes nothing");
  writeFileSync(file, rewriteSpecifiers(patched), { flag: EXCLUSIVE_WRITE });
  if (!inside(root, file)) throw leavesRoot(root);
  return { root, file };
}

/** What the child reports. */
export interface ChildReport {
  readonly loaded: string;
  readonly distinct: boolean;
  readonly property: {
    readonly failed: boolean;
    readonly message: string | null;
    readonly seed: number;
    readonly path: string | null;
    readonly counterexample: unknown;
  };
  readonly replay: ReadonlyArray<{
    readonly trace: string;
    readonly problems: ReadonlyArray<string>;
  }>;
}

/** The problem with a child's report of which file it loaded, or `null`. */
export function loadedProblem(
  report: Pick<ChildReport, "loaded" | "distinct">,
  staged: Staged,
): string | null {
  if (!existsSync(report.loaded) || realpathSync(report.loaded) !== realpathSync(staged.file)) {
    return `the child loaded ${report.loaded}, not the staged copy`;
  }
  if (!inside(staged.root, report.loaded)) return `the child loaded a file outside ${staged.root}`;
  if (!report.distinct) return "the staged foldPulse is the checkout's";
  return null;
}

/** Run the child on `staged` for `row`'s property and traces. */
async function runChild(staged: Staged, row: PulseRow, timeoutMs: number): Promise<ChildReport> {
  const run = await runWithin(
    [process.execPath, CHILD_ENTRY, staged.file, row],
    { cwd: REPO_ROOT },
    timeoutMs,
  );
  if (run.timedOut) throw new FaultError(`the proof of ${row} timed out after ${timeoutMs} ms`);
  if (run.exitCode !== 0) {
    throw new FaultError(
      `the proof of ${row} could not load or run its copy: ${run.stderr.trim() || run.stdout.trim()}`,
    );
  }
  return JSON.parse(run.stdout) as ChildReport;
}

/** A fault proven: the property's reproducible counterexample and the replay that caught it. */
export interface Proof {
  readonly row: PulseRow;
  readonly message: string;
  readonly seed: number;
  readonly path: string;
  readonly counterexample: unknown;
  readonly trace: string;
  readonly difference: string;
}

/**
 * Stage `patch` (none for a clean copy), load the copy in the child and
 * return its report for `property`'s checks, refused when the child did
 * not load that copy.
 */
export async function runCopy(
  property: PulseRow,
  patch: string | null,
  timeoutMs: number = FAULT_TIMEOUT_MS,
): Promise<ChildReport> {
  const root = mkdtempSync(join(tmpdir(), "o2b-pulse-fault-"));
  try {
    const staged = stageFold(root, patch);
    const report = await runChild(staged, property, timeoutMs);
    const loaded = loadedProblem(report, staged);
    if (loaded !== null) throw new FaultError(loaded);
    return report;
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/**
 * Prove `patch` against `row`: stage, load, and require the row's own
 * property to fail with its named wrong result and a replay of the row to
 * fail. `property` names another row's property for a test of the refusal.
 */
export async function proveFault(
  row: PulseRow,
  patch: string | null,
  options: { readonly property?: PulseRow; readonly timeoutMs?: number } = {},
): Promise<Proof> {
  const checked = options.property ?? row;
  const report = await runCopy(checked, patch, options.timeoutMs);
  const p = report.property;
  if (!p.failed) throw new FaultError(`the fault of ${row} survives the property of ${checked}`);
  if (checked !== row || p.message === null || !p.message.startsWith(WRONG_RESULTS[row])) {
    throw new FaultError(
      `the property of ${checked} failed without the wrong result of ${row}: ${String(p.message)}`,
    );
  }
  const caught = report.replay.find((r) => r.problems.length > 0);
  if (caught === undefined) throw new FaultError(`no kept trace of ${row} catches its fault`);
  return {
    row,
    message: p.message,
    seed: p.seed,
    path: p.path!,
    counterexample: p.counterexample,
    trace: caught.trace,
    difference: caught.problems[0]!,
  };
}

/** The patch of `row` in the protocol folder `protocol`, refused when it is missing. */
export function patchOf(protocol: string, row: PulseRow): string {
  const path = join(protocol, FAULTS_DIR_NAME, `${row}${PATCH_EXTENSION}`);
  if (!existsSync(path))
    throw new FaultError(
      `the seeded fault of ${row} is missing: ${FAULTS_DIR_NAME}/${row}${PATCH_EXTENSION}`,
    );
  return readFileSync(path, "utf8");
}

/** Prove every row's fault of `protocol`, `PROOF_CONCURRENCY` at a time; every patch must be present first. */
export async function proveAllFaults(protocol: string = PROTOCOL_DIR): Promise<Proof[]> {
  const patches = PULSE_ROWS.map((row) => [row, patchOf(protocol, row)] as const);
  const out: Proof[] = Array.from({ length: patches.length });
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < patches.length) {
      const index = next;
      next += 1;
      const [row, patch] = patches[index]!;
      // oxlint-disable-next-line no-await-in-loop -- each worker proves its faults one at a time.
      out[index] = await proveFault(row, patch);
    }
  };
  await Promise.all(Array.from({ length: PROOF_CONCURRENCY }, worker));
  return out;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf("--protocol");
  if (argv.length > 0 && (at !== 0 || argv.length !== 2)) {
    console.error("usage: faults.ts [--protocol <dir>]");
    process.exit(2);
  }
  try {
    const proofs = await proveAllFaults(at === 0 ? resolve(argv[1]!) : PROTOCOL_DIR);
    for (const p of proofs)
      console.log(`${p.row}: ${p.message} (seed ${p.seed}, path ${p.path}); ${p.difference}`);
  } catch (error) {
    if (!(error instanceof FaultError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
