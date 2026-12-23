#!/usr/bin/env bun
/**
 * Module boundaries: reads the import graph of `src/` as
 * `docs/module-conventions.md` defines it, reports where the tree stands
 * against the Static rules of that document, and gates every change by
 * rule B1 against the baseline under `boundaries/`.
 *
 * Forms:
 *   --report [--json]     the progress report; no gate. Exit 1 for an
 *                         extraction error or a catalogue that cannot be
 *                         read (then no report), else 0.
 *   --cycles [--json]     the members of every cycle and the import edges
 *                         proposed for cutting; no gate. Exit codes as for
 *                         the report.
 *   --check [--base REF] [--plan <moves.json>] [--staged]
 *                         the gate. One line per finding on stderr, then
 *                         `boundaries: ok` or `boundaries: <n> findings`
 *                         on stdout, and one line per caller with what it
 *                         takes past the doors, which is not judged. Exit 0
 *                         without a finding, else 1.
 *                         `--staged` gates the files of the index (sources
 *                         and baseline) instead of the working tree: the
 *                         form the pre-commit hook runs.
 *   --update [--base REF] [--plan <moves.json>]
 *                         rewrites `boundaries/` so that it only loses
 *                         entries. Exit 1, writing nothing, on an error or
 *                         a line it cannot read, else 0.
 *   --measure ...         the listing of one module, or the load points of
 *                         a tree saved and compared (rule D6); its forms
 *                         and exit codes are those of `boundaries/measure-cli.ts`.
 * Exit 2 for arguments that are not understood, a REF git cannot
 * resolve, or a root that is no git work tree (with `--base` or
 * `--staged`).
 *
 * Usage:
 *   bun run boundaries:report [-- --json]
 *   bun run boundaries:cycles [-- --json]
 *   bun run boundaries:check -- --base origin/main
 *   bun run boundaries:update -- --base origin/main
 *   bun run boundaries:measure -- --module core/brain/sessions
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { baseFromGit, withStagedTree, type BaseSnapshot } from "./boundaries/base.ts";
import { callerSummary } from "./boundaries/caller-lists.ts";
import { CATALOGUE_PATH } from "./boundaries/catalogue.ts";
import { cutFigures } from "./boundaries/cuts.ts";
import { buildCyclesReport, renderCyclesJson, renderCyclesText } from "./boundaries/cycles-form.ts";
import {
  checkFindings,
  gateInputs,
  refusalFindings,
  renderFinding,
  updatedFiles,
  writeFiles,
} from "./boundaries/gate.ts";
import { reportModules } from "./boundaries/levels.ts";
import { MEASURE_FLAG, runMeasure } from "./boundaries/measure-cli.ts";
import { buildReport, renderReportJson, renderReportText } from "./boundaries/report.ts";
import { readAnyPlan } from "./relocation/plan.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const REPORT_FLAG = "--report";
const CHECK_FLAG = "--check";
const UPDATE_FLAG = "--update";
const CYCLES_FLAG = "--cycles";
const JSON_FLAG = "--json";
const BASE_FLAG = "--base";
const PLAN_FLAG = "--plan";
const STAGED_FLAG = "--staged";
const FORMS: ReadonlySet<string> = new Set([REPORT_FLAG, CHECK_FLAG, UPDATE_FLAG, CYCLES_FLAG]);
const OPTION_PREFIX = "--";

export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_USAGE = 2;

export const USAGE = `usage: bun run scripts/module-boundaries.ts ${REPORT_FLAG} [${JSON_FLAG}] | ${CYCLES_FLAG} [${JSON_FLAG}] | ${CHECK_FLAG} [${BASE_FLAG} <ref>] [${PLAN_FLAG} <moves.json>] [${STAGED_FLAG}] | ${UPDATE_FLAG} [${BASE_FLAG} <ref>] [${PLAN_FLAG} <moves.json>]`;

export interface ModuleBoundariesRunOptions {
  readonly root: string;
  readonly argv: ReadonlyArray<string>;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

interface Arguments {
  readonly form: string;
  readonly json: boolean;
  readonly base: string | null;
  readonly plan: string | null;
  readonly staged: boolean;
}

/** The parsed arguments, or `null` when they are not understood. */
function parseArguments(argv: ReadonlyArray<string>): Arguments | null {
  const forms: string[] = [];
  let json = false;
  let base: string | null = null;
  let plan: string | null = null;
  let staged = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (FORMS.has(argument)) {
      forms.push(argument);
    } else if (argument === JSON_FLAG && !json) {
      json = true;
    } else if (argument === STAGED_FLAG && !staged) {
      staged = true;
    } else if (argument === PLAN_FLAG && plan === null) {
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith(OPTION_PREFIX)) return null;
      plan = value;
      index += 1;
    } else if (argument === BASE_FLAG && base === null) {
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith(OPTION_PREFIX)) return null;
      base = value;
      index += 1;
    } else {
      return null;
    }
  }
  if (forms.length !== 1) return null;
  const form = forms[0]!;
  const printing = form === REPORT_FLAG || form === CYCLES_FLAG;
  if (json && !printing) return null;
  if (base !== null && printing) return null;
  if (plan !== null && (printing || base === null)) return null;
  if (staged && form !== CHECK_FLAG) return null;
  return { form, json, base, plan, staged };
}

/** The output of one run of the gate or the update. */
export interface GateRunOptions {
  readonly root: string;
  readonly base: BaseSnapshot | null;
  /** The move mapping of `--plan`, when the caller read one. */
  readonly plan?: ReadonlyMap<string, string> | null;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

/** The gate over the tree at `root`, compared with `base` when one is given. */
export function runCheck(options: GateRunOptions): number {
  const inputs = gateInputs(options.root, options.base, undefined, options.plan ?? null);
  const findings = checkFindings(inputs);
  for (const finding of findings) options.stderr(`${renderFinding(finding)}\n`);
  options.stdout(
    findings.length === 0 ? "boundaries: ok\n" : `boundaries: ${findings.length} findings\n`,
  );
  if (inputs.callers !== null) options.stdout(callerSummary(inputs.callers));
  return findings.length === 0 ? EXIT_OK : EXIT_FAILURE;
}

/** The update of the tree at `root`, with successors from `base` when one is given. */
export function runUpdate(options: GateRunOptions): number {
  const inputs = gateInputs(options.root, options.base, undefined, options.plan ?? null);
  const refusal = refusalFindings(inputs);
  if (refusal.length > 0) {
    for (const finding of refusal) options.stderr(`${renderFinding(finding)}\n`);
    options.stdout(`boundaries: ${refusal.length} findings, nothing written\n`);
    return EXIT_FAILURE;
  }
  const changed = writeFiles(options.root, inputs.store.raw, updatedFiles(inputs));
  options.stdout(`boundaries: updated ${changed} files\n`);
  return EXIT_OK;
}

function runReport(options: ModuleBoundariesRunOptions, json: boolean): number {
  const started = performance.now();
  const inputs = gateInputs(options.root, null);
  if (inputs.declared === null) {
    options.stderr(`error - ${CATALOGUE_PATH}: ${inputs.catalogueError}\n`);
    return EXIT_FAILURE;
  }
  const modules = reportModules(inputs);
  if ("error" in modules) {
    options.stderr(`error - ${modules.error.path}: ${modules.error.detail}\n`);
    return EXIT_FAILURE;
  }
  const graph = { ...inputs.graph, errors: [...inputs.graph.errors, ...inputs.callerErrors] };
  const report = buildReport(graph, inputs.policy, {
    store: inputs.store,
    modules: modules.figures,
    cuts: cutFigures(inputs.cuts!.proposals, inputs.cuts!.tree),
    callers: inputs.callers,
  });
  options.stdout(json ? renderReportJson(report) : renderReportText(report));
  for (const error of graph.errors) {
    options.stderr(`error ${error.code} ${error.file}: ${error.detail}\n`);
  }
  if (!json) options.stderr(`elapsed: ${Math.round(performance.now() - started)} ms\n`);
  return graph.errors.length > 0 ? EXIT_FAILURE : EXIT_OK;
}

function runCycles(options: ModuleBoundariesRunOptions, json: boolean): number {
  const inputs = gateInputs(options.root, null);
  if (inputs.cuts === null) {
    options.stderr(`error - ${CATALOGUE_PATH}: ${inputs.catalogueError}\n`);
    return EXIT_FAILURE;
  }
  const report = buildCyclesReport(inputs);
  options.stdout(json ? renderCyclesJson(report) : renderCyclesText(report));
  for (const error of inputs.graph.errors) {
    options.stderr(`error ${error.code} ${error.file}: ${error.detail}\n`);
  }
  return inputs.graph.errors.length > 0 ? EXIT_FAILURE : EXIT_OK;
}

export function runModuleBoundaries(options: ModuleBoundariesRunOptions): number {
  if (options.argv.includes(MEASURE_FLAG)) return runMeasure(options);
  const args = parseArguments(options.argv);
  if (args === null) {
    options.stderr(`${USAGE}\n`);
    return EXIT_USAGE;
  }
  if (args.form === REPORT_FLAG) return runReport(options, args.json);
  if (args.form === CYCLES_FLAG) return runCycles(options, args.json);
  let base: BaseSnapshot | null = null;
  if (args.base !== null) {
    const snapshot = baseFromGit(options.root, args.base);
    if ("usage" in snapshot) {
      options.stderr(`${snapshot.usage}\n`);
      return EXIT_USAGE;
    }
    base = snapshot;
  }
  let planMap: ReadonlyMap<string, string> | null = null;
  if (args.plan !== null) {
    const read = readAnyPlan(resolve(options.root, args.plan));
    if ("error" in read) {
      options.stderr(`--plan: ${args.plan}: ${read.error}\n`);
      return EXIT_USAGE;
    }
    planMap = new Map(read.plan.moves.map((move) => [move.from, move.to]));
  }
  const run = {
    root: options.root,
    base,
    plan: planMap,
    stdout: options.stdout,
    stderr: options.stderr,
  };
  if (args.staged) {
    const staged = withStagedTree(options.root, (dir) => runCheck({ ...run, root: dir }));
    if ("usage" in staged) {
      options.stderr(`${staged.usage}\n`);
      return EXIT_USAGE;
    }
    return staged.value;
  }
  return args.form === CHECK_FLAG ? runCheck(run) : runUpdate(run);
}

if (import.meta.main) {
  // Set the exit code rather than exiting, so that writes still pending on a pipe drain first.
  process.exitCode = runModuleBoundaries({
    root: ROOT,
    argv: process.argv.slice(2),
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
