/**
 * The figures worked out from recall records and log rows, below local reach:
 * each answer is the one of a brain without the records and rows that cite a
 * private note, also where such a record names an open page beside it.
 */

import { afterEach, expect, test } from "bun:test";

import { appendContinuityRecord } from "../../src/core/audit/continuity/store.ts";
import { emitObservedUse } from "../../src/core/audit/observed-use.ts";
import { appendLogEvent } from "../../src/core/brain/log.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../src/core/paths/index.ts";
import {
  notePage,
  preferencePage,
  type PrivateEntryPair,
  privateEntryPair,
  remoteAnswers,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
const AT = "2026-06-02T12:30:00Z";
const LATER = "2026-06-03T12:30:00Z";
const UNUSED = "pref-unused";

let pair: PrivateEntryPair | null = null;
afterEach(() => {
  pair?.remove();
  pair = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

/** One recall that surfaced `ids`, one use of them and one evidence row for each. */
function record(vault: string, createdAt: string, ids: ReadonlyArray<string>): void {
  appendContinuityRecord(vault, {
    kind: "recall_telemetry",
    createdAt,
    sourceRefs: ids.map((id) => ({ id })),
    payload: { mode: "search", status: "ok", top_artifacts: ids.map((id) => ({ id })) },
  });
  emitObservedUse(vault, {
    host: "test",
    createdAt,
    entries: ids.map((id) => ({ id, verdict: "USED" })),
  });
  for (const artifact of ids) {
    appendLogEvent(vault, {
      timestamp: createdAt,
      eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
      body: { preference: "[[pref-shared]]", artifact, agent: "tester", result: "applied" },
    });
  }
}

const FIGURES: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ...["cost", "dead_weight", "summary"].map(
    (operation) => ["brain_recall_telemetry", { operation }] as const,
  ),
  ["brain_hygiene", { mode: "scan", detectors: ["usefulness"] }],
];

test("a figure rests on no record and no row that cites a private note", async () => {
  pair = privateEntryPair(
    {
      "Notes/Meadow.md": notePage("Open."),
      "Notes/Orchard.md": notePage("Open."),
      [`Brain/preferences/${UNUSED}.md`]: preferencePage(UNUSED, {
        createdAt: "2026-01-01T00:00:00Z",
      }).replace("_applied_count: 1", "_applied_count: 0"),
    },
    { "Notes/Lagoon.md": notePage("Private.", { reserved: true }) },
  );
  for (const { vault } of [pair.withEntry, pair.withoutEntry]) record(vault, AT, ["Meadow"]);
  record(pair.withEntry.vault, LATER, ["[[Lagoon]]", "Meadow", "Orchard", UNUSED]);
  // The open row of the second record is an open row in both.
  for (const artifact of ["Meadow", "Orchard", UNUSED]) {
    appendLogEvent(pair.withoutEntry.vault, {
      timestamp: LATER,
      eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
      body: { preference: "[[pref-shared]]", artifact, agent: "tester", result: "applied" },
    });
  }
  for (const [tool, args] of FIGURES) {
    const { withEntry, withoutEntry } = await remoteAnswers(pair, tool, args);
    expect(withEntry, `${tool} ${JSON.stringify(args)}`).toBe(withoutEntry);
    // At local reach the record counts, so the comparison above is of something.
    expect(await toolAnswer(pair.withEntry, tool, args, true)).not.toBe(
      await toolAnswer(pair.withoutEntry, tool, args, true),
    );
  }
});
