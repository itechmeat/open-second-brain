/**
 * A store whose identity file names a format this release does not know is
 * not opened: an old machine would append records of its own format to it
 * and fold it without the records it cannot read. A store with the present
 * format, or an older identity file without the field, opens as before.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readFreezeMarker, resetFreezeMarkerCache } from "../../../src/core/store/freeze-gate.ts";
import { openPolicy } from "../../../src/core/brain/policy/index.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { initPreflight } from "../../../src/core/store-engine/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { inspectStore, readStoreId } from "../../../src/core/store/store-inspect.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { StoreFormatError, StoreIdentityError } from "../../../src/core/store-engine/index.ts";
import { recordSwitchMarker } from "../../../src/core/store/store-only.ts";
import { configuredStoreLocationFacts } from "../../../src/core/store/store-location.ts";
import { runAutoTransition } from "../../../src/core/store-migration/auto-transition.ts";
import { runMigration } from "../store-migration/fixtures/migrate.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { waitForSelfHealChildren } from "../../helpers/self-heal-children.ts";
import { makeFleet, type Fleet, type Machine } from "../store-migration/fixtures/fleet.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

// Tests here spawn a hook; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let fleet: Fleet;
let a: Machine;
beforeEach(() => {
  fleet = makeFleet(["dev-a"]);
  a = fleet.machine("dev-a");
  a.use();
});
afterEach(() => fleet.cleanup());

const NOTE = {
  partition: "shared",
  stream: "log",
  kind: "log-event",
  agent: "t",
  body: { timestamp: "2026-12-01T00:00:00Z", event_type: "note", body: { text: "x" } },
} as const;

/** Name `format` in every identity file of the store; `undefined` leaves the field out. */
function setFormat(format: unknown): void {
  for (const partition of ["shared", "private"]) {
    const path = join(a.storeRoot, partition, "store.json");
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), format }));
  }
}

/** Every entry of the store with its bytes, so a line added to a shard shows too. */
const tree = (): string[] =>
  (readdirSync(a.storeRoot, { recursive: true }) as string[]).toSorted().map((rel) => {
    const path = join(a.storeRoot, rel);
    return statSync(path).isFile() ? `${rel}\u0000${readFileSync(path, "utf8")}` : rel;
  });

/** Every reader of an identity file names the file and the store id in its refusal. */
function expectRefusedFormat(storeId: string | null): void {
  for (const read of [
    () => openStore({ root: a.storeRoot, device: "dev-a" }),
    () => readStoreId(join(a.storeRoot, "shared")),
    () => inspectStore(a.storeRoot),
  ]) {
    let refused: unknown;
    try {
      read();
    } catch (err) {
      refused = err;
    }
    expect(refused).toBeInstanceOf(StoreFormatError);
    const path = join(a.storeRoot, "shared", "store.json");
    expect(refused).toMatchObject({ path, storeId });
  }
}

for (const format of [2, 99, "next", null, -1, 0, 0.5]) {
  test(`format ${JSON.stringify(format)}: refused before any write, with what to do`, () => {
    const handle = a.store();
    // The automatic import runs on a switched machine only.
    recordSwitchMarker(handle.root, handle.device);
    writeFileSync(join(a.vault, "Brain", "inbox", "late.md"), "---\nid: late\n---\nA late page.\n");
    setFormat(format);
    const before = tree();
    const shared = join(a.storeRoot, "shared");
    for (const read of [
      () => openStore({ root: a.storeRoot, device: "dev-a" }),
      () => inspectStore(a.storeRoot),
      () => readStoreId(shared),
      () => runMigration(a.vault, { settleMs: 0 }),
      // A handle opened before the store was upgraded by another machine.
      () => appendRecord(handle, NOTE),
    ]) {
      expect(read).toThrow(/format .*update Open Second Brain/);
    }
    expectRefusedFormat(handle.storeId);
    expect(() => initPreflight(a.storeRoot, ["shared"])).toThrow(/update Open Second Brain/);
    // Status and the automatic import report it; neither throws.
    expect(configuredStoreLocationFacts().error).toContain("update Open Second Brain");
    expect(
      runAutoTransition({
        at: migrationSite(),
        preferenceText: MIGRATION_HOST.preferenceText,
        store: handle,
        vault: a.vault,
        agent: "t",
        vaultId: null,
        trigger: "session-start",
      }),
    ).toEqual({ status: "error", error: expect.stringContaining("update Open Second Brain") });
    expect(tree()).toEqual(before);
  });
}

test("a newer format whose store id is missing or invalid names no store", () => {
  const path = join(a.storeRoot, "shared", "store.json");
  for (const store_id of [undefined, 7, "not-an-id"]) {
    writeFileSync(path, JSON.stringify({ store_id, format: 2 }));
    expectRefusedFormat(null);
  }
});

test("an identity file that holds no object is named as one with no store id", () => {
  const path = join(a.storeRoot, "shared", "store.json");
  for (const text of ["null", "7", "[]"]) {
    writeFileSync(path, text);
    expect(() => readStoreId(join(a.storeRoot, "shared"))).toThrow(StoreIdentityError);
    expect(() => readStoreId(join(a.storeRoot, "shared"))).toThrow(path);
  }
});

for (const [hook, ...args] of [["active-inject"], ["view-render"], ["view-render", "--pass"]]) {
  test(`the ${[hook, ...args].join(" ")} hook of a switched machine survives a newer store and writes nothing`, async () => {
    expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
    a.use();
    setFormat(2);
    const before = tree();
    const legacy = (readdirSync(join(a.vault, "Brain"), { recursive: true }) as string[]).length;
    const run = Bun.spawnSync(
      [process.execPath, join(import.meta.dir, "../../../hooks", `${hook}.ts`), ...args],
      {
        stdin: Buffer.from(
          JSON.stringify({ session_id: "s-1", hook_event_name: "SessionStart", cwd: a.vault }),
        ),
        env: { ...process.env, VAULT_DIR: a.vault, OPEN_SECOND_BRAIN_VIEW_WORKER: "on" },
      },
    );
    await waitForSelfHealChildren(a.vault);
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    expect(tree()).toEqual(before);
    expect(readdirSync(join(a.vault, "Brain"), { recursive: true })).toHaveLength(legacy);
  });
}

test("a frozen switched machine stays frozen once another machine raised the store's format", async () => {
  expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
  a.use();
  const { freezeVault } = await openPolicy({
    vault: a.vault,
    configPath: defaultConfigPath(),
    deviceProvider: () => "dev-a",
  }).freeze();
  freezeVault({ agent: "@operator", reason: "maintenance" });
  setFormat(2);
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  expect(readFreezeMarker(a.vault)?.reason).toBe("maintenance");
});

for (const format of [1, undefined]) {
  test(`format ${String(format)}: opens and takes records`, () => {
    setFormat(format);
    const store = openStore({ root: a.storeRoot, device: "dev-a" });
    expect(appendRecord(store, NOTE).record.id).toBeString();
    expect(readStoreId(join(a.storeRoot, "shared"))).toBe(store.storeId);
  });
}
