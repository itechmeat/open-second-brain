/**
 * The tracked data under `boundaries/`: `boundaries/recorded.txt`, the
 * baseline files under `boundaries/baseline/`, and the files later
 * capabilities define. Read from disk for the tree, or from a map of
 * texts for a base, with the same rules.
 *
 * Reading is tolerant: every defect is collected and the readable lines
 * are still returned, so the gate can name every defect in one run and
 * the update can repair what it can read. A line the reader cannot read
 * marks its file `unreadable`, which the update refuses.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  BASELINE_DIR,
  BASELINE_SUFFIX,
  compareEntries,
  entryUnit,
  identityOf,
  parseEntryLine,
  unitOfBaselineComponents,
} from "./entries.ts";
import { isKnownRecordedLine } from "./recording.ts";
import { compareCodeUnits, isMissingDirectoryError, type Breach } from "./types.ts";

/** The directory of the tracked data, relative to the repository root. */
export const BOUNDARIES_DIR = "boundaries";
/** The record of recording moments. */
export const RECORDED_PATH = `${BOUNDARIES_DIR}/recorded.txt`;

const LINE_FEED = "\n";
const CARRIAGE_RETURN = "\r";
const CRLF = "\r\n";

/** The cut list of the cycle report. */
export const CUTS_PATH = `${BOUNDARIES_DIR}/cycle-cuts.jsonl`;

/** Files under `boundaries/` other capabilities define, besides `recorded.txt` and the baseline. */
export const OTHER_DATA_FILES: ReadonlyArray<string> = [CUTS_PATH];

/** The directory of the lists of the callers. */
export const CALLERS_DIR = `${BOUNDARIES_DIR}/callers`;
/** The extension of the list of a caller. */
export const CALLER_LIST_SUFFIX = ".txt";
/** The loads the gate cannot follow and the edges between callers. */
export const CALLER_LOADS_PATH = `${CALLERS_DIR}/loads.jsonl`;

/** Why a recorded inner edge of a caller stays. */
export const CALLER_REASONS_PATH = `${CALLERS_DIR}/reasons.jsonl`;

/** Whether a path has the form of a file of the lists of the callers. */
export function isCallerListPath(path: string): boolean {
  if (path === CALLER_LOADS_PATH || path === CALLER_REASONS_PATH) return true;
  const prefix = `${CALLERS_DIR}/`;
  if (!path.startsWith(prefix) || !path.endsWith(CALLER_LIST_SUFFIX)) return false;
  const name = path.slice(prefix.length, -CALLER_LIST_SUFFIX.length);
  return name !== "" && !name.includes("/");
}

/** The text of a file with each CRLF read as LF, or `null` when it holds a bare carriage return. */
export function normaliseText(raw: string): string | null {
  const text = raw.split(CRLF).join(LINE_FEED);
  return text.includes(CARRIAGE_RETURN) ? null : text;
}

/** The lines of a normalised text, and whether its last line is ended by a line feed. */
export function splitLines(text: string): { lines: string[]; finalLineFeed: boolean } {
  if (text === "") return { lines: [], finalLineFeed: true };
  const finalLineFeed = text.endsWith(LINE_FEED);
  const lines = (finalLineFeed ? text.slice(0, -1) : text).split(LINE_FEED);
  return { lines, finalLineFeed };
}

/** The canonical text of a list of lines: each ended by a line feed. */
export function joinLines(lines: ReadonlyArray<string>): string {
  return lines.map((line) => `${line}${LINE_FEED}`).join("");
}

export interface RecordedRead {
  readonly exists: boolean;
  /** The known lines read, sorted and each once. */
  readonly lines: ReadonlyArray<string>;
  readonly defects: ReadonlyArray<string>;
  readonly unreadable: boolean;
}

export interface BaselineFileRead {
  readonly path: string;
  /** The unit the path stands for, or `null` when the path is no unit file. */
  readonly unit: string | null;
  readonly entries: ReadonlyArray<Breach>;
  readonly defects: ReadonlyArray<string>;
  readonly unreadable: boolean;
}

export interface BoundariesStore {
  /** The raw text of every file under `boundaries/`, by repository-relative path. */
  readonly raw: ReadonlyMap<string, string>;
  readonly recorded: RecordedRead;
  readonly baselineFiles: ReadonlyArray<BaselineFileRead>;
  /** Paths under `boundaries/` that no capability defines. */
  readonly unknownFiles: ReadonlyArray<string>;
  /** Paths under `boundaries/` that are neither a regular file nor a directory, such as a symbolic link. */
  readonly unsupportedPaths: ReadonlyArray<string>;
}

/** The defect of a path under `boundaries/` that is neither a regular file nor a directory. */
export const UNSUPPORTED_ENTRY_DEFECT = "is no regular file or directory";

function readRecorded(raw: string | undefined): RecordedRead {
  if (raw === undefined) return { exists: false, lines: [], defects: [], unreadable: false };
  const text = normaliseText(raw);
  if (text === null) {
    return { exists: true, lines: [], defects: ["holds a bare carriage return"], unreadable: true };
  }
  const defects: string[] = [];
  let unreadable = false;
  const { lines, finalLineFeed } = splitLines(text);
  if (lines.length === 0) defects.push("holds no line");
  if (!finalLineFeed) defects.push("has no final line feed");
  const known: string[] = [];
  for (const [index, line] of lines.entries()) {
    if (line === "") {
      defects.push(`line ${index + 1} is blank`);
      unreadable = true;
    } else if (!isKnownRecordedLine(line)) {
      defects.push(`line ${index + 1} is of no known kind`);
      unreadable = true;
    } else {
      known.push(line);
    }
  }
  const sorted = [...new Set(known)].toSorted(compareCodeUnits);
  if (sorted.length !== known.length) defects.push("holds a line twice");
  else if (known.some((line, index) => line !== sorted[index])) {
    defects.push("holds its lines out of order");
  }
  return { exists: true, lines: sorted, defects, unreadable };
}

function readBaselineFile(path: string, components: string[], raw: string): BaselineFileRead {
  const unit = unitOfBaselineComponents(components);
  const defects: string[] = [];
  if (unit === null) defects.push("is no baseline file of a unit");
  const text = normaliseText(raw);
  if (text === null) {
    return {
      path,
      unit,
      entries: [],
      defects: [...defects, "holds a bare carriage return"],
      unreadable: true,
    };
  }
  let unreadable = false;
  const { lines, finalLineFeed } = splitLines(text);
  if (lines.length === 0) defects.push("holds no entry");
  if (!finalLineFeed) defects.push("has no final line feed");
  const entries: Breach[] = [];
  const otherUnits = new Set<string>();
  for (const [index, line] of lines.entries()) {
    const entry = parseEntryLine(line);
    if (entry === null) {
      defects.push(`line ${index + 1} is no entry`);
      unreadable = true;
      continue;
    }
    const filed = entryUnit(entry);
    if (filed === null) {
      defects.push(`line ${index + 1} names no file with a unit`);
      unreadable = true;
      continue;
    }
    if (unit !== null && filed !== unit) otherUnits.add(filed);
    entries.push(entry);
  }
  for (const other of [...otherUnits].toSorted(compareCodeUnits)) {
    defects.push(`holds an entry of the unit ${other}`);
  }
  const identities = new Set(entries.map(identityOf));
  if (identities.size !== entries.length) defects.push("holds an identity twice");
  if (entries.some((entry, index) => index > 0 && compareEntries(entries[index - 1]!, entry) > 0)) {
    defects.push("holds its lines out of order");
  }
  return { path, unit, entries, defects, unreadable };
}

/** Read the data under `boundaries/` from a map of repository-relative paths to raw texts. */
export function parseStore(
  raw: ReadonlyMap<string, string>,
  unsupportedPaths: ReadonlyArray<string> = [],
): BoundariesStore {
  const baselineFiles: BaselineFileRead[] = [];
  const unknownFiles: string[] = [];
  const baselinePrefix = `${BASELINE_DIR}/`;
  for (const [path, text] of [...raw].toSorted(([a], [b]) => compareCodeUnits(a, b))) {
    if (path === RECORDED_PATH || OTHER_DATA_FILES.includes(path) || isCallerListPath(path)) {
      continue;
    }
    if (path.startsWith(baselinePrefix) && path.endsWith(BASELINE_SUFFIX)) {
      baselineFiles.push(
        readBaselineFile(path, path.slice(baselinePrefix.length).split("/"), text),
      );
    } else {
      unknownFiles.push(path);
    }
  }
  return {
    raw,
    recorded: readRecorded(raw.get(RECORDED_PATH)),
    baselineFiles,
    unknownFiles,
    unsupportedPaths,
  };
}

interface BoundariesListing {
  readonly files: Map<string, string>;
  readonly unsupportedPaths: string[];
}

function walkFiles(root: string, components: string[], into: BoundariesListing): void {
  let entries;
  try {
    entries = readdirSync(join(root, ...components), { withFileTypes: true });
  } catch (error) {
    // An absent `boundaries/` is an empty store; any other read failure stops the run.
    if (isMissingDirectoryError(error)) return;
    throw error;
  }
  for (const entry of entries) {
    const next = [...components, entry.name];
    const path = next.join("/");
    if (entry.isDirectory()) walkFiles(root, next, into);
    else if (entry.isFile()) into.files.set(path, readFileSync(join(root, ...next), "utf8"));
    else into.unsupportedPaths.push(path);
  }
}

function listBoundaries(root: string): BoundariesListing {
  const listing: BoundariesListing = { files: new Map(), unsupportedPaths: [] };
  walkFiles(root, [BOUNDARIES_DIR], listing);
  return listing;
}

/** The raw texts of every regular file under `<root>/boundaries`, by repository-relative path. */
export function readBoundariesFiles(root: string): Map<string, string> {
  return listBoundaries(root).files;
}

/** Read the data under `<root>/boundaries`. */
export function readStore(root: string): BoundariesStore {
  const listing = listBoundaries(root);
  return parseStore(listing.files, listing.unsupportedPaths.toSorted(compareCodeUnits));
}

/** Every readable entry of a store, each identity once with its lowest count, in canonical order. */
export function storeEntries(store: BoundariesStore): Breach[] {
  const byIdentity = new Map<string, Breach>();
  for (const file of store.baselineFiles) {
    for (const entry of file.entries) {
      const key = identityOf(entry);
      const known = byIdentity.get(key);
      if (
        known === undefined ||
        (known.form === "count" && entry.form === "count" && entry.count < known.count)
      ) {
        byIdentity.set(key, entry);
      }
    }
  }
  return [...byIdentity.values()].toSorted(compareEntries);
}

/** Whether any file of a store holds a line the update cannot read, or the store holds an unknown file. */
export function storeUnreadable(store: BoundariesStore): boolean {
  return (
    store.recorded.unreadable ||
    store.unknownFiles.length > 0 ||
    store.unsupportedPaths.length > 0 ||
    store.baselineFiles.some((file) => file.unreadable)
  );
}
