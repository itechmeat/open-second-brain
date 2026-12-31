/**
 * The queue of undelivered start text parts as the injection ledger stores it:
 * its fields, and the reading of one a file holds. What a queue is for and who
 * takes from it stands in `injection-ledger.ts`.
 */

/** Whose text a queue holds, or who asks for its next part (`reground-marks.ts`). */
export interface RegroundMarks {
  /** The project and the origin of its note as one hash; `null` outside every project. */
  readonly project: string | null;
  /** The form of the queued text. */
  readonly version: number;
}

/** A validated re-delivery queue. */
export interface RegroundQueue {
  readonly epoch: string;
  readonly parts: string[];
  readonly next: number;
  readonly partCeilingChars: number;
  readonly marks: RegroundMarks | null;
}

/** The marks of a queue; `null` for one written before there were any. */
function parseMarks(value: unknown): RegroundMarks | null {
  if (value === null || typeof value !== "object") return null;
  const { project, version } = value as Record<string, unknown>;
  if (project !== null && typeof project !== "string") return null;
  return typeof version === "number" ? { project, version } : null;
}

/** Parse a queue payload; `null` when any field is missing or malformed. */
export function parseQueue(data: Record<string, unknown> | null): RegroundQueue | null {
  if (data === null) return null;
  const { epoch, parts, next, partCeilingChars } = data;
  if (typeof epoch !== "string") return null;
  if (!Array.isArray(parts) || !parts.every((p) => typeof p === "string")) return null;
  if (typeof next !== "number" || !Number.isInteger(next) || next < 0) return null;
  if (typeof partCeilingChars !== "number" || !Number.isFinite(partCeilingChars)) return null;
  const marks = parseMarks(data["marks"]);
  return { epoch, parts: parts as string[], next, partCeilingChars, marks };
}
