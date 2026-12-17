import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Every record of a board write goes to the store the board was read from
 * and checked against (review of change pulse-project-names, finding 2):
 * the adoption a first write owes, the work lines and changes (with the
 * language tag the write stated), and the end record of a session. A switch of the
 * configuration to another writable store while the write runs is made
 * here through the one module the handler calls between its check and its
 * append: its first answer is the real one, and the configuration names
 * the other store from then on.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { foldPulse } from "../../../src/core/pulse/fold.ts";
import { pulseSessionEnd, pulseWrite, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { putRecords } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { claimAndItem, closeRec, ref } from "./fixtures/records.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const OUTCOMES = "../../../src/core/pulse/outcomes.ts";
const SNAPSHOT = "../../../src/core/pulse/snapshot.ts";
const DEVICE = "dev-a";

let a: TestStore;
let b: TestStore;
const restore: Array<() => void> = [];

beforeEach(() => {
  b = makeTestStore("o2b-pulse-write-store-b-");
  a = makeTestStore("o2b-pulse-write-store-a-");
});
afterEach(() => {
  // The runner keeps a module mock past the file: the real modules go back in their place.
  for (const undo of restore.splice(0).toReversed()) undo();
  mock.restore();
  a.cleanup();
  b.cleanup();
});

/** The configuration names store `b` from the first return of `name` of `path` on. */
async function switchAfter(path: string, name: string): Promise<void> {
  const module: Record<string, unknown> = { ...(await import(path)) };
  restore.push(() => mock.module(path, () => module));
  const real = module[name] as (...args: unknown[]) => unknown;
  mock.module(path, () => ({
    ...module,
    [name]: (...args: unknown[]) => {
      const answer = real(...args);
      process.env[STORE_ROOT_ENV] = b.root;
      return answer;
    },
  }));
}

const records = (root: string, stream: "pulse" | "settings") =>
  readStreamRecords(root, "shared", { stream }).records;
const ofKind = (root: string, kind: string) =>
  records(root, "pulse").filter((r) => r.kind === kind);

/** A caller in a plain folder whose 2.2.0 key was `zz`: "Outside projects" now. */
const fromZz: PulseCaller = {
  project: "outside",
  folderKey: "zz",
  agent: "agent-1",
  session: null,
  authority: "agent",
};

describe("a switch of the configuration while a board write runs", () => {
  test("the adoption checked against a store whose zz items are closed goes to it, and the other store's live zz items stay", async () => {
    const at = Date.now() - 60 * 60 * 1000;
    // Store a: the 2.2.0 group zz holds one item, closed. Store b: one open item of zz.
    const closed = claimAndItem({ at, device: "dev-b", project: "zz", summary: "closed in a" });
    putRecords({ root: a.root, device: DEVICE }, [
      ...closed.records,
      closeRec({ item: closed.item, ref: ref(at + 60_000), at: at + 60_000, device: "dev-b" }),
    ]);
    const live = claimAndItem({ at, device: "dev-b", project: "zz", summary: "open in b" });
    putRecords({ root: b.root, device: DEVICE }, live.records);
    const before = records(b.root, "pulse").length;
    await switchAfter(OUTCOMES, "planChange");
    const answer = withDeviceId(DEVICE, () =>
      pulseWrite(
        { view: PULSE_VIEW_OPERATIONS, caller: fromZz, configPath: defaultConfigPath() },
        withChangeText({
          changes: [{ action: "raise", kind: "notice", summary: "from the folder" }],
          owner_language: "en",
        }),
      ),
    );
    expect(answer.status).toBe("ok");
    expect(ofKind(a.root, "pulse-adopt").map((r) => r.body)).toEqual([
      expect.objectContaining({ old_key: "zz", outside: true }),
    ]);
    expect(ofKind(a.root, "pulse-raise")).toHaveLength(1);
    // The tag the write stated rides on its raise, in the store the write
    // checked; no setting is written (change pulse-writing-language).
    expect(ofKind(a.root, "pulse-raise")[0]!.body["owner_language"]).toBe("en");
    expect(records(a.root, "settings")).toEqual([]);
    // The other store: not one record, its live item still in the old group.
    expect(records(b.root, "pulse")).toHaveLength(before);
    expect(records(b.root, "settings")).toEqual([]);
    const shown = foldPulse(records(b.root, "pulse"), { now: Date.now() });
    expect(shown.adoptions.has("zz")).toBe(false);
    expect(shown.groups.get("zz")?.items.map((i) => i.state)).toEqual(["open"]);
  });

  test("the end of a session goes to the store its block was read from", async () => {
    const inMyApp: PulseCaller = {
      project: repoProject("my-app"),
      agent: "agent-1",
      session: "session-1",
      authority: "agent",
    };
    const lines = withDeviceId(DEVICE, () =>
      pulseWrite(
        { view: PULSE_VIEW_OPERATIONS, caller: inMyApp, configPath: defaultConfigPath() },
        withChangeText({ lines: { now: "working on the host" } }),
      ),
    );
    expect(lines.status).toBe("ok");
    await switchAfter(SNAPSHOT, "refreshPulse");
    expect(
      withDeviceId(DEVICE, () =>
        pulseSessionEnd({
          view: PULSE_VIEW_OPERATIONS,
          caller: inMyApp,
          configPath: defaultConfigPath(),
        }),
      ),
    ).toBe("recorded");
    expect(ofKind(a.root, "pulse-session-end")).toHaveLength(1);
    expect(records(b.root, "pulse")).toEqual([]);
  });
});
