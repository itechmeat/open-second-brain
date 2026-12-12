/**
 * The kill switch of the content repairs: one rule, several, or all.
 *
 *  - the store setting `repairs.off` (operator-only, every machine of the
 *    store agrees): `none` (the default), `all`, or rule ids separated by
 *    commas or spaces;
 *  - the environment variable `O2B_REPAIRS_OFF`, the same values, for one
 *    machine or one process (the test suite's preload sets `all`).
 *
 * A rule is off when either names it or says `all`. An off rule detects
 * nothing, writes nothing, and its targets wait; turning it on again
 * picks them up at the next run.
 */

import { callerEnv } from "../runtime/connection-context.ts";
import { SETTING_REPAIRS_OFF } from "../store/constants.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";

/** The environment variable of the kill switch. */
export const REPAIRS_OFF_ENV = "O2B_REPAIRS_OFF";

/** What the switch turns off. */
export interface RepairsOff {
  readonly all: boolean;
  readonly rules: ReadonlySet<string>;
}

export const NOTHING_OFF: RepairsOff = Object.freeze({ all: false, rules: new Set<string>() });

/** Parse one value of the switch; an unparseable value turns nothing off. */
export function parseRepairsOff(value: unknown): RepairsOff {
  if (typeof value !== "string") return NOTHING_OFF;
  const words = value
    .split(/[\s,]+/u)
    .map((w) => w.trim())
    .filter((w) => w !== "");
  if (words.includes("all")) return { all: true, rules: new Set() };
  return { all: false, rules: new Set(words.filter((w) => w !== "none")) };
}

function merge(a: RepairsOff, b: RepairsOff): RepairsOff {
  return { all: a.all || b.all, rules: new Set([...a.rules, ...b.rules]) };
}

/**
 * The switch as the caller's environment sets it: the process's own, or,
 * in the shared MCP process, the environment of the session whose start
 * or call runs now.
 */
export function envRepairsOff(env: NodeJS.ProcessEnv = callerEnv()): RepairsOff {
  return parseRepairsOff(env[REPAIRS_OFF_ENV]);
}

/** The switch as the store setting sets it, read from the `settings` stream of `shared`. */
export function storeRepairsOff(root: string): RepairsOff {
  try {
    const records = readStreamRecords(
      root,
      "shared",
      { stream: "settings" },
      { keep: (r) => r.body["key"] === SETTING_REPAIRS_OFF },
    ).records;
    return parseRepairsOff(settingValue(foldSettings(records), SETTING_REPAIRS_OFF));
  } catch {
    return NOTHING_OFF;
  }
}

/** The switch in force: the environment and the store setting together. */
export function repairsOff(root: string | null, env: NodeJS.ProcessEnv = callerEnv()): RepairsOff {
  const fromEnv = envRepairsOff(env);
  if (fromEnv.all || root === null) return fromEnv;
  return merge(fromEnv, storeRepairsOff(root));
}

/** Whether `rule` is off. */
export function ruleOff(off: RepairsOff, rule: string): boolean {
  return off.all || off.rules.has(rule);
}
