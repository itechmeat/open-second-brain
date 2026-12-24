/**
 * Golden fixture of `rule-subjects-follow-rules`: a long-lived brain as
 * 2.6.3 left it. Rules have versions in both partitions, and the
 * subjects 2.6.3 wrote for them (the repair's own by shape, an agent's
 * batch answer, an agent's feedback) sit in `private`, where the pages
 * never read them. One rule exists only in `private`, one only in
 * `shared` with its subject there: neither is a target. One project
 * subject names a project only a private topic holds: a target left to
 * the owner, nothing written.
 */

import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { repairKey } from "../../../../src/core/repairs/records.ts";
import { newUlid } from "../../../../src/core/store/ulid.ts";
import { append } from "../helpers.ts";
import type { RepairFixture } from "./types.ts";

type Partition = "shared" | "private";

export function version(partition: Partition, id: string, principle: string, authority = "agent") {
  return {
    partition,
    stream: "events" as const,
    kind: "preference-set",
    body: { authority, preference: id, fields: { principle, status: "confirmed" } },
  };
}

/** A rule as a long-lived brain holds it: a version in each partition. */
export function both(id: string, principle: string) {
  return [version("shared", id, principle), version("private", id, `${principle} Always.`)];
}

export function subject(
  partition: Partition,
  preference: string,
  answer: Record<string, unknown>,
  authority: string,
  run: string | null,
) {
  const target = `pref:${preference}`;
  return {
    partition,
    stream: "events" as const,
    kind: "rule-subject",
    body: {
      authority,
      preference,
      ...answer,
      ...(run === null
        ? {}
        : {
            repair: {
              rule: "rules-without-subject",
              version: "2.6.3",
              run,
              key: repairKey("rules-without-subject", target),
              target,
            },
          }),
    },
  };
}

/** The run of the 2.6.3 pass and the id of an agent's batch. */
export const PASS_RUN = "run-263-pass";
export const BATCH_RUN = "batch-263-agent";

export const fixture: RepairFixture = {
  rule: "rule-subjects-follow-rules",
  seed(store: StoreHandle): string[] {
    append(store, [
      {
        partition: "shared",
        stream: "pulse",
        kind: "pulse-project",
        body: { name: "Atlas", key: "atlas" },
      },
      {
        partition: "private",
        stream: "topics",
        kind: "topic-create",
        topic: newUlid(Date.now()),
        body: { authority: "model", title: "Zeta notes", scope: "project:Zeta" },
      },
      ...both("pref-brief", "Answer briefly and lead with the result."),
      ...both("pref-atlas-tag", "In Atlas, tag after the release script."),
      ...both("pref-env-logs", "Keep build logs under ~/work/logs/."),
      ...both("pref-zeta-board", "Keep the board of that venture tidy."),
      version("private", "pref-private-only", "Back up the archive every night."),
      version("shared", "pref-shared-only", "Say when something is not known."),
    ]);
    append(store, [
      subject("private", "pref-brief", { about: "person", facet: "tone" }, "agent", null),
      subject("private", "pref-atlas-tag", { about: "project", project: "Atlas" }, "product", null),
      subject("private", "pref-env-logs", { about: "environment" }, "agent", null),
      subject("private", "pref-zeta-board", { about: "project", project: "Zeta" }, "agent", null),
      subject("private", "pref-private-only", { about: "environment" }, "agent", null),
      subject(
        "shared",
        "pref-shared-only",
        { about: "person", facet: "working-style" },
        "agent",
        null,
      ),
    ]);
    return ["pref:pref-atlas-tag", "pref:pref-brief", "pref:pref-env-logs", "pref:pref-zeta-board"];
  },
  olderMachine(store: StoreHandle): string[] {
    // A machine still on 2.6.3 classifies another rule with private history.
    const old = openStore({ root: store.root, device: "old-machine" });
    append(old, both("pref-plain", "Write commit subjects in plain words."));
    append(old, [
      subject("private", "pref-plain", { about: "person", facet: "working-style" }, "agent", null),
    ]);
    return ["pref:pref-plain"];
  },
  ownerHeld(store: StoreHandle): string {
    append(store, both("pref-owner-tone", "Keep the tone neutral."));
    append(store, [
      subject("private", "pref-owner-tone", { about: "person", facet: "tone" }, "human", null),
    ]);
    return "pref:pref-owner-tone";
  },
};
