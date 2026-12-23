/**
 * Every reader of the lanes that honours the content quarantine honours
 * it whole: the task board's projection leaves out a quarantined pledge as
 * it leaves out an obligation, and the lane fold a caller below local
 * reach reads keeps the quarantined targets.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { localProjectedSources } from "../../../src/core/board/projection-sources.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { appendRecords } from "../../../src/core/store/appender.ts";
import { laneStoreFold } from "../../../src/core/store/lane-fold-cache.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { NOW, obligation, pledge, writeSource } from "../board/fixtures/projection.ts";

let env: StoreEnv;

beforeEach(() => {
  env = makeStoreEnv("o2b-quarantine-readers-");
});
afterEach(() => env.cleanup());

function quarantine(target: string): void {
  appendRecords(openStore({ root: env.storeRoot, device: "dev-a" }), [
    {
      partition: "shared",
      stream: "events",
      kind: "content-quarantine",
      agent: "owner",
      body: { authority: "human", target, quarantined: true, reason: "test-sample" },
    },
  ]);
}

describe("the board's local projection", () => {
  test("leaves out a quarantined pledge as it leaves out a quarantined obligation", () => {
    writeSource(env.vault);
    const p = pledge(env.vault, "Send the draft", "2026-06-25");
    const o = obligation(env.vault, "Pay rent", "monthly", "2026-07-01");
    quarantine(`lane:pledges/${p}`);
    quarantine(`lane:obligations/${o}`);
    const sources = localProjectedSources(env.vault, NOW, () => true, undefined);
    expect(sources.obligations.map((x) => x.slug)).not.toContain(o);
    expect(sources.pledges.map((x) => x.slug)).not.toContain(p);
  });
});

describe("the lane fold below local reach", () => {
  test("keeps the quarantined targets", () => {
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    appendRecords(store, [
      {
        partition: "shared",
        stream: "events",
        kind: "lane-entry",
        agent: "a",
        body: { authority: "agent", lane: "notes", entry: "raised", fields: {}, text: "x" },
      },
      {
        partition: "shared",
        stream: "events",
        kind: "lane-entry",
        agent: "a",
        body: { authority: "agent", lane: "notes", entry: "held", fields: {}, text: "y" },
      },
    ]);
    // The first entry raised to `private` later: the narrowed view is built.
    appendRecords(store, [
      {
        partition: "private",
        stream: "events",
        kind: "lane-entry",
        agent: "a",
        body: { authority: "agent", lane: "notes", entry: "raised", fields: {}, text: "z" },
      },
    ]);
    quarantine("lane:notes/held");
    expect(laneStoreFold().quarantined?.has("lane:notes/held")).toBe(true);
    const narrow = withPrivateWithheld(true, () => laneStoreFold());
    expect(narrow.entries.has("notes/raised")).toBe(false);
    expect(narrow.quarantined?.has("lane:notes/held")).toBe(true);
  });
});
