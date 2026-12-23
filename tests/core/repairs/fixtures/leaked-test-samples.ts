/**
 * Golden fixture of `leaked-test-samples`: the records a run of the
 * design-note test file left in a real store (their shapes as that run
 * wrote them), beside real records that look alike and must not match.
 */

import { laneTarget, recordTarget } from "../../../../src/core/repairs/records.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { append } from "../helpers.ts";
import type { RepairFixture } from "./types.ts";

const CLOCK = "2026-08-22T10:00:00Z";

function decisionLog(title: string, slug: string) {
  return {
    partition: "shared" as const,
    stream: "log" as const,
    kind: "log-event",
    agent: "tester",
    body: {
      timestamp: CLOCK,
      event_type: "decision-record",
      body: {
        decision: `[[decision-${slug}]]`,
        title,
        chosen: "Keep it outside",
        review_date: "2027-01-01",
        obligation: `review-decision-${slug}`,
        agent: "tester",
        origin_channel: "unset",
      },
      vault_id: null,
    },
  };
}

function lane(
  partition: "shared" | "private",
  laneName: string,
  entry: string,
  fields: Record<string, unknown>,
  authority = "agent",
) {
  return {
    partition,
    stream: "events" as const,
    kind: "lane-entry",
    agent: "tester",
    body: { authority, lane: laneName, entry, fields, text: "", vault_id: null },
  };
}

export const fixture: RepairFixture = {
  rule: "leaked-test-samples",
  seed(store: StoreHandle): string[] {
    const written = append(store, [
      decisionLog("Vector index storage location", "vector-index-storage-location"),
      lane("shared", "decisions", "decision-vector-index-storage-location", {
        type: "decision",
        title: "Vector index storage location",
        created_at: CLOCK,
        agent: "tester",
      }),
      lane("shared", "obligations", "review-decision-vector-index-storage-location", {
        title: "Review decision: Vector index storage location",
        cadence: "yearly",
        created_at: CLOCK,
        next_due: "2027-01-01",
        agent: "tester",
      }),
      lane("shared", "decisions", "design-2026-08-22-vector-index-storage", {
        kind: "brain-design-note",
        title: "Where",
        agent: "tester",
        created_at: "2026-08-22T10:00:00.000Z",
      }),
      lane("private", "tensions", "tension-pref-a-pref-b-e603e1e40c48", {
        type: "tension",
        created_at: CLOCK,
        detected_at: CLOCK,
        agent: "tester",
      }),
      // Look-alikes that are real: the fixture's name with the writer's
      // own clock, and the fixture's clock under another writer.
      {
        ...decisionLog("A real choice", "a-real-choice"),
        body: {
          ...decisionLog("A real choice", "a-real-choice").body,
          timestamp: new Date().toISOString(),
        },
      },
      {
        ...decisionLog("Another real choice", "another"),
        agent: "claude-agent",
        body: {
          ...decisionLog("x", "another").body,
          body: {
            decision: "[[decision-another]]",
            title: "x",
            chosen: "y",
            agent: "claude-agent",
          },
        },
      },
    ]);
    return [
      recordTarget(written[0]!.id),
      laneTarget("decisions", "decision-vector-index-storage-location"),
      laneTarget("obligations", "review-decision-vector-index-storage-location"),
      laneTarget("decisions", "design-2026-08-22-vector-index-storage"),
      laneTarget("tensions", "tension-pref-a-pref-b-e603e1e40c48"),
    ];
  },
  olderMachine(store: StoreHandle): string[] {
    const old = openStore({ root: store.root, device: "old-machine" });
    const written = append(old, [
      decisionLog("Breakfast cereal ranking", "breakfast-cereal-ranking"),
      lane("shared", "obligations", "review-decision-breakfast-cereal-ranking", {
        title: "Review decision: Breakfast cereal ranking",
        created_at: CLOCK,
        agent: "tester",
      }),
    ]);
    return [
      recordTarget(written[0]!.id),
      laneTarget("obligations", "review-decision-breakfast-cereal-ranking"),
    ];
  },
  ownerHeld(store: StoreHandle): string {
    append(store, [
      lane(
        "shared",
        "decisions",
        "decision-owner-kept",
        { type: "decision", title: "Kept by the owner", created_at: CLOCK, agent: "tester" },
        "human",
      ),
    ]);
    return laneTarget("decisions", "decision-owner-kept");
  },
};
