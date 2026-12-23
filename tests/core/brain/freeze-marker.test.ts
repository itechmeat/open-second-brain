/**
 * Fleet freeze, read side (who-wrote-what, Task C).
 *
 * The marker is the whole mechanism: a file every device sees through
 * Syncthing, read in front of every content write. These tests pin the
 * four states it can be in - absent, present, unreadable, replaced - and
 * the one asymmetry that makes the freeze trustworthy: a marker nobody
 * can parse freezes the vault rather than reopening it.
 */

import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { RACY_WINDOW_MS } from "../../../src/core/fs/index.ts";
import {
  FREEZE_MARKER_SCHEMA_VERSION,
  FREEZE_MARKER_UNREADABLE_REASON,
  FREEZE_NEXT_COMMAND,
  VaultFrozenError,
  WRITE_LANE,
  assertVaultNotFrozen,
  freezeMarkerReloadCount,
  readFreezeMarker,
  readFreezeMarkerPeeked,
  resetFreezeMarkerCache,
} from "../../../src/core/store/freeze-gate.ts";
import { frozenMarkerPath } from "../../../src/core/brain/freeze-marker.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";
import { makeStoreEnv } from "../store/fixtures/store-env.ts";
import { switchDevice } from "./fixtures/memory-twins.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-freeze-marker-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
  resetFreezeMarkerCache();
});

afterEach(() => {
  setSystemTime();
  rmSync(vault, { recursive: true, force: true });
  resetFreezeMarkerCache();
});

/** Write a well-formed marker the way `freezeVault` does. */
function writeMarker(reason: string): void {
  atomicWriteFileSync(
    frozenMarkerPath(vault),
    `${JSON.stringify(
      {
        schema: FREEZE_MARKER_SCHEMA_VERSION,
        frozen_at: "2026-09-10T08:00:00Z",
        by: "@operator",
        device_id: "laptop",
        reason,
      },
      null,
      2,
    )}\n`,
  );
}

/** The refusal of a write to the vault. */
function refusal(): VaultFrozenError {
  try {
    assertVaultNotFrozen(vault);
  } catch (err) {
    expect(err).toBeInstanceOf(VaultFrozenError);
    return err as VaultFrozenError;
  }
  throw new Error("the write was not refused");
}

describe("the freeze marker's location", () => {
  test("sits in the internal state directory, inside the vault", () => {
    expect(frozenMarkerPath(vault)).toBe(join(vault, "Brain", ".state", "frozen.json"));
  });
});

describe("reading the marker", () => {
  test("an absent marker is an absence, and nothing is refused", () => {
    expect(readFreezeMarker(vault)).toBeNull();
    expect(() => assertVaultNotFrozen(vault)).not.toThrow();
  });

  test("a present marker is read field for field", () => {
    writeMarker("migrating the laptop");
    const marker = readFreezeMarker(vault);
    expect(marker).not.toBeNull();
    expect(marker!.frozen_at).toBe("2026-09-10T08:00:00Z");
    expect(marker!.by).toBe("@operator");
    expect(marker!.device_id).toBe("laptop");
    expect(marker!.reason).toBe("migrating the laptop");
  });

  test("a malformed marker IS a freeze, named as unreadable rather than absent", () => {
    mkdirSync(join(vault, "Brain", ".state"), { recursive: true });
    writeFileSync(frozenMarkerPath(vault), "{ not json", "utf8");
    const marker = readFreezeMarker(vault);
    expect(marker).not.toBeNull();
    expect(marker!.reason).toBe(FREEZE_MARKER_UNREADABLE_REASON);
    expect(() => assertVaultNotFrozen(vault)).toThrow(VaultFrozenError);
  });

  test("a marker missing its timestamp is unreadable too, never a half-freeze", () => {
    mkdirSync(join(vault, "Brain", ".state"), { recursive: true });
    writeFileSync(frozenMarkerPath(vault), JSON.stringify({ schema: 1, by: "@x" }), "utf8");
    expect(readFreezeMarker(vault)!.reason).toBe(FREEZE_MARKER_UNREADABLE_REASON);
  });
});

describe("a marker nobody can look at", () => {
  test.skipIf(IS_WINDOWS).each([
    ["a link loop", "ELOOP", (path: string) => path],
    ["a link whose target is gone", "ENOENT", (path: string) => `${path}.gone`],
  ] as const)("%s at the marker's place is a freeze unfreeze ends", (_name, code, target) => {
    const path = frozenMarkerPath(vault);
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(target(path), path);
    const reason = `${FREEZE_MARKER_UNREADABLE_REASON} (broken link, ${code})`;
    expect(readFreezeMarker(vault)?.reason).toBe(reason);
    expect(readFreezeMarkerPeeked(vault)?.reason).toBe(reason);
    const refused = refusal();
    expect(refused.message).toContain(`\`${FREEZE_NEXT_COMMAND}\` removes the link`);
    expect(refused.next_command).toBe(FREEZE_NEXT_COMMAND);
  });

  test.skipIf(IS_WINDOWS)("a link to a marker that can be read is that marker", () => {
    writeMarker("kept elsewhere");
    const path = frozenMarkerPath(vault);
    renameSync(path, join(vault, "kept.json"));
    symlinkSync(join(vault, "kept.json"), path);
    expect(readFreezeMarker(vault)?.reason).toBe("kept elsewhere");
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a folder that cannot be entered refuses, and names what to do",
    () => {
      const folder = dirname(frozenMarkerPath(vault));
      mkdirSync(folder, { recursive: true });
      expect(() => assertVaultNotFrozen(vault)).not.toThrow();
      chmodSync(folder, 0o000);
      try {
        const refused = refusal();
        expect(refused.message).toMatch(/cannot be examined .*EACCES.*readable/);
        // Unfreezing fails there too: the doctor names the place.
        expect(refused.next_command).toBe("o2b brain doctor");
      } finally {
        chmodSync(folder, 0o755);
      }
      // A brain nobody froze writes again as soon as the folder can be read.
      expect(() => assertVaultNotFrozen(vault)).not.toThrow();
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a link to a marker in a folder that cannot be entered is no broken link",
    () => {
      writeMarker("kept elsewhere");
      const path = frozenMarkerPath(vault);
      const folder = join(vault, "kept");
      mkdirSync(folder);
      renameSync(path, join(folder, "frozen.json"));
      symlinkSync(join(folder, "frozen.json"), path);
      chmodSync(folder, 0o000);
      try {
        const refused = refusal();
        expect(refused.message).toMatch(/cannot be examined .*EACCES.*readable/);
        expect(refused.message).not.toContain("removes the link");
        expect(refused.next_command).toBe("o2b brain doctor");
      } finally {
        chmodSync(folder, 0o755);
      }
      expect(readFreezeMarker(vault)?.reason).toBe("kept elsewhere");
    },
  );

  test("a file where the state folder belongs proves there is no marker", () => {
    writeFileSync(dirname(frozenMarkerPath(vault)), "a file");
    expect(readFreezeMarker(vault)).toBeNull();
  });
});

describe("the refusal", () => {
  test("names when, who, why, and the way out", () => {
    writeMarker("migrating the laptop");
    let raised: unknown;
    try {
      assertVaultNotFrozen(vault);
    } catch (exc) {
      raised = exc;
    }
    expect(raised).toBeInstanceOf(VaultFrozenError);
    const err = raised as VaultFrozenError;
    expect(err.frozen_at).toBe("2026-09-10T08:00:00Z");
    expect(err.by).toBe("@operator");
    expect(err.reason).toBe("migrating the laptop");
    expect(err.next_command).toBe(FREEZE_NEXT_COMMAND);
    expect(err.notice.code).toBe("vault-frozen");
    expect(err.message).toContain(FREEZE_NEXT_COMMAND);
  });
});

describe("the per-process cache", () => {
  test("re-reads only when the file on disk is not the one already parsed", () => {
    writeMarker("first");
    expect(readFreezeMarker(vault)!.reason).toBe("first");
    // A stamp vouches for the parsed bytes only once the marker's times
    // are older than the read by the racy window (`fs-stamp.ts`), so the
    // clock moves past it: one more read settles the stamp.
    setSystemTime(new Date(Date.now() + RACY_WINDOW_MS + 1_000));
    expect(readFreezeMarker(vault)!.reason).toBe("first");
    const settled = freezeMarkerReloadCount();
    // Same bytes, same inode, settled stamp: the cached parse answers.
    expect(readFreezeMarker(vault)!.reason).toBe("first");
    expect(freezeMarkerReloadCount()).toBe(settled);

    // `atomicWriteFileSync` renames a temp file into place, so a replaced
    // marker always arrives with a new inode.
    writeMarker("second");
    expect(readFreezeMarker(vault)!.reason).toBe("second");
    expect(freezeMarkerReloadCount()).toBe(settled + 1);
  });

  test("a same-size rewrite in place inside one clock tick is seen", () => {
    writeMarker("aaaa");
    const path = frozenMarkerPath(vault);
    // A whole second an hour back, so `utimes` can put it back exactly.
    const mtime = Math.floor(Date.now() / 1000) - 3600;
    utimesSync(path, mtime, mtime);
    expect(readFreezeMarker(vault)!.reason).toBe("aaaa");
    // Same inode, same size, and mtime put back where it was: what a
    // volume whose clock did not advance between the two writes reports.
    writeFileSync(path, readFileSync(path, "utf8").replace("aaaa", "bbbb"));
    utimesSync(path, mtime, mtime);
    expect(readFreezeMarker(vault)!.reason).toBe("bbbb");
  });

  test("an unfreeze is visible to a process that had the freeze cached", () => {
    writeMarker("first");
    expect(readFreezeMarker(vault)).not.toBeNull();
    rmSync(frozenMarkerPath(vault));
    expect(readFreezeMarker(vault)).toBeNull();
  });
});

describe("a switch in another process", () => {
  test("moves the marker this process reads to the device-local state", () => {
    const env = makeStoreEnv("o2b-freeze-marker-switch-");
    try {
      resetFreezeMarkerCache();
      // Unswitched: the marker lives in the vault, and none is set.
      expect(readFreezeMarker(env.vault)).toBeNull();
      switchDevice(env);
      const marker = frozenMarkerPath(env.vault);
      expect(marker.startsWith(join(env.vault, "Brain"))).toBe(false);
      mkdirSync(dirname(marker), { recursive: true });
      atomicWriteFileSync(
        marker,
        JSON.stringify({ schema: FREEZE_MARKER_SCHEMA_VERSION, frozen_at: "2026-09-10T08:00:00Z" }),
      );
      expect(readFreezeMarker(env.vault)?.frozen_at).toBe("2026-09-10T08:00:00Z");
    } finally {
      env.cleanup();
      resetFreezeMarkerCache();
    }
  });
});

describe("the write lanes", () => {
  test("are a closed pair, so a third lane cannot be invented at a call site", () => {
    expect(Object.values(WRITE_LANE).toSorted()).toEqual(["audit", "content"]);
  });
});

describe("the direct reader is fresh on every call", () => {
  test("a marker written, rewritten and removed between calls is read again each time", () => {
    expect(readFreezeMarker(vault)).toBeNull();
    writeMarker("first");
    expect(readFreezeMarker(vault)?.reason).toBe("first");
    writeMarker("second");
    expect(readFreezeMarker(vault)?.reason).toBe("second");
    rmSync(frozenMarkerPath(vault));
    expect(readFreezeMarker(vault)).toBeNull();
  });
});
