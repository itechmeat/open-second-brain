/**
 * The first start after an update from a release without content repairs.
 *
 * 2.6.1 and 2.6.2 carry no repair mechanism, so a device updated from
 * either has no `repairs/` folder in its device state (no fingerprint, no
 * journal, no back-off) and the store holds no device release. Its first
 * start must start the worker, and the worker must run every rule of this
 * release: no rule is skipped by comparing its `since` with the installed
 * version, and every rule is named for the release that ships it first, so
 * the requirements a rule declares are published by the release that
 * carries it.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { compareVersions } from "../../../src/core/text/index.ts";
import { readJournal } from "../../../src/core/repairs/local-state.ts";
import { DEVICE_RELEASE_KIND } from "../../../src/core/repairs/records.ts";
import { repairOf } from "../../../src/core/store/repair-records.ts";
import { REPAIR_RULES } from "../../../src/core/repairs/registry.ts";
import { repairsAtStart, runRepairWorker } from "../../../src/core/repairs/start.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../../src/core/version.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import type { RepairFixture } from "./fixtures/types.ts";
import { records, repairLauncher, repairRecords, repairsOn } from "./helpers.ts";

const FIXTURES: Record<string, RepairFixture> = {
  "leaked-test-samples": (await import("./fixtures/leaked-test-samples.ts")).fixture,
  "rules-without-subject": (await import("./fixtures/rules-without-subject.ts")).fixture,
  "rule-subjects-follow-rules": (await import("./fixtures/rule-subjects-follow-rules.ts")).fixture,
  "rule-states-follow-rules": (await import("./fixtures/rule-states-follow-rules.ts")).fixture,
  "obsolete-local-files": (await import("./fixtures/obsolete-local-files.ts")).fixture,
  "topics-by-project": (await import("./fixtures/topics-by-project.ts")).fixture,
};

const CHANGELOG = readFileSync(
  resolve(import.meta.dir, "..", "..", "..", "CHANGELOG.md"),
  "utf8",
).split(/^## \[/m);

/** The release that ships the rule `id`: the oldest section of the changelog that names it. */
const shippedIn = (id: string): string | undefined =>
  CHANGELOG.findLast((section) => section.includes(`\`${id}\``))?.split("]")[0];

let ts: TestStore;
let store: StoreHandle;
let restore: () => void;

beforeEach(() => {
  ts = makeTestStore("o2b-repair-update-");
  store = openStore({ root: ts.root, device: "test-device" });
  restore = repairsOn();
});

afterEach(() => {
  restore();
  ts.cleanup();
});

describe("an install updated from a release without content repairs", () => {
  test("every rule is named for the release that ships it first", () => {
    for (const rule of REPAIR_RULES) {
      const release = shippedIn(rule.id);
      if (release === "Unreleased") {
        // The coming release, later than the one this tree still names.
        expect(compareVersions(rule.since, OPEN_SECOND_BRAIN_VERSION)).toBeGreaterThan(0);
      } else {
        expect({ id: rule.id, since: rule.since }).toEqual({ id: rule.id, since: release! });
        expect(compareVersions(rule.since, OPEN_SECOND_BRAIN_VERSION)).toBeLessThanOrEqual(0);
      }
    }
  });

  for (const earlier of ["2.6.1", "2.6.2"]) {
    test(`from ${earlier}: the first start starts the worker and every rule runs`, () => {
      // The device state such a release leaves: no repairs folder at all.
      expect(existsSync(join(store.deviceStateDir, "repairs"))).toBe(false);
      for (const rule of REPAIR_RULES) {
        const fixture = FIXTURES[rule.id];
        expect(fixture).toBeDefined();
        fixture!.seed(store);
      }

      const spawns: string[][] = [];
      expect(repairsAtStart({ launcher: repairLauncher((argv) => spawns.push([...argv])) })).toBe(
        "spawned",
      );
      expect(spawns).toHaveLength(1);
      const worker = runRepairWorker({ render: () => {}, budgetMs: 60_000 });
      expect(worker.status).toBe("ran");

      // Every rule ran: the device-local rule at the start, the store rules in the worker.
      const journalled = new Set(readJournal(store.deviceStateDir).map((l) => l.rule));
      for (const rule of REPAIR_RULES) expect(journalled.has(rule.id)).toBe(true);
      // Every store rule repaired its fixture, and named its own release on
      // each record.
      const repaired = repairRecords(store).map((r) => repairOf(r)!);
      for (const rule of REPAIR_RULES.filter((r) => r.scope !== "device-local")) {
        expect(repaired.some((p) => p.rule === rule.id)).toBe(true);
      }
      for (const p of repaired) {
        const rule = REPAIR_RULES.find((r) => r.id === p.rule)!;
        expect(p.version).toBe(rule.since);
      }
      // The device's release is recorded for the other machines of the store.
      expect(
        records(store, "shared", "settings").some(
          (r) => r.kind === DEVICE_RELEASE_KIND && r.body["version"] === OPEN_SECOND_BRAIN_VERSION,
        ),
      ).toBe(true);
      // And the next start is idle.
      expect(repairsAtStart({ launcher: repairLauncher((argv) => spawns.push([...argv])) })).toBe(
        "idle",
      );
    });
  }
});
