/**
 * The scan ledger's offers recover from a parked item, a lost write, a
 * lost ledger and a log that cannot be read (change task-board, lead
 * rulings 1 to 4 and 8 on the code review of WP14; design D8.1):
 *
 *  1. A parked `board-candidates` item is a returned offer for the ledger:
 *     the next pass offers the log again under the next `/return-n`; the
 *     parked item stays, and answered later its cards stay single.
 *  2. Before it produces for a log, the production looks for an open
 *     `board-candidates` item of that log in the queue's fold and records
 *     it as the outstanding offer instead of producing a second.
 *  3. With no ledger entry for a log, `completed` is seeded from the
 *     highest `to` of its finished offers.
 *  4. Three consecutive passes that cannot read an open offer's log close
 *     it as stale; a pass that reads it resets the count.
 *  8. `currentInput` answers `unavailable`, not `null`, where the private
 *     partition is not held or the reach is withheld.
 */
import { testPlace } from "../../helpers/dream-place.ts";
import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readLocal } from "../../../src/core/board/action-writes.ts";
import * as regularFile from "../../../src/core/fs/index.ts";
import { scanLedgerPath } from "../../../src/core/board/scan-ledger.ts";
import type { DreamWorkItem } from "../../../src/core/dream/queue/fold.ts";
import { dreamWorkOperation } from "../../../src/core/dream/queue/operations.ts";
import { failWork, retryWork, takeWork } from "../../../src/core/dream/queue/queue.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { readsOf, T0 } from "./fixtures/dream.ts";
import { writeClaudeTranscript, type FixtureTurn } from "./fixtures/intake.ts";
import {
  CANDIDATES,
  ROUTE,
  SAME,
  boardPass,
  fakeAgent,
  itemsOf,
  ledgerOf,
  opsEnv,
  queueOf,
  quote,
  writeLog,
  type OpsEnv,
} from "./fixtures/dream-operations.ts";
import { TEST_WORK } from "../../helpers/dream-queue-fixtures.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

let env: OpsEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.d.e.cleanup();
  env = undefined;
});

const setup = (prefix: string): OpsEnv => (env = opsEnv(prefix));

const REQUEST = [
  { role: "user" as const, text: "Please remind me to renew the passport this week" },
  { role: "assistant" as const, text: "I will keep the passport renewal in mind" },
];
const MORE = [
  { role: "user" as const, text: "Also please book the dentist for next month" },
  { role: "assistant" as const, text: "I will remember the dentist booking" },
];
const answer = () => ({
  candidates: [{ title: "Renew the passport", quotes: [quote(0, "renew the passport this week")] }],
});

/** The open items of `operation`. */
const open = (e: OpsEnv, operation = CANDIDATES): DreamWorkItem[] =>
  itemsOf(e, operation).filter((i) => i.state !== "finished" && i.state !== "closed");

/** Advance the clock by `ms` from where it is. */
let clock = T0;
function advance(ms: number): void {
  clock += ms;
  setSystemTime(new Date(clock));
}

/** Park `id`: five attempts taken and failed, as five sessions that die would leave it. */
function park(e: OpsEnv, id: string): void {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    advance(24 * 3_600_000);
    const taken = takeWork(queueOf(e), { run: `r-${attempt}`, filter: (i) => i.id === id }).item;
    if (taken === null) throw new Error(`attempt ${attempt}: not taken`);
    failWork(queueOf(e), {
      item: id,
      generation: taken.generation,
      lease_token: taken.lease_token,
      reason: "the session ended",
    });
  }
}

describe("ruling 1: a parked offer is returned to the ledger", () => {
  test("the next pass offers the log again under /return-1, the parked item stays, and both answered keep one card", async () => {
    clock = T0;
    const e = setup("o2b-recover-parked-");
    const path = writeLog(e, "s-1", REQUEST);
    await boardPass(e);
    const [first] = open(e);
    park(e, first!.id);
    expect(itemsOf(e).find((i) => i.id === first!.id)?.state).toBe("parked");
    await boardPass(e);
    const entry = ledgerOf(e, path)!;
    expect(entry.completed).toBeNull();
    const items = itemsOf(e);
    expect(items.map((i) => i.state).toSorted()).toEqual(["parked", "waiting"]);
    const next = items.find((i) => i.state === "waiting")!;
    expect(next.body.occurrence).toBe(`${first!.body.occurrence}/return-1`);
    expect(entry.outstanding?.item).toBe(next.id);
    // A person retries the parked item; both are answered with the same request.
    retryWork(queueOf(e), first!.id);
    advance(60_000);
    const handed = await fakeAgent(e, answer);
    expect(handed.map((h) => h.item["id"]).toSorted()).toEqual([first!.id, next.id].toSorted());
    await boardPass(e);
    const cards = [...readLocal(e.store(), BOARD_TOPICS.foldTopics).fold.cards.values()].filter(
      (c) => c.title === "Renew the passport",
    );
    expect(cards).toHaveLength(1);
  });
});

describe("ruling 2: no second open offer of one log", () => {
  test("an item produced, the ledger not written, a turn appended, the next pass: one open item, recorded as the outstanding offer", async () => {
    const e = setup("o2b-recover-unwritten-");
    const path = writeLog(e, "s-1", REQUEST);
    await boardPass(e);
    const [item] = open(e);
    // The process ended before the ledger's write.
    rmSync(scanLedgerPath(e.store().storeId), { force: true });
    writeLog(e, "s-1", [...REQUEST, ...MORE]);
    await boardPass(e);
    expect(open(e).map((i) => i.id)).toEqual([item!.id]);
    expect(ledgerOf(e, path)?.outstanding?.item).toBe(item!.id);
  });

  test("the same with an entry whose earlier offer completed: still one open item", async () => {
    const e = setup("o2b-recover-unwritten-entry-");
    const path = writeLog(e, "s-1", REQUEST);
    await boardPass(e);
    await fakeAgent(e, answer);
    await boardPass(e);
    expect(ledgerOf(e, path)).toMatchObject({ completed: 1, outstanding: null });
    writeLog(e, "s-1", [...REQUEST, ...MORE]);
    await boardPass(e);
    const [second] = open(e);
    expect(second?.body.payload["from"]).toBe(2);
    // The ledger's write of the second offer was lost: its entry is the one before it.
    const { writeScanLedger, readScanLedger } =
      await import("../../../src/core/board/scan-ledger.ts");
    const ledger = readScanLedger(e.store().storeId);
    writeScanLedger(e.store().storeId, {
      entries: { ...ledger.entries, [path]: { completed: 1, outstanding: null } },
    });
    writeLog(e, "s-1", [...REQUEST, ...MORE, ...MORE]);
    await boardPass(e);
    expect(open(e).map((i) => i.id)).toEqual([second!.id]);
    expect(ledgerOf(e, path)?.outstanding?.item).toBe(second!.id);
  });
});

/**
 * The board after the sibling rule (change session-log-profiles, review round 2, finding 16):
 * 2.5.1 found `<srv>/claude/projects` through `claude_session_roots` alone and recorded its
 * logs under that spelling; a `~/.claude-work` that links to `<srv>/claude` now names the same
 * files first. `before` is the env as 2.5.1 read it; `after` links the sibling in.
 */
function upgradeEnv(prefix: string) {
  const e = setup(prefix);
  const real = join(e.d.e.parent, "srv", "claude");
  const projects = join(real, "projects");
  const host = { ...e.d.host, claudeSessionRoots: [projects] };
  const upgraded: OpsEnv = { ...e, d: { ...e.d, host } };
  /** Write the log of `session` under the declared root, every line recording the linked folder. */
  const write = (session: string, turns: ReadonlyArray<FixtureTurn>): string => {
    const path = writeClaudeTranscript(join(projects, "-p", `${session}.jsonl`), session, turns);
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    writeFileSync(
      path,
      lines.map((line) => JSON.stringify({ ...JSON.parse(line), cwd: e.linked })).join("\n") + "\n",
    );
    return path;
  };
  const sibling = (session: string) =>
    join(e.d.home, ".claude-work", "projects", "-p", `${session}.jsonl`);
  return {
    env: upgraded,
    write,
    sibling,
    after: () => symlinkSync(real, join(e.d.home, ".claude-work")),
  };
}

describe.skipIf(process.platform === "win32")(
  "a log a sibling profile folder spells anew after the upgrade (review round 2, finding 16)",
  () => {
    test("a log whose offer was answered is offered only its new turns, under the spelling its ledger entry keeps", async () => {
      const u = upgradeEnv("o2b-recover-alias-done-");
      const path = u.write("s-1", REQUEST);
      await boardPass(u.env);
      await fakeAgent(u.env, answer);
      await boardPass(u.env);
      expect(ledgerOf(u.env, path)).toMatchObject({ completed: 1, outstanding: null });
      u.after();
      u.write("s-1", [...REQUEST, ...MORE]);
      expect((await readsOf(u.env.d)).logs?.map((log) => log.path)).toEqual([u.sibling("s-1")]);
      await boardPass(u.env);
      // One new offer, of the turns after the answered ones, not the log again from turn 0.
      const offers = open(u.env);
      expect(offers.map((i) => [i.body.payload["from"], i.body.payload["to"]])).toEqual([[2, 3]]);
      // Nothing was rewritten: the entry and the offer keep the spelling 2.5.1 recorded.
      expect(offers[0]!.body.subject).toBe(path);
      expect(ledgerOf(u.env, path)).toMatchObject({
        completed: 1,
        outstanding: { item: offers[0]!.id },
      });
      expect(ledgerOf(u.env, u.sibling("s-1"))).toBeUndefined();
    });

    test("an offer kept under the spelling its ledger entry holds is hashed at the file whose turns it offers: a link in that spelling retargeted during the pass binds no other transcript", async () => {
      const e = setup("o2b-recover-alias-retarget-");
      const parent = e.d.e.parent;
      const real = join(parent, "srv", "claude");
      // 2.5.1 knew the folder through a link an operator declared in `claude_session_roots`.
      const declared = join(parent, "declared");
      const host = { ...e.d.host, claudeSessionRoots: [join(declared, "projects")] };
      const upgraded: OpsEnv = { ...e, d: { ...e.d, host } };
      const write = (root: string, turns: ReadonlyArray<FixtureTurn>): string => {
        const path = writeClaudeTranscript(join(root, "projects", "-p", "s-1.jsonl"), "s-1", turns);
        const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
        writeFileSync(
          path,
          lines.map((line) => JSON.stringify({ ...JSON.parse(line), cwd: e.linked })).join("\n") +
            "\n",
        );
        return path;
      };
      const log = write(real, REQUEST);
      symlinkSync(real, declared);
      const recordedAs = join(declared, "projects", "-p", "s-1.jsonl");
      await boardPass(upgraded);
      await fakeAgent(upgraded, answer);
      await boardPass(upgraded);
      expect(ledgerOf(upgraded, recordedAs)).toMatchObject({ completed: 1, outstanding: null });
      // A sibling profile folder now names the folder first, the log grows, and another
      // folder holds a longer log of the same session.
      symlinkSync(real, join(e.d.home, ".claude-work"));
      write(real, [...REQUEST, ...MORE]);
      const elsewhere = [
        { role: "user" as const, text: "Please remind me to sell the old car before the winter" },
        { role: "assistant" as const, text: "I will keep the car sale in mind before the winter" },
      ];
      write(join(parent, "srv", "other"), [...elsewhere, ...elsewhere, ...elsewhere]);
      // The declared link is pointed at the other folder while the item is being made.
      const realLog = realpathSync(log);
      const realPrefix = regularFile.hashRegularPrefix;
      let retargeted = false;
      const prefix = spyOn(regularFile, "hashRegularPrefix").mockImplementation((path, bytes) => {
        if (!retargeted && realpathSync(path) === realLog) {
          rmSync(declared);
          symlinkSync(join(parent, "srv", "other"), declared);
          retargeted = true;
        }
        return realPrefix(path, bytes);
      });
      try {
        await boardPass(upgraded);
      } finally {
        prefix.mockRestore();
      }
      expect(retargeted).toBe(true);
      const offers = open(upgraded);
      expect(
        offers.map((i) => [i.body.subject, i.body.payload["from"], i.body.payload["to"]]),
      ).toEqual([[recordedAs, 2, 3]]);
      // The item binds the bytes of the file its turns came from.
      const size = Number(offers[0]!.body.payload["size"]);
      expect(size).toBe(readFileSync(log).length);
      expect(offers[0]!.body.payload["hash"]).toBe(
        createHash("sha256").update(readFileSync(log).subarray(0, size)).digest("hex"),
      );
    });

    test("a log with an open offer gets no second one", async () => {
      const u = upgradeEnv("o2b-recover-alias-open-");
      const path = u.write("s-1", REQUEST);
      await boardPass(u.env);
      const [first] = open(u.env);
      expect(first?.body.subject).toBe(path);
      u.after();
      u.write("s-1", [...REQUEST, ...MORE]);
      await boardPass(u.env);
      expect(open(u.env).map((i) => i.id)).toEqual([first!.id]);
      expect(ledgerOf(u.env, path)?.outstanding?.item).toBe(first!.id);
      expect(ledgerOf(u.env, u.sibling("s-1"))).toBeUndefined();
    });
  },
);

describe("ruling 3: a lost ledger is seeded from the finished offers", () => {
  test("the ledger removed after a range was applied: the next pass offers only the turns after it", async () => {
    const e = setup("o2b-recover-lost-");
    const path = writeLog(e, "s-1", REQUEST);
    await boardPass(e);
    await fakeAgent(e, answer);
    await boardPass(e);
    expect(ledgerOf(e, path)).toMatchObject({ completed: 1, outstanding: null });
    rmSync(scanLedgerPath(e.store().storeId), { force: true });
    writeLog(e, "s-1", [...REQUEST, ...MORE]);
    await boardPass(e);
    const [next] = open(e);
    expect([next?.body.payload["from"], next?.body.payload["to"]]).toEqual([2, 3]);
    expect(ledgerOf(e, path)).toMatchObject({ completed: 1, outstanding: { item: next!.id } });
  });

  test("a returned offer (log-changed) does not seed completed", async () => {
    const e = setup("o2b-recover-lost-returned-");
    const path = writeLog(e, "s-1", REQUEST);
    await boardPass(e);
    await fakeAgent(e, answer);
    // The log is rewritten before the apply: the item ends rejected:log-changed.
    writeLog(e, "s-1", [
      { role: "user", text: "Please remind me to renew the visa this week" },
      REQUEST[1]!,
    ]);
    await boardPass(e);
    expect(itemsOf(e)[0]?.applied?.effects).toEqual(["rejected:log-changed"]);
    rmSync(scanLedgerPath(e.store().storeId), { force: true });
    await boardPass(e);
    expect(ledgerOf(e, path)?.completed).toBeNull();
  });
});

describe.skipIf(CHMOD_CANNOT_DENY)(
  "ruling 4: an open offer whose log cannot be read (POSIX only)",
  () => {
    test("three passes that cannot read the log close the offer as stale; the log read again is offered again; a pass that reads it resets the count", async () => {
      const e = setup("o2b-recover-unread-");
      const path = writeLog(e, "s-1", REQUEST);
      await boardPass(e);
      const [item] = open(e);
      chmodSync(path, 0o000);
      try {
        await boardPass(e);
        await boardPass(e);
        expect(ledgerOf(e, path)?.unread).toBe(2);
        // A pass that reads it resets the count.
        chmodSync(path, 0o600);
        await boardPass(e);
        expect(ledgerOf(e, path)?.unread).toBeUndefined();
        chmodSync(path, 0o000);
        await boardPass(e);
        await boardPass(e);
        expect(itemsOf(e).find((i) => i.id === item!.id)?.state).toBe("waiting");
        await boardPass(e);
        expect(ledgerOf(e, path)?.unread).toBe(3);
        // The path stale offers take: the item's recheck answers null, and its take closes it.
        const operation = dreamWorkOperation(CANDIDATES)!;
        const current = itemsOf(e).find((i) => i.id === item!.id)!;
        expect(
          operation.currentInput(current, {
            place: testPlace(),
            store: e.store(),
            vault: null,
            now: Date.now(),
            work: TEST_WORK,
            boardTopics: BOARD_TOPICS,
          }),
        ).toBeNull();
        expect(
          takeWork(queueOf(e), { run: "r", filter: (i) => i.id === item!.id }).item,
        ).toBeNull();
        const closed = itemsOf(e).find((i) => i.id === item!.id)!;
        expect(closed.state).toBe("closed");
        expect(closed.closed?.note).toBe("subject gone");
      } finally {
        chmodSync(path, 0o600);
      }
      await boardPass(e);
      const [again] = open(e);
      expect(again?.body.occurrence).toBe(`${item!.body.occurrence}/return-1`);
      expect(ledgerOf(e, path)).toMatchObject({
        completed: null,
        outstanding: { item: again!.id },
      });
    });

    test("an accepted offer whose log cannot be read three passes running is closed by the pass", async () => {
      const e = setup("o2b-recover-unread-accepted-");
      const path = writeLog(e, "s-1", REQUEST);
      await boardPass(e);
      await fakeAgent(e, answer);
      const [item] = open(e);
      expect(item?.state).toBe("accepted");
      chmodSync(path, 0o000);
      try {
        await boardPass(e);
        await boardPass(e);
        expect(itemsOf(e).find((i) => i.id === item!.id)?.state).toBe("accepted");
        await boardPass(e);
        expect(itemsOf(e).find((i) => i.id === item!.id)?.state).toBe("closed");
      } finally {
        chmodSync(path, 0o600);
      }
    });
  },
);

describe("ruling 5, through the pass: the ledger's offered size decides a seen log's slot", () => {
  test("a log whose every turn was offered and applied takes no slot until it grows; an open offer's log takes none", async () => {
    const e = setup("o2b-recover-window-");
    const path = writeLog(e, "s-1", REQUEST);
    await boardPass(e);
    // Its offer open: the reads before the next pass leave the log out.
    expect((await readsOf(e.d)).logs?.map((l) => l.path)).toEqual([]);
    await fakeAgent(e, answer);
    await boardPass(e);
    expect(ledgerOf(e, path)).toMatchObject({ completed: 1, outstanding: null });
    expect((await readsOf(e.d)).logs?.map((l) => l.path)).toEqual([]);
    writeLog(e, "s-1", [...REQUEST, ...MORE]);
    expect((await readsOf(e.d)).logs?.map((l) => l.path)).toEqual([path]);
  });
});

describe("ruling 8: currentInput answers unavailable where the read cannot be made now", () => {
  test("below local reach, and on a handle without the private partition, each of the three board operations answers unavailable for its item, never null", async () => {
    const e = setup("o2b-recover-unavailable-");
    writeLog(e, "s-1", REQUEST);
    await boardPass(e);
    const [item] = open(e);
    const shared = openStore({ root: e.d.e.storeRoot, device: "dev-a" });
    const withoutPrivate = { ...shared, partitions: new Set(["shared" as const]) };
    for (const operation of [CANDIDATES, SAME, ROUTE]) {
      const op = dreamWorkOperation(operation)!;
      const asked = { ...item!, body: { ...item!.body, operation } };
      const withheld = withPrivateWithheld(true, () =>
        op.currentInput(asked, {
          place: testPlace(),
          store: e.store(),
          vault: null,
          now: Date.now(),
          work: TEST_WORK,
          boardTopics: BOARD_TOPICS,
        }),
      );
      expect(withheld).toEqual({ unavailable: true, input_hash: item!.body.input_hash });
      expect(
        op.currentInput(asked, {
          place: testPlace(),
          store: withoutPrivate,
          vault: null,
          now: Date.now(),
          work: TEST_WORK,
          boardTopics: BOARD_TOPICS,
        }),
      ).toEqual({ unavailable: true, input_hash: item!.body.input_hash });
    }
  });
});
