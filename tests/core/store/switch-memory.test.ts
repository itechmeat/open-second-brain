/**
 * What a process remembers of this machine's switch follows the sticky
 * marker: a memory stands while the marker is as it was when the switch was
 * seen, a marker that could not be read is read again, and a rollback made
 * by another process is seen also when the marker never named the switch.
 */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { withLocalLock, withLockWaitCap } from "../../../src/core/store/local-lock.ts";
import {
  clearSwitchMarker,
  isStoreOnly,
  markedSwitched,
  recordSwitchMarker,
  switchMarkerStamp,
} from "../../../src/core/store/store-only.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-switch-memory-");
});
afterEach(() => env.cleanup());

const markerPath = (): string => switchMarkerStamp().split("\u0000")[0]!;
const storeOnly = (): boolean => isStoreOnly({ vault: env.vault });

/** The marker as another process writes it: replaced through a rename. */
function writeMarker(roots: ReadonlyArray<string>): void {
  const path = markerPath();
  mkdirSync(dirname(path), { recursive: true });
  const switched = roots.map((root) => ({ root, device: "dev-a" }));
  writeFileSync(`${path}.new`, JSON.stringify({ switched }));
  renameSync(`${path}.new`, path);
}

/** See the switch in the store while the marker cannot be written. */
function seeUnmarkedSwitch(): void {
  writeMarker([join(env.parent, "another-store")]);
  switchDevice(env.storeRoot);
  withLocalLock(markerPath(), () =>
    withLockWaitCap(() => {
      expect(storeOnly()).toBe(true);
    }, 0),
  );
}

test("a switch the marker could not take is still known once the store cannot be read", () => {
  seeUnmarkedSwitch();
  renameSync(env.storeRoot, `${env.storeRoot}-away`);
  expect(storeOnly()).toBe(true);
  expect(markedSwitched()).toBe(true);
});

test("a rollback in another process ends such a memory", () => {
  seeUnmarkedSwitch();
  renameSync(env.storeRoot, `${env.storeRoot}-away`);
  // What its clear does: the marker is written, though it never named the switch.
  writeMarker([join(env.parent, "another-store")]);
  expect(markedSwitched()).toBe(false);
  const before = switchMarkerStamp();
  clearSwitchMarker(join(env.parent, "unknown-store"), "dev-a");
  expect(switchMarkerStamp()).not.toBe(before);
});

test("a marker that could not be read once is read again", () => {
  writeMarker([env.storeRoot]);
  const path = markerPath();
  const real = fs.readFileSync;
  const spy = spyOn(fs, "readFileSync").mockImplementation(((at: string, ...rest: never[]) => {
    if (at === path)
      throw Object.assign(new Error("EMFILE: too many open files"), { code: "EMFILE" });
    return real(at, ...rest);
  }) as typeof fs.readFileSync);
  try {
    expect(markedSwitched()).toBe(false);
  } finally {
    spy.mockRestore();
  }
  expect(markedSwitched()).toBe(true);
});

test("a recorded switch is known at once, and a clear ends it", () => {
  recordSwitchMarker(env.storeRoot, "dev-a");
  expect(markedSwitched()).toBe(true);
  clearSwitchMarker(env.storeRoot, "dev-a");
  expect(markedSwitched()).toBe(false);
});
