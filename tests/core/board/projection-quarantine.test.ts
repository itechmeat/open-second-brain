/**
 * A pledge or an obligation a content repair holds in quarantine is not on
 * the board of a caller at local reach. Where the lane's records cannot be
 * read, nothing is known to be held: the items the pages name stay shown.
 */
import { OWN_STORE } from "../../helpers/own-store.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";

import { localProjectedSources } from "../../../src/core/board/projection-sources.ts";
import { configuredBoardStore } from "../../../src/core/board/read.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { laneStoreFold } from "../../../src/core/store/lane-fold-cache.ts";
import { CONTENT_QUARANTINE_KIND, laneTarget } from "../../../src/core/store/repair-records.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  identities,
  localBoard,
  NOW,
  obligation,
  pledge,
  writeSource,
} from "./fixtures/projection.ts";

let env: StoreEnv;
afterEach(() => env.cleanup());

/** The owner's record that holds `lane/entry` in quarantine, or releases it. */
function quarantine(lane: string, entry: string, quarantined: boolean): void {
  appendRecord(configuredBoardStore(OWN_STORE)!, {
    partition: "shared",
    stream: "events",
    kind: CONTENT_QUARANTINE_KIND,
    agent: "owner",
    body: {
      authority: "human",
      target: laneTarget(lane, entry),
      quarantined,
      reason: "test-sample",
    },
  });
}

/** The board's identities of a lane, without the occurrence an obligation adds. */
const shown = (prefix: string) =>
  identities(localBoard(env.vault)).filter((identity) => identity.startsWith(prefix));

for (const switched of [false, true]) {
  describe(`a brain ${switched ? "served from the store" : "that keeps its pages"}`, () => {
    test("shows no pledge and no obligation held in quarantine, and shows them once released", () => {
      env = makeStoreEnv("o2b-board-quarantine-", { legacyTree: !switched });
      if (switched) switchDevice(env.storeRoot);
      writeSource(env.vault);
      const pledges = [
        pledge(env.vault, "Send the draft", "2026-06-20"),
        pledge(env.vault, "Send the sample", "2026-06-20"),
      ];
      const obligations = [
        obligation(env.vault, "Water the garden", "weekly", "2026-06-19"),
        obligation(env.vault, "Water the sample", "weekly", "2026-06-19"),
      ];
      expect([shown("pledge:").length, shown("obligation:").length]).toEqual([2, 2]);
      quarantine("pledges", pledges[1]!, true);
      quarantine("obligations", obligations[1]!, true);
      expect(shown("pledge:")).toEqual([`pledge:${pledges[0]}`]);
      expect(shown("obligation:")).toHaveLength(1);
      expect(shown("obligation:")[0]).toStartWith(`obligation:${obligations[0]}`);
      quarantine("pledges", pledges[1]!, false);
      quarantine("obligations", obligations[1]!, false);
      expect([shown("pledge:").length, shown("obligation:").length]).toEqual([2, 2]);
    });
  });
}

test("a lane whose records cannot be read holds nothing in quarantine: its items stay shown", () => {
  env = makeStoreEnv("o2b-board-quarantine-unread-");
  writeSource(env.vault);
  const slug = pledge(env.vault, "Send the sample", "2026-06-20");
  quarantine("pledges", slug, true);
  const pledges = () =>
    localProjectedSources(env.vault, NOW, () => true, undefined).pledges.map((p) => p.slug);
  expect(pledges()).toEqual([]);
  // A file where the store's folder was: the store exists and cannot be read.
  rmSync(env.storeRoot, { recursive: true });
  writeFileSync(env.storeRoot, "");
  expect(laneStoreFold().quarantined ?? new Set()).toEqual(new Set());
  expect(pledges()).toEqual([slug]);
});
