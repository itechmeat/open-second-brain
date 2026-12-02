/**
 * The reader of 2.3.0 the snapshot tests hold up against this release
 * (`fixtures/snapshot-230-reader.ts`) is frozen: it checks the snapshot
 * on disk against the constants 2.3.0 released, never against today's
 * (review of change pulse-project-names, finding 1). Today's constants are
 * changed here as a later release might change them, through the one
 * module that holds them: the frozen reader must still answer as 2.3.0
 * does, so a snapshot of another schema, or with an item kind 2.3.0 does
 * not know, is no snapshot for it.
 */
import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openStore } from "../../../src/core/store/store-open.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";

const CONSTANTS = "../../../src/core/pulse/constants.ts";
const DEVICE = "dev-a";

let real: Record<string, unknown> | null = null;
const stores: TestStore[] = [];

afterEach(() => {
  // The runner keeps a module mock past the file: the real module goes back in its place.
  if (real !== null) mock.module(CONSTANTS, () => real);
  mock.restore();
  real = null;
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

/** Today's constants as a later release might set them: schema 3, and one more item kind. */
async function laterConstants(): Promise<void> {
  const module: Record<string, unknown> = { ...(await import(CONSTANTS)) };
  real = module;
  mock.module(CONSTANTS, () => ({
    ...module,
    PULSE_SNAPSHOT_SCHEMA: 3,
    PULSE_ITEM_KINDS: Object.freeze([...(module["PULSE_ITEM_KINDS"] as string[]), "decision"]),
  }));
}

/** A snapshot file of this release's shape at the place 2.3.0 reads, with `schema` and one item of `kind`. */
function snapshotFile(schema: number, kind: string) {
  const store = makeTestStore("osb-pulse-frozen-230-");
  stores.push(store);
  const handle = withDeviceId(DEVICE, () => openStore({ root: store.root, device: DEVICE }));
  const at = "2026-11-30T10:00:00.000Z";
  const item = {
    id: "01JD0000000000000000000000",
    number: "ma1",
    former_numbers: [],
    displaced: false,
    was: null,
    was_until: null,
    kind,
    state: "open",
    round: 1,
    waiting: "blocked",
    meanwhile: null,
    deadline: null,
    summary: "Which host?",
    details: null,
    agent: "agent-1",
    device: DEVICE,
    raised_at: at,
    updated_at: at,
    updated_device: DEVICE,
    stale: false,
    answers: [],
    closed_at: null,
    keep_until: null,
    checkpoint: null,
  };
  const snapshot = {
    schema,
    store_id: handle.storeId,
    device: DEVICE,
    built_at: at,
    language: "en",
    last_change_at: at,
    next_change_at: null,
    source: {},
    counts: { groups: 1, open: 1, answered: 0, blocked: 1, stale: 0, closed: 0 },
    groups: [
      {
        project: "my-app",
        id: "01JD0000000000000000000001",
        kind: "project",
        name: "my-app",
        letters: "ma",
        sessions: [],
        more_sessions: 0,
        open_by_agent: { "agent-1": 1 },
        items: [item],
      },
    ],
    language_seeded: false,
    notice: false,
    generation: null,
  };
  const dir = join(handle.deviceStateDir, "pulse");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "board.json"), `${JSON.stringify(snapshot)}\n`);
  return handle;
}

describe("the frozen reader of 2.3.0 carries the constants 2.3.0 released", () => {
  test("a snapshot of schema 2 with the four kinds of 2.3.0 is one for it", async () => {
    const handle = snapshotFile(2, "question");
    const { readPulseSnapshot230 } = await import("./fixtures/snapshot-230-reader.ts");
    expect(readPulseSnapshot230(handle)).not.toBeNull();
  });

  test("with today's schema and kinds changed, schema 3 and an unknown kind are still none for it", async () => {
    await laterConstants();
    const { readPulseSnapshot230 } = await import("./fixtures/snapshot-230-reader.ts");
    expect(readPulseSnapshot230(snapshotFile(3, "question"))).toBeNull();
    expect(readPulseSnapshot230(snapshotFile(2, "decision"))).toBeNull();
    expect(readPulseSnapshot230(snapshotFile(2, "question"))).not.toBeNull();
  });
});
