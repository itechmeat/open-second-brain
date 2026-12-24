/**
 * Test helper for the board projection and completion (task-board WP3):
 * pledges, obligations, topic milestones and cards written through their
 * real writers into the store environment of `makeStoreEnv`, and the
 * projection read back. Nothing here keeps state between tests.
 */
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { OWN_STORE } from "../../../helpers/own-store.ts";
import { openInstall } from "../../../../src/core/install/index.ts";
import { BOARD_STREAM } from "../../../../src/core/board/constants.ts";
import {
  buildBoard,
  type BoardAnswer,
  type BoardItem,
  type BoardLevel,
  type BuildBoardOptions,
} from "../../../../src/core/board/projection.ts";
import { newCardId, shortCardId } from "../../../../src/core/board/records.ts";
import {
  writeBoardRecords,
  type BoardWrite,
  type BoardWriteChannel,
} from "../../../../src/core/board/write.ts";
import { addObligation } from "../../../../src/core/commitments/obligations.ts";
import { addPledge } from "../../../../src/core/commitments/pledges.ts";
import type { StoreRecord } from "../../../../src/core/store-engine/index.ts";
import { readPartition } from "../../../../src/core/store/state-digest.ts";
import { runTopicAction } from "../../../../src/core/topics/actions.ts";
import { evidenceEntry } from "./records.ts";

const { BOARD_HOST } = await openInstall().boardHost();

/** The read's clock: 2026-06-19 12:00 UTC. */
export const NOW = new Date("2026-06-19T12:00:00Z");
export const TODAY = "2026-06-19";

/** The source page every pledge of these tests cites. */
export const SOURCE_REL = "notes/call.md";
const SOURCE_TEXT = "I will send the draft by Thursday.\nI will call the bank.\n";

/** Write the pledge source page into `vault`. */
export function writeSource(vault: string): void {
  mkdirSync(dirname(join(vault, SOURCE_REL)), { recursive: true });
  writeFileSync(join(vault, SOURCE_REL), SOURCE_TEXT, "utf8");
}

/** Add a pledge due on `due`; its slug. */
export function pledge(vault: string, title: string, due: string): string {
  return addPledge(vault, {
    title,
    due,
    source: SOURCE_REL,
    evidence: ["I will send the draft by Thursday"],
    agent: "a",
    now: NOW,
  }).slug;
}

/** Add an obligation of `cadence` first due on `anchor`; its slug. */
export function obligation(vault: string, title: string, cadence: string, anchor: string): string {
  return addObligation(vault, { title, cadence, agent: "a", anchor, now: NOW }).slug;
}

/** Create a topic of `scope` through the topic action; its id. `isPrivate` forces its partition. */
export function topic(title: string, scope: string, isPrivate?: boolean): string {
  return String(
    runTopicAction(
      {
        action: "create",
        title,
        scope,
        authority: "human",
        ...(isPrivate !== undefined ? { private: isPrivate } : {}),
      },
      { humanRequest: true },
    )["topic"],
  );
}

/** Record a milestone `item` on `topicId`; `isPrivate` forces its partition. */
export function milestone(topicId: string, item: string, text: string, isPrivate?: boolean): void {
  runTopicAction(
    {
      action: "record",
      topic: topicId,
      kind: "milestone",
      fields: { item, text },
      authority: "human",
      ...(isPrivate !== undefined ? { private: isPrivate } : {}),
    },
    { humanRequest: true },
  );
}

/** Set the status of `topicId`. */
export function topicStatus(topicId: string, status: string): void {
  runTopicAction(
    { action: "status", topic: topicId, status, authority: "human" },
    { humanRequest: true },
  );
}

/** A valid `card-create` write of a To do card; its id is fresh. */
export function cardCreate(title: string, over: Record<string, unknown> = {}): BoardWrite {
  const quote = "please renew the house policy";
  return {
    kind: "card-create",
    body: {
      card: newCardId(Date.now()),
      title,
      column: "todo",
      origin: "next-step",
      source: "session:s-1",
      evidence: [evidenceEntry({ quote, span: { start: 0, end: quote.length } })],
      debtor: "user",
      ...(typeof over["project"] === "string" ? { project_via: "explicit" } : {}),
      ...over,
    },
  };
}

/** A `board-placement` write of the projected `identity` in `column`. */
export function placement(
  identity: string,
  column: string,
  over: Record<string, unknown> = {},
): BoardWrite {
  return { kind: "board-placement", body: { identity, column, seen: {}, ...over } };
}

/** Write `writes` through the board writer, failing the test on a refusal. */
export function writeBoard(
  vault: string | null,
  writes: ReadonlyArray<BoardWrite>,
  channel: BoardWriteChannel = "cli",
): StoreRecord[] {
  const answer = writeBoardRecords(vault, writes, {
    source: OWN_STORE,
    channel,
    boardHost: BOARD_HOST,
  });
  if (!("written" in answer)) throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.written.map((result) => result.record);
}

/** Create one card; its identity on the board. */
export function card(vault: string, title: string, over: Record<string, unknown> = {}): string {
  const write = cardCreate(title, over);
  writeBoard(vault, [write]);
  return shortCardId(String(write.body["card"]));
}

/** The local board of `level`, failing the test on a refusal. */
export function localBoard(
  vault: string | null,
  level: BoardLevel = { kind: "common" },
  over: Partial<BuildBoardOptions> = {},
): BoardAnswer {
  const answer = buildBoard(vault, {
    source: OWN_STORE,
    audience: "local",
    readable: () => true,
    now: NOW,
    level,
    project: null,
    captureProject: null,
    ...over,
  } as BuildBoardOptions);
  if ("refused" in answer) throw new Error(`refused: ${answer.refused}`);
  return answer;
}

/** The identities of an answer, sorted. */
export function identities(answer: BoardAnswer): string[] {
  return answer.items.map((item) => item.identity).toSorted();
}

/** The item `identity` of `answer`, or undefined. */
export function itemOf(answer: BoardAnswer, identity: string): BoardItem | undefined {
  return answer.items.find((item) => item.identity === identity);
}

/** Every `board` record of `partition`, with the device of its shard. */
export function boardRecords(
  root: string,
  partition: "shared" | "private",
): Array<{ device: string; record: StoreRecord }> {
  if (!existsSync(join(root, partition))) return [];
  return readPartition(join(root, partition))
    .filter((shard) => shard.stream === BOARD_STREAM)
    .flatMap((shard) => shard.records.map((record) => ({ device: shard.device, record })));
}

/** Every file under `root` with its size: what "nothing is written" compares. */
export function treeState(root: string): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else out.push(`${relative(root, path).split("\\").join("/")}:${statSync(path).size}`);
    }
  };
  walk(root);
  return out.toSorted();
}
