/**
 * The lines of `boundaries/recorded.txt`: one per recording moment of
 * rule B1 that has happened.
 *
 * `rule <id>` marks the first recording of a rule that binds all code;
 * `module <name>` the declaration of a module, at which the import edges
 * past its door were recorded (rule D1); `shim <path>` the creation of a
 * shim, at which the import edges to it were recorded (rule R4). A line
 * of the first kind never leaves the file once a base holds it; a line
 * of the other two leaves with its module or shim. `cuts` marks the
 * making of the cut list, and never leaves either. `callers flat-roots`
 * and `callers units` mark the first recording of the lists of the callers
 * for the flat roots and for the undeclared units (rule D7), and never
 * leave either.
 */

import { ENFORCED_RULES } from "./entries.ts";
import type { Breach } from "./types.ts";
import { SOURCE_PREFIX, unitOf } from "./units.ts";

const RULE_PREFIX = "rule ";
const MODULE_PREFIX = "module ";
const SHIM_PREFIX = "shim ";

/** The line of the making of the cut list. */
export const CUTS_LINE = "cuts";

/** The line of the first recording of the lists of the callers for the flat roots. */
export const CALLERS_FLAT_LINE = "callers flat-roots";

/** The line of the first recording of the lists of the callers for the undeclared units. */
export const CALLERS_UNITS_LINE = "callers units";

/** Whether a line marks a recording of the lists of the callers. */
export function isCallersLine(line: string): boolean {
  return line === CALLERS_FLAT_LINE || line === CALLERS_UNITS_LINE;
}

/** The line of the first recording of a rule. */
export function ruleLine(rule: string): string {
  return `${RULE_PREFIX}${rule}`;
}

/** The line of the declaration of a module. */
export function moduleLine(name: string): string {
  return `${MODULE_PREFIX}${name}`;
}

/** The line of the creation of a shim. */
export function shimLine(path: string): string {
  return `${SHIM_PREFIX}${path}`;
}

/** The rule a `rule` line names, or `null` for a line of another kind. */
export function ruleOfLine(line: string): string | null {
  return line.startsWith(RULE_PREFIX) ? line.slice(RULE_PREFIX.length) : null;
}

function subjectOf(line: string, prefix: string): string | null {
  if (!line.startsWith(prefix)) return null;
  const subject = line.slice(prefix.length);
  return subject === "" || subject.trim() !== subject ? null : subject;
}

/** The module a `module` line names, or `null`. */
export function moduleOfLine(line: string): string | null {
  return subjectOf(line, MODULE_PREFIX);
}

/** The shim path a `shim` line names, or `null`. */
export function shimOfLine(line: string): string | null {
  const path = subjectOf(line, SHIM_PREFIX);
  return path !== null && path.startsWith(SOURCE_PREFIX) ? path : null;
}

/**
 * The kinds of line `recorded.txt` may hold. A later capability
 * registers its kind here.
 */
const LINE_KINDS: ReadonlyArray<(line: string) => boolean> = [
  (line) => {
    const rule = ruleOfLine(line);
    return rule !== null && (ENFORCED_RULES as ReadonlyArray<string>).includes(rule);
  },
  (line) => moduleOfLine(line) !== null,
  (line) => shimOfLine(line) !== null,
  (line) => line === CUTS_LINE,
  isCallersLine,
];

/** Whether a line of `recorded.txt` is of a known kind. */
export function isKnownRecordedLine(line: string): boolean {
  return LINE_KINDS.some((known) => known(line));
}

/** Whether a line, once a base holds it, may never leave the tree. */
export function isPermanentLine(line: string): boolean {
  return ruleOfLine(line) !== null || line === CUTS_LINE || isCallersLine(line);
}

/** The rule id a finding about a line names: the rule, D1 for a module, R4 for a shim, D7 for the callers. */
export function ruleOfRecordedLine(line: string): string | null {
  if (moduleOfLine(line) !== null) return "D1";
  if (shimOfLine(line) !== null) return "R4";
  if (isCallersLine(line)) return "D7";
  return ruleOfLine(line);
}

/**
 * The line whose presence records an entry: the line of its rule; for
 * D1 the line of the module that holds its target; for R4 the line of
 * the shim it targets.
 */
export function lineOfEntry(entry: Breach): string {
  if (entry.form === "edge" && entry.rule === "D1") {
    const unit = entry.target.startsWith(SOURCE_PREFIX) ? unitOf(entry.target) : null;
    return moduleLine(unit ?? entry.target);
  }
  if (entry.form === "edge" && entry.rule === "R4") return shimLine(entry.target);
  return ruleLine(entry.rule);
}
