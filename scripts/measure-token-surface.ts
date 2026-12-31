#!/usr/bin/env -S bun
/**
 * Token-surface report (token-diet, epic t_5e6826f3).
 *
 * Prints the serialized size of the advertised MCP tool surface (what
 * every client of a non-deferred host pays per request), the hidden
 * deprecated-alias overhead, the server instructions, and - when a
 * vault is resolvable - the size of the budgeted active.md injection.
 * The measuring functions live with the metrics of the benchmark.
 *
 * Usage: bun run scripts/measure-token-surface.ts [--json]
 */

import { measureTokenSurface, renderTokenSurface } from "../benchmarks/metrics/token-surface.ts";

const report = measureTokenSurface();
const text = process.argv.includes("--json")
  ? JSON.stringify(report, null, 2)
  : renderTokenSurface(report);
process.stdout.write(`${text}\n`);
