/**
 * The storage stream reader reads the root it is given. A process that
 * still holds the root a store was relocated from reads what is under
 * that root, as the reader always did, and is neither redirected to the
 * new root (where the seen ledger and the listing of the old root would
 * not match the records) nor refused.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { relocateStore } from "../../../src/core/store/store-relocation.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import {
  EVENT,
  machineOnOldDefault,
  staleHandle,
  type OldDefaultMachine,
} from "./fixtures/old-default-store.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let machine: OldDefaultMachine | null = null;
afterEach(() => {
  machine?.fleet.cleanup();
  machine = null;
});

/** The ids of the `events` records physically under `root`'s shared partition. */
function eventIdsUnder(root: string): string[] {
  return readPartition(join(root, "shared"))
    .filter((shard) => shard.rel.startsWith("events/"))
    .flatMap((shard) => shard.all)
    .map((r) => r.id)
    .toSorted();
}

describe("a stream read at a relocated root", () => {
  test("reads the given root, not the store it moved to", () => {
    machine = machineOnOldDefault();
    const { a } = machine;
    staleHandle(a);
    expect(relocateStore({ place: migrationSite() }).kind).toBe("relocated");
    const after = appendRecord(openStore({ root: a.vaultStore, device: "dev-a" }), {
      ...EVENT,
      body: { event_type: "note", text: "after the move" },
    }).record.id;
    expect(eventIdsUnder(a.vaultStore)).toContain(after);

    const read = readStreamRecords(a.externalStore, "shared", { stream: "events" });
    const ids = read.records.map((r) => r.id).toSorted();
    expect(ids).not.toContain(after);
    expect(ids).toEqual(eventIdsUnder(a.externalStore));
  });
});
