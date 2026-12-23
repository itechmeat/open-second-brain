/**
 * A freeze set by another user of the machine, as `sudo o2b brain freeze`
 * with the owner's home does: the marker belongs to the owner of the state
 * folder, so the owner can read who froze the brain. The marker stays closed to
 * everyone else. Nothing but the marker is given away, and it by its open
 * descriptor: the owner may put a link in the place of any folder on the way,
 * and what is given by its path would then be somebody else's.
 *
 * The test cannot change its own user, so it reports files made by the
 * administrator and another owner of the state folder, and records what is
 * asked of the system.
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
async function freezeAs(
  runner: number,
  uid: number,
  meanwhile: { before?: (root: string) => void; written?: (root: string) => void } = {},
) {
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
  meanwhile.before?.(root);
  const given: Array<[string, number, number]> = [];
  const { statSync, fstatSync, lstatSync, renameSync } = fs;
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
    ...(["lchownSync", "chownSync"] as const).map((name) =>
      spyOn(fs, name).mockImplementation((path, to, group) => {
        given.push([String(path), to, group]);
      }),
    ),
    spyOn(fs, "renameSync").mockImplementation((from, to) => {
      renameSync(from, to);
      if (dirname(String(to)) === join(root, "Brain", ".state")) meanwhile.written?.(root);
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

test.skipIf(IS_WINDOWS)("the marker alone is given to the owner of the state", async () => {
  const { path, given } = await freezeAs(0, 4321);
  expect(given).toEqual([["marker", 4321, 4321]]);
  expect(fs.statSync(path).mode & 0o777).toBe(0o600);
});

test.skipIf(IS_WINDOWS)(
  "a folder swapped for a link gives nothing of its target away",
  async () => {
    let swapped = false;
    const { given } = await freezeAs(0, 4321, {
      written: (root) => {
        const victim = join(root, "..", "administrator");
        fs.mkdirSync(join(victim, ".state"), { recursive: true });
        fs.rmSync(join(root, "Brain"), { recursive: true });
        fs.symlinkSync(victim, join(root, "Brain"));
        swapped = true;
      },
    });
    expect(swapped).toBe(true);
    expect(given).toEqual([["marker", 4321, 4321]]);
  },
);

test.skipIf(IS_WINDOWS)(
  "the owner can read a freeze in a folder an earlier one left to the administrator",
  async () => {
    const { given } = await freezeAs(0, 4321, {
      before: (root) => fs.mkdirSync(join(root, "Brain", ".state"), { recursive: true }),
    });
    expect(given).toEqual([["marker", 4321, 4321]]);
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

test.skipIf(IS_WINDOWS)(
  "an owner who may not lift the administrator's freeze is told what lifts it",
  async () => {
    env = makeStoreEnv("o2b-freeze-other-user-", { dualWrite: false });
    switchDevice(env.storeRoot);
    forgetMachineStateCache();
    const policy = openPolicy({
      vault: env.vault,
      configPath: defaultConfigPath(),
      deviceProvider: () => "dev-a",
    });
    const { freezeVault, unfreezeVault } = await policy.freeze();
    const { path } = freezeVault({ agent: "@other", reason: "stop" });
    const { unlinkSync } = fs;
    const spy = spyOn(fs, "unlinkSync").mockImplementation((asked) => {
      if (asked !== path) return unlinkSync(asked);
      throw Object.assign(new Error("EACCES: permission denied, unlink"), { code: "EACCES" });
    });
    try {
      expect(() => unfreezeVault({ agent: "@owner" })).toThrow(/`sudo o2b brain unfreeze`$/u);
      expect(fs.existsSync(path)).toBe(true);
    } finally {
      spy.mockRestore();
      policy.close();
    }
  },
);
