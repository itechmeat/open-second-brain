/**
 * The kept traces of the store migration model as data: their types,
 * directory constants, reader, writer text and comparison. This module
 * keeps no Quint launcher, so tests that only read or compare kept traces
 * do not reach the model tools.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { ScheduledStep, StoreMigrationRow } from "./schedules.ts";

export const TRACE_VERSION = 1;
export const TRACE_EXTENSION = ".json";

export const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
export const STORE_MIGRATION_DIR = join(REPO_ROOT, "verification", "store-migration");
export const KEPT_DIR = join(STORE_MIGRATION_DIR, "traces");

export class TraceError extends Error {}

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface TraceState {
  readonly action: string;
  readonly choice: string;
  readonly vars: Readonly<Record<string, Json>>;
}

export interface Trace {
  readonly version: number;
  readonly schedule: string;
  readonly row: StoreMigrationRow;
  readonly maxSteps: number;
  readonly initial: string;
  readonly steps: ReadonlyArray<ScheduledStep>;
  readonly states: ReadonlyArray<TraceState>;
}

export const traceText = (trace: Trace): string => `${JSON.stringify(trace, null, 2)}\n`;

function traceNameOf(path: string): string | null {
  const base = path.split(/[\\/]/).at(-1) ?? "";
  return base.endsWith(TRACE_EXTENSION) && base.length > TRACE_EXTENSION.length
    ? base.slice(0, -TRACE_EXTENSION.length)
    : null;
}

export function readTraces(dir: string): Map<string, Trace> {
  if (!existsSync(dir)) throw new TraceError(`no trace directory ${dir}`);
  const kept = new Map<string, Trace>();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = traceNameOf(entry.name);
    if (!entry.isFile() || name === null) throw new TraceError(`${entry.name} is not a trace file`);
    const text = readFileSync(join(dir, entry.name), "utf8");
    if (text.trim() === "") throw new TraceError(`trace ${name} is empty`);
    const trace = JSON.parse(text) as Trace;
    if (trace.version !== TRACE_VERSION) {
      throw new TraceError(`trace ${name} has the unknown version ${String(trace.version)}`);
    }
    if (trace.schedule !== name) {
      throw new TraceError(`trace ${name} names the schedule ${String(trace.schedule)}`);
    }
    kept.set(name, trace);
  }
  return kept;
}

export function firstDifference(a: unknown, b: unknown, path = ""): string | null {
  if (Object.is(a, b)) return null;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
      if (i >= a.length || i >= b.length) return `${path}[${i}]`;
      const d = firstDifference(a[i], b[i], `${path}[${i}]`);
      if (d !== null) return d;
    }
    return null;
  }
  if (
    a !== null &&
    b !== null &&
    typeof a === "object" &&
    typeof b === "object" &&
    !Array.isArray(a) &&
    !Array.isArray(b)
  ) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].toSorted();
    for (const key of keys) {
      if (!(key in a) || !(key in b)) return `${path}.${key}`;
      const d = firstDifference(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
        `${path}.${key}`,
      );
      if (d !== null) return d;
    }
    return null;
  }
  return path === "" ? "(root)" : path;
}

export function compareTraces(
  rederived: ReadonlyArray<Trace>,
  kept: ReadonlyMap<string, Trace>,
): string[] {
  const problems: string[] = [];
  const names = new Set(rederived.map((t) => t.schedule));
  for (const name of kept.keys()) {
    if (!names.has(name)) problems.push(`trace ${name} is kept but no schedule derives it`);
  }
  for (const trace of rederived) {
    const old = kept.get(trace.schedule);
    if (old === undefined) {
      problems.push(`trace ${trace.schedule} is missing from the kept traces`);
      continue;
    }
    const { states: newStates, ...newHead } = trace;
    const { states: oldStates = [], ...oldHead } = old;
    const head = firstDifference(oldHead, newHead);
    if (head !== null) {
      problems.push(`trace ${trace.schedule}: differs at ${head}`);
      continue;
    }
    for (let i = 0; i < Math.max(newStates.length, oldStates.length); i += 1) {
      const d = firstDifference(oldStates[i], newStates[i]);
      if (d !== null) {
        const step = newStates[i] ?? oldStates[i]!;
        problems.push(
          `trace ${trace.schedule}: step ${i} (${step.action}) differs at ${d === "(root)" ? "the whole state" : d}`,
        );
        break;
      }
    }
  }
  return problems;
}
