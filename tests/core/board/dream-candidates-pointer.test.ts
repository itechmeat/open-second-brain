/**
 * A `board-candidates` item holds a pointer, not the session's text
 * (change task-board, lead ruling on the report of WP14's second part,
 * part B; design D8 item 1, L4.13, L7; spec board-dream "A board queue
 * item holds a pointer, not the session's text"):
 *
 *  - the stored payload names the log, the range, the byte count and the
 *    hash of those bytes, and no text of any turn;
 *  - the operation's `serve` reads the log when the item is handed to the
 *    launched agent, after the byte count and the hash were checked, and
 *    hands what the agent got before; on another device or where the
 *    private partition is not held it hands nothing;
 *  - a pointer that can never be served again is closed as stale and its
 *    turns are offered again;
 *  - the apply takes the turns from the reads made before the pass, never
 *    from the item: a log gone or changed ends the item
 *    `rejected:log-changed` and its turns are offered again; without the
 *    reads the item stays accepted;
 *  - with a marker in a turn, no file of the store, the vault or the
 *    device's state holds it before the answer, and after the apply it is
 *    only in this device's board shard and the answer record.
 */
import { testPlace } from "../../helpers/dream-place.ts";
import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { BOARD_CANDIDATES_PROMPT } from "../../../src/core/board/board-item-spec.ts";
import { readLocal } from "../../../src/core/board/action-writes.ts";
import * as provenance from "../../../src/core/board/provenance.ts";
import { dreamWorkOperation } from "../../../src/core/dream/queue/operations.ts";
import { applyAccepted } from "../../../src/core/dream/queue/queue.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { readsOf } from "./fixtures/dream.ts";
import {
  CANDIDATES,
  ROUTE,
  SAME,
  boardPass,
  fakeAgent,
  filesText,
  itemsOf,
  ledgerOf,
  opsEnv,
  plainTurns,
  queueOf,
  quote,
  writeLog,
  type OpsEnv,
} from "./fixtures/dream-operations.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { TEST_WORK } from "../../helpers/dream-queue-fixtures.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

let env: OpsEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.d.e.cleanup();
  env = undefined;
});

const setup = (prefix: string): OpsEnv => (env = opsEnv(prefix));

const POINTER_FIELDS = [
  "device",
  "from",
  "hash",
  "path",
  "project",
  "project_via",
  "prompt",
  "runtime",
  "session",
  "size",
  "to",
];

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

/** The `board-candidates` operation's serve of `item` on `store`. */
async function serveOn(
  store: StoreHandle,
  item: Parameters<NonNullable<ReturnType<typeof dreamWorkOperation>>["currentInput"]>[0],
) {
  const serve = dreamWorkOperation(CANDIDATES)!.serve!;
  return serve(item, {
    place: testPlace(),
    store,
    vault: null,
    now: Date.now(),
    work: TEST_WORK,
    boardTopics: BOARD_TOPICS,
    boardHost: BOARD_HOST,
  });
}

/** A log with one request of the user. */
const REQUEST = [
  { role: "user" as const, text: "Please remind me to renew the passport this week" },
  { role: "assistant" as const, text: "I will keep the passport renewal in mind" },
];
/** The answer of every item: the passport request of turn 0. */
const answer = () => ({
  candidates: [{ title: "Renew the passport", quotes: [quote(0, "renew the passport this week")] }],
});

describe("the stored payload is a pointer (part B step 3)", () => {
  test("the item names the device, the log, the session, the runtime, the project and how it was found, the range, the byte count and the hash of those bytes, and the prompt; no text of any turn", async () => {
    const e = setup("o2b-pointer-payload-");
    const path = writeLog(e, "s-1", [
      { role: "user", text: "Please remind me to renew the passport zqturntextzq" },
      { role: "assistant", text: "I will note the passport renewal" },
    ]);
    await boardPass(e);
    const [item] = itemsOf(e);
    const payload = item!.body.payload;
    expect(Object.keys(payload).toSorted()).toEqual(POINTER_FIELDS);
    const size = Number(payload["size"]);
    expect(size).toBe(readFileSync(path).length);
    expect(payload["hash"]).toBe(sha256(readFileSync(path).subarray(0, size)));
    expect([payload["path"], payload["session"], payload["runtime"]]).toEqual([
      path,
      "s-1",
      "claude-code",
    ]);
    expect([payload["from"], payload["to"], payload["prompt"]]).toEqual([
      0,
      1,
      BOARD_CANDIDATES_PROMPT,
    ]);
    expect(JSON.stringify(item!.body)).not.toContain("zqturntextzq");
    expect(JSON.stringify(item!.body)).not.toContain("passport");
  });

  test("all three board operations are device-bound, and board-candidates serves", () => {
    for (const op of [CANDIDATES, SAME, ROUTE])
      expect(dreamWorkOperation(op)?.deviceBound).toBe(true);
    expect(typeof dreamWorkOperation(CANDIDATES)?.serve).toBe("function");
  });

  test("the size of a stored item for a range of 60000 characters: under 2 KiB, and no blob spilled", async () => {
    const e = setup("o2b-pointer-size-");
    // 30 turns of 2000 characters: 60000 characters of user and assistant text in one range.
    const turns = plainTurns(30).map((t) => ({
      ...t,
      text: `${t.text} ${"x".repeat(2000 - t.text.length - 1)}`,
    }));
    writeLog(e, "s-1", turns);
    await boardPass(e);
    const [item] = itemsOf(e);
    expect([item!.body.payload["from"], item!.body.payload["to"]]).toEqual([0, 29]);
    const shard = join(e.d.e.storeRoot, "private", "dream-work", e.store().device);
    const line = filesText(shard)
      .split("\n")
      .find((l) => l.includes(item!.id) && l.includes("dream-work-item"))!;
    expect(Buffer.byteLength(line, "utf8")).toBeLessThan(2048);
    expect(existsSync(join(e.d.e.storeRoot, "private", "blobs"))).toBe(false);
  });
});

describe("the serve reads the log when the item is handed (part B step 3)", () => {
  test("the agent is handed the fixed prompt, the user and assistant turns of the range with index, role, text and delegated, and the withheld turns with no text, read from the log", async () => {
    const e = setup("o2b-pointer-serve-");
    const board = "## Ready on the board zqtoolboardzq c-12345678 Water the plants";
    writeLog(e, "s-1", [
      { role: "user", text: "Show me the board please" },
      { role: "tool", text: board },
      { role: "assistant", text: "Here is what is ready today" },
      { role: "user", text: "Expanded command text of a skill", inserted: "meta" },
      {
        role: "user",
        text: "A sub-agent prompt to check the plants",
        delegated: { sidechain: true },
      },
    ]);
    await boardPass(e);
    const [handed] = await fakeAgent(e, () => undefined);
    const payload = handed!.item["payload"] as Record<string, unknown>;
    expect(handed!.item["question"]).toBe(BOARD_CANDIDATES_PROMPT);
    expect(payload["prompt"]).toBe(BOARD_CANDIDATES_PROMPT);
    expect(payload["turns"]).toEqual([
      { index: 0, role: "user", text: "Show me the board please" },
      { index: 2, role: "assistant", text: "Here is what is ready today" },
      { index: 4, role: "user", text: "A sub-agent prompt to check the plants", delegated: true },
    ]);
    expect(payload["withheld"]).toEqual([{ index: 3, why: "inserted" }]);
    expect(JSON.stringify(payload)).not.toContain("zqtoolboardzq");
  });

  test("a background task's notification is withheld from the agent", async () => {
    const e = setup("o2b-pointer-notification-");
    writeLog(e, "s-1", [
      { role: "user", text: "Show me the board please" },
      { role: "assistant", text: "Here is what is ready today" },
      { role: "user", text: "zqnotificationzq water the plants", inserted: "notification" },
      { role: "user", text: "Now water the plants on the balcony" },
    ]);
    await boardPass(e);
    const [handed] = await fakeAgent(e, () => undefined);
    const payload = handed!.item["payload"] as Record<string, unknown>;
    expect(payload["withheld"]).toEqual([{ index: 2, why: "inserted" }]);
    expect(JSON.stringify(payload)).not.toContain("zqnotificationzq");
  });

  test("on another device, and on a store that does not hold the private partition, nothing is served", async () => {
    const e = setup("o2b-pointer-serve-device-");
    writeLog(e, "s-1", plainTurns(2));
    await boardPass(e);
    const [item] = itemsOf(e);
    expect(await serveOn(e.store(), item!)).not.toBeNull();
    const other = openStore({ root: e.d.e.storeRoot, device: "dev-other" });
    expect(await serveOn(other, item!)).toBeNull();
    const sharedOnly: StoreHandle = { ...e.store(), partitions: new Set(["shared"]) };
    expect(await serveOn(sharedOnly, item!)).toBeNull();
  });

  test("a log rewritten before the take: nothing is handed, the item is closed as stale, no attempt; the ledger keeps completed and the next pass offers the log as it is now", async () => {
    const e = setup("o2b-pointer-stale-");
    const path = writeLog(e, "s-1", plainTurns(4));
    await boardPass(e);
    const [first] = itemsOf(e);
    writeFileSync(path, readFileSync(path, "utf8").replaceAll("garden", "orchard"));
    expect(await fakeAgent(e, () => ({ candidates: [] }))).toEqual([]);
    const [closed] = itemsOf(e);
    expect([closed!.id, closed!.state, closed!.closed?.note, closed!.attempts]).toEqual([
      first!.id,
      "closed",
      "subject gone",
      0,
    ]);
    await boardPass(e);
    expect(ledgerOf(e, path)?.completed).toBeNull();
    const items = itemsOf(e);
    expect(items.map((i) => [i.body.occurrence, i.state])).toEqual([
      ["0-3", "closed"],
      ["0-3", "waiting"],
    ]);
    expect(items[1]!.id).not.toBe(first!.id);
  });

  test("a log whose bytes are unchanged but whose turns the adapter no longer reads up to the range (lead ruling on the report of WP14's third part, part A point 3; the turns handed by a spy on the reader, since no adapter change can be staged otherwise): nothing is handed, the item is closed as stale with a reason, no attempt; the next pass offers the turns as the adapter reads them now", async () => {
    const e = setup("o2b-pointer-unreached-");
    const path = writeLog(e, "s-1", plainTurns(4));
    await boardPass(e);
    const [first] = itemsOf(e);
    expect(first!.body.occurrence).toBe("0-3");
    const original = provenance.readSessionTurns;
    // The same bytes read into two turns, as a later adapter version might read them.
    const spy = spyOn(provenance, "readSessionTurns").mockImplementation(async (at, sessions) => {
      const read = await original(at, sessions);
      return read === null ? null : { ...read, turns: read.turns.filter((t) => t.index < 2) };
    });
    try {
      expect(await fakeAgent(e, () => ({ candidates: [] }))).toEqual([]);
      const [closed] = itemsOf(e);
      expect([closed!.id, closed!.state, closed!.closed?.reason, closed!.closed?.note]).toEqual([
        first!.id,
        "closed",
        "cancelled",
        "subject gone",
      ]);
      expect(closed!.attempts).toBe(0);
      await boardPass(e);
      expect(ledgerOf(e, path)?.completed).toBeNull();
      expect(
        itemsOf(e)
          .map((i) => `${i.body.occurrence} ${i.state}`)
          .toSorted(),
      ).toEqual(["0-1 waiting", "0-3 closed"]);
      const [handed] = await fakeAgent(e, () => undefined);
      expect((handed!.item["payload"] as Record<string, unknown>)["turns"]).toEqual([
        { index: 0, role: "user", text: "Turn 0 from the user about the garden" },
        { index: 1, role: "assistant", text: "Turn 1 from the assistant about the garden" },
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  test("a thousand and more such items of another brain in the same process leave the mark of this one's item, whose oldest marks go only by its own count", async () => {
    const e = setup("o2b-pointer-two-brains-");
    writeLog(e, "s-1", plainTurns(4));
    await boardPass(e);
    const [item] = itemsOf(e);
    const own = e.store();
    // A second brain of this device, as the shared server holds it beside this one.
    const otherId = `${own.storeId.slice(0, -1)}${own.storeId.endsWith("0") ? "1" : "0"}`;
    const other: StoreHandle = Object.create(own, { storeId: { value: otherId } });
    const known = (store: StoreHandle, id: string) =>
      dreamWorkOperation(CANDIDATES)!.currentInput(
        { ...item!, id },
        {
          store,
          vault: null,
          now: Date.now(),
          boardHost: BOARD_HOST,
          place: testPlace(),
          work: TEST_WORK,
          boardTopics: BOARD_TOPICS,
        },
      ) === null;
    const original = provenance.readSessionTurns;
    const spy = spyOn(provenance, "readSessionTurns").mockImplementation(async (at, sessions) => {
      const read = await original(at, sessions);
      return read === null ? null : { ...read, turns: read.turns.filter((t) => t.index < 2) };
    });
    try {
      expect(known(own, item!.id)).toBe(false);
      await serveOn(own, item!);
      expect([known(own, item!.id), known(other, item!.id)]).toEqual([true, false]);
      const others = Array.from({ length: 1001 }, (_, i) => `other-${i}`);
      // oxlint-disable-next-line no-await-in-loop -- the order of the marks is what is asked
      for (const id of others) await serveOn(other, { ...item!, id });
      expect(known(own, item!.id)).toBe(true);
      expect([known(other, others[0]!), known(other, others[1]!)]).toEqual([false, true]);
    } finally {
      spy.mockRestore();
    }
  });

  test("a log gone before the take: the item is closed as stale; nothing is offered for it again", async () => {
    const e = setup("o2b-pointer-gone-");
    const path = writeLog(e, "s-1", plainTurns(2));
    await boardPass(e);
    rmSync(path);
    expect(await fakeAgent(e, () => ({ candidates: [] }))).toEqual([]);
    expect(itemsOf(e).map((i) => [i.state, i.closed?.note])).toEqual([["closed", "subject gone"]]);
    await boardPass(e);
    expect(itemsOf(e).length).toBe(1);
    expect(ledgerOf(e, path)?.outstanding ?? null).toBeNull();
  });
});

describe("the apply takes the turns from the reads made before the pass (part B step 4)", () => {
  test("an apply without the reads leaves the item accepted and writes nothing; the next pass with the reads applies it once", async () => {
    const e = setup("o2b-pointer-noreads-");
    writeLog(e, "s-1", REQUEST);
    await boardPass(e);
    await fakeAgent(e, answer);
    expect(itemsOf(e).map((i) => i.state)).toEqual(["accepted"]);
    const bare = applyAccepted(queueOf(e));
    expect([bare.applied, bare.failed.length]).toEqual([[], 1]);
    expect(bare.failed[0]!.reason).not.toContain("passport");
    expect(itemsOf(e).map((i) => i.state)).toEqual(["accepted"]);
    expect([...readLocal(e.store(), BOARD_TOPICS.foldTopics).fold.cards.values()]).toEqual([]);
    await boardPass(e);
    expect(itemsOf(e).map((i) => [i.state, i.applied?.effects.length])).toEqual([["finished", 1]]);
    expect(
      [...readLocal(e.store(), BOARD_TOPICS.foldTopics).fold.cards.values()].map((c) => c.title),
    ).toEqual(["Renew the passport"]);
  });

  test("a log rewritten after the answer: rejected:log-changed, nothing written, and the turns are offered again", async () => {
    const e = setup("o2b-pointer-changed-");
    const path = writeLog(e, "s-1", REQUEST);
    await boardPass(e);
    await fakeAgent(e, answer);
    writeFileSync(path, readFileSync(path, "utf8").replaceAll("passport", "visa card"));
    await boardPass(e);
    const items = itemsOf(e);
    expect(items[0]!.applied?.effects).toEqual(["rejected:log-changed"]);
    expect([...readLocal(e.store(), BOARD_TOPICS.foldTopics).fold.cards.values()]).toEqual([]);
    expect(ledgerOf(e, path)?.completed).toBeNull();
    expect(items.map((i) => [i.body.occurrence, i.state])).toEqual([
      ["0-1", "finished"],
      ["0-1", "waiting"],
    ]);
  });

  test("a log restored byte for byte after its item ended rejected:log-changed is offered again under the next return occurrence", async () => {
    const e = setup("o2b-pointer-restored-");
    const path = writeLog(e, "s-1", REQUEST);
    const bytes = readFileSync(path);
    await boardPass(e);
    await fakeAgent(e, answer);
    rmSync(path);
    const reads = await readsOf(e.d);
    applyAccepted(queueOf(e), reads === null ? {} : { boardReads: reads });
    expect(itemsOf(e)[0]!.applied?.effects).toEqual(["rejected:log-changed"]);
    writeFileSync(path, bytes);
    await boardPass(e);
    expect(itemsOf(e).map((i) => [i.body.occurrence, i.state])).toEqual([
      ["0-1", "finished"],
      ["0-1/return-1", "waiting"],
    ]);
  });
});

describe("the text of a turn is nowhere it should not be (part B step 5)", () => {
  test("with a marker in a turn: before the answer no file of the store, the vault or the device's state holds it; after the answer and the apply only this device's board shard and the answer record do", async () => {
    const e = setup("o2b-pointer-marker-");
    const marker = "zqpointermarkerzq";
    writeLog(e, "s-1", [
      { role: "user", text: `Please remind me to call ${marker} about the roof tomorrow` },
      { role: "assistant", text: "I will remind you about the roof" },
    ]);
    const store = e.store();
    const places = (): Record<string, boolean> => ({
      store: filesText(e.d.e.storeRoot).includes(marker),
      vault: filesText(e.d.e.vault).includes(marker),
      device: filesText(store.deviceStateDir).includes(marker),
    });
    await boardPass(e);
    expect(itemsOf(e).length).toBe(1);
    expect(places()).toEqual({ store: false, vault: false, device: false });
    const handed = await fakeAgent(e, () => ({
      candidates: [
        { title: "Call about the roof", quotes: [quote(0, `call ${marker} about the roof`)] },
      ],
    }));
    expect(JSON.stringify(handed[0]!.item["payload"])).toContain(marker);
    expect(places()).toEqual({ store: true, vault: false, device: false });
    await boardPass(e);
    expect(itemsOf(e)[0]!.state).toBe("finished");
    const holders = (dir: string): string[] =>
      ["private", "shared"].flatMap((partition) => {
        const root = join(dir, partition);
        if (!existsSync(root)) return [];
        // `Bun.Glob` gives the platform's separator: `\` on Windows.
        return [...new Bun.Glob("**/*").scanSync({ cwd: root, onlyFiles: true })]
          .filter((rel) => readFileSync(join(root, rel), "latin1").includes(marker))
          .map((rel) => `${partition}/${rel.split(/[\\/]/u).slice(0, 2).join("/")}`);
      });
    expect([...new Set(holders(e.d.e.storeRoot))].toSorted()).toEqual([
      `private/board/${store.device}`,
      `private/dream-work/${store.device}`,
    ]);
    expect([places().vault, places().device]).toEqual([false, false]);
  });
});
