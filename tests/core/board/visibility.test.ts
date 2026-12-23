/**
 * Who sees the board projection (task-board WP3, task 3.3; design L1, L2,
 * L3, L5; spec board-projection "The board is read at local reach and says
 * when it is partial", "The board's reader refuses below local reach";
 * board-cards "A machine without the private partition has no board").
 *
 *  - `audience: local` refuses below local reach and without the private
 *    partition before anything is read, and folds this device's `board`
 *    shards only: a shard another device wrote changes nothing.
 *  - `audience: vault` shows only the shared projected items the view's
 *    lane rule admits on the handle in use, and no `board` record.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import type { BoardAnswer } from "../../../src/core/board/projection.ts";
import { buildBoard } from "../../../src/core/board/projection.ts";
import { readBoardFold } from "../../../src/core/board/read.ts";
import { shortCardId } from "../../../src/core/board/records.ts";
import * as obligationsModule from "../../../src/core/commitments/obligations.ts";
import * as pledgesModule from "../../../src/core/commitments/pledges.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { LANE_ENTRY_KIND } from "../../../src/core/store/lane-records.ts";
import { withOperationPrivacy } from "../../../src/core/store/operation-scope.ts";
import * as streamRead from "../../../src/core/store/read/stream-read.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  NOW,
  card,
  cardCreate,
  identities,
  itemOf,
  localBoard,
  milestone,
  obligation,
  placement,
  pledge,
  topic,
  writeBoard,
  writeSource,
} from "./fixtures/projection.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** The answer without its clock: what "changes nothing" compares. */
function timeless(answer: BoardAnswer): Omit<BoardAnswer, "computedAt"> {
  const { computedAt, ...rest } = answer;
  void computedAt;
  return rest;
}

function vaultBoard(vault: string | null, over: Record<string, unknown> = {}): BoardAnswer {
  const answer = buildBoard(vault, {
    source: OWN_STORE,
    audience: "vault",
    readable: () => true,
    now: NOW,
    level: { kind: "common" },
    project: null,
    captureProject: null,
    ...over,
  });
  if ("refused" in answer) throw new Error(`refused: ${answer.refused}`);
  return answer;
}

const LOCAL_OPTIONS = {
  source: OWN_STORE,
  audience: "local" as const,
  readable: () => true,
  now: NOW,
  level: { kind: "common" as const },
  project: null,
  captureProject: null,
};

describe("audience local: the refusals come before any read", () => {
  test("below local reach the answer is local-only and the store is not read", () => {
    env = makeStoreEnv("o2b-visibility-remote-");
    writeSource(env.vault);
    card(env.vault, "Renew the house policy");
    const spy = spyOn(streamRead, "readStreamRecords");
    try {
      const answer = withPrivateWithheld(true, () => buildBoard(env!.vault, LOCAL_OPTIONS));
      expect(answer).toEqual({ refused: "local-only" });
      expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      spy.mockRestore();
    }
  });

  test("a store opened with shared only answers needs-private, reading no pledge, obligation or topic", () => {
    env = makeStoreEnv("o2b-visibility-shared-only-", { partitions: ["shared"] });
    writeSource(env.vault);
    pledge(env.vault, "Send the draft", "2026-06-25");
    const reads = [
      spyOn(streamRead, "readStreamRecords"),
      spyOn(pledgesModule, "listPledges"),
      spyOn(obligationsModule, "listObligations"),
    ];
    try {
      expect(buildBoard(env.vault, LOCAL_OPTIONS)).toEqual({ refused: "needs-private" });
      for (const spy of reads) expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      for (const spy of reads) spy.mockRestore();
    }
  });

  test("a machine with no store answers needs-private", () => {
    env = makeStoreEnv("o2b-visibility-no-store-", { partitions: [] });
    const spy = spyOn(pledgesModule, "listPledges");
    try {
      expect(buildBoard(env.vault, LOCAL_OPTIONS)).toEqual({ refused: "needs-private" });
      expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("audience local: this device's board only", () => {
  test("a board shard of another device changes nothing in the answer", () => {
    env = makeStoreEnv("o2b-visibility-device-");
    writeSource(env.vault);
    const write = cardCreate("Renew the house policy", { due: "2026-06-25" });
    writeBoard(env.vault, [write]);
    const fullId = String(write.body["card"]);
    const own = shortCardId(fullId);
    const p = pledge(env.vault, "Send the draft", "2026-06-25");
    const o = obligation(env.vault, "Water plants", "weekly", "2026-06-20");
    const occurrence = `obligation:${o}@2026-06-20`;
    const before = timeless(localBoard(env.vault));

    const other = openStore({ root: env.storeRoot, device: "dev-b" });
    const foreign = (kind: string, body: Record<string, unknown>) =>
      appendRecord(other, {
        partition: "private",
        stream: "board",
        kind,
        agent: "agent-b",
        body: { seen: {}, ...body },
      });
    foreign("board-placement", { identity: `pledge:${p}`, column: "doing", authority: "human" });
    foreign("card-claim", { card: occurrence, authority: "agent" });
    foreign("card-note", { card: occurrence, progress: "half way", authority: "agent" });
    foreign("board-done", {
      identity: occurrence,
      actor: "agent:agent-b",
      evidence: "done elsewhere",
      authority: "agent",
    });
    foreign("card-create", {
      card: fullId,
      title: "A card of another device",
      column: "doing",
      origin: "request",
      source: "session:s-b",
      evidence: [],
      debtor: "user",
      authority: "human",
    });

    const after = localBoard(env.vault);
    expect(timeless(after)).toEqual(before);
    expect(itemOf(after, `pledge:${p}`)?.column).toBe("todo");
    expect(itemOf(after, occurrence)?.claims).toEqual([]);
    expect(itemOf(after, own)?.title).toBe("Renew the house policy");
    const read = readBoardFold(env.vault, { source: OWN_STORE });
    if ("refused" in read) throw new Error("refused");
    expect(read.fold.completions.has(occurrence)).toBe(false);
    expect(read.fold.aliases.size).toBe(0);
  });

  test("a local caller's predicate that refuses one obligation's path leaves it out", () => {
    env = makeStoreEnv("o2b-visibility-predicate-");
    const kept = obligation(env.vault, "Water plants", "weekly", "2026-06-20");
    const hidden = obligation(env.vault, "Pay rent", "weekly", "2026-06-20");
    const answer = localBoard(
      env.vault,
      { kind: "common" },
      {
        readable: (rel) => rel !== `Brain/obligations/${hidden}.md`,
      },
    );
    expect(identities(answer)).toEqual([`obligation:${kept}@2026-06-20`]);
  });
});

/** A switched machine whose lane pages live in the store. */
function switchedMachine(prefix: string): StoreEnv {
  const made = makeStoreEnv(prefix, { legacyTree: false });
  switchDevice(made.storeRoot);
  writeSource(made.vault);
  return made;
}

describe("audience vault: the shared projected items only", () => {
  test("on a switched machine: no board record, shared items in their own columns, private ones absent", () => {
    env = switchedMachine("o2b-visibility-vault-switched-");
    const p = pledge(env.vault, "Send the draft", "2026-06-25");
    const o = obligation(env.vault, "Water plants", "weekly", "2026-06-20");
    withOperationPrivacy(true, () =>
      obligation(env!.vault, "Private chore", "weekly", "2026-06-20"),
    );
    const shared = topic("Shared work", "project:app", false);
    milestone(shared, "m1", "Shared step");
    milestone(shared, "m2", "Private step", true);
    const own = topic("Own work", "personal");
    milestone(own, "m1", "Own step");
    writeBoard(env.vault, [placement(`pledge:${p}`, "doing")]);
    card(env.vault, "Renew the house policy", { due: "2026-06-24" });

    const answer = vaultBoard(env.vault);
    expect(identities(answer)).toEqual(
      [`pledge:${p}`, `obligation:${o}@2026-06-20`, `milestone:${shared}/m1`].toSorted(),
    );
    expect(itemOf(answer, `pledge:${p}`)?.column).toBe("todo");
    const text = JSON.stringify(answer);
    expect(text).not.toContain("Renew the house policy");
    expect(text).not.toMatch(/"c-[0-9a-z]{8}"/);

    const before = timeless(answer);
    card(env.vault, "Pay the plumber", { due: "2026-06-25" });
    expect(timeless(vaultBoard(env.vault))).toEqual(before);
  });

  test("on a machine that has not switched: the same items from the page files, a private page left out", () => {
    env = makeStoreEnv("o2b-visibility-vault-files-");
    writeSource(env.vault);
    const p = pledge(env.vault, "Send the draft", "2026-06-25");
    const o = obligation(env.vault, "Water plants", "weekly", "2026-06-20");
    const hidden = obligation(env.vault, "Private chore", "weekly", "2026-06-20");
    const path = join(env.vault, "Brain", "obligations", `${hidden}.md`);
    writeFileSync(path, readFileSync(path, "utf8").replace("---\n", "---\nvisibility: private\n"));
    writeBoard(env.vault, [placement(`pledge:${p}`, "doing")]);
    const answer = vaultBoard(env.vault);
    expect(identities(answer)).toEqual([`pledge:${p}`, `obligation:${o}@2026-06-20`].toSorted());
    expect(itemOf(answer, `pledge:${p}`)?.column).toBe("todo");
  });

  test("on the handle in use: its shared items only, no read of private or of the configured store", () => {
    env = switchedMachine("o2b-visibility-vault-handle-");
    pledge(env.vault, "Configured pledge", "2026-06-25");
    const root = join(env.parent, "other-store");
    initStore({ root, partitions: ["shared", "private"] });
    const handle = openStore({ root, device: "dev-a" });
    const entry = (slug: string, title: string, text: string) =>
      appendRecord(handle, {
        partition: "shared",
        stream: "events",
        kind: LANE_ENTRY_KIND,
        agent: "a",
        body: {
          authority: "human",
          lane: "pledges",
          entry: slug,
          fields: { title, due: "2026-06-25" },
          text,
        },
      });
    entry("handle-pledge", "Handle pledge", "Send it.\n");
    entry("marked-pledge", "Marked pledge", "<private>a note</private>\n");
    const spy = spyOn(streamRead, "readStreamRecords");
    try {
      const answer = vaultBoard(null, { store: handle });
      expect(identities(answer)).toEqual(["pledge:handle-pledge"]);
      const calls = spy.mock.calls.map((call) => `${String(call[0]) === root}:${String(call[1])}`);
      expect(calls.length).toBeGreaterThan(0);
      expect([...new Set(calls)]).toEqual(["true:shared"]);
    } finally {
      spy.mockRestore();
    }
  });
});
