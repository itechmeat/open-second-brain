/**
 * A store write made for a vault that is not the configured store's vault
 * does not land in the configured store (the leak path that put two
 * sample decisions into a live store: a test handed a throwaway vault to
 * `recordDecision` on a switched machine, and the lane and log writes went
 * to the store the configuration names). Every legitimate caller keeps
 * working: the bound vault, no vault, and a store with no vault bound.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { recordDecision } from "../../../src/core/commitments/decisions/record.ts";
import { appendLogEvent } from "../../../src/core/brain/log.ts";
import { configuredStoreId, deviceStateDir } from "../../../src/core/state/layout.ts";
import { recordFreshInstallSwitch } from "../../../src/core/store/fresh-switch.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { StoreWriteError } from "../../../src/core/store/store-write.ts";
import { isLastingRefusal, isTemporaryRefusal } from "../../../src/core/store/write-refusal.ts";
import { bindVaultToStore } from "../../../src/core/vault-adapter/vault-binding.ts";
import { snapshot } from "../../contract/store-door/fixtures.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";

let s: TestStore;
let parent: string;
let bound: string;
let foreign: string;

beforeEach(() => {
  s = makeTestStore("o2b-foreign-vault-");
  parent = mkdtempSync(join(tmpdir(), "o2b-foreign-vault-dirs-"));
  bound = join(parent, "bound-vault");
  foreign = join(parent, "throwaway-vault");
  mkdirSync(bound);
  mkdirSync(join(foreign, "Brain"), { recursive: true });
  // A switched machine whose store is bound to its own vault.
  expect(recordFreshInstallSwitch({ vault: bound })).toBe("recorded");
  expect(bindVaultToStore(bound)).not.toBeNull();
});

afterEach(() => {
  s.cleanup();
  rmSync(parent, { recursive: true, force: true });
});

/** The texts of every record in the store's `shared` partition. */
function sharedText(): string {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".jsonl")) out.push(readFileSync(path, "utf8"));
    }
  };
  walk(partitionDir(s.root, "shared"));
  return out.join("");
}

const NOW = new Date("2026-08-22T10:00:00Z");

/** Every file of the store and of this machine's state for it: partitions, blobs, clock, ledgers. */
function everything(): Map<string, string>[] {
  const storeId = configuredStoreId();
  if (storeId === null) throw new Error("the test store has no id");
  return [snapshot(s.root), snapshot(deviceStateDir(storeId))];
}

test("a decision recorded for a throwaway vault does not reach the configured store", () => {
  const before = everything();
  expect(() =>
    recordDecision(foreign, {
      title: "Breakfast ranking",
      chosen: "Muesli",
      assumption: "Nobody asked",
      reviewDate: "2027-01-01",
      agent: "tester",
      now: NOW,
    }),
  ).toThrow(StoreWriteError);
  expect(sharedText()).not.toContain("Breakfast ranking");
  expect(sharedText()).not.toContain("Muesli");
  expect(everything()).toEqual(before);
});

test("a log event for a throwaway vault is refused with the reason, and nothing lands", () => {
  const before = everything();
  expect(() =>
    appendLogEvent(foreign, {
      timestamp: NOW.toISOString(),
      eventType: "note",
      body: { text: "from a throwaway vault" },
    }),
  ).toThrow(/not the vault bound to the brain store/);
  expect(sharedText()).not.toContain("from a throwaway vault");
  expect(everything()).toEqual(before);
});

test("the refusal names the command that binds the vault, and is worth another try", () => {
  let refused: unknown;
  try {
    appendLogEvent(foreign, {
      timestamp: NOW.toISOString(),
      eventType: "note",
      body: { text: "from a throwaway vault" },
    });
  } catch (error) {
    refused = error;
  }
  expect(refused).toBeInstanceOf(StoreWriteError);
  expect((refused as Error).message).toContain("o2b init --vault");
  expect(isTemporaryRefusal(refused)).toBe(true);
  expect(isLastingRefusal(refused)).toBe(false);
});

test("the bound vault, and no vault, still write the store", () => {
  appendLogEvent(bound, {
    timestamp: NOW.toISOString(),
    eventType: "note",
    body: { text: "from the bound vault" },
  });
  appendLogEvent(null, {
    timestamp: NOW.toISOString(),
    eventType: "note",
    body: { text: "with no vault" },
  });
  recordDecision(bound, {
    title: "Where the index lives",
    chosen: "Outside the vault",
    agent: "tester",
    now: NOW,
  });
  const text = sharedText();
  expect(text).toContain("from the bound vault");
  expect(text).toContain("with no vault");
  expect(text).toContain("Where the index lives");
});
