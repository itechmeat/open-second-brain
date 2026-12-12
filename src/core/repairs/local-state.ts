/**
 * The device-local state of the content repairs, under the store's
 * device-local directory (never synced): `repairs/`.
 *
 *  - `fingerprint.json`: what the last pass saw (`fingerprint.ts`);
 *  - `journal.jsonl`: one line per rule per run, kept to its last
 *    {@link JOURNAL_KEEP} lines;
 *  - `rules.json`: each rule's back-off after a failure, one hour doubling
 *    to twenty-four;
 *  - `batches.json`: the semantic batches handed to agents (`batches.ts`);
 *  - `requirements.json`: the record kinds this version must not write
 *    (`requirements.ts`);
 *  - `told.json`: what the session start already said once;
 *  - `attic/`: device-local files a rule moved aside, kept
 *    {@link ATTIC_KEEP_DAYS} days;
 *  - `worker.lock`, `worker.log`: the detached worker's lock and its error
 *    output.
 *
 * Every read is fail-soft: a file that is missing or unreadable reads as
 * empty, so a damaged file costs a repeated pass, never a refusal.
 */

import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { atomicWriteFileSync } from "../fs-atomic.ts";

export const REPAIRS_DIR = "repairs";
export const FINGERPRINT_FILE = "fingerprint.json";
export const JOURNAL_FILE = "journal.jsonl";
export const RULES_STATE_FILE = "rules.json";
export const BATCHES_FILE = "batches.json";
export const REQUIREMENTS_FILE = "requirements.json";
export const TOLD_FILE = "told.json";
export const ATTIC_DIR = "attic";
export const WORKER_LOCK = "worker";
export const WORKER_LOG = "worker.log";

/** Lines the journal keeps. */
export const JOURNAL_KEEP = 500;
/** Days a file moved aside stays in the attic. */
export const ATTIC_KEEP_DAYS = 14;
/** The first back-off after a failure. */
export const BACKOFF_FIRST_MS = 60 * 60_000;
/** The longest back-off. */
export const BACKOFF_MAX_MS = 24 * 60 * 60_000;

export function repairsDir(deviceStateDir: string): string {
  return join(deviceStateDir, REPAIRS_DIR);
}

export function repairsPath(deviceStateDir: string, file: string): string {
  return join(repairsDir(deviceStateDir), file);
}

/** Read a JSON object, `null` when missing or not an object. */
export function readJsonObject(path: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Write a JSON object atomically, creating the folder. */
export function writeJsonObject(path: string, value: Record<string, unknown>): void {
  mkdirSync(join(path, ".."), { recursive: true });
  atomicWriteFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

// ----- The journal ----------------------------------------------------------------

/** One line of the journal: one rule in one run. */
export interface JournalLine {
  readonly run: string;
  readonly at: string;
  readonly version: string;
  readonly rule: string;
  readonly status: string;
  readonly dry: boolean;
  readonly targets: number;
  readonly wrote: number;
  readonly moved: number;
  readonly work: number;
  /** The first targets, for a person who looks. */
  readonly sample: ReadonlyArray<string>;
  readonly error?: string;
}

/** Append lines to the journal, keeping its last {@link JOURNAL_KEEP}. */
export function appendJournal(deviceStateDir: string, lines: ReadonlyArray<JournalLine>): void {
  if (lines.length === 0) return;
  const path = repairsPath(deviceStateDir, JOURNAL_FILE);
  mkdirSync(repairsDir(deviceStateDir), { recursive: true });
  appendFileSync(path, lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  const all = readJournal(deviceStateDir);
  if (all.length > JOURNAL_KEEP) {
    atomicWriteFileSync(
      path,
      all
        .slice(-JOURNAL_KEEP)
        .map((l) => `${JSON.stringify(l)}\n`)
        .join(""),
    );
  }
}

/** The journal, oldest first. */
export function readJournal(deviceStateDir: string): JournalLine[] {
  let text: string;
  try {
    text = readFileSync(repairsPath(deviceStateDir, JOURNAL_FILE), "utf8");
  } catch {
    return [];
  }
  const out: JournalLine[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const parsed = JSON.parse(line) as JournalLine;
      if (typeof parsed.run === "string" && typeof parsed.rule === "string") out.push(parsed);
    } catch {
      // a torn line: skipped
    }
  }
  return out;
}

// ----- Back-off per rule ------------------------------------------------------------

export interface RuleBackoff {
  readonly failures: number;
  /** Epoch ms before which the rule does not run again. */
  readonly until: number;
  readonly error: string;
}

export function readBackoffs(deviceStateDir: string): Map<string, RuleBackoff> {
  const raw = readJsonObject(repairsPath(deviceStateDir, RULES_STATE_FILE));
  const out = new Map<string, RuleBackoff>();
  if (raw === null) return out;
  for (const [rule, value] of Object.entries(raw)) {
    if (typeof value !== "object" || value === null) continue;
    const v = value as Record<string, unknown>;
    if (typeof v["failures"] === "number" && typeof v["until"] === "number") {
      out.set(rule, {
        failures: v["failures"],
        until: v["until"],
        error: typeof v["error"] === "string" ? v["error"] : "",
      });
    }
  }
  return out;
}

/** The back-off after `failures` failures in a row: one hour doubling, at most a day. */
export function backoffMs(failures: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** Math.max(0, failures - 1));
}

export function writeBackoffs(
  deviceStateDir: string,
  backoffs: ReadonlyMap<string, RuleBackoff>,
): void {
  const out: Record<string, unknown> = {};
  for (const [rule, b] of [...backoffs].toSorted(([a], [z]) => (a < z ? -1 : a > z ? 1 : 0))) {
    out[rule] = { failures: b.failures, until: b.until, error: b.error };
  }
  writeJsonObject(repairsPath(deviceStateDir, RULES_STATE_FILE), out);
}

// ----- Said once ------------------------------------------------------------------

/** Whether `key` was already said; marks it said when `mark` is set. */
export function toldOnce(deviceStateDir: string, key: string, mark: boolean): boolean {
  const path = repairsPath(deviceStateDir, TOLD_FILE);
  const raw = readJsonObject(path) ?? {};
  if (raw[key] === true) return true;
  if (mark) {
    try {
      writeJsonObject(path, { ...raw, [key]: true });
    } catch {
      // said again next time
    }
  }
  return false;
}
