/**
 * Which failed writes are worth trying again (`write-refusal.ts`): the
 * closed list of temporary causes, told by the error itself or by one it
 * was made from, on a store machine and on a vault machine alike.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";

import { openPolicy } from "../../../src/core/brain/policy/index.ts";
import { VaultUnexaminableError } from "../../../src/core/fs/index.ts";
import { LockDirectoryRefusedError } from "../../../src/core/fs-lock.ts";
import { FileAlreadyExistsError } from "../../../src/core/fs-atomic.ts";
import { MigrationInProgressError } from "../../../src/core/migration-gate.ts";
import {
  BrainConfigError,
  BrainSettingsUnreadableError,
  ConfigReadError,
  WriteRefusedError,
} from "../../../src/core/paths/index.ts";
import {
  HeldPartitionLostError,
  LockBusyError,
  NoStoreError,
  PartitionUnavailableError,
  RecordTooLargeError,
} from "../../../src/core/store-engine/index.ts";
import {
  VaultBindingMismatchError,
  VaultBindingsUnreadableError,
} from "../../../src/core/vault-adapter/vault-binding.ts";
import { StoreWriteError } from "../../../src/core/store/store-write.ts";
import {
  isLastingRefusal,
  isTemporaryRefusal,
  isUnboundVaultRefusal,
} from "../../../src/core/store/write-refusal.ts";

const { MachineConfigUnreadableError } = await openPolicy({
  vault: null,
  configPath: "unused",
}).upkeepSettings();

const errno = (code: string, more: object = {}): Error =>
  Object.assign(new Error(`${code}: refused`), { code, ...more });
const inStore = (cause: unknown): StoreWriteError =>
  new StoreWriteError("store-error", "refused", { cause });

const GATE = { vault: "/vault", run_id: "migrate-1", since: "2030-01-01T00:00:00Z", pid: 1 };

describe("a refusal that passes", () => {
  const passing: ReadonlyArray<readonly [string, Error]> = [
    ["a held lock", new LockBusyError("busy", "/lock", null, undefined)],
    ["a file another program holds", errno("EBUSY")],
    ["a read-only place", errno("EROFS")],
    ["a full disk", errno("ENOSPC")],
    ["a spent quota", errno("EDQUOT")],
    ["a refused permission", errno("EACCES")],
    ["a refused operation", errno("EPERM")],
    ["a failing disk", errno("EIO")],
    ["a stale network handle", errno("ESTALE")],
    ["a process out of file handles", errno("EMFILE")],
    ["a machine out of file handles", errno("ENFILE")],
    ["a machine out of memory", errno("ENOMEM")],
    ["a call that would have to wait", errno("EAGAIN")],
    ["a folder that refuses a lock", new LockDirectoryRefusedError("/lock", errno("EROFS"))],
    ["a vault that cannot be examined", new VaultUnexaminableError("/vault", errno("ENOTDIR"))],
    ["a partition that is gone", new HeldPartitionLostError("/store", ["private"])],
    ["a vault its migration holds", new MigrationInProgressError(GATE)],
    ["settings that cannot be read", new BrainSettingsUnreadableError("unreadable", null)],
    ["a machine config that cannot be read", new MachineConfigUnreadableError(new Error("no"))],
    ["a vault that is not the bound one", new VaultBindingMismatchError("/vault", "other")],
    ["a list of bound vaults that is damaged", new VaultBindingsUnreadableError("/list")],
    ["a config file that cannot be read", new ConfigReadError("/config.yaml", "a folder")],
  ];
  for (const [what, error] of passing) {
    test(`${what} is temporary, alone and behind a store write`, () => {
      expect(isTemporaryRefusal(error)).toBe(true);
      expect(isTemporaryRefusal(inStore(error))).toBe(true);
      expect(isLastingRefusal(inStore(error))).toBe(false);
    });
  }

  test("only another vault than the bound one is told apart from what passes by itself", () => {
    for (const [what, error] of passing) {
      const unbound = what === "a vault that is not the bound one";
      expect(isUnboundVaultRefusal(error)).toBe(unbound);
      expect(isUnboundVaultRefusal(inStore(error))).toBe(unbound);
    }
  });

  test("an append whose entry stands is no refusal, whatever failed after it", () => {
    const logged = errno("ENOSPC", { entryLogged: true });
    expect(isTemporaryRefusal(logged)).toBe(false);
    expect(isLastingRefusal(logged)).toBe(false);
  });
});

test("a name the file system takes no file under is the record's, and no refusal of the place", () => {
  for (const code of ["EEXIST", "ENAMETOOLONG"]) {
    expect(isTemporaryRefusal(errno(code))).toBe(false);
    expect(isLastingRefusal(errno(code))).toBe(false);
  }
});

describe("a refusal that stays", () => {
  test("a store that is missing, foreign or wrongly placed is lasting", () => {
    for (const reason of [
      "no-store",
      "no-device",
      "root-inside-vault",
      "store-identity",
    ] as const) {
      const error = new StoreWriteError(reason, "refused", { cause: new NoStoreError("/store") });
      expect(isTemporaryRefusal(error)).toBe(false);
      expect(isLastingRefusal(error)).toBe(true);
    }
  });

  test("a place that is no place for a file is lasting", () => {
    expect(isTemporaryRefusal(errno("ENOTDIR"))).toBe(false);
    expect(isLastingRefusal(errno("ENOTDIR"))).toBe(true);
    // Not said of a name that is taken: a folder cannot be made over a file.
    let refused: unknown;
    try {
      mkdirSync(import.meta.path, { recursive: true });
    } catch (error) {
      refused = error;
    }
    expect(refused).toMatchObject({ code: "EEXIST" });
    expect(isTemporaryRefusal(refused)).toBe(false);
    expect(isLastingRefusal(refused)).toBe(true);
    expect(isLastingRefusal(inStore(new Error("the saved clock is damaged")))).toBe(true);
  });

  test("a record refused for what it holds is no refusal of the store", () => {
    const refused: ReadonlyArray<Error> = [
      new StoreWriteError("partition-unavailable", "no private", {
        cause: new PartitionUnavailableError("private", "/store"),
      }),
      new StoreWriteError("shared-only", "private text"),
      inStore(new RecordTooLargeError(1)),
      new WriteRefusedError({
        agent: "a",
        via: "config",
        action: "write",
        rule: "default",
        target: "Brain/inbox/x.md",
      } as ConstructorParameters<typeof WriteRefusedError>[0]),
      new BrainConfigError("no such field", "sessions", null),
      new FileAlreadyExistsError("/taken.md"),
      new TypeError("writeSignal requires a device id reader"),
    ];
    for (const error of refused) {
      expect(isTemporaryRefusal(error)).toBe(false);
      expect(isLastingRefusal(error)).toBe(false);
    }
  });

  test("what is no error, and a chain of causes that closes on itself, answers no", () => {
    const loop = new Error("loop") as Error & { cause?: unknown };
    loop.cause = loop;
    for (const value of [undefined, null, "EROFS", { code: 5 }, loop]) {
      expect(isTemporaryRefusal(value)).toBe(false);
      expect(isLastingRefusal(value)).toBe(false);
    }
  });
});
