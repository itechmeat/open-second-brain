/**
 * The form `--measure` of the module boundaries program:
 *
 *   --measure --module <name> [--json]
 *       the listing of one module of the catalogue; writes nothing.
 *   --measure --save <dir> [--base <ref>]
 *       the load listing, the graph, the report, the cycles form and the
 *       cut list of the tree, or of the tracked files of `<ref>` measured
 *       with the current code, written to `<dir>`.
 *   --measure --compare <dir> [--module <name>] [--accept <file>]
 *             [--declared <n>] [--plan <moves.json>] [--raw | --exact]
 *             [--ceiling <numbers.json>]
 *       the tree compared with a saved measurement; `--exact`, valid only
 *       with `--plan`, holds the comparison to equality under the plan's
 *       mapping, with no admission, no growth and no shrinking accepted;
 *       a given accept file is a finding of its own, and a declared count
 *       is a usage error unless it is `0`. `--raw` holds every existing
 *       load point to the files it had, a door and a kernel file included,
 *       and takes no accept file. `--ceiling` holds the count of every
 *       load point and of every route of a caller to the numbers of a
 *       file `--save` wrote as `numbers.json`.
 *
 * Exit 0 without a finding, 1 on a finding or a tree that cannot be
 * measured, 2 on a usage error or an input file that cannot be used.
 */

import { compareMeasurement } from "./measure-compare.ts";
import {
  moduleListing,
  noRowUsage,
  renderListingJson,
  renderListingText,
} from "./measure-module.ts";
import { measureTree, saveMeasurement } from "./measure-save.ts";
import { withRevisionTree } from "./revision-tree.ts";

export const MEASURE_FLAG = "--measure";

const EXIT_OK = 0;
const EXIT_FAILURE = 1;
const EXIT_USAGE = 2;

const VALUE_FLAGS = [
  "--module",
  "--save",
  "--base",
  "--compare",
  "--accept",
  "--declared",
  "--plan",
  "--ceiling",
] as const;
type ValueFlag = (typeof VALUE_FLAGS)[number];
const JSON_FLAG = "--json";
const EXACT_FLAG = "--exact";
const RAW_FLAG = "--raw";
/** The flags that take no value. */
const SWITCHES: ReadonlySet<string> = new Set([MEASURE_FLAG, JSON_FLAG, EXACT_FLAG, RAW_FLAG]);
const OPTION_PREFIX = "--";
/** The exact change of the declared count, which a removed declaration makes negative. */
const COUNT_CHANGE = /^-?\d+$/;

/** What each form allows besides the flag that names it. */
const ALLOWED: Readonly<Record<"listing" | "save" | "compare", ReadonlySet<string>>> = {
  listing: new Set(["--module", JSON_FLAG]),
  save: new Set(["--save", "--base"]),
  compare: new Set([
    "--compare",
    "--module",
    "--accept",
    "--declared",
    "--plan",
    "--ceiling",
    EXACT_FLAG,
    RAW_FLAG,
  ]),
};

export const MEASURE_USAGE = `usage: bun run scripts/module-boundaries.ts ${MEASURE_FLAG} --module <name> [${JSON_FLAG}] | ${MEASURE_FLAG} --save <dir> [--base <ref>] | ${MEASURE_FLAG} --compare <dir> [--module <name>] [--accept <file>] [--declared <n>] [--plan <moves.json> [${EXACT_FLAG}]] [${RAW_FLAG}] [--ceiling <numbers.json>]`;

export interface MeasureRunOptions {
  readonly root: string;
  readonly argv: ReadonlyArray<string>;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

interface Parsed {
  readonly form: "listing" | "save" | "compare";
  readonly values: ReadonlyMap<ValueFlag, string>;
  readonly json: boolean;
  readonly exact: boolean;
  readonly raw: boolean;
}

function parse(argv: ReadonlyArray<string>): Parsed | null {
  const values = new Map<ValueFlag, string>();
  const seen = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (seen.has(argument)) return null;
    seen.add(argument);
    if (SWITCHES.has(argument)) continue;
    if (!(VALUE_FLAGS as ReadonlyArray<string>).includes(argument)) return null;
    const value = argv[index + 1];
    if (value === undefined || value === "" || value.startsWith(OPTION_PREFIX)) return null;
    values.set(argument as ValueFlag, value);
    index += 1;
  }
  if (!seen.has(MEASURE_FLAG)) return null;
  const form = values.has("--compare") ? "compare" : values.has("--save") ? "save" : "listing";
  if (form === "listing" && !values.has("--module")) return null;
  const allowed = ALLOWED[form];
  if ([...seen].some((flag) => flag !== MEASURE_FLAG && !allowed.has(flag))) return null;
  const declared = values.get("--declared");
  if (declared !== undefined && !COUNT_CHANGE.test(declared)) return null;
  const exact = seen.has(EXACT_FLAG);
  // Under --exact an accept file is a finding of the comparison, not a usage
  // error; the comparison holds the declared count at zero, so another
  // declared count contradicts it.
  if (exact && (!values.has("--plan") || Number(declared ?? 0) !== 0)) return null;
  if (exact && values.has("--ceiling")) return null;
  // Under --raw nothing is accepted, and --exact admits nothing already.
  const raw = seen.has(RAW_FLAG);
  if (raw && (exact || values.has("--accept"))) return null;
  return { form, values, json: seen.has(JSON_FLAG), exact, raw };
}

function printErrors(options: MeasureRunOptions, errors: ReadonlyArray<string>): number {
  for (const line of errors) options.stderr(`${line}\n`);
  return EXIT_FAILURE;
}

function runSave(options: MeasureRunOptions, dir: string, base: string | undefined): number {
  const save = (root: string): number => {
    const saved = saveMeasurement(root, dir);
    return "errors" in saved ? printErrors(options, saved.errors) : EXIT_OK;
  };
  if (base === undefined) return save(options.root);
  const result = withRevisionTree(options.root, base, save);
  if ("usage" in result) {
    options.stderr(`${result.usage}\n`);
    return EXIT_USAGE;
  }
  return result.value;
}

/** Run the form `--measure` with `argv`, which holds the flag itself. */
export function runMeasure(options: MeasureRunOptions): number {
  const args = parse(options.argv);
  if (args === null) {
    options.stderr(`${MEASURE_USAGE}\n`);
    return EXIT_USAGE;
  }
  if (args.form === "save") {
    return runSave(options, args.values.get("--save")!, args.values.get("--base"));
  }
  const measured = measureTree(options.root);
  if ("errors" in measured) return printErrors(options, measured.errors);
  const module = args.values.get("--module") ?? null;
  if (args.form === "listing") {
    const result = moduleListing(measured.measurement.inputs, module!);
    if ("usage" in result) {
      options.stderr(`${result.usage}\n`);
      return EXIT_USAGE;
    }
    if ("error" in result) {
      return printErrors(options, [`error - ${result.error.path}: ${result.error.detail}`]);
    }
    options.stdout(
      args.json ? renderListingJson(result.listing) : renderListingText(result.listing),
    );
    return EXIT_OK;
  }
  const catalogue = measured.measurement.inputs.catalogue!;
  if (module !== null && !catalogue.modules.some((row) => row.name === module)) {
    options.stderr(`${noRowUsage(module)}\n`);
    return EXIT_USAGE;
  }
  const compared = compareMeasurement(measured.measurement, {
    saved: args.values.get("--compare")!,
    module,
    accept: args.values.get("--accept") ?? null,
    declared: Number(args.values.get("--declared") ?? "0"),
    plan: args.values.get("--plan") ?? null,
    ceiling: args.values.get("--ceiling") ?? null,
    exact: args.exact,
    raw: args.raw,
  });
  if ("usage" in compared) {
    options.stderr(`${compared.usage}\n`);
    return EXIT_USAGE;
  }
  options.stdout(`${compared.lines.join("\n")}\n`);
  return compared.findings === 0 ? EXIT_OK : EXIT_FAILURE;
}
