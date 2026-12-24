/**
 * The foreign-vault refusal on a machine that has not switched to the
 * store: the legacy write of a throwaway vault lands in that vault, and
 * its dual write does not reach the configured store bound to another
 * vault. The refusal of a switched machine names the way out for a second
 * vault: another configuration or store root.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { appendLogEvent } from "../../../src/core/brain/log.ts";
import { STORE_DUAL_WRITE_ENV } from "../../../src/core/store/constants.ts";
import { recordFreshInstallSwitch } from "../../../src/core/store/fresh-switch.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { bindVaultToStore } from "../../../src/core/vault-adapter/vault-binding.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { markerOperation } from "../../helpers/store-migration-site.ts";

let s: TestStore;
let parent: string;
let bound: string;
let foreign: string;
let savedDual: string | undefined;

beforeEach(() => {
  s = makeTestStore("o2b-foreign-dual-");
  parent = mkdtempSync(join(tmpdir(), "o2b-foreign-dual-dirs-"));
  bound = join(parent, "bound-vault");
  foreign = join(parent, "throwaway-vault");
  mkdirSync(bound);
  mkdirSync(foreign);
  bootstrapBrain(bound, markerOperation());
  bootstrapBrain(foreign, markerOperation());
  savedDual = process.env[STORE_DUAL_WRITE_ENV];
  process.env[STORE_DUAL_WRITE_ENV] = "1";
  expect(bindVaultToStore(bound)).not.toBeNull();
});

afterEach(() => {
  if (savedDual === undefined) delete process.env[STORE_DUAL_WRITE_ENV];
  else process.env[STORE_DUAL_WRITE_ENV] = savedDual;
  s.cleanup();
  rmSync(parent, { recursive: true, force: true });
});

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

test("an unswitched machine's dual write for a throwaway vault does not reach the store", () => {
  appendLogEvent(bound, {
    timestamp: NOW.toISOString(),
    eventType: "note",
    body: { text: "from the bound vault" },
  });
  appendLogEvent(foreign, {
    timestamp: NOW.toISOString(),
    eventType: "note",
    body: { text: "from a throwaway vault" },
  });
  const text = sharedText();
  expect(text).toContain("from the bound vault");
  expect(text).not.toContain("from a throwaway vault");
});

test("a switched machine's refusal names the way to write a second vault", () => {
  expect(recordFreshInstallSwitch({ vault: bound })).toBe("recorded");
  expect(() =>
    appendLogEvent(foreign, {
      timestamp: NOW.toISOString(),
      eventType: "note",
      body: { text: "x" },
    }),
  ).toThrow(/--config|OPEN_SECOND_BRAIN_STORE_ROOT/);
});
