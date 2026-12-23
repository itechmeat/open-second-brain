/**
 * A write whose only change is a relayed display name (change
 * pulse-board-door, design Decision 5): with no board record committed, a
 * name that cannot be appended is a refusal or an error, never an answer
 * that says it was recorded. After a committed board record the write
 * answers with a warning, because sending it again would repeat the record.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { resetFreezeMarkerCache } from "../../../src/core/brain/freeze-marker.ts";
import { openPolicy } from "../../../src/core/brain/policy/index.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { openPulse, type PulseWriteAnswer } from "../../../src/core/pulse/index.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { PULSE_QUOTES } from "../../helpers/pulse-quotes.ts";
import { PULSE_SETTINGS } from "../../helpers/pulse-settings.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import {
  boardRecords,
  PULSE_WRITERS,
  WRITERS_CALLER,
  writersMachine,
  type WritersMachine,
} from "./fixtures/writers.ts";

const { pulseWrite } = await openPulse().groups("call");

const stores: TestStore[] = [];
const leave: Array<() => void> = [];
afterEach(() => {
  for (const restore of leave.splice(0).toReversed()) restore();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
  resetFreezeMarkerCache();
  forgetMachineStateCache();
});

const WORDS = "Please call this project My Notes from now on";
const NAME = { action: "name", name: "My Notes", quote: WORDS };
const RAISE = { action: "raise", kind: "notice", summary: "Written with the name" };

/** A machine whose board owes nothing, so a name alone plans no board record. */
function settled(): WritersMachine {
  const m = writersMachine(stores, leave);
  PULSE_WRITERS["raise"]!(m);
  return m;
}

type Settings = typeof PULSE_SETTINGS;

function relay(
  m: WritersMachine,
  changes: ReadonlyArray<Record<string, unknown>>,
  over: Partial<Settings> = {},
): PulseWriteAnswer {
  const transcript = {
    adapter: "claude",
    turns: [{ index: 0, role: "user" as const, text: WORDS }],
  };
  return pulseWrite(
    {
      view: PULSE_VIEW_OPERATIONS,
      caller: { ...WRITERS_CALLER, transcript },
      configPath: m.env.configPath,
      quotes: PULSE_QUOTES,
      settings: { ...PULSE_SETTINGS, ...over },
    },
    withChangeText({ changes } as never),
  );
}

const missing: Partial<Settings> = {
  writeStoreSettingEntries: () => {
    throw new MissingOperationError("the commit requires a member");
  },
};

describe("a write of a display name alone", () => {
  test("records the name and nothing else", () => {
    const m = settled();
    const before = boardRecords(m.env.storeRoot).length;
    expect(relay(m, [NAME])).toMatchObject({ status: "ok", results: [{ outcome: "recorded" }] });
    expect(boardRecords(m.env.storeRoot)).toHaveLength(before + 1);
  });

  test("throws a missing operation on, and writes nothing", () => {
    const m = settled();
    const before = boardRecords(m.env.storeRoot);
    expect(() => relay(m, [NAME], missing)).toThrow(MissingOperationError);
    expect(boardRecords(m.env.storeRoot)).toEqual(before);
  });

  test("is refused by a store frozen after the plan", async () => {
    const m = settled();
    const freezer = await openPolicy({
      vault: m.env.vault,
      configPath: m.env.configPath,
      deviceProvider: () => "dev-a",
    }).freeze();
    const before = boardRecords(m.env.storeRoot);
    expect(() =>
      relay(m, [NAME], {
        writeStoreSettingEntries: (...args) => {
          freezer.freezeVault({ agent: "@operator", reason: "hold" });
          return PULSE_SETTINGS.writeStoreSettingEntries(...args);
        },
      }),
    ).toThrow(/frozen/);
    expect(boardRecords(m.env.storeRoot)).toEqual(before);
  });

  test("is a refusal when the name no longer passes at the append", () => {
    const m = settled();
    const before = boardRecords(m.env.storeRoot);
    let asked = 0;
    // The plan's check lets it through; the one right before the append does not.
    const answer = relay(m, [NAME], { storeSettingEntriesPrivate: () => ++asked > 1 });
    expect(asked).toBe(2);
    expect(answer).toMatchObject({ status: "refused", reason: "invalid" });
    expect(boardRecords(m.env.storeRoot)).toEqual(before);
  });
});

test("after a committed board record the same failure is a warning", () => {
  const m = settled();
  const before = boardRecords(m.env.storeRoot).length;
  const answer = relay(m, [RAISE, NAME], missing);
  expect(answer).toMatchObject({ status: "ok" });
  expect("name_warning" in answer ? answer.name_warning : "").toContain("not set");
  expect(boardRecords(m.env.storeRoot)).toHaveLength(before + 1);
});
