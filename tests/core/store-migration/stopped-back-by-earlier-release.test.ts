/**
 * A rollback or a removal of the legacy tree release 2.6.4 began and did
 * not finish is finished by this one, on the bytes it left
 * (`fixtures/stopped-release.ts`): the restored tree holds every file and
 * every event once, the removed tree lies whole in the archive, and the
 * gate is open. Run once more, neither does anything a second time.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resetFreezeMarkerCache } from "../../../src/core/brain/freeze-marker.ts";
import { resetVaultIdentityPins } from "../../../src/core/brain/vault-identity.ts";
import { readMigrationGate } from "../../../src/core/migration-gate.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { readRemovalMarker } from "../../../src/core/store/removal-marker.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { deviceSwitchedHere } from "../../../src/core/store/store-only.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { migrationDir, readRollbackRecord } from "../../../src/core/store-migration/journal.ts";
import { migratedMark } from "../../../src/core/store-migration/migration-records.ts";
import { readVaultBindings } from "../../../src/core/vault-adapter/vault-binding.ts";
import { removeLegacy, rollback } from "./fixtures/outcome.ts";
import { runStateOf } from "./fixtures/run-state.ts";
import {
  AFTER_THE_SWITCH_EVENTS,
  STOPPED_DEVICE,
  STOPPED_VAULT_FILES,
  STOPPED_VAULT_ITEMS,
  STOPS_BACK,
  stoppedEnvironment,
  stopsOf,
  unpackStop,
} from "./fixtures/stopped-release.ts";

setDefaultTimeout(60_000);

const FIXTURE = "2.6.4-back";
const [WRITING_BACK, SWITCH_CLEARED, ARCHIVED] = STOPS_BACK;

let root: string;
let saved: Map<string, string | undefined>;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "o2b-stopped-back-")));
  const env = stoppedEnvironment(root);
  saved = new Map(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  forget();
});

afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  forget();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function forget(): void {
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
  forgetMachineStateCache();
}

const store = () => openStore({ root: join(root, "store"), device: STOPPED_DEVICE });

/** Every file of the vault the release migrated, as `base` holds it now. */
function expectLegacyFiles(base: string): void {
  for (const [rel, text] of Object.entries(STOPPED_VAULT_FILES)) {
    expect([rel, readFileSync(join(base, ...rel.split("/")), "utf8")]).toEqual([rel, text]);
  }
}

/** How often each event written after the switch is in the logs below `vault`. */
function eventCounts(vault: string): number[] {
  const log = join(vault, "Brain", "log");
  const text = readdirSync(log)
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => readFileSync(join(log, name), "utf8"))
    .join("\n");
  return AFTER_THE_SWITCH_EVENTS.map(
    (event) => text.split(JSON.stringify(event.body.text)).length - 1,
  );
}

test("the fixture holds each stop", () => {
  expect(stopsOf(FIXTURE).toSorted()).toEqual([...STOPS_BACK].toSorted());
});

describe("a rollback release 2.6.4 was stopped in", () => {
  test.each([WRITING_BACK, SWITCH_CLEARED])("at %s is finished", (stop) => {
    const vault = unpackStop(FIXTURE, stop, root);
    const dir = migrationDir(store());
    const run = runStateOf(dir)!;
    expect(run.phase).toBe("done");
    expect(readRollbackRecord(dir)).toBe("there");
    expect(readMigrationGate()?.run_id).toBe(`rollback-${run.run_id}`);

    rollback(vault);

    expectLegacyFiles(vault);
    expect(eventCounts(vault)).toEqual([1, 1]);
    expect(runStateOf(dir)).toMatchObject({ run_id: run.run_id, phase: "rolled-back" });
    expect(readRollbackRecord(dir)).toBe("absent");
    expect(deviceSwitchedHere(store(), STOPPED_DEVICE)).toBe(false);
    expect(readVaultBindings()).toEqual([]);
    expect(readMigrationGate()).toBeNull();

    expect(() => rollback(vault)).toThrow();
    expect(eventCounts(vault)).toEqual([1, 1]);
  });
});

describe("a removal release 2.6.4 was stopped in", () => {
  test(`at ${ARCHIVED} is finished`, () => {
    const vault = unpackStop(FIXTURE, ARCHIVED, root);
    const handle = store();
    expect(existsSync(join(vault, "Brain"))).toBe(false);
    expect(readRemovalMarker(handle, vault)).toBeNull();
    expect(readMigrationGate()?.run_id).toMatch(/^remov/);

    expect(removeLegacy(vault)).toMatchObject({ removed: true });

    const marker = readRemovalMarker(handle, vault);
    expect(marker?.vault).toBe(vault);
    expectLegacyFiles(marker!.archive);
    expect(existsSync(join(vault, "Brain", "preferences"))).toBe(false);
    expect(existsSync(join(migrationDir(handle), "removal.json"))).toBe(false);
    expect(readMigrationGate()).toBeNull();
    const counts: Record<string, number> = {};
    for (const partition of ["shared", "private"]) {
      for (const record of readPartition(join(root, "store", partition)).flatMap((s) => s.all)) {
        const key = migratedMark(record)?.key;
        if (key !== undefined && STOPPED_VAULT_ITEMS.includes(key)) {
          counts[key] = (counts[key] ?? 0) + 1;
        }
      }
    }
    expect(counts).toEqual(Object.fromEntries(STOPPED_VAULT_ITEMS.map((key) => [key, 1])));
  });
});
