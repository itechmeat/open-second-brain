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
 *   --check [--base REF]  the gate. One line per finding on stderr, then
 *                         `boundaries: ok` or `boundaries: <n> findings`
 *                         on stdout. Exit 0 without a finding, else 1.
 *   --update [--base REF] rewrites `boundaries/` so that it only loses
 *                         entries. Exit 1, writing nothing, on an error or
 *                         a line it cannot read, else 0.
 * Exit 2 for arguments that are not understood, a REF git cannot
 * resolve, or a root that is no git work tree.
 *
 * Usage:
 *   bun run boundaries:report [-- --json]
 *   bun run boundaries:check -- --base origin/main
 *   bun run boundaries:update -- --base origin/main
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { baseFromGit, type BaseSnapshot } from "./boundaries/base.ts";
import { readCatalogue } from "./boundaries/catalogue.ts";
import {
  canonicalFiles,
  checkFindings,
  gateInputs,
  policyOf,
  refusalFindings,
  renderFinding,
  updatedBaseline,
  writeFiles,
} from "./boundaries/gate.ts";
import { buildGraph } from "./boundaries/graph.ts";
import { buildReport, renderReportJson, renderReportText } from "./boundaries/report.ts";
import { readStore } from "./boundaries/store.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const REPORT_FLAG = "--report";
const CHECK_FLAG = "--check";
const UPDATE_FLAG = "--update";
const JSON_FLAG = "--json";
const BASE_FLAG = "--base";
const FORMS: ReadonlySet<string> = new Set([REPORT_FLAG, CHECK_FLAG, UPDATE_FLAG]);
const OPTION_PREFIX = "--";

export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_USAGE = 2;

export const USAGE = `usage: bun run scripts/module-boundaries.ts ${REPORT_FLAG} [${JSON_FLAG}] | ${CHECK_FLAG} [${BASE_FLAG} <ref>] | ${UPDATE_FLAG} [${BASE_FLAG} <ref>]`;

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
}

/** The parsed arguments, or `null` when they are not understood. */
function parseArguments(argv: ReadonlyArray<string>): Arguments | null {
  const forms: string[] = [];
  let json = false;
  let base: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (FORMS.has(argument)) {
      forms.push(argument);
    } else if (argument === JSON_FLAG && !json) {
      json = true;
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
  if (json && form !== REPORT_FLAG) return null;
  if (base !== null && form === REPORT_FLAG) return null;
  return { form, json, base };
}

/** The output of one run of the gate or the update. */
export interface GateRunOptions {
  readonly root: string;
  readonly base: BaseSnapshot | null;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

/** The gate over the tree at `root`, compared with `base` when one is given. */
export function runCheck(options: GateRunOptions): number {
  const findings = checkFindings(gateInputs(options.root, options.base));
  for (const finding of findings) options.stderr(`${renderFinding(finding)}\n`);
  options.stdout(
    findings.length === 0 ? "boundaries: ok\n" : `boundaries: ${findings.length} findings\n`,
  );
  return findings.length === 0 ? EXIT_OK : EXIT_FAILURE;
}

/** The update of the tree at `root`, with successors from `base` when one is given. */
export function runUpdate(options: GateRunOptions): number {
  const inputs = gateInputs(options.root, options.base);
  const refusal = refusalFindings(inputs);
  if (refusal.length > 0) {
    for (const finding of refusal) options.stderr(`${renderFinding(finding)}\n`);
    options.stdout(`boundaries: ${refusal.length} findings, nothing written\n`);
    return EXIT_FAILURE;
  }
  const changed = writeFiles(
    options.root,
    inputs.store.raw,
    canonicalFiles(updatedBaseline(inputs)),
  );
  options.stdout(`boundaries: updated ${changed} files\n`);
  return EXIT_OK;
}

function runReport(options: ModuleBoundariesRunOptions, json: boolean): number {
  const started = performance.now();
  const read = readCatalogue(options.root);
  if ("error" in read) {
    options.stderr(`error - docs/module-catalogue.json: ${read.error}\n`);
    return EXIT_FAILURE;
  }
  const graph = buildGraph(options.root);
  const report = buildReport(graph, policyOf(read.catalogue, graph), {
    store: readStore(options.root),
  });
  options.stdout(json ? renderReportJson(report) : renderReportText(report));
  for (const error of graph.errors) {
    options.stderr(`error ${error.code} ${error.file}: ${error.detail}\n`);
  }
  if (!json) options.stderr(`elapsed: ${Math.round(performance.now() - started)} ms\n`);
  return graph.errors.length > 0 ? EXIT_FAILURE : EXIT_OK;
}

export function runModuleBoundaries(options: ModuleBoundariesRunOptions): number {
  const args = parseArguments(options.argv);
  if (args === null) {
    options.stderr(`${USAGE}\n`);
    return EXIT_USAGE;
  }
  if (args.form === REPORT_FLAG) return runReport(options, args.json);
  let base: BaseSnapshot | null = null;
  if (args.base !== null) {
    const snapshot = baseFromGit(options.root, args.base);
    if ("usage" in snapshot) {
      options.stderr(`${snapshot.usage}\n`);
      return EXIT_USAGE;
    }
    base = snapshot;
  }
  const run = { root: options.root, base, stdout: options.stdout, stderr: options.stderr };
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
