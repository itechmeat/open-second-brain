/**
 * Discovery and validation of the lists of checks (design Decision 3).
 *
 * Every protocol is an immediate directory of `<root>/verification/`
 * with a `checks.json`. The whole selection is validated before the
 * checker starts once; any fault is an input error.
 */

import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** The three kinds of a check and the word each expects. */
export type CheckKind = "invariant" | "control" | "witness";

export const CHECK_KINDS: ReadonlyArray<CheckKind> = ["invariant", "control", "witness"];

/** One validated check of a protocol. */
export interface Check {
  readonly protocol: string;
  readonly id: string;
  readonly kind: CheckKind;
  readonly file: string;
  readonly main: string;
  readonly name: string;
  readonly maxSteps: number;
  readonly guards: string | null;
  /** The part of the list the check belongs to, or `null` when the list is not divided. */
  readonly part: number | null;
}

/** One protocol directory and its validated checks. */
export interface Protocol {
  readonly name: string;
  readonly dir: string;
  readonly checks: ReadonlyArray<Check>;
}

/** A fault of the input: arguments, folders or a list. */
export class InputError extends Error {}

export const VERIFICATION_DIR = "verification";
export const CHECKS_FILE = "checks.json";

const STRING_FIELDS = ["id", "file", "main", "name"] as const;
const BASE_FIELDS: ReadonlyArray<string> = ["file", "id", "kind", "main", "maxSteps", "name"];
const GUARDED_FIELDS: ReadonlyArray<string> = [...BASE_FIELDS, "guards"].toSorted();
/** The optional field that divides a list into parts, each checked in a CI leg of its own. */
const PART_FIELD = "part";
/** The name of one part of a protocol: the protocol, a dot and the number of the part. */
const PART_NAME = /^(.+)\.([1-9][0-9]*)$/;
const DRIVE_PREFIX = /^[A-Za-z]:/;

function isInside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return (
    path !== "" &&
    path !== ".." &&
    !path.startsWith(`..${sep}`) &&
    !path.startsWith(sep) &&
    !DRIVE_PREFIX.test(path)
  );
}

/** Whether a name is one safe path component. */
function isSafeComponent(name: string): boolean {
  return (
    name !== "" &&
    name !== "." &&
    name !== ".." &&
    !name.includes("/") &&
    !name.includes("\\") &&
    !DRIVE_PREFIX.test(name)
  );
}

/** Whether a relative model path is written with forward slashes and safe components. */
function isSafeRelativePath(path: string): boolean {
  if (path.includes("\\") || DRIVE_PREFIX.test(path)) return false;
  return path.split("/").every(isSafeComponent);
}

/** The resolved path of `path`, or an input error naming `subject` when it does not resolve. */
function realPathOf(path: string, subject: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    throw new InputError(`${subject} does not resolve: ${(error as Error).message}`);
  }
}

/** The directory of `name` under `verification/`, refused when it is no directory or a link out of it. */
function protocolDir(base: string, name: string): string {
  const dir = join(base, name);
  const stats = lstatSync(dir, { throwIfNoEntry: false });
  if (stats === undefined) throw new InputError(`no protocol ${name} under ${VERIFICATION_DIR}/`);
  if (stats.isSymbolicLink()) {
    const real = realPathOf(dir, name);
    const target = lstatSync(real, { throwIfNoEntry: false });
    if (!isInside(realPathOf(base, VERIFICATION_DIR), real) || target?.isDirectory() !== true) {
      throw new InputError(`${name} is a link that leaves ${VERIFICATION_DIR}/`);
    }
    return dir;
  }
  if (!stats.isDirectory()) throw new InputError(`${name} is not a directory`);
  return dir;
}

/** The names of the selected protocols, in code unit order. */
export function selectProtocols(root: string, only: string | null): string[] {
  const base = join(root, VERIFICATION_DIR);
  const stats = lstatSync(base, { throwIfNoEntry: false });
  if (stats === undefined || !stats.isDirectory()) {
    throw new InputError(`${VERIFICATION_DIR}/ does not exist`);
  }
  const entries = readdirSync(base, { withFileTypes: true });
  if (only !== null) {
    if (!isSafeComponent(only)) throw new InputError(`--only ${only} is not one safe name`);
    if (!entries.some((entry) => entry.name === only)) {
      throw new InputError(`no protocol ${only} under ${VERIFICATION_DIR}/`);
    }
    protocolDir(base, only);
    return [only];
  }
  const names = entries
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => entry.name)
    .toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const name of names) protocolDir(base, name);
  if (names.length === 0) throw new InputError(`${VERIFICATION_DIR}/ holds no protocol`);
  return names;
}

/** What `--only` asks for: a protocol, or one part of its list. */
export interface Selection {
  readonly name: string;
  readonly part: number | null;
}

/**
 * The protocol and the part `only` names. A folder of exactly that name is
 * the whole protocol; otherwise `<protocol>.<number>` is one part of it.
 */
export function selectionOf(root: string, only: string): Selection {
  const named = isSafeComponent(only) ? PART_NAME.exec(only) : null;
  const base = join(root, VERIFICATION_DIR);
  const isDirectory = lstatSync(base, { throwIfNoEntry: false })?.isDirectory() === true;
  if (named === null || (isDirectory && readdirSync(base).includes(only))) {
    return { name: only, part: null };
  }
  return { name: named[1]!, part: Number(named[2]) };
}

/** The protocol with the checks of one part alone; a part without a check is an input error. */
export function partOf(protocol: Protocol, part: number | null): Protocol {
  if (part === null) return protocol;
  const checks = protocol.checks.filter((check) => check.part === part);
  if (checks.length === 0) throw new InputError(`${protocol.name} has no part ${part}`);
  return { ...protocol, checks };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameKeys(value: Record<string, unknown>, keys: ReadonlyArray<string>): boolean {
  const own = Object.keys(value).toSorted();
  return own.length === keys.length && own.every((key, index) => key === keys[index]);
}

/** Validate the parsed `checks.json` of a protocol. */
export function validateChecks(protocol: string, dir: string, value: unknown): Check[] {
  const fail = (reason: string): never => {
    throw new InputError(`${protocol}/${CHECKS_FILE}: ${reason}`);
  };
  if (!isRecord(value) || !sameKeys(value, ["checks"])) fail("is not an object with only checks");
  const list = (value as Record<string, unknown>)["checks"];
  if (!Array.isArray(list) || list.length === 0) fail("checks is not a nonempty array");
  const checks: Check[] = [];
  for (const [index, entry] of (list as unknown[]).entries()) {
    const at = `check ${index + 1}`;
    if (!isRecord(entry)) return fail(`${at} is not an object`);
    const kind = entry["kind"];
    if (typeof kind !== "string" || !CHECK_KINDS.includes(kind as CheckKind)) {
      return fail(`${at} has no valid kind`);
    }
    const required = kind === "invariant" ? BASE_FIELDS : GUARDED_FIELDS;
    const divided = Object.hasOwn(entry, PART_FIELD);
    const fields = divided ? [...required, PART_FIELD].toSorted() : required;
    if (!sameKeys(entry, fields)) return fail(`${at} does not have exactly ${fields.join(", ")}`);
    for (const field of STRING_FIELDS) {
      const text = entry[field];
      if (typeof text !== "string" || text === "")
        return fail(`${at}: ${field} is not a nonempty string`);
    }
    const maxSteps = entry["maxSteps"];
    if (typeof maxSteps !== "number" || !Number.isInteger(maxSteps) || maxSteps < 1) {
      return fail(`${at}: maxSteps is not a positive integer`);
    }
    const part = divided ? entry[PART_FIELD] : null;
    if (divided && (typeof part !== "number" || !Number.isInteger(part) || part < 1)) {
      return fail(`${at}: ${PART_FIELD} is not a positive integer`);
    }
    const guards = kind === "invariant" ? null : entry["guards"];
    if (kind !== "invariant" && (typeof guards !== "string" || guards === "")) {
      return fail(`${at}: guards is not a nonempty string`);
    }
    const file = entry["file"] as string;
    if (!isSafeRelativePath(file)) return fail(`${at}: ${file} is not a safe relative path`);
    const modelPath = join(dir, ...file.split("/"));
    let model: ReturnType<typeof lstatSync>;
    try {
      model = lstatSync(modelPath, { throwIfNoEntry: false });
    } catch (error) {
      return fail(`${at}: ${file} cannot be inspected: ${(error as Error).message}`);
    }
    if (model === undefined || !model.isFile()) return fail(`${at}: ${file} is not a file`);
    if (!isInside(realPathOf(dir, protocol), realPathOf(modelPath, `${protocol}/${file}`))) {
      return fail(`${at}: ${file} leaves the protocol directory`);
    }
    checks.push({
      protocol,
      id: entry["id"] as string,
      kind: kind as CheckKind,
      file,
      main: entry["main"] as string,
      name: entry["name"] as string,
      maxSteps,
      guards: guards as string | null,
      part: part as number | null,
    });
  }
  const ids = new Set<string>();
  for (const check of checks) {
    if (ids.has(check.id)) fail(`id ${check.id} appears twice`);
    ids.add(check.id);
  }
  for (const check of checks) {
    if (check.guards === null) continue;
    const guarded = checks.find((other) => other.id === check.guards);
    if (guarded === undefined || guarded.kind !== "invariant") {
      fail(`${check.id} guards ${check.guards}, which is no invariant of this list`);
    } else if (guarded.maxSteps !== check.maxSteps) {
      fail(`${check.id} has another bound than ${guarded.id}`);
    } else if (guarded.part !== check.part) {
      fail(`${check.id} is in another part than ${guarded.id}`);
    }
  }
  for (const invariant of checks.filter((check) => check.kind === "invariant")) {
    for (const kind of ["control", "witness"] as const) {
      if (!checks.some((check) => check.kind === kind && check.guards === invariant.id)) {
        fail(`invariant ${invariant.id} has no ${kind}`);
      }
    }
  }
  const parts = new Set(checks.map((check) => check.part));
  if (parts.has(null) && parts.size > 1) fail("some checks name a part and some do not");
  if (!parts.has(null)) {
    for (let part = 1; part <= parts.size; part += 1) {
      if (!parts.has(part)) fail(`the parts are not numbered from 1 on: no part ${part}`);
    }
  }
  return checks;
}

/** Read and validate the list of one protocol. */
export function readProtocol(root: string, name: string): Protocol {
  const dir = join(root, VERIFICATION_DIR, name);
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(join(dir, CHECKS_FILE), "utf8"));
  } catch (error) {
    throw new InputError(`${name}/${CHECKS_FILE}: ${(error as Error).message}`);
  }
  return { name, dir, checks: validateChecks(name, dir, value) };
}
