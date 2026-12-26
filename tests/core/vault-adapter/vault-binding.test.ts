/**
 * The vault binding of a store-only vault (design D14 items 8 and 13,
 * task 2.10): no marker file in the vault; init and the migration bind the
 * vault (its real path and its root directory identity) to the store in
 * the device-local state, and the note tools refuse a vault swapped under
 * that binding. A legacy vault keeps `Brain/vault-id.json`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";

import { writeVaultIdentity } from "../../../src/core/brain/vault-identity.ts";
import { noVaultRoot } from "../../../src/core/runtime/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { withLocalLock } from "../../../src/core/store/local-lock.ts";
import { storeWrite } from "../../../src/core/store/store-write.ts";
import { DEVICE_SWITCHED_KIND } from "../../../src/core/store/store-only.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { assertNoteVaultForWrite } from "../../../src/core/vault-adapter/index.ts";
import {
  bindingFilesSetAside,
  bindingNamesVault,
  readVaultBindings,
  realPathOf,
  vaultsBoundToStore,
  bindVaultToStore,
  vaultBindingPath,
  vaultBindingStatus,
  VaultBindingMismatchError,
  VaultBindingsUnreadableError,
  VAULT_BINDING_FILE,
  unbindVaultFromStore,
} from "../../../src/core/vault-adapter/vault-binding.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

function fresh(prefix: string, options: { device?: string } = {}): StoreEnv {
  env = makeStoreEnv(prefix, { legacyTree: false, ...options });
  return env;
}

/** The kept record with `more` in the place of its own values, as a restart or another disk leaves it. */
function keepRecordOf(more: { dev?: string; ino?: string; vault?: string }): void {
  const { bindings } = JSON.parse(readFileSync(vaultBindingPath(), "utf8")) as {
    bindings: object[];
  };
  const changed = bindings.map((binding) => ({ ...binding, ...more }));
  writeFileSync(vaultBindingPath(), JSON.stringify({ bindings: changed }));
}

/** A number no disk of the test machine has. */
const NUMBER_BEFORE = "987654321";

test("the stand-in folder for no vault is neither judged nor bound", () => {
  const e = fresh("o2b-vbind-stand-in-");
  bindVaultToStore(e.vault, { configPath: e.configPath });
  const kept = readFileSync(vaultBindingPath(), "utf8");
  expect(vaultBindingStatus(noVaultRoot(), { configPath: e.configPath }).state).toBe("unbound");
  mkdirSync(noVaultRoot(), { recursive: true });
  expect(vaultBindingStatus(noVaultRoot(), { configPath: e.configPath }).state).toBe("unbound");
  expect(bindVaultToStore(noVaultRoot(), { configPath: e.configPath })).toBeNull();
  expect(readFileSync(vaultBindingPath(), "utf8")).toBe(kept);
  rmSync(noVaultRoot(), { recursive: true });
});

describe("the disk of the bound vault has another number after a restart", () => {
  const named = (vault: string): boolean => bindingNamesVault(readVaultBindings()[0]!, vault);

  test("the same folder at the same path is still the bound vault", () => {
    const e = fresh("o2b-vbind-restart-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    keepRecordOf({ dev: NUMBER_BEFORE });
    expect(vaultBindingStatus(e.vault, { configPath: e.configPath }).state).toBe("match");
    expect(named(e.vault)).toBe(true);
    expect(assertNoteVaultForWrite(e.vault, "create note")).toBe(e.vault);
  });

  test("a look at the binding and the guard of a note write leave the record as it is", () => {
    const e = fresh("o2b-vbind-restart-read-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    keepRecordOf({ dev: NUMBER_BEFORE });
    const before = readFileSync(vaultBindingPath(), "utf8");
    vaultBindingStatus(e.vault, { configPath: e.configPath });
    assertNoteVaultForWrite(e.vault, "create note");
    expect(readFileSync(vaultBindingPath(), "utf8")).toBe(before);
  });

  test("another folder at the bound path is still a replaced vault", () => {
    const e = fresh("o2b-vbind-restart-swap-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    keepRecordOf({ dev: NUMBER_BEFORE });
    renameSync(e.vault, join(e.parent, "vault-original"));
    mkdirSync(e.vault);
    const status = vaultBindingStatus(e.vault, { configPath: e.configPath });
    expect(status.state).toBe("mismatch");
    if (status.state === "mismatch") expect(status.reason).toContain("replaced");
    expect(named(e.vault)).toBe(false);
  });

  test("the same file id at another path counts only with the same device number", () => {
    const e = fresh("o2b-vbind-restart-elsewhere-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    keepRecordOf({ vault: join(e.parent, "away") });
    expect(vaultBindingStatus(e.vault, { configPath: e.configPath }).state).toBe("match");
    expect(named(e.vault)).toBe(true);
    keepRecordOf({ dev: NUMBER_BEFORE });
    expect(vaultBindingStatus(e.vault, { configPath: e.configPath }).state).toBe("mismatch");
    expect(named(e.vault)).toBe(false);
  });

  test("the bound folder reached by another spelling of its path is the bound vault", () => {
    const e = fresh("o2b-vbind-restart-spelling-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    // As on a file system that ignores letter case: the recorded path is no
    // text of the current one, and leads to the same folder.
    const other = `${realPathOf(e.vault)}${sep}.`;
    keepRecordOf({ dev: NUMBER_BEFORE, vault: other });
    expect(vaultBindingStatus(e.vault, { configPath: e.configPath }).state).toBe("match");
    expect(named(e.vault)).toBe(true);
  });

  test("a store write brings the kept number up to date and nothing else", () => {
    const e = fresh("o2b-vbind-restart-refresh-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    const whole = JSON.parse(readFileSync(vaultBindingPath(), "utf8")) as { bindings: object[] };
    const foreign = { root: "/elsewhere", store_id: "other", dev: NUMBER_BEFORE, kept: "as it is" };
    whole.bindings.push(foreign);
    writeFileSync(
      vaultBindingPath(),
      JSON.stringify({ bindings: [{ ...whole.bindings[0], dev: NUMBER_BEFORE }, foreign] }),
    );
    const write = (): void =>
      void storeWrite(
        () => ({
          partition: "shared",
          stream: "events",
          kind: "note",
          agent: "tester",
          body: { text: "after the restart" },
        }),
        { vault: e.vault, configPath: e.configPath },
      );
    write();
    expect(JSON.parse(readFileSync(vaultBindingPath(), "utf8"))).toEqual(whole);
    const { ino } = statSync(vaultBindingPath());
    write();
    // Current now: the next write replaces no file.
    expect(statSync(vaultBindingPath()).ino).toBe(ino);
    // A folder moved after such a write is known at its new place.
    const moved = join(e.parent, "vault-moved");
    renameSync(e.vault, moved);
    expect(vaultBindingStatus(moved, { configPath: e.configPath }).state).toBe("match");
  });

  test("a store write goes on when the kept number cannot be brought up to date", () => {
    const e = fresh("o2b-vbind-restart-busy-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    keepRecordOf({ dev: NUMBER_BEFORE });
    const before = readFileSync(vaultBindingPath(), "utf8");
    withLocalLock(vaultBindingPath(), () => {
      const written = storeWrite(
        () => ({
          partition: "shared",
          stream: "events",
          kind: "note",
          agent: "tester",
          body: { text: "while the list is held" },
        }),
        { vault: e.vault, configPath: e.configPath },
      );
      expect(written).toHaveLength(1);
    });
    expect(readFileSync(vaultBindingPath(), "utf8")).toBe(before);
  });

  test("a vault on the disk of the binding file is there; one on another disk has to be bound again", () => {
    const e = fresh("o2b-vbind-restart-there-");
    const { store_id } = bindVaultToStore(e.vault, { configPath: e.configPath })!;
    const goneNow = () => vaultsBoundToStore(e.storeRoot, store_id).map((one) => one.gone);
    keepRecordOf({ dev: NUMBER_BEFORE });
    expect(goneNow()).toEqual([null]);
    // Another file system on every such machine, with its own file ids.
    const elsewhere = ["/proc", "/dev"].find((path) => existsSync(path));
    if (process.platform === "win32" || elsewhere === undefined) return;
    const { ino } = statSync(elsewhere, { bigint: true });
    keepRecordOf({ vault: elsewhere, ino: ino.toString() });
    expect(goneNow()).toEqual([expect.stringContaining("bind it again")]);
  });
});

describe("binding a store-only vault", () => {
  test("binds in the device-local state and writes nothing into the vault", () => {
    const e = fresh("o2b-vbind-bind-");
    const binding = bindVaultToStore(e.vault, { configPath: e.configPath });
    expect(binding).not.toBeNull();
    expect(binding!.root).toBe(e.storeRoot);
    expect(existsSync(vaultBindingPath())).toBe(true);
    expect(vaultBindingPath().startsWith(join(e.parent, "state"))).toBe(true);
    expect(readdirSync(e.vault)).toEqual([]);
    expect(vaultBindingStatus(e.vault, { configPath: e.configPath }).state).toBe("match");
  });

  test("the migration binds with its own store handle", () => {
    const e = fresh("o2b-vbind-handle-", { device: "" });
    const store = openStore({ root: e.storeRoot, device: "dev-m" });
    const binding = bindVaultToStore(e.vault, { store });
    expect(binding?.device).toBe("dev-m");
    expect(binding?.store_id).toBe(store.storeId);
    expect(vaultBindingStatus(e.vault, { configPath: e.configPath }).state).toBe("match");
  });

  test("an unbound vault is reported unbound and the note guard lets it through", () => {
    const e = fresh("o2b-vbind-unbound-");
    expect(vaultBindingStatus(e.vault, { configPath: e.configPath }).state).toBe("unbound");
    expect(assertNoteVaultForWrite(e.vault, "create note")).toBe(e.vault);
  });

  test("a machine with no device id has no device-local state to bind in", () => {
    const e = fresh("o2b-vbind-nodevice-", { device: "" });
    expect(bindVaultToStore(e.vault, { configPath: e.configPath })).toBeNull();
    expect(existsSync(vaultBindingPath())).toBe(false);
  });

  test("another vault directory is refused by the note guard", () => {
    const e = fresh("o2b-vbind-other-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    const other = join(e.parent, "other-vault");
    mkdirSync(other);
    const status = vaultBindingStatus(other, { configPath: e.configPath });
    expect(status.state).toBe("mismatch");
    expect(() => assertNoteVaultForWrite(other, "create note")).toThrow(VaultBindingMismatchError);
  });

  test("a directory swapped in at the bound path is refused", () => {
    const e = fresh("o2b-vbind-swap-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    // The original stays on disk, so the new directory cannot reuse its inode.
    renameSync(e.vault, join(e.parent, "vault-original"));
    mkdirSync(e.vault);
    const status = vaultBindingStatus(e.vault, { configPath: e.configPath });
    expect(status.state).toBe("mismatch");
    if (status.state === "mismatch") expect(status.detail).toContain("replaced");
    expect(() => assertNoteVaultForWrite(e.vault, "create note")).toThrow(
      VaultBindingMismatchError,
    );
  });

  test("the bound vault moved to another path is still the bound vault", () => {
    const e = fresh("o2b-vbind-moved-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    const moved = join(e.parent, "vault-moved");
    renameSync(e.vault, moved);
    expect(vaultBindingStatus(moved, { configPath: e.configPath }).state).toBe("match");
  });

  test("an unreadable binding file refuses note writes and is kept aside by a new bind", () => {
    const e = fresh("o2b-vbind-corrupt-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    writeFileSync(vaultBindingPath(), "{ not json");
    const other = join(e.parent, "other-vault");
    mkdirSync(other);
    expect(vaultBindingStatus(other, { configPath: e.configPath }).state).toBe("unreadable");
    expect(() => assertNoteVaultForWrite(other, "create note")).toThrow(
      VaultBindingsUnreadableError,
    );
    bindVaultToStore(e.vault, { configPath: e.configPath });
    expect(vaultBindingStatus(e.vault, { configPath: e.configPath }).state).toBe("match");
    const kept = readdirSync(dirname(vaultBindingPath())).filter((n) =>
      n.startsWith(`${VAULT_BINDING_FILE}.unreadable-`),
    );
    expect(kept).toHaveLength(1);
  });

  test("the vaults bound to a store are read below the folders the caller names", () => {
    const e = fresh("o2b-vbind-place-");
    const here = bindVaultToStore(e.vault, { configPath: e.configPath })!;
    const env = { ...process.env, XDG_STATE_HOME: join(e.parent, "elsewhere") };
    const dirs = { platform: process.platform, env, home: join(e.parent, "elsewhere") };
    expect(vaultsBoundToStore(e.storeRoot, here.store_id, dirs)).toEqual([]);
    const store = { root: e.storeRoot, storeId: here.store_id, device: "dev-there" };
    const first = join(e.parent, "first-vault");
    mkdirSync(first);
    bindVaultToStore(first, { store, dirs });
    expect(bindVaultToStore(e.vault, { store, dirs })!.earlier?.map((one) => one.vault)).toEqual([
      realPathOf(first),
    ]);
    const bound = vaultsBoundToStore(e.storeRoot, here.store_id, dirs).map((one) => one.vault);
    expect(bound.toSorted()).toEqual([realPathOf(e.vault), realPathOf(first)].toSorted());
    // The process's own list knows nothing of the other place.
    expect(vaultsBoundToStore(e.storeRoot, here.store_id).map((one) => one.vault)).toEqual([
      here.vault,
    ]);
  });

  test("a bind that drops a damaged entry keeps a copy of the file", () => {
    const e = fresh("o2b-vbind-entry-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    const { bindings } = JSON.parse(readFileSync(vaultBindingPath(), "utf8")) as {
      bindings: object[];
    };
    const damaged = [[...bindings, { vault: 1 }], [{ ...bindings[0], earlier: "lost" }]].map(
      (list) => JSON.stringify({ bindings: list }),
    );
    for (const text of damaged) {
      writeFileSync(vaultBindingPath(), text);
      bindVaultToStore(e.vault, { configPath: e.configPath });
      const [copy, ...more] = bindingFilesSetAside();
      expect(more).toEqual([]);
      const path = join(dirname(vaultBindingPath()), copy!);
      expect(readFileSync(path, "utf8")).toBe(text);
      rmSync(path);
      expect(vaultBindingStatus(e.vault, { configPath: e.configPath }).state).toBe("match");
    }
    bindVaultToStore(e.vault, { configPath: e.configPath });
    expect(bindingFilesSetAside()).toEqual([]);
  });

  test("an earlier vault on another volume with the same file id is not taken for a move", () => {
    const e = fresh("o2b-vbind-volume-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    const file = JSON.parse(readFileSync(vaultBindingPath(), "utf8")) as {
      bindings: Array<{ vault: string; dev: string | null }>;
    };
    const away = join(e.parent, "away");
    file.bindings[0] = { ...file.bindings[0]!, vault: away, dev: "0" };
    writeFileSync(vaultBindingPath(), JSON.stringify(file));
    const binding = bindVaultToStore(e.vault, { configPath: e.configPath });
    expect(binding!.earlier?.map((one) => one.vault)).toEqual([away]);
  });

  test("a rollback's unbind leaves an unreadable binding file in place", () => {
    const e = fresh("o2b-vbind-unbind-corrupt-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    writeFileSync(vaultBindingPath(), "{ not json");
    unbindVaultFromStore(e.storeRoot);
    // Still refusing: the damaged file was neither dropped nor emptied.
    expect(readFileSync(vaultBindingPath(), "utf8")).toBe("{ not json");
    expect(vaultBindingStatus(e.vault, { configPath: e.configPath }).state).toBe("unreadable");
  });

  test("a binding file that cannot be read at all is never moved aside", () => {
    const e = fresh("o2b-vbind-io-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    // A folder at the file's name: every read is an I/O error, not a parse error.
    rmSync(vaultBindingPath());
    mkdirSync(vaultBindingPath());
    expect(() => bindVaultToStore(e.vault, { configPath: e.configPath })).toThrow(
      VaultBindingsUnreadableError,
    );
    expect(statSync(vaultBindingPath()).isDirectory()).toBe(true);
    const kept = readdirSync(dirname(vaultBindingPath())).filter((n) =>
      n.startsWith(`${VAULT_BINDING_FILE}.unreadable-`),
    );
    expect(kept).toHaveLength(0);
  });

  test("a store root spelled another way finds the binding", () => {
    const e = fresh("o2b-vbind-spelling-");
    // The migration binds with its store handle's root as given: here with
    // a trailing separator, which the configured root never carries.
    const store = openStore({ root: `${e.storeRoot}${sep}`, device: "dev-a" });
    bindVaultToStore(e.vault, { store });
    const other = join(e.parent, "other-vault");
    mkdirSync(other);
    expect(vaultBindingStatus(other, { configPath: e.configPath }).state).toBe("mismatch");
    unbindVaultFromStore(e.storeRoot);
    expect(vaultBindingStatus(other, { configPath: e.configPath }).state).toBe("unbound");
  });

  test("binding again accepts the swapped vault", () => {
    const e = fresh("o2b-vbind-rebind-");
    bindVaultToStore(e.vault, { configPath: e.configPath });
    const other = join(e.parent, "other-vault");
    mkdirSync(other);
    bindVaultToStore(other, { configPath: e.configPath });
    expect(vaultBindingStatus(other, { configPath: e.configPath }).state).toBe("match");
    expect(assertNoteVaultForWrite(other, "create note")).toBe(other);
  });

  test("a legacy vault with its own marker keeps its marker guard and ignores the binding", () => {
    env = makeStoreEnv("o2b-vbind-legacy-");
    const e = env;
    const other = join(e.parent, "other-vault");
    mkdirSync(join(other, "Brain"), { recursive: true });
    writeFileSync(join(other, "Brain", "_brain.yaml"), "schema_version: 1\n");
    writeVaultIdentity(other);
    bindVaultToStore(e.vault, { configPath: e.configPath });
    expect(assertNoteVaultForWrite(other, "create note")).toBe(other);
  });

  test("the refusal names no other vault's path", () => {
    const e = fresh("o2b-vbind-nopath-");
    const other = join(e.parent, "bound-elsewhere");
    mkdirSync(other, { recursive: true });
    bindVaultToStore(other, { configPath: e.configPath });
    let message = "";
    try {
      assertNoteVaultForWrite(e.vault, "create note");
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain("not the vault bound to the brain store");
    expect(message).not.toContain(other);
  });

  test("a stray Brain/ folder with no marker does not bypass the binding", () => {
    env = makeStoreEnv("o2b-vbind-stray-");
    const e = env;
    const other = join(e.parent, "other-vault");
    mkdirSync(join(other, "Brain"), { recursive: true });
    bindVaultToStore(e.vault, { configPath: e.configPath });
    expect(() => assertNoteVaultForWrite(other, "create note")).toThrow(VaultBindingMismatchError);
  });

  test("an unswitched legacy vault with no marker is not refused for a damaged binding file", () => {
    env = makeStoreEnv("o2b-vbind-unswitched-corrupt-");
    const e = env;
    bindVaultToStore(e.vault, { configPath: e.configPath });
    writeFileSync(vaultBindingPath(), "{ not json");
    const legacy = join(e.parent, "legacy-vault");
    mkdirSync(join(legacy, "Brain"), { recursive: true });
    expect(assertNoteVaultForWrite(legacy, "create note")).toBe(legacy);
  });

  test("a switched machine whose legacy tree is kept checks the binding", () => {
    env = makeStoreEnv("o2b-vbind-switched-");
    const e = env;
    appendRecord(openStore({ root: e.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: DEVICE_SWITCHED_KIND,
      agent: "o2b",
      body: { authority: "human", vault_id: null, device: "dev-a" },
    });
    const other = join(e.parent, "other-vault");
    mkdirSync(join(other, "Brain"), { recursive: true });
    writeVaultIdentity(other);
    bindVaultToStore(e.vault, { configPath: e.configPath });
    expect(assertNoteVaultForWrite(e.vault, "create note")).toBe(e.vault);
    expect(() => assertNoteVaultForWrite(other, "create note")).toThrow(VaultBindingMismatchError);
  });
});
