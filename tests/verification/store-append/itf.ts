/**
 * Structured comparison of two ITF traces (design decision 6 of the change
 * `store-door`, "Trace reproducibility"). A trace is parsed as data, so
 * the line endings of the document never matter, while a line ending
 * inside a string value is part of that value. Only the non-semantic
 * annotations under `#meta` are left out: the creation time, the
 * description that carries it, the source location and the link to the
 * format's description. Everything else is compared: the variable list,
 * the initial state, every state in order with every variable, the
 * action taken and the nondeterministic choices, and the remaining
 * `#meta` fields (the format, the status of the run, each state's index).
 */

/** A difference or a refusal, naming the state and the path within it where there is one. */
export class ItfError extends Error {}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** The `#meta` keys that carry no meaning of the run. */
export const NON_SEMANTIC_META: ReadonlySet<string> = new Set([
  "description",
  "format-description",
  "source",
  "timestamp",
]);

const META = "#meta";

/** One parsed trace: its run-level meta, its variable names and its states. */
export interface ItfDocument {
  readonly meta: Readonly<Record<string, Json>>;
  readonly vars: ReadonlyArray<string>;
  readonly states: ReadonlyArray<Readonly<Record<string, Json>>>;
}

function isObject(value: unknown): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `meta` without the keys of {@link NON_SEMANTIC_META}. */
function semanticMeta(meta: unknown, where: string): Record<string, Json> {
  if (meta === undefined) return {};
  if (!isObject(meta)) throw new ItfError(`${where}: ${META} is not an object`);
  return Object.fromEntries(Object.entries(meta).filter(([key]) => !NON_SEMANTIC_META.has(key)));
}

/** Parse the text of an ITF trace; a text that is not one is refused. */
export function parseItf(text: string, name: string): ItfDocument {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new ItfError(`${name}: not JSON (${(error as Error).message})`);
  }
  if (!isObject(value)) throw new ItfError(`${name}: not an ITF object`);
  const vars = value["vars"];
  const states = value["states"];
  if (!Array.isArray(vars) || !vars.every((v) => typeof v === "string")) {
    throw new ItfError(`${name}: vars is not a list of names`);
  }
  if (!Array.isArray(states) || states.length === 0) {
    throw new ItfError(`${name}: no states`);
  }
  const parsed = states.map((state, index) => {
    if (!isObject(state)) throw new ItfError(`${name}: state ${index} is not an object`);
    const out: Record<string, Json> = {};
    for (const [key, entry] of Object.entries(state)) {
      out[key] = key === META ? semanticMeta(entry, `${name}, state ${index}`) : entry;
    }
    return out;
  });
  return { meta: semanticMeta(value[META], name), vars: vars as string[], states: parsed };
}

/** The first path at which two values differ, or `null` when they are equal. */
export function firstDifference(a: Json, b: Json, path = ""): string | null {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return path || "/";
    if (a.length !== b.length) return `${path}/length`;
    for (let i = 0; i < a.length; i += 1) {
      const inner = firstDifference(a[i]!, b[i]!, `${path}/${i}`);
      if (inner !== null) return inner;
    }
    return null;
  }
  if (isObject(a) || isObject(b)) {
    if (!isObject(a) || !isObject(b)) return path || "/";
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].toSorted();
    for (const key of keys) {
      if (!(key in a) || !(key in b)) return `${path}/${key}`;
      const inner = firstDifference(a[key]!, b[key]!, `${path}/${key}`);
      if (inner !== null) return inner;
    }
    return null;
  }
  return a === b ? null : path || "/";
}

/**
 * Throws an {@link ItfError} naming the first difference between the kept
 * trace and a fresh one: the run's meta, the variable list, the number of
 * states, then each state in order from the initial one.
 */
export function assertSameTrace(kept: ItfDocument, fresh: ItfDocument, name: string): void {
  const meta = firstDifference(kept.meta, fresh.meta);
  if (meta !== null) throw new ItfError(`${name}: the run's ${META} differs at ${meta}`);
  const vars = firstDifference([...kept.vars], [...fresh.vars]);
  if (vars !== null) throw new ItfError(`${name}: the variables differ at ${vars}`);
  const shared = Math.min(kept.states.length, fresh.states.length);
  for (let index = 0; index < shared; index += 1) {
    const at = firstDifference(kept.states[index]!, fresh.states[index]!);
    if (at !== null) throw new ItfError(`${name}: state ${index} differs at ${at}`);
  }
  if (kept.states.length !== fresh.states.length) {
    throw new ItfError(
      `${name}: ${kept.states.length} states kept, ${fresh.states.length} derived`,
    );
  }
}
