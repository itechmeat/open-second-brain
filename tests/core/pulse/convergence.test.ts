/**
 * Devices that numbered offline converge on distinct numbers (design D3;
 * spec `pulse-board` "Devices that numbered offline converge on
 * distinct numbers", "Only a board write appends records"): two stores,
 * one device each, exchange their shard folders as sync would.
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
import { on, streamDir } from "./fixtures/store-on.ts";

const stores: TestStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const caller = { group: "alpha", session: null, authority: "agent" } as const;

function raise(root: string, device: string, summary: string): string {
  const answer = on(root, device, () =>
    pulseWrite({ caller }, { changes: [{ action: "raise", kind: "notice", summary }] }),
  );
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.number!;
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
      i.fields.summary,
    ])
    .toSorted((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));

const shardBytes = (root: string, device: string): string[] =>
  listShards(partitionDir(root, "shared"), { stream: PULSE_STREAM })
    .filter((s) => s.device === device)
    .map((s) => readFileSync(s.path, "latin1"));

describe("two devices that numbered offline", () => {
  test.each(["a first", "b first"])("converge whatever arrives first (%s)", (order) => {
    const a = makeTestStore("osb-pulse-conv-a-");
    stores.push(a);
    const b = makeTestStore("osb-pulse-conv-b-");
    stores.push(b);
    const fromA = [raise(a.root, "dev-a", "a one"), raise(a.root, "dev-a", "a two")];
    const fromB = [raise(b.root, "dev-b", "b one"), raise(b.root, "dev-b", "b two")];
    expect(fromA).toEqual(["1", "2"]);
    expect(fromB).toEqual(["1", "2"]);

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
    const shown = [...foldA.items.values()].map((i) => i.number);
    expect(new Set(shown).size).toBe(4);
    expect(shown.filter((n) => n.endsWith("@dev-b")).toSorted()).toEqual(["1@dev-b", "2@dev-b"]);
    for (const root of [a.root, b.root]) {
      expect(readdirSync(streamDir(root)).toSorted()).toEqual(["dev-a", "dev-b"]);
      expect(existsSync(join(partitionDir(root, "private"), PULSE_STREAM))).toBe(false);
    }

    // A read and a refresh on dev-b append nothing.
    const before = shardBytes(b.root, "dev-b");
    on(b.root, "dev-b", () => {
      expect(pulseRead({ caller }, { scope: "all" }).status).toBe("ok");
      refreshPulse(openStore({ root: b.root, device: "dev-b" }), { now: Date.now });
    });
    expect(shardBytes(b.root, "dev-b")).toEqual(before);

    // dev-b's next write renumbers its displaced items.
    const answer = on(b.root, "dev-b", () =>
      pulseWrite({ caller }, { lines: { now: "renumbering", recent: [], next: [] } }),
    );
    expect(answer.status).toBe("ok");
    deliver(b.root, a.root, "dev-b");
    const afterA = foldOf(a.root, "dev-a");
    const afterB = foldOf(b.root, "dev-b");
    expect(view(afterB)).toEqual(view(afterA));
    const renumbered = [...afterA.items.values()].filter((i) => i.device === "dev-b");
    expect(renumbered.map((i) => [i.number, i.formerNumbers]).toSorted()).toEqual([
      ["2.1", ["1@dev-b"]],
      ["2.2", ["2@dev-b"]],
    ]);
    expect([...afterA.items.values()].every((i) => !i.displaced)).toBe(true);
  });
});
