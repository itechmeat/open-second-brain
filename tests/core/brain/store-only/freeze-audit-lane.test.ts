/**
 * The freeze on a switched (store-only) machine, at the store door
 * (review B2, M1): the audit lane keeps writing because the freeze must
 * not silence its own record, content writes through the door refuse,
 * and the migration `settings` stream stays exempt at the door as the
 * legacy appender never froze it (its content writers keep their vault
 * freeze check above the door). The admission lookup itself moves no
 * file: a freeze marker still only in the migration backup is not
 * restored from inside an append.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { collectAttestationManifest } from "../../../../src/core/brain/attestation/digest.ts";
import {
  ATTESTATION_KIND,
  buildAttestationRecord,
  writeAttestationRecord,
} from "../../../../src/core/brain/attestation/record.ts";
import {
  generateAttestationKeypair,
  signAttestationRecord,
} from "../../../../src/core/brain/attestation/signing.ts";
import { freezeVault, unfreezeVault } from "../../../../src/core/brain/freeze.ts";
import {
  AUDIT_LANE_STORE_WRITES,
  resetFreezeMarkerCache,
  VaultFrozenError,
} from "../../../../src/core/brain/freeze-marker.ts";
import { appendLogEvent } from "../../../../src/core/brain/log.ts";
import { resetVaultIdentityPins } from "../../../../src/core/brain/vault-identity.ts";
import { forgetMachineStateCache } from "../../../../src/core/state/machine-state.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import { LOG_EVENT_KIND } from "../../../../src/core/store/constants.ts";
import { migrationDir } from "../../../../src/core/store-migration/journal.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { partitionRecords, switchDevice } from "./fixtures.ts";

let env: StoreEnv | undefined;

afterEach(() => {
  env?.cleanup();
  env = undefined;
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
});

const T1 = new Date("2026-11-06T10:00:00.100Z");

function switchedFrozen(): StoreEnv {
  env = makeStoreEnv("o2b-freeze-audit-door-", { dualWrite: false });
  switchDevice(env.storeRoot);
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  freezeVault(env.vault, { agent: "@operator", deviceId: "dev-a", reason: "hold the fleet" });
  return env;
}

function descriptor(e: StoreEnv) {
  return openStore({ root: e.storeRoot, device: "dev-a" });
}

describe("the audit lane on a frozen switched machine", () => {
  test("the shared audit list names exactly the log and attestation store writes", () => {
    expect(AUDIT_LANE_STORE_WRITES).toEqual([
      { stream: "log", kind: LOG_EVENT_KIND },
      { stream: "events", kind: ATTESTATION_KIND },
    ]);
  });

  test("an attestation is still written while frozen", () => {
    const e = switchedFrozen();
    generateAttestationKeypair(e.vault);
    const record = signAttestationRecord(
      buildAttestationRecord(e.vault, collectAttestationManifest(e.vault), {
        now: T1,
        deviceId: "dev-a",
      }),
      e.vault,
    );
    const { path } = writeAttestationRecord(e.vault, record);
    expect(path).not.toBe("");
    const stored = partitionRecords(e.storeRoot, "shared").filter(
      (r) => r.kind === ATTESTATION_KIND,
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]?.body["record"]).toEqual(JSON.parse(JSON.stringify(record)));
  });

  test("a log event is still written while frozen, and unfreeze lands its event", () => {
    const e = switchedFrozen();
    const refused = appendLogEvent(
      e.vault,
      {
        timestamp: "2026-11-06T10:05:00Z",
        eventType: "write-refused",
        body: { tool: "brain_create_note", agent: "@agent" },
      },
      { deviceId: "dev-a" },
    );
    expect(refused.recordId).not.toBeNull();
    // freezeVault already landed its freeze event at the door (the
    // marker is written before the event, on the audit lane).
    expect(
      partitionRecords(e.storeRoot, "shared").filter((r) => r.kind === LOG_EVENT_KIND),
    ).toHaveLength(2);
    const lifted = unfreezeVault(e.vault, { agent: "@operator" });
    expect(lifted.changed).toBe(true);
    expect(
      partitionRecords(e.storeRoot, "shared").filter((r) => r.kind === LOG_EVENT_KIND),
    ).toHaveLength(3);
  });

  test("a content write through the door refuses while frozen; settings stays exempt", () => {
    const e = switchedFrozen();
    const store = descriptor(e);
    expect(() =>
      appendRecord(store, {
        partition: "shared",
        stream: "events",
        kind: "note-set",
        agent: "tester",
        body: { text: "held" },
      }),
    ).toThrow(VaultFrozenError);
    expect(
      partitionRecords(e.storeRoot, "shared").filter((r) => r.kind === "note-set"),
    ).toHaveLength(0);
    // The migration settings stream is exempt at the door (legacy
    // semantics, recorded as a deviation in the change review): its
    // content writers keep their own vault freeze check above the door.
    const settings = appendRecord(store, {
      partition: "shared",
      stream: "settings",
      kind: "test-setting",
      agent: "tester",
      body: { text: "still lands" },
    });
    expect(settings.record.body).toEqual({ text: "still lands" });
  });

  test("the admission lookup moves no file: a backup-only marker is not restored by an append", () => {
    env = makeStoreEnv("o2b-freeze-peek-", { dualWrite: false });
    switchDevice(env.storeRoot);
    forgetMachineStateCache();
    resetFreezeMarkerCache();
    const store = descriptor(env);
    const local = join(migrationDir(store), "local");
    const backupMarker = join(
      migrationDir(store),
      "backup",
      "files",
      "Brain",
      ".state",
      "frozen.json",
    );
    mkdirSync(dirname(backupMarker), { recursive: true });
    writeFileSync(
      backupMarker,
      `${JSON.stringify({
        schema: 1,
        frozen_at: "2026-11-06T10:00:00Z",
        by: "@backup",
        device_id: "dev-a",
        reason: "only in the backup",
      })}\n`,
    );
    forgetMachineStateCache();
    resetFreezeMarkerCache();
    const written = appendRecord(store, {
      partition: "shared",
      stream: "events",
      kind: "note-set",
      agent: "tester",
      body: { text: "no settling happened" },
    });
    expect(written.record.body).toEqual({ text: "no settling happened" });
    expect(existsSync(join(local, "Brain", ".state", "frozen.json"))).toBe(false);
  });
});
