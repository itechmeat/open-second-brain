/**
 * The two gates every writer of the pulse board meets (change
 * pulse-board-door, design Decision 2, rows G1 and G2; spec
 * `pulse-board-module` "A frozen store takes no board record", "A board
 * write does not touch a vault under migration"). Each case first proves
 * that the writer appends on a machine without the gate.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { resetFreezeMarkerCache } from "../../../src/core/brain/freeze-marker.ts";
import { openPolicy } from "../../../src/core/brain/policy/index.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";
import { holdMigrationGate, releaseMigrationGate } from "../../../src/core/migration-gate.ts";
import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { treeSnapshot } from "../../helpers/vault-digest.ts";
import {
  boardRecords,
  PULSE_WRITERS,
  writersMachine,
  type WritersMachine,
} from "./fixtures/writers.ts";

const stores: TestStore[] = [];
const leave: Array<() => void> = [];
afterEach(() => {
  for (const restore of leave.splice(0).toReversed()) restore();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
  resetFreezeMarkerCache();
  forgetMachineStateCache();
});

const RUN = "gate-run";

type Writer = (m: WritersMachine) => unknown;

/** What `write` appended to `m`: the partition and kind of each new record. */
function appended(m: WritersMachine, write: Writer): string[] {
  const before = new Set(boardRecords(m.env.storeRoot));
  write(m);
  return boardRecords(m.env.storeRoot)
    .filter((record) => !before.has(record))
    .map((record) => record.slice(0, record.lastIndexOf(" ")));
}

/** The answer or error of `write`, as text. */
function outcome(m: WritersMachine, write: Writer): string {
  try {
    return JSON.stringify(write(m)) ?? "";
  } catch (err) {
    return err instanceof Error ? `${JSON.stringify(err)} ${err.message}` : String(err);
  }
}

async function freeze(m: WritersMachine): Promise<void> {
  const freezer = await openPolicy({
    vault: m.env.vault,
    configPath: m.env.configPath,
    deviceProvider: () => "dev-a",
  }).freeze();
  freezer.freezeVault({ agent: "@operator", reason: "hold" });
}

for (const [name, write] of Object.entries(PULSE_WRITERS)) {
  describe(`the ${name}`, () => {
    test("is refused by a frozen store, which keeps the records it held", async () => {
      expect(appended(writersMachine(stores, leave), write)).not.toEqual([]);
      const m = writersMachine(stores, leave);
      await freeze(m);
      const before = boardRecords(m.env.storeRoot);
      expect(outcome(m, write)).toContain("frozen");
      expect(boardRecords(m.env.storeRoot)).toEqual(before);
    });

    test("goes to the store under a held migration gate and changes nothing in the vault", () => {
      const free = appended(writersMachine(stores, leave), write);
      const m = writersMachine(stores, leave);
      const vault = treeSnapshot(m.env.vault, { mtime: true });
      holdMigrationGate(m.env.vault, RUN);
      leave.push(() => releaseMigrationGate(m.env.vault, RUN));
      const held = appended(m, write);
      expect(held).not.toEqual([]);
      expect(held).toEqual(free);
      expect(held.every((record) => record.startsWith("shared "))).toBe(true);
      expect(treeSnapshot(m.env.vault, { mtime: true })).toEqual(vault);
    });
  });
}

test("a frozen store still shows its board", async () => {
  const m = writersMachine(stores, leave);
  await freeze(m);
  const { snapshot } = refreshPulse(m.store, { view: PULSE_VIEW_OPERATIONS, now: Date.now });
  expect(JSON.stringify(snapshot)).toContain("Raised on a");
});
