/**
 * Why a recorded inner edge of a caller stays (`boundaries/callers/reasons.jsonl`).
 *
 * One line per edge: the file of the caller, the inner file it imports and
 * one reason. `room` also names the route that would load more files and
 * says whether that was measured, with the edge turned, or computed from the
 * files the route lacks. The gate holds the file to its form, refuses a line
 * without its edge, and refuses `at-load` and `sync` where the caller uses
 * the name in no such place (`name-uses.ts`). An
 * edge without a line is counted by the report and refused by nothing: a
 * later declaration records such edges, and its author adds the lines.
 */

import { readList, type ListRead } from "./caller-list-read.ts";
import { callerOf, type CallerEdge, type InnerEdge } from "./callers.ts";
import type { Finding } from "./gate.ts";
import { CALLER_REASONS_PATH, joinLines } from "./store.ts";
import { compareCodeUnits } from "./types.ts";

const RULE = "D1";
/** The reason that names the route the door would make longer. */
const ROOM = "room";
const REASONS = [ROOM, "at-load", "sync", "condition", "shim"] as const;
type Reason = (typeof REASONS)[number];
/** What the figure behind `room` is. */
const BASES = ["measured", "computed"] as const;
type Basis = (typeof BASES)[number];

/** What a line has to look like. */
export const REASON_FORM =
  'write {"file","target","reason"} with the reason at-load, sync, condition or shim, or the reason room with its "route" and the "basis" measured or computed';

interface ReasonEntry extends CallerEdge {
  readonly reason: Reason;
  readonly route?: string;
  readonly basis?: Basis;
}

/** The file of the reasons, read tolerantly. */
export type ReasonsRead = ListRead<ReasonEntry>;

const NO_REASONS: ReasonsRead = { entries: [], defects: [], unreadable: false };

function identity({ file, target }: CallerEdge): string {
  return `${file}\u0000${target}`;
}

function serialize({ file, target, reason, route, basis }: ReasonEntry): string {
  return JSON.stringify({ file, target, reason, route, basis });
}

/** Whether what the entry says of the caller's code is true of its edge. */
function holds({ reason }: ReasonEntry, edge: InnerEdge): boolean {
  if (reason === "at-load") return edge.atLoad;
  return reason !== "sync" || edge.sync;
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
  const { file, target, reason, route, basis } = value as Record<string, unknown>;
  if (!isPath(file) || !isPath(target)) return null;
  const known = REASONS.find((name) => name === reason);
  if (known === undefined) return null;
  const figure = BASES.find((name) => name === basis);
  let entry: ReasonEntry = { file, target, reason: known };
  if (known === ROOM) {
    if (!isPath(route) || figure === undefined) return null;
    entry = { ...entry, route, basis: figure };
  }
  // The canonical text is the only form: another key, order or space makes it no entry.
  return serialize(entry) === line ? entry : null;
}

/** Read the text of the file, or nothing when there is none. */
export function readReasons(raw: string | undefined): ReasonsRead {
  return raw === undefined
    ? NO_REASONS
    : readList(raw, parseReason, identity, "reason of an inner edge");
}

/** The lines whose edge is gone or whose reason has ended; `update` is what a finding says to run. */
export function reasonFindings(
  read: ReasonsRead,
  edges: ReadonlyArray<InnerEdge>,
  update: string,
): Finding[] {
  const current = new Map(edges.map((edge) => [identity(edge), edge]));
  return read.entries.flatMap((entry) => {
    const { file, target, reason } = entry;
    const edge = current.get(identity(entry));
    if (edge !== undefined && holds(entry, edge)) return [];
    const ended =
      edge === undefined
        ? "imports it no more"
        : `uses it no more in the place the reason ${reason} names`;
    return [
      {
        class: "stale" as const,
        rule: RULE,
        path: CALLER_REASONS_PATH,
        target,
        detail: `${file} ${ended}; ${update}`,
      },
    ];
  });
}

/** The text of the file with the lines that still hold, or `null` when none is left. */
export function updatedReasons(read: ReasonsRead, edges: ReadonlyArray<InnerEdge>): string | null {
  const current = new Map(edges.map((edge) => [identity(edge), edge]));
  const kept = new Map(
    read.entries
      .filter((entry) => {
        const edge = current.get(identity(entry));
        return edge !== undefined && holds(entry, edge);
      })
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
