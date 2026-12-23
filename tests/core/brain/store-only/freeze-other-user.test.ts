/**
 * A freeze set by another user of the machine, as `sudo o2b brain freeze`
 * with the owner's home does: the marker and the folders made for it belong
 * to the owner of the state folder, so the owner can read who froze the
 * brain and lift it. The marker stays closed to everyone else.
 *
 * The test cannot change its own user, so it reports files made by the
 * administrator and another owner of the state folder, and records what is asked of the
 * system.
 */
import { afterEach, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { dirname, join } from "node:path";

import { defaultConfigPath } from "../../../../src/core/config.ts";
import { openPolicy } from "../../../../src/core/brain/policy/index.ts";
import { resetFreezeMarkerCache } from "../../../../src/core/brain/freeze-marker.ts";
import { resetVaultIdentityPins } from "../../../../src/core/brain/vault-identity.ts";
import {
  forgetMachineStateCache,
  machineStateRoot,
} from "../../../../src/core/state/machine-state.ts";
import { IS_WINDOWS } from "../../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { switchDevice } from "./fixtures.ts";

let env: StoreEnv | undefined;

afterEach(() => {
  env?.cleanup();
  env = undefined;
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
});

/** Freeze a switched brain as `runner`; what is given away while `uid` owns the state folder. */
async function freezeAs(runner: number, uid: number) {
  env = makeStoreEnv("o2b-freeze-other-user-", { dualWrite: false });
  switchDevice(env.storeRoot);
  forgetMachineStateCache();
  const root = machineStateRoot(env.vault);
  const policy = openPolicy({
    vault: env.vault,
    configPath: defaultConfigPath(),
    deviceProvider: () => "dev-a",
  });
  const { freezeVault } = await policy.freeze();
  fs.mkdirSync(root, { recursive: true });
  const given: Array<[string, number, number]> = [];
  const { statSync, fstatSync, lstatSync } = fs;
  const spies = [
    spyOn(fs, "fstatSync").mockImplementation(((fd: number, options) =>
      Object.assign(fstatSync(fd, options as never), { uid: runner })) as typeof fs.fstatSync),
    spyOn(fs, "lstatSync").mockImplementation(((path: string, options) => {
      const found = lstatSync(path, options as never) as fs.Stats | undefined;
      // The folders made below the state folder.
      const made = String(path).startsWith(join(root, "Brain")) && typeof found?.uid === "number";
      return made ? Object.assign(found, { uid: runner }) : found;
    }) as typeof fs.lstatSync),
    spyOn(fs, "statSync").mockImplementation(((path: string, options) => {
      const found = statSync(path, options as never) as fs.Stats;
      return path === root ? Object.assign(found, { uid, gid: uid }) : found;
    }) as typeof fs.statSync),
    spyOn(fs, "fchownSync").mockImplementation((_fd, to, group) => {
      given.push(["marker", to, group]);
    }),
    spyOn(fs, "lchownSync").mockImplementation((path, to, group) => {
      given.push([String(path), to, group]);
    }),
  ];
  try {
    const { path } = freezeVault({
      agent: "@other",
      reason: "stop",
    });
    return { root, path, given };
  } finally {
    for (const spy of spies) spy.mockRestore();
    policy.close();
  }
}

test.skipIf(IS_WINDOWS)(
  "the marker and its new folders are given to the owner of the state",
  async () => {
    const { root, path, given } = await freezeAs(0, 4321);
    const uid = 4321;
    expect(given.toSorted()).toEqual(
      [
        ["marker", uid, uid],
        [dirname(path), uid, uid],
        [join(root, "Brain"), uid, uid],
      ].toSorted() as never,
    );
    expect(fs.statSync(path).mode & 0o777).toBe(0o600);
  },
);

test.skipIf(IS_WINDOWS)("a freeze by anyone but the administrator gives nothing away", async () => {
  for (const [runner, uid] of [
    [4321, 4321],
    [4321, 1234],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one brain after the other
    const { path, given } = await freezeAs(runner, uid);
    expect(given).toEqual([]);
    expect(fs.statSync(path).mode & 0o777).toBe(0o600);
    env?.cleanup();
  }
});
