/**
 * Golden fixture of `rules-without-subject`: confirmed rules with no
 * subject, as a release before change about-me left them. One names a
 * project the store knows, one holds a path, one needs a reading of its
 * meaning, one is private.
 */

import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { append } from "../helpers.ts";
import type { RepairFixture } from "./types.ts";

function rule(partition: "shared" | "private", id: string, principle: string, authority = "agent") {
  return {
    partition,
    stream: "events" as const,
    kind: "preference-set",
    body: {
      authority,
      preference: id,
      fields: { principle, status: "confirmed", scope: "general" },
    },
  };
}

export const fixture: RepairFixture = {
  rule: "rules-without-subject",
  seed(store: StoreHandle): string[] {
    append(store, [
      {
        partition: "shared",
        stream: "pulse",
        kind: "pulse-project",
        body: { name: "Atlas", key: "atlas" },
      },
      rule("shared", "pref-atlas-release", "In Atlas, run the release script before tagging."),
      rule("shared", "pref-log-folder", "Keep build logs under ~/work/logs/ always."),
      rule("shared", "pref-brief", "Answer briefly and lead with the result."),
      rule("private", "pref-private-path", "Back up /srv/data/archive every night."),
    ]);
    return [
      "pref:pref-atlas-release",
      "pref:pref-brief",
      "pref:pref-log-folder",
      "pref:pref-private-path",
    ];
  },
  olderMachine(store: StoreHandle): string[] {
    const old = openStore({ root: store.root, device: "old-machine" });
    append(old, [
      rule("shared", "pref-push-lease", "Push with --force-with-lease, never --force."),
    ]);
    return ["pref:pref-push-lease"];
  },
  ownerHeld(store: StoreHandle): string {
    append(store, [
      rule("shared", "pref-owner-scratch", "My scratch files live in /tmp/scratch/notes.", "human"),
    ]);
    return "pref:pref-owner-scratch";
  },
};
