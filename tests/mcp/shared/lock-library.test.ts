/**
 * What the lock needs of the system is loaded with it
 * (`loadSharedLock`, `src/core/serving/shared/load-shared.ts`): `o2b update`
 * loads the lock before it writes and takes it afterwards, when a file read
 * from disk may be another release's.
 */

import { expect, mock, test } from "bun:test";

import { loadSharedLock } from "../../../src/core/serving/index.ts";

let loads = 0;
mock.module("../../../src/core/serving/shared/win32.ts", () => ({
  loadWin32: async () => {
    loads += 1;
    return null;
  },
}));

test("on Windows the system library is loaded with the lock, elsewhere it is not", async () => {
  const own = Object.getOwnPropertyDescriptor(process, "platform")!;
  const loadsOn = async (platform: NodeJS.Platform): Promise<number> => {
    loads = 0;
    Object.defineProperty(process, "platform", { ...own, value: platform });
    try {
      await loadSharedLock();
      return loads;
    } finally {
      Object.defineProperty(process, "platform", own);
    }
  };
  expect([await loadsOn("win32"), await loadsOn("linux"), await loadsOn("darwin")]).toEqual([
    1, 0, 0,
  ]);
});
