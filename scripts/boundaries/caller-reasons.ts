/**
 * Why a recorded inner edge of a caller stays (`boundaries/callers/reasons.jsonl`).
 *
 * One line per edge: the file of the caller, the inner file it imports and
 * one reason; `room` also names the route that would load more files. The
 * gate holds the file to its form and refuses a line without its edge. An
 * edge without a line is counted by the report and refused by nothing: a
 * later declaration records such edges, and its author adds the lines.
 */

import { readList, type ListRead } from "./caller-list-read.ts";
import { callerOf, type CallerEdge } from "./callers.ts";
import type { Finding } from "./gate.ts";
import { CALLER_REASONS_PATH, joinLines } from "./store.ts";
import { compareCodeUnits } from "./types.ts";

const RULE = "D1";
/** The reason that names the route the door would make longer. */
const ROOM = "room";
const REASONS = [ROOM, "at-load", "condition", "shim"] as const;
type Reason = (typeof REASONS)[number];

/** What a line has to look like. */
export const REASON_FORM =
  'write {"file","target","reason"} with the reason at-load, condition or shim, or the reason room and its "route"';

interface ReasonEntry extends CallerEdge {
  readonly reason: Reason;
  readonly route?: string;
}

/** The file of the reasons, read tolerantly. */
export type ReasonsRead = ListRead<ReasonEntry>;

const NO_REASONS: ReasonsRead = { entries: [], defects: [], unreadable: false };

function identity({ file, target }: CallerEdge): string {
  return `${file}\u0000${target}`;
}

function serialize({ file, target, reason, route }: ReasonEntry): string {
  return JSON.stringify(
    route === undefined ? { file, target, reason } : { file, target, reason, route },
  );
}

function isPath(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function parseReason(line: string): ReasonEntry | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { file, target, reason, route } = value as Record<string, unknown>;
  if (!isPath(file) || !isPath(target)) return null;
  const known = REASONS.find((name) => name === reason);
  if (known === undefined || isPath(route) !== (known === ROOM)) return null;
  const entry: ReasonEntry = isPath(route)
    ? { file, target, reason: known, route }
    : { file, target, reason: known };
  // The canonical text is the only form: another key, order or space makes it no entry.
  return serialize(entry) === line ? entry : null;
}

/** Read the text of the file, or nothing when there is none. */
export function readReasons(raw: string | undefined): ReasonsRead {
  return raw === undefined
    ? NO_REASONS
    : readList(raw, parseReason, identity, "reason of an inner edge");
}

/** The lines whose edge is gone; `update` is what a finding says to run. */
export function reasonFindings(
  read: ReasonsRead,
  edges: ReadonlyArray<CallerEdge>,
  update: string,
): Finding[] {
  const current = new Set(edges.map(identity));
  return read.entries
    .filter((entry) => !current.has(identity(entry)))
    .map(({ file, target }) => ({
      class: "stale",
      rule: RULE,
      path: CALLER_REASONS_PATH,
      target,
      detail: `${file} imports it no more; ${update}`,
    }));
}

/** The text of the file with the lines whose edge still stands, or `null` when none is left. */
export function updatedReasons(read: ReasonsRead, edges: ReadonlyArray<CallerEdge>): string | null {
  const current = new Set(edges.map(identity));
  const kept = new Map(
    read.entries
      .filter((entry) => current.has(identity(entry)))
      .map((entry) => [identity(entry), serialize(entry)]),
  );
  const lines = [...kept].toSorted(([a], [b]) => compareCodeUnits(a, b)).map(([, line]) => line);
  return lines.length === 0 ? null : joinLines(lines);
}

/** The inner edges of one caller by reason, and those without one. */
export interface ReasonFigures {
  readonly innerByReason: Readonly<Record<string, number>>;
  readonly innerWithoutReason: number;
}

/** Count the inner edges of the caller `name`. */
export function reasonFigures(
  name: string,
  read: ReasonsRead,
  edges: ReadonlyArray<CallerEdge>,
): ReasonFigures {
  const reasons = new Map(read.entries.map((entry) => [identity(entry), entry.reason]));
  const counts = new Map<string, number>();
  let without = 0;
  for (const edge of edges) {
    if (callerOf(edge.file) !== name) continue;
    const reason = reasons.get(identity(edge));
    if (reason === undefined) without += 1;
    else counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return {
    innerByReason: Object.fromEntries([...counts].toSorted(([a], [b]) => compareCodeUnits(a, b))),
    innerWithoutReason: without,
  };
}
