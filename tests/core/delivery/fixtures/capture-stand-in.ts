/**
 * A capture that stands in for the real one in the tests of the outbox:
 * a small store of files in one folder, and the order of writes the design
 * of the outbox asks for (decisions 2.4, 2.5 and 2.7 of the change
 * `capture-own-words`): look for the event's line, the fact, the line, then
 * the two other parts of a session end.
 *
 *   closed        while it exists the store refuses every write
 *   parts-closed  while it exists the store refuses the two end parts only
 *   facts/        one file per content
 *   lines         one lifecycle line per event
 *   pulse, gaps   one row per run of an end part, the id of the event
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { CaptureSteps } from "../../../../src/core/delivery/anticipatory-queue.ts";

const REPEATED_END_MS = 10 * 60_000;

export interface StandInLine {
  readonly id: string;
  readonly session: unknown;
  readonly event: unknown;
  readonly at: number;
  readonly bytes: number | null;
}

function rows(path: string): string[] {
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
}

export function linesOf(store: string): StandInLine[] {
  return rows(join(store, "lines")).map((row) => JSON.parse(row) as StandInLine);
}

export function endPartsOf(store: string, part: "pulse" | "gaps"): string[] {
  return rows(join(store, part));
}

/** Whether `end` is a second firing of a neighbouring end of its session. */
function isSecondFiring(
  end: StandInLine,
  lines: ReadonlyArray<StandInLine>,
  othersAt: ReadonlyArray<number>,
): boolean {
  const before = lines.filter((line) => line.at <= end.at).toSorted((a, b) => b.at - a.at)[0];
  const after = lines.filter((line) => line.at > end.at).toSorted((a, b) => a.at - b.at)[0];
  return [before, after].some(
    (near) =>
      near !== undefined &&
      near.event === "SessionEnd" &&
      Math.abs(near.at - end.at) <= REPEATED_END_MS &&
      near.bytes === end.bytes &&
      !othersAt.some((at) => at > Math.min(near.at, end.at) && at < Math.max(near.at, end.at)),
  );
}

/** The two steps of a capture into the folder `store`. */
export function standInSteps(store: string): CaptureSteps {
  return {
    async capture(entry, context) {
      const { payload } = entry;
      const line: StandInLine = {
        id: entry.id,
        session: payload["session_id"],
        event: payload["hook_event_name"],
        at: Date.parse(entry.at),
        bytes: entry.transcriptBytes ?? null,
      };
      const session = linesOf(store).filter((other) => other.session === line.session);
      const resumed =
        context.resumed() ||
        session.some((other) => other.event !== "SessionEnd" && other.at > line.at);
      if (existsSync(join(store, "closed"))) return { refused: true, resumed };
      if (session.some((other) => other.id === line.id)) return { refused: false, resumed };
      if (typeof payload["prompt"] === "string") {
        const hash = createHash("sha256").update(payload["prompt"]).digest("hex");
        mkdirSync(join(store, "facts"), { recursive: true });
        writeFileSync(join(store, "facts", hash), payload["prompt"]);
      }
      if (line.event !== "SessionEnd" || !isSecondFiring(line, session, context.othersAt())) {
        appendFileSync(join(store, "lines"), `${JSON.stringify(line)}\n`);
      }
      return { refused: false, resumed };
    },
    async endParts(entry, { resumed }) {
      if (existsSync(join(store, "parts-closed"))) return "refused";
      if (!resumed) appendFileSync(join(store, "pulse"), `${entry.id}\n`);
      appendFileSync(join(store, "gaps"), `${entry.id}\n`);
      return "done";
    },
  };
}
