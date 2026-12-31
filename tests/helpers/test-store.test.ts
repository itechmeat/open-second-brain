/**
 * The explicit test store (task 2.10): the preload configures no store, and
 * a test whose writes go to the store gets one for its life.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendPinnedContext, readPinnedContext } from "../../src/core/delivery/pinned-project.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { inspectStore } from "../../src/core/store/store-inspect.ts";
import { StoreWriteError } from "../../src/core/store/store-write.ts";
import { repository } from "./pinned-note.ts";
import { makeTestStore } from "./test-store.ts";

describe("makeTestStore", () => {
  test("the preload's store root holds no store", () => {
    expect(inspectStore(process.env[STORE_ROOT_ENV]!)).toBeNull();
  });

  test("a bare vault's write lands in the test's store, and cleanup takes it back", () => {
    const before = process.env[STORE_ROOT_ENV];
    const parent = mkdtempSync(join(tmpdir(), "o2b-test-store-vault-"));
    const vault = join(parent, "vault");
    mkdirSync(vault);
    // Beside the vault: a folder inside it belongs to no project.
    const caller = { vault, workspaceDir: repository(join(parent, "alpha")) };
    const store = makeTestStore();
    try {
      try {
        expect(process.env[STORE_ROOT_ENV]).toBe(store.root);
        appendPinnedContext(caller, "the test store holds this");
        expect(readPinnedContext(caller).content).toContain("the test store holds this");
        expect(existsSync(join(vault, "Brain"))).toBe(false);
      } finally {
        store.cleanup();
      }
      expect(process.env[STORE_ROOT_ENV]).toBe(before);
      expect(existsSync(store.root)).toBe(false);
      // Without a store, the same store-only write fails with its reason.
      expect(() => appendPinnedContext(caller, "no store now")).toThrow(StoreWriteError);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});
