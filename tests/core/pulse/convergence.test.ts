import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Two machines that raised offline in one project (design D1, D2 steps 1
 * and 2, D4; spec `pulse-board` "Items raised at the same time in one
 * project converge by record order", "A project is an association or a
 * repository", "Only a board write appends records"): two stores, one
 * device each, exchange their shard folders as sync would. Whatever
 * arrives first, both fold the same board: one project, the earlier claim
 * of each number holds it, the later one is displaced and shown with the
 * token it claimed, and no token names a machine. The renumber that ends
 * a displacement is a step of its own.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { PULSE_STREAM } from "../../../src/core/pulse/constants.ts";
import { foldPulse, readPulseRecords, type PulseFold } from "../../../src/core/pulse/fold.ts";
import { pulseRead, pulseWrite } from "../../../src/core/pulse/handler.ts";
import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { repoProject } from "./fixtures/project.ts";
import { on, streamDir } from "./fixtures/store-on.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const stores: TestStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const caller = { project: repoProject("alpha"), session: null, authority: "agent" } as const;

function raise(root: string, device: string, summary: string): string {
  const answer = on(root, device, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary }] }),
    ),
  );
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}

/** Copy `device`'s shard folder of the board from one store into another, as sync would. */
function deliver(from: string, to: string, device: string): void {
  cpSync(join(streamDir(from), device), join(streamDir(to), device), { recursive: true });
}

function foldOf(root: string, device: string): PulseFold {
  const read = readPulseRecords(openStore({ root, device }));
  expect(read.unreadable).toEqual([]);
  return foldPulse(read.records, { now: Date.now() });
}

/** What two machines must agree on. */
const view = (f: PulseFold) =>
  [...f.items.values()]
    .map((i) => [
      i.id,
      i.number,
      i.formerNumbers,
      i.displaced,
      i.state,
      i.project,
      i.projectId,
      i.fields.summary,
    ])
    .toSorted((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));

const shardBytes = (root: string, device: string): string[] =>
  listShards(partitionDir(root, "shared"), { stream: PULSE_STREAM })
    .filter((s) => s.device === device)
    .map((s) => readFileSync(s.path, "latin1"));

describe("two machines that raised offline in one project", () => {
  test.each(["a first", "b first"])("fold the same board whatever arrives first (%s)", (order) => {
    const a = makeTestStore("o2b-pulse-conv-a-");
    stores.push(a);
    const b = makeTestStore("o2b-pulse-conv-b-");
    stores.push(b);
    const fromA = [raise(a.root, "dev-a", "a one"), raise(a.root, "dev-a", "a two")];
    const fromB = [raise(b.root, "dev-b", "b one"), raise(b.root, "dev-b", "b two")];
    expect(fromA).toEqual(["al1", "al2"]);
    expect(fromB).toEqual(["al1", "al2"]);

    if (order === "a first") {
      deliver(a.root, b.root, "dev-a");
      deliver(b.root, a.root, "dev-b");
    } else {
      deliver(b.root, a.root, "dev-b");
      deliver(a.root, b.root, "dev-a");
    }
    const foldA = foldOf(a.root, "dev-a");
    const foldB = foldOf(b.root, "dev-b");
    expect(view(foldB)).toEqual(view(foldA));
    // Each machine minted the project before it saw the other: one project, the earlier id.
    expect(new Set([...foldA.items.values()].map((i) => i.projectId)).size).toBe(1);
    expect(foldA.projects.size).toBe(1);
    // dev-a raised first: its claims hold; dev-b's are displaced, shown by the token claimed.
    const shown = [...foldA.items.values()]
      .map((i) => [i.device, i.number, i.displaced])
      .toSorted((x, y) => String(x).localeCompare(String(y)));
    expect(shown).toEqual([
      ["dev-a", "al1", false],
      ["dev-a", "al2", false],
      ["dev-b", "al1", true],
      ["dev-b", "al2", true],
    ]);
    expect([...foldA.items.values()].every((i) => /^al[1-9][0-9]*$/.test(i.number))).toBe(true);
    for (const root of [a.root, b.root]) {
      expect(readdirSync(streamDir(root)).toSorted()).toEqual(["dev-a", "dev-b"]);
      expect(existsSync(join(partitionDir(root, "private"), PULSE_STREAM))).toBe(false);
    }

    // A read and a refresh on dev-b append nothing.
    const before = shardBytes(b.root, "dev-b");
    on(b.root, "dev-b", () => {
      expect(
        pulseRead(
          { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
          { scope: "all" },
        ).status,
      ).toBe("ok");
      refreshPulse(openStore({ root: b.root, device: "dev-b" }), {
        view: PULSE_VIEW_OPERATIONS,
        now: Date.now,
      });
    });
    expect(shardBytes(b.root, "dev-b")).toEqual(before);
  });
});
