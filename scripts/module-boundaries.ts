#!/usr/bin/env bun
/**
 * Module boundaries: reads the import graph of `src/` as
 * `docs/module-conventions.md` defines it and reports where the tree
 * stands against the Static rules of that document.
 *
 * Not a gate. A finding (a cycle, a direction fault, a counted use, a
 * breach record) never changes the exit code. An extraction error (a
 * relative specifier that resolves to nothing, one that leaves the
 * repository, a file directly in `src/`) does, because the numbers
 * beside it are then incomplete.
 *
 * Exit codes:
 *   0  the report was printed
 *   1  the report was printed, and the graph holds extraction errors
 *   2  the arguments are not understood
 *
 * Usage:
 *   bun run boundaries:report              # text report, elapsed time on stderr
 *   bun run boundaries:report -- --json    # JSON report only
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildGraph } from "./boundaries/graph.ts";
import { buildReport, renderReportJson, renderReportText } from "./boundaries/report.ts";
import { EMPTY_POLICY } from "./boundaries/types.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const REPORT_FLAG = "--report";
const JSON_FLAG = "--json";
const KNOWN_FLAGS: ReadonlySet<string> = new Set([REPORT_FLAG, JSON_FLAG]);

export const EXIT_OK = 0;
export const EXIT_EXTRACTION_ERROR = 1;
export const EXIT_USAGE = 2;

export const USAGE = `usage: bun run scripts/module-boundaries.ts ${REPORT_FLAG} [${JSON_FLAG}]`;

export interface ModuleBoundariesRunOptions {
  readonly root: string;
  readonly argv: ReadonlyArray<string>;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

/** The parsed arguments, or `null` when they are not understood. */
function parseArguments(argv: ReadonlyArray<string>): { readonly json: boolean } | null {
  const seen = new Set<string>();
  for (const argument of argv) {
    if (!KNOWN_FLAGS.has(argument) || seen.has(argument)) return null;
    seen.add(argument);
  }
  return seen.has(REPORT_FLAG) ? { json: seen.has(JSON_FLAG) } : null;
}

export function runModuleBoundaries(options: ModuleBoundariesRunOptions): number {
  const args = parseArguments(options.argv);
  if (args === null) {
    options.stderr(`${USAGE}\n`);
    return EXIT_USAGE;
  }
  const started = performance.now();
  const graph = buildGraph(options.root);
  const report = buildReport(graph, EMPTY_POLICY);
  options.stdout(args.json ? renderReportJson(report) : renderReportText(report));
  for (const error of graph.errors) {
    options.stderr(`error ${error.code} ${error.file}: ${error.detail}\n`);
  }
  if (!args.json) options.stderr(`elapsed: ${Math.round(performance.now() - started)} ms\n`);
  return graph.errors.length > 0 ? EXIT_EXTRACTION_ERROR : EXIT_OK;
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
