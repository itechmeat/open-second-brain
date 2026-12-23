/**
 * Golden fixture of `rule-states-follow-rules`: a long-lived brain as 2.6.4
 * left it. Rules have a shared version (what the pages show) and private
 * history, and the state changes 2.6.4 wrote for them (an agent's
 * retirement with its reason, a merge's retirement naming the rule that
 * replaced it, a confirmation) sit in `private`, where the pages never
 * read them. A rule with no state change, and a rule that exists only in
 * `private`, are no targets. A rule forgotten in `private` is a target
 * left to the owner, nothing written.
 */

import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { append } from "../helpers.ts";
import type { RepairFixture } from "./types.ts";

type Partition = "shared" | "private";

function set(
  partition: Partition,
  preference: string,
  fields: Record<string, unknown>,
  authority = "agent",
) {
  return {
    partition,
    stream: "events" as const,
    kind: "preference-set",
    body: { authority, preference, fields },
  };
}

const live = (principle: string, status = "confirmed") => ({
  topic: "working-style",
  principle,
  status,
  created_at: "2026-11-01T09:00:00.000Z",
  ...(status === "confirmed" ? { confirmed_at: "2026-11-02T09:00:00.000Z" } : {}),
});

/** A rule as a long-lived brain holds it: a shared version, then private history. */
export function both(id: string, principle: string, status = "confirmed") {
  return [set("shared", id, live(principle, status)), set("private", id, live(principle, status))];
}

/** A retirement as 2.6.4 wrote it for a rule with private history: whole, in `private`. */
export function retiredInPrivate(id: string, principle: string, extra: Record<string, unknown>) {
  return set(
    "private",
    id,
    {
      ...live(principle),
      confirmed_at: null,
      status: "retired",
      retired_at: "2026-12-01T10:00:00.000Z",
      ...extra,
    },
    typeof extra["authority"] === "string" ? String(extra["authority"]) : "agent",
  );
}

export const fixture: RepairFixture = {
  rule: "rule-states-follow-rules",
  seed(store: StoreHandle): string[] {
    append(store, [
      ...both("pref-tone", "Keep the tone warm."),
      ...both("pref-merged", "Write short commit subjects."),
      ...both("pref-review", "Have a second model review each change.", "unconfirmed"),
      ...both("pref-keep", "Answer briefly."),
      ...both("pref-forgot", "Use the staging server."),
      set("private", "pref-private-only", live("Back up the archive every night.")),
    ]);
    append(store, [
      retiredInPrivate("pref-tone", "Keep the tone warm.", {
        retired_reason: "quarantine-violated",
      }),
      retiredInPrivate("pref-merged", "Write short commit subjects.", {
        retired_reason: "merged-into",
        superseded_by: "pref-commit-style",
      }),
      set("private", "pref-review", {
        ...live("Have a second model review each change."),
        confirmed_at: "2026-12-02T10:00:00.000Z",
      }),
      retiredInPrivate("pref-private-only", "Back up the archive every night.", {
        retired_reason: "outdated",
      }),
      {
        partition: "private" as const,
        stream: "events" as const,
        kind: "preference-remove",
        body: { authority: "agent", preference: "pref-forgot" },
      },
    ]);
    return ["pref:pref-forgot", "pref:pref-merged", "pref:pref-review", "pref:pref-tone"];
  },
  olderMachine(store: StoreHandle): string[] {
    // A machine still on 2.6.4 retires another rule with private history.
    const old = openStore({ root: store.root, device: "old-machine" });
    append(old, both("pref-plain", "Write commit subjects in plain words."));
    append(old, [
      retiredInPrivate("pref-plain", "Write commit subjects in plain words.", {
        retired_reason: "outdated",
      }),
    ]);
    return ["pref:pref-plain"];
  },
  ownerHeld(store: StoreHandle): string {
    append(store, both("pref-owner-tone", "Keep the tone neutral."));
    append(store, [
      retiredInPrivate("pref-owner-tone", "Keep the tone neutral.", {
        authority: "human",
        user_rejected_reason: "Not wanted any more.",
      }),
    ]);
    return "pref:pref-owner-tone";
  },
};
