/**
 * The freeze on a switched (store-only) machine, at the store door: the
 * audit lane keeps writing because the freeze must
 * not silence its own record, content writes through the door refuse,
 * and the migration `settings` stream stays exempt at the door as the
 * legacy appender never froze it (its content writers keep their vault
 * freeze check above the door), and so do the view records of the `log`
 * stream, which the view writer appended while frozen before the door
 * existed. A replaced version that carries human edits is one batch with
 * them, so the freeze refuses it whole and nothing of it is lost: a view
 * pass that meets a page with a human edit is refused and leaves the page
 * as edited, and the first pass after the freeze lifts reads it. The
 * admission lookup itself moves no file: a freeze marker still only in the
 * migration backup refuses an append and is not restored from inside it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { collectAttestationManifest } from "../../../../src/core/audit/attestation/digest.ts";
import {
  ATTESTATION_KIND,
  buildAttestationRecord,
  writeAttestationRecord,
} from "../../../../src/core/audit/attestation/record.ts";
import {
  generateAttestationKeypair,
  signAttestationRecord,
} from "../../../../src/core/audit/attestation/signing.ts";
import { freezeVault, unfreezeVault } from "../../../../src/core/brain/policy/freeze.ts";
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
import { VIEW_LOG_STORE_WRITES } from "../../../../src/core/store/freeze-gate.ts";
import {
  VIEW_CORRECTION_KIND,
  VIEW_PASS_KIND,
  VIEW_RENDER_KIND,
  VIEW_REPLACED_KIND,
} from "../../../../src/core/view/constants.ts";
import type { EditRecord } from "../../../../src/core/view/edit-record.ts";
import { runViewPass, type ViewPassReport } from "../../../../src/core/view/render.ts";
import { ingestVersion } from "../../../../src/core/view/view-records.ts";
import { claimViewWriter } from "../../../helpers/view-writer.ts";
import { migrationDir } from "../../../../src/core/store-migration/journal.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { attestationIndexStamp } from "../../../helpers/host-inputs.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { seedPreference } from "../../view/fixtures/seed.ts";
import { partitionRecords, switchDevice } from "./fixtures.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../../helpers/pulse-operations.ts";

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
  freezeVault(env.vault, {
    agent: "@operator",
    deviceProvider: () => "dev-a",
    reason: "hold the fleet",
  });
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
    generateAttestationKeypair(e.vault, { protectToOwner: restrictToOwner });
    const record = signAttestationRecord(
      buildAttestationRecord(
        e.vault,
        collectAttestationManifest(e.vault, { readIndexStamp: attestationIndexStamp }),
        {
          now: T1,
          deviceId: "dev-a",
        },
      ),
      e.vault,
      { protectToOwner: restrictToOwner },
    );
    const { path } = writeAttestationRecord(e.vault, record, { platformDirsEnv: processDirsEnv() });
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
    // semantics, recorded as a deviation of the store-door change): its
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

  test("the admission lookup moves no file: a backup-only marker refuses an append and stays in the backup", () => {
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
    expect(() =>
      appendRecord(store, {
        partition: "shared",
        stream: "events",
        kind: "note-set",
        agent: "tester",
        body: { text: "held by the pending marker" },
      }),
    ).toThrow(VaultFrozenError);
    expect(
      partitionRecords(env.storeRoot, "shared").filter((r) => r.kind === "note-set"),
    ).toHaveLength(0);
    expect(existsSync(backupMarker)).toBe(true);
    expect(existsSync(join(local, "Brain", ".state", "frozen.json"))).toBe(false);
  });
});

describe("the view records of the log stream on a frozen switched machine", () => {
  test("the exempt view kinds are the view's own constants", () => {
    expect(VIEW_LOG_STORE_WRITES).toEqual([
      { stream: "log", kind: VIEW_RENDER_KIND },
      { stream: "log", kind: VIEW_PASS_KIND },
      { stream: "log", kind: VIEW_REPLACED_KIND },
    ]);
  });

  for (const kind of [VIEW_RENDER_KIND, VIEW_PASS_KIND, VIEW_REPLACED_KIND]) {
    test(`a ${kind} record is still written while frozen`, () => {
      const e = switchedFrozen();
      const written = appendRecord(descriptor(e), {
        partition: "shared",
        stream: "log",
        kind,
        agent: "o2b-view",
        body: { page: "Brain/Index.md", sum: "0".repeat(64) },
      });
      expect(written.record.kind).toBe(kind);
      expect(partitionRecords(e.storeRoot, "shared").filter((r) => r.kind === kind)).toHaveLength(
        1,
      );
    });
  }

  test("another kind in the log stream is still refused while frozen", () => {
    const e = switchedFrozen();
    expect(() =>
      appendRecord(descriptor(e), {
        partition: "shared",
        stream: "log",
        kind: "note-set",
        agent: "tester",
        body: { text: "held" },
      }),
    ).toThrow(VaultFrozenError);
  });
});

function countOf(e: StoreEnv, kind: string): number {
  return partitionRecords(e.storeRoot, "shared").filter((r) => r.kind === kind).length;
}

describe("a replaced version and its human edits on a frozen switched machine", () => {
  const correction: EditRecord = {
    stream: "events",
    kind: VIEW_CORRECTION_KIND,
    body: { page: "Brain/Index.md", line: "old wording", text: "new wording" },
  };
  const options = { agent: "o2b-view", vault: null };

  test("a version with an edit is refused whole: neither its view-replaced nor its correction is written", () => {
    const e = switchedFrozen();
    expect(() =>
      ingestVersion(
        descriptor(e),
        "Brain/Index.md",
        "edited page\n",
        "edit",
        { read: [correction] },
        options,
      ),
    ).toThrow(VaultFrozenError);
    expect(countOf(e, VIEW_REPLACED_KIND)).toBe(0);
    expect(countOf(e, VIEW_CORRECTION_KIND)).toBe(0);
  });

  test("after the freeze lifts, the same version writes its view-replaced and its correction", () => {
    const e = switchedFrozen();
    const ingest = () =>
      ingestVersion(
        descriptor(e),
        "Brain/Index.md",
        "edited page\n",
        "edit",
        { read: [correction] },
        options,
      );
    expect(ingest).toThrow(VaultFrozenError);
    expect(unfreezeVault(e.vault, { agent: "@operator" }).changed).toBe(true);
    expect(ingest()).toEqual({ partition: "shared", records: 1 });
    expect(countOf(e, VIEW_REPLACED_KIND)).toBe(1);
    expect(countOf(e, VIEW_CORRECTION_KIND)).toBe(1);
  });

  test("a version without edits is still a lone view-replaced written while frozen", () => {
    const e = switchedFrozen();
    const store = descriptor(e);
    expect(
      ingestVersion(store, "board.md", "kept page\n", "edit", { kept: true }, options),
    ).toEqual({ partition: "shared", records: 0 });
    expect(
      ingestVersion(store, "Brain/Index.md", "read page\n", "edit", { read: [] }, options),
    ).toEqual({ partition: "shared", records: 0 });
    const replaced = partitionRecords(e.storeRoot, "shared").filter(
      (r) => r.kind === VIEW_REPLACED_KIND,
    );
    expect(replaced.map((r) => r.body["page"])).toEqual(["board.md", "Brain/Index.md"]);
    expect(replaced[0]?.body["recovery_only"]).toBe(true);
  });
});

describe("a view pass on a frozen switched machine", () => {
  test("a page with a human edit refuses the pass and keeps its bytes; after the freeze lifts the pass ingests it", () => {
    env = makeStoreEnv("o2b-freeze-view-pass-", { dualWrite: false });
    switchDevice(env.storeRoot);
    forgetMachineStateCache();
    resetFreezeMarkerCache();
    const store = descriptor(env);
    seedPreference(store, T1.getTime(), "pref-a", { principle: "Rule A.", status: "confirmed" });
    claimViewWriter(store, { agent: "t" });
    const view = join(env.parent, "view");
    const pass = (): ViewPassReport =>
      runViewPass(descriptor(env!), {
        pulse: VIEW_PULSE,
        board: VIEW_BOARD,
        rules: VIEW_RULES,
        topics: VIEW_TOPICS,
        target: view,
        vault: env!.vault,
        agent: "t",
      });
    pass();
    expect(pass().status).toBe("rendered");
    const page = join(view, "about-me.md");
    const edited = readFileSync(page, "utf8").replace("- Rule A.", "- Rule A, in my words.");
    expect(edited).toContain("- Rule A, in my words.");
    writeFileSync(page, edited);

    freezeVault(env.vault, {
      agent: "@operator",
      deviceProvider: () => "dev-a",
      reason: "hold the fleet",
    });
    expect(pass).toThrow(VaultFrozenError);
    expect(readFileSync(page, "utf8")).toBe(edited);
    expect(countOf(env, VIEW_REPLACED_KIND)).toBe(0);

    expect(unfreezeVault(env.vault, { agent: "@operator" }).changed).toBe(true);
    const report = pass();
    expect(
      report.status === "rendered" ? report.pages.find((p) => p.page === "about-me.md") : report,
    ).toMatchObject({ status: "written", ingested: 1 });
    expect(countOf(env, VIEW_REPLACED_KIND)).toBe(1);
    expect(readFileSync(page, "utf8")).toContain("- Rule A, in my words.");
  });
});
