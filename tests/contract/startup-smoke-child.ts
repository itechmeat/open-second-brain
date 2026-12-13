/**
 * The program of the start-up smoke test and the pure functions the test
 * shares with it (openspec change `startup-smoke`).
 *
 * Run as a program, `bun startup-smoke-child.ts <root> [--registries]`, it
 * loads the entry module of the command line and then every source module
 * under `<root>/src`, optionally builds the tool table of every scope and
 * the command manifest, and writes exactly one report line to standard
 * output. It imports nothing from `src/` statically: every module is
 * loaded through the one loop, so a module that fails is reported by name
 * instead of ending this program before it can report.
 */

import { createHash } from "node:crypto";
import { readdirSync, writeSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

/** Why a module is not loaded. No other kind exists. */
export type SmokeExclusion =
  | { readonly kind: "entry"; readonly reason: string }
  | { readonly kind: "host-sdk"; readonly reason: string; readonly package: string };

/** The bootstrap entry file: it installs dependencies and runs the product when loaded. */
const BOOTSTRAP_ENTRY = "src/cli/deps-bootstrap.ts";

/** The modules the child never loads, keyed by path with forward slashes. */
export const SMOKE_EXCLUSIONS: Readonly<Record<string, SmokeExclusion>> = Object.freeze({
  [BOOTSTRAP_ENTRY]: {
    kind: "entry",
    reason:
      "Entry file of a self-start: it installs dependencies and runs the command line when loaded.",
  },
  "src/openclaw/index.ts": {
    kind: "host-sdk",
    reason: "Imports the plugin SDK of its host, which this package does not install.",
    package: "openclaw",
  },
});

/** The only paths an `entry` exclusion may name. */
export const APPROVED_ENTRY_PATHS: ReadonlyArray<string> = Object.freeze([BOOTSTRAP_ENTRY]);

/** The positive sign that a file runs the command line at top level. */
export const ENTRY_EVIDENCE = "main(process.argv";

/** The guard of a file that runs its program only when started as one. */
const MAIN_GUARD = "import.meta.main";

/** The entry module of the command line, always loaded first. */
export const SMOKE_ENTRY = "src/cli/main.ts";

/** The shortest reason an exclusion may give. */
const MIN_REASON_LENGTH = 20;

const SOURCE_DIR = "src";
const MODULE_SUFFIX = ".ts";
const DECLARATION_SUFFIX = ".d.ts";

/** A path with every backslash replaced by a forward slash. */
function forwardSlashes(path: string): string {
  return path.replaceAll("\\", "/");
}

/**
 * Every file under `<root>/src` whose name ends in `.ts` and not in
 * `.d.ts`, relative to `root`, with forward slashes, sorted by code unit.
 * Every directory is entered, one whose name starts with a dot included.
 */
export function scanSmokeTree(root: string): string[] {
  const entries = readdirSync(join(root, SOURCE_DIR), { recursive: true, withFileTypes: true });
  const paths: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith(MODULE_SUFFIX) || entry.name.endsWith(DECLARATION_SUFFIX)) continue;
    paths.push(forwardSlashes(relative(root, join(entry.parentPath, entry.name))));
  }
  return paths.toSorted();
}

/**
 * The load order: `paths` without the keys of `exclusions` (exact string),
 * with `SMOKE_ENTRY` first when it is among them, the rest in the given
 * order. The one definition of the order, for the child and the test.
 */
export function orderSmokeModules(
  paths: ReadonlyArray<string>,
  exclusions: Readonly<Record<string, SmokeExclusion>>,
): string[] {
  const kept = paths.filter((path) => !Object.hasOwn(exclusions, path));
  if (!kept.includes(SMOKE_ENTRY)) return kept;
  return [SMOKE_ENTRY, ...kept.filter((path) => path !== SMOKE_ENTRY)];
}

/** The SHA-256 of the paths joined by a line feed, lower-case hexadecimal. */
export function digestSmokeModules(ordered: ReadonlyArray<string>): string {
  return createHash("sha256").update(ordered.join("\n")).digest("hex");
}

const PROBLEM_NOT_IN_TREE =
  "not a file of the tree (paths compare by exact string, letter case counts)";
const PROBLEM_SHORT_REASON = `reason too short (fewer than ${MIN_REASON_LENGTH} characters)`;
const PROBLEM_NOT_APPROVED = "not an approved entry path";
const PROBLEM_NO_EVIDENCE = `no evidence that it runs a program (no "${ENTRY_EVIDENCE}")`;
const PROBLEM_GUARDED = `guarded by "${MAIN_GUARD}", so loading it runs nothing`;
const PROBLEM_NOT_EXCLUDED = "runs a program when loaded but is not excluded";
const PROBLEM_NO_PACKAGE = "package not named";
const PROBLEM_INSTALLED = "package is installed";
const PROBLEM_NO_IMPORT = "no import of that package";

/** Whether `text` imports exactly `pkg` or one of its subpaths. */
function importsPackage(text: string, pkg: string): boolean {
  return text.includes(`from "${pkg}"`) || text.includes(`from "${pkg}/`);
}

/** Whether loading the file with `text` runs a program: evidence present, no guard. */
function runsWhenLoaded(text: string): boolean {
  return text.includes(ENTRY_EVIDENCE) && !text.includes(MAIN_GUARD);
}

/** The problems of one exclusion whose key is a file of the tree. */
function exclusionProblems(
  key: string,
  exclusion: SmokeExclusion,
  readText: (path: string) => string,
  dependencyNames: ReadonlyArray<string>,
): string[] {
  const problems: string[] = [];
  if (exclusion.reason.length < MIN_REASON_LENGTH) problems.push(PROBLEM_SHORT_REASON);
  const text = readText(key);
  if (exclusion.kind === "entry") {
    if (!APPROVED_ENTRY_PATHS.includes(key)) problems.push(PROBLEM_NOT_APPROVED);
    if (!text.includes(ENTRY_EVIDENCE)) problems.push(PROBLEM_NO_EVIDENCE);
    if (text.includes(MAIN_GUARD)) problems.push(PROBLEM_GUARDED);
    return problems;
  }
  if (exclusion.package === "") {
    problems.push(PROBLEM_NO_PACKAGE);
    return problems;
  }
  if (dependencyNames.includes(exclusion.package)) problems.push(PROBLEM_INSTALLED);
  if (!importsPackage(text, exclusion.package)) problems.push(PROBLEM_NO_IMPORT);
  return problems;
}

/**
 * One sentence per problem of the exclusion list, empty when it is valid.
 * Keys are compared with `inventory` by exact string, so a key that differs
 * from its file by letter case is a problem on every platform. An approved
 * entry path of the tree that would run a program when loaded and that no
 * key names exactly is a problem too, so a missing or misspelled entry
 * exclusion never lets the child load it.
 */
export function validateSmokeExclusions(input: {
  readonly exclusions: Readonly<Record<string, SmokeExclusion>>;
  readonly inventory: ReadonlyArray<string>;
  readonly readText: (path: string) => string;
  readonly dependencyNames: ReadonlyArray<string>;
}): string[] {
  const problems: string[] = [];
  for (const [key, exclusion] of Object.entries(input.exclusions)) {
    const found = input.inventory.includes(key)
      ? exclusionProblems(key, exclusion, input.readText, input.dependencyNames)
      : [PROBLEM_NOT_IN_TREE];
    for (const problem of found) problems.push(`exclusion ${key}: ${problem}`);
  }
  for (const path of APPROVED_ENTRY_PATHS) {
    if (!input.inventory.includes(path) || Object.hasOwn(input.exclusions, path)) continue;
    if (runsWhenLoaded(input.readText(path)))
      problems.push(`file ${path}: ${PROBLEM_NOT_EXCLUDED}`);
  }
  return problems;
}

/** The prefix of the one report line. */
export const SMOKE_REPORT_PREFIX = "startup-smoke ";
/** The prefix of the line written when the process ends before it reported. */
export const SMOKE_ABORT_PREFIX = "startup-smoke-aborted ";

export interface SmokeFailure {
  readonly module: string;
  readonly error: string;
}

export interface SmokeReport {
  readonly modules: number;
  readonly digest: string;
  readonly failures: ReadonlyArray<SmokeFailure>;
  readonly registries: null | {
    readonly tools: Readonly<Record<string, number>>;
    readonly commands: number;
  };
}

export interface SmokeAborted {
  readonly during: string | null;
  readonly code: number;
}

export interface SmokeOutput {
  readonly report: SmokeReport | null;
  readonly aborted: SmokeAborted | null;
  readonly problems: ReadonlyArray<string>;
  readonly extra: string;
}

export const OUTPUT_EMPTY = "no output";
export const OUTPUT_UNTERMINATED = "unterminated output";
export const OUTPUT_BESIDE = "output beside the report";
export const OUTPUT_SEVERAL = "more than one report line";
export const OUTPUT_MALFORMED = "malformed report";

const LINE_FEED = "\n";
const CARRIAGE_RETURN = "\r";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isFailure(value: unknown): value is SmokeFailure {
  return isRecord(value) && typeof value.module === "string" && typeof value.error === "string";
}

function isRegistries(value: unknown): value is SmokeReport["registries"] {
  if (value === null) return true;
  if (!isRecord(value) || !isCount(value.commands) || !isRecord(value.tools)) return false;
  return Object.values(value.tools).every(isCount);
}

function isReport(value: unknown): value is SmokeReport {
  return (
    isRecord(value) &&
    isCount(value.modules) &&
    typeof value.digest === "string" &&
    Array.isArray(value.failures) &&
    value.failures.every(isFailure) &&
    "registries" in value &&
    isRegistries(value.registries)
  );
}

function isAborted(value: unknown): value is SmokeAborted {
  return (
    isRecord(value) &&
    (value.during === null || typeof value.during === "string") &&
    typeof value.code === "number"
  );
}

/** The parsed JSON of `text`, or `undefined` when it does not parse. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

type PrefixedLine =
  | { readonly report: SmokeReport; readonly aborted: null }
  | { readonly report: null; readonly aborted: SmokeAborted };

/** The report or abort a prefixed line holds, or `null` when it is malformed. */
function parsePrefixedLine(line: string): PrefixedLine | null {
  if (line.startsWith(SMOKE_REPORT_PREFIX)) {
    const value = parseJson(line.slice(SMOKE_REPORT_PREFIX.length));
    return isReport(value) ? { report: value, aborted: null } : null;
  }
  const value = parseJson(line.slice(SMOKE_ABORT_PREFIX.length));
  return isAborted(value) ? { report: null, aborted: value } : null;
}

function isPrefixed(line: string): boolean {
  return line.startsWith(SMOKE_REPORT_PREFIX) || line.startsWith(SMOKE_ABORT_PREFIX);
}

/**
 * Decides the child's standard output strictly. It is acceptable only as
 * exactly one prefixed line of the matching shape, ended by a line feed
 * with an optional carriage return before it. Any other byte is a problem,
 * and the offending lines are kept verbatim in `extra`.
 */
export function parseSmokeOutput(stdout: string): SmokeOutput {
  if (stdout === "") return { report: null, aborted: null, problems: [OUTPUT_EMPTY], extra: "" };
  const problems: string[] = [];
  const offending = new Set<number>();
  const terminated = stdout.endsWith(LINE_FEED);
  const raw = (terminated ? stdout.slice(0, -LINE_FEED.length) : stdout).split(LINE_FEED);
  const lines = raw.map((line, index) =>
    (terminated || index < raw.length - 1) && line.endsWith(CARRIAGE_RETURN)
      ? line.slice(0, -CARRIAGE_RETURN.length)
      : line,
  );
  if (!terminated) {
    problems.push(OUTPUT_UNTERMINATED);
    offending.add(lines.length - 1);
  }
  const prefixed = lines.flatMap((line, index) => (isPrefixed(line) ? [index] : []));
  const beside = lines.flatMap((line, index) => (isPrefixed(line) ? [] : [index]));
  if (beside.length > 0) {
    problems.push(OUTPUT_BESIDE);
    for (const index of beside) offending.add(index);
  }
  let parsed: PrefixedLine | null = null;
  if (prefixed.length > 1) {
    problems.push(OUTPUT_SEVERAL);
    for (const index of prefixed) offending.add(index);
  } else if (prefixed.length === 1) {
    const index = prefixed[0] as number;
    parsed = parsePrefixedLine(lines[index] as string);
    if (parsed === null) {
      problems.push(OUTPUT_MALFORMED);
      offending.add(index);
    }
  }
  const extra = [...offending]
    .toSorted((a, b) => a - b)
    .map((index) => lines[index])
    .join(LINE_FEED);
  return {
    report: parsed?.report ?? null,
    aborted: parsed?.aborted ?? null,
    problems,
    extra,
  };
}

/** The error texts of the ways a registry step can fail. */
export const REGISTRY_IMPORT_FAILED = "a module of the registry failed to load";
export const REGISTRY_THREW = "building the tool table threw";
export const REGISTRY_NOT_A_LIST = "the tool table is not a list";
export const REGISTRY_NO_TOOL = "the tool table has no tool";
export const REGISTRY_NO_HANDLER = "a tool of the table has no handler function";
export const REGISTRY_MANIFEST_THREW = "building the command manifest threw";
export const REGISTRY_NO_COMMAND = "the command manifest has no command";

/** The flag that asks the child to build the registries after the modules. */
export const SMOKE_REGISTRIES_FLAG = "--registries";

const REGISTRY_TOOLS = "registry:tools";
const REGISTRY_COMMANDS = "registry:commands";
const TOOL_CONTRACT_MODULE = "src/mcp/tool-contract.ts";
const TOOLS_MODULE = "src/mcp/tools.ts";
const COMMAND_MANIFEST_MODULE = "src/cli/command-manifest.ts";

/** The longest error text a failure keeps. */
const ERROR_TEXT_LIMIT = 300;

/** The first line of the message of `error`, cut to `ERROR_TEXT_LIMIT` characters. */
function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return (message.split(/\r?\n/, 1)[0] ?? "").slice(0, ERROR_TEXT_LIMIT);
}

/** The export `name` of `mod`, or an error that names the module and the export. */
function exported(mod: Record<string, unknown>, module: string, name: string): unknown {
  if (!(name in mod)) throw new Error(`${module} has no export ${name}`);
  return mod[name];
}

/** The number of commands of a manifest node at every level below it. */
function countCommands(node: unknown): number {
  if (!isRecord(node) || !Array.isArray(node.commands)) return 0;
  return node.commands.reduce((sum: number, child: unknown) => sum + 1 + countCommands(child), 0);
}

/**
 * The program: loads every module of `<root>`, builds the registries when
 * asked, writes one report line and ends with code 0 when nothing failed.
 */
async function runChild(root: string, registries: boolean): Promise<never> {
  let during: string | null = null;
  let reported = false;
  const attempted: string[] = [];
  const failures: SmokeFailure[] = [];
  const fail = (module: string, error: string): void => {
    failures.push({ module, error });
  };
  const load = (module: string): Promise<Record<string, unknown>> =>
    import(pathToFileURL(join(root, module)).href) as Promise<Record<string, unknown>>;

  process.on("exit", (code) => {
    if (reported) return;
    writeSync(1, `${SMOKE_ABORT_PREFIX}${JSON.stringify({ during, code })}${LINE_FEED}`);
  });

  for (const module of orderSmokeModules(scanSmokeTree(root), SMOKE_EXCLUSIONS)) {
    during = module;
    attempted.push(module);
    try {
      // One module at a time, in the load order, so `during` names the one being loaded.
      // oxlint-disable-next-line no-await-in-loop
      await load(module);
    } catch (error) {
      fail(module, errorText(error));
    }
  }

  let built: SmokeReport["registries"] = null;
  if (registries) {
    const tools: Record<string, number> = {};
    during = REGISTRY_TOOLS;
    let scopes: unknown[] = [];
    let buildToolTable: ((scope: unknown) => unknown) | null = null;
    try {
      const contract = await load(TOOL_CONTRACT_MODULE);
      const table = await load(TOOLS_MODULE);
      scopes = [...(exported(contract, TOOL_CONTRACT_MODULE, "TOOL_SCOPES") as unknown[])];
      buildToolTable = exported(table, TOOLS_MODULE, "buildToolTable") as (
        scope: unknown,
      ) => unknown;
    } catch (error) {
      fail(REGISTRY_TOOLS, `${REGISTRY_IMPORT_FAILED}: ${errorText(error)}`);
    }
    if (buildToolTable !== null) {
      for (const scope of scopes) {
        const step = `${REGISTRY_TOOLS}:${String(scope)}`;
        during = step;
        tools[String(scope)] = 0;
        try {
          const table = buildToolTable(scope);
          if (!Array.isArray(table)) {
            fail(step, REGISTRY_NOT_A_LIST);
            continue;
          }
          tools[String(scope)] = table.length;
          if (table.length === 0) fail(step, REGISTRY_NO_TOOL);
          else if (!table.every((tool) => isRecord(tool) && typeof tool.handler === "function")) {
            fail(step, REGISTRY_NO_HANDLER);
          }
        } catch (error) {
          fail(step, `${REGISTRY_THREW}: ${errorText(error)}`);
        }
      }
    }
    during = REGISTRY_COMMANDS;
    let commands = 0;
    let manifestForJson: (() => unknown) | null = null;
    try {
      const mod = await load(COMMAND_MANIFEST_MODULE);
      manifestForJson = exported(mod, COMMAND_MANIFEST_MODULE, "manifestForJson") as () => unknown;
    } catch (error) {
      fail(REGISTRY_COMMANDS, `${REGISTRY_IMPORT_FAILED}: ${errorText(error)}`);
    }
    if (manifestForJson !== null) {
      try {
        commands = countCommands(manifestForJson());
        if (commands === 0) fail(REGISTRY_COMMANDS, REGISTRY_NO_COMMAND);
      } catch (error) {
        fail(REGISTRY_COMMANDS, `${REGISTRY_MANIFEST_THREW}: ${errorText(error)}`);
      }
    }
    built = { tools, commands };
  }

  during = null;
  const report: SmokeReport = {
    modules: attempted.length,
    digest: digestSmokeModules(attempted),
    failures,
    registries: built,
  };
  writeSync(1, `${SMOKE_REPORT_PREFIX}${JSON.stringify(report)}${LINE_FEED}`);
  reported = true;
  process.exit(failures.length === 0 ? 0 : 1);
}

if (import.meta.main) {
  const [root, ...flags] = process.argv.slice(2);
  if (root === undefined)
    throw new Error("startup-smoke-child: the root directory argument is missing");
  await runChild(root, flags.includes(SMOKE_REGISTRIES_FLAG));
}
