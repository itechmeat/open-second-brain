/**
 * The door under the admission every production source binds
 * (`storeWriteAdmission`): test isolation, the freeze of the store being
 * written with its exempt lanes, and the recorded store requirements. The
 * other contract tests bind an admission that allows everything, so what
 * the production one refuses, and that a refused batch leaves the store
 * and the device state as they were, is held here. The last group runs
 * two vaults with stores of their own beside a third store the machine is
 * configured for.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { storeWriteAdmission } from "../../../src/core/store/appender.ts";
import { deviceStateDir } from "../../../src/core/state/layout.ts";
import { REQUIREMENTS_FILE, repairsPath } from "../../../src/core/store/device-state-files.ts";
import { resetFreezeMarkerCache, VaultFrozenError } from "../../../src/core/store/freeze-gate.ts";
import { StoreRequirementError } from "../../../src/core/store/requirement-gate.ts";
import {
  appendRecord,
  appendRecords,
  createStoreResources,
  observedClockFloor,
  openStore,
  PartitionUnavailableError,
  readStreamRecords,
  type AppendInput,
  type StoreHandle,
} from "../../../src/core/store-engine/index.ts";
import { bindVaultToStore } from "../../../src/core/vault-adapter/vault-binding.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import {
  initDoor,
  place,
  snapshot,
  STORE_A,
  STORE_B,
  writeContext,
  type Place,
} from "./fixtures.ts";

const mkTemp = tempDirs();
const JAN = Date.UTC(2026, 0, 15, 12, 0, 0);

beforeEach(resetFreezeMarkerCache);
afterEach(resetFreezeMarkerCache);

function input(over: Partial<AppendInput> = {}): AppendInput {
  return {
    partition: "shared",
    stream: "events",
    kind: "note-set",
    agent: "tester",
    body: { text: "hello" },
    ...over,
  };
}

/** Freeze the store whose device state is `stateDir`; returns the marker's path. */
function freeze(stateDir: string): string {
  const marker = join(stateDir, "migration", "local", "Brain", ".state", "frozen.json");
  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(
    marker,
    `${JSON.stringify({
      schema: 1,
      frozen_at: "2026-01-15T10:00:00Z",
      by: "@tester",
      device_id: "dev-a",
      reason: "stopped for a test",
    })}\n`,
  );
  return marker;
}

/** Record a requirement that keeps `kind` for a version far ahead. */
function requireNewer(stateDir: string, kind: string): void {
  const path = repairsPath(stateDir, REQUIREMENTS_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({
      requirements: [{ rule: "r-one", kinds: [kind], minVersion: "99.0.0", line: "update first" }],
    }),
  );
}

describe("a batch the production admission refuses", () => {
  function fixture(prefix: string) {
    const where = place(mkTemp, prefix);
    initDoor(where, { storeId: STORE_A });
    const resources = createStoreResources();
    const handle = openStore(
      writeContext(where, { resources, now: () => JAN, admission: storeWriteAdmission() }),
    );
    const everything = join(where.root, "..");
    return {
      handle,
      everything,
      close: () => {
        handle.close();
        resources.close();
      },
    };
  }

  /** `inputs` are refused with `kind`, and no file of the store or the device state changes. */
  function refused(
    f: ReturnType<typeof fixture>,
    inputs: ReadonlyArray<AppendInput>,
    kind: new (...args: never[]) => Error,
  ): void {
    const before = snapshot(f.everything);
    expect(() => appendRecords(f.handle, inputs)).toThrow(kind);
    expect(snapshot(f.everything)).toEqual(before);
  }

  const spilling = input({ body: { text: "z".repeat(20_000) } });

  test("a requirement on the last input leaves no line, blob or stamp of the inputs before it", () => {
    const f = fixture("o2b-door-prod-requirement-");
    try {
      appendRecord(f.handle, input());
      requireNewer(f.handle.deviceStateDir, "note-future");
      refused(
        f,
        [spilling, input({ partition: "private" }), input({ kind: "note-future" })],
        StoreRequirementError,
      );
      // The same inputs without the reserved one are written.
      expect(appendRecords(f.handle, [spilling, input({ partition: "private" })])).toHaveLength(2);
    } finally {
      f.close();
    }
  });

  test("a frozen store refuses a batch whose last input alone is content", () => {
    const f = fixture("o2b-door-prod-freeze-");
    try {
      appendRecord(f.handle, input());
      const marker = freeze(f.handle.deviceStateDir);
      resetFreezeMarkerCache();
      const exempt = [
        input({ stream: "settings", kind: "setting-set" }),
        input({ stream: "log", kind: "log-event" }),
        input({ stream: "log", kind: "view-pass" }),
      ];
      refused(f, [...exempt, input()], VaultFrozenError);
      refused(f, [spilling], VaultFrozenError);
      // The lanes a freeze never stopped still write, and an end of the
      // freeze lets the refused input through.
      expect(appendRecords(f.handle, exempt)).toHaveLength(3);
      rmSync(marker);
      resetFreezeMarkerCache();
      expect(appendRecords(f.handle, [spilling])).toHaveLength(1);
    } finally {
      f.close();
    }
  });
});

describe("two vaults in one process beside the configured store", () => {
  let third: TestStore;

  beforeEach(() => {
    third = makeTestStore("o2b-door-third-store-");
  });
  afterEach(() => {
    third.cleanup();
    // The state folder of the test process outlives one test.
    for (const id of [STORE_A, STORE_B])
      rmSync(deviceStateDir(id), { recursive: true, force: true });
  });

  interface Side {
    readonly where: Place;
    readonly stateDir: string;
    readonly handle: StoreHandle;
    close(): void;
  }

  /** A vault with a store of its own, bound to it, opened as production opens one. */
  function side(
    name: string,
    storeId: string,
    partitions?: ReadonlyArray<"shared">,
    given?: ReturnType<typeof createStoreResources>,
  ): Side {
    const vault = join(mkTemp(`o2b-door-vault-${name}-`), "vault");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    const where = {
      root: join(vault, ".open-second-brain-store"),
      // One folder of device state for every store of the machine.
      storesStateDir: dirname(deviceStateDir(storeId)),
    };
    initDoor(where, { storeId, ...(partitions !== undefined ? { partitions } : {}) });
    const configured = process.env[STORE_ROOT_ENV];
    process.env[STORE_ROOT_ENV] = where.root;
    try {
      expect(bindVaultToStore(vault)).not.toBeNull();
    } finally {
      process.env[STORE_ROOT_ENV] = configured;
    }
    const resources = given ?? createStoreResources();
    const handle = openStore(
      writeContext(where, { resources, now: () => JAN, admission: storeWriteAdmission() }),
    );
    return {
      where,
      stateDir: handle.deviceStateDir,
      handle,
      close: () => {
        handle.close();
        if (given === undefined) resources.close();
      },
    };
  }

  const bodies = (s: Side, partition: "shared" | "private"): unknown[] =>
    readStreamRecords(s.handle, partition, { stream: "events" }).records.map((r) => r.body);

  test("writes, refusals, freezes and closes of one leave the other and the default alone", () => {
    const a = side("a", STORE_A);
    const b = side("b", STORE_B, ["shared"]);
    try {
      expect(a.stateDir).not.toBe(b.stateDir);
      const thirdBefore = snapshot(third.root);
      const both = (s: Side) => [snapshot(s.where.root), snapshot(s.stateDir)];

      const beforeB = both(b);
      appendRecord(a.handle, input({ body: { text: "shared of a" } }));
      appendRecord(a.handle, input({ partition: "private", body: { text: "private of a" } }));
      expect(both(b)).toEqual(beforeB);

      // B holds no private partition: its refusal does not fall back to A
      // or to the configured store.
      const beforeA = both(a);
      expect(() =>
        appendRecord(b.handle, input({ partition: "private", body: { text: "private of b" } })),
      ).toThrow(PartitionUnavailableError);
      expect(both(b)).toEqual(beforeB);

      // B's clock starts by itself, not from A's, and a freeze of A stops A only.
      const first = appendRecord(b.handle, input({ body: { text: "shared of b" } }));
      expect(first.record.hlc).toBe(`${JAN}.0`);
      expect(both(a)).toEqual(beforeA);
      freeze(a.stateDir);
      resetFreezeMarkerCache();
      expect(() => appendRecord(a.handle, input())).toThrow(VaultFrozenError);
      appendRecord(b.handle, input({ body: { text: "b while a is frozen" } }));

      expect(bodies(a, "shared")).toEqual([{ text: "shared of a" }]);
      expect(bodies(a, "private")).toEqual([{ text: "private of a" }]);
      expect(bodies(b, "shared")).toEqual([
        { text: "shared of b" },
        { text: "b while a is frozen" },
      ]);

      a.close();
      appendRecord(b.handle, input({ body: { text: "b after a closed" } }));
      expect(snapshot(third.root)).toEqual(thirdBefore);
    } finally {
      a.close();
      b.close();
    }
  });

  test("what one vault read from a peer raises no clock of the other", () => {
    const resources = createStoreResources();
    const peer = createStoreResources();
    const a = side("a", STORE_A, undefined, resources);
    const b = side("b", STORE_B, undefined, resources);
    try {
      const ahead = openStore(
        writeContext(a.where, { resources: peer, now: () => JAN + 3_600_000, device: "dev-peer" }),
      );
      appendRecord(ahead, input({ body: { text: "from a peer" } }));
      ahead.close();
      bodies(a, "shared");
      const next = appendRecord(a.handle, input({ body: { text: "reply" } }));
      expect(next.record.hlc).toBe(`${JAN + 3_600_000}.1`);
      expect(appendRecord(b.handle, input()).record.hlc).toBe(`${JAN}.0`);
      const floorOf = (s: Side, storeId: string) =>
        observedClockFloor(resources, { ...s.where, storeId });
      expect(floorOf(a, STORE_A)).toEqual({ physical: JAN + 3_600_000, counter: 0 });
      expect(floorOf(b, STORE_B)).toBeNull();
    } finally {
      a.close();
      b.close();
      resources.close();
      peer.close();
    }
  });
});
