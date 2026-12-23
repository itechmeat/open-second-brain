/**
 * A fold that may miss a record (lead ruling on design D29 "Readers of a
 * fold" against tasks.md WP2): while a shard of this device's board is
 * not read in full, the writer and every caller that decides from the
 * board's fold refuse `store-incomplete`, since it is not true that the
 * target is unknown; `unknown-target` stays for a target the complete
 * fold does not hold.
 *
 * The fold is made not whole by a card record whose body went to a blob
 * that is then moved away (the store reader names its shard in
 * `unreadable`); moving the blob back makes the fold whole again. This
 * runs on every platform. The topic case needs a denied shard and is
 * gated on `CHMOD_CANNOT_DENY`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { runBoardAction } from "../../../src/core/board/actions.ts";
import { readBoardFold, type BoardRead } from "../../../src/core/board/read.ts";
import { newCardId } from "../../../src/core/board/records.ts";
import { completeItem } from "../../../src/core/board/route-completion.ts";
import {
  writeBoardRecords,
  type BoardWrite,
  type BoardWriteAnswer,
} from "../../../src/core/board/write.ts";
import { blobPath } from "../../../src/core/store/store-paths.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { TOPIC_STREAM } from "../../../src/core/topics/constants.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { humanContext } from "./fixtures/actions.ts";
import { topic } from "./fixtures/projection.ts";
import { evidenceEntry } from "./fixtures/records.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const quote = (text = "please renew the house policy") =>
  evidenceEntry({ quote: text, span: { start: 0, end: text.length } });

/** A quote of about 3700 characters: five of them put a record above the line cap. */
const long = (n: number) => quote(`${n} ${"renew the house policy ".repeat(160)}`.trim());

function create(card: string, over: Record<string, unknown> = {}): BoardWrite {
  return {
    kind: "card-create",
    body: {
      card,
      title: "Renew the house policy",
      column: "todo",
      origin: "next-step",
      source: "session:s-1",
      evidence: [quote()],
      debtor: "user",
      ...over,
    },
  };
}

const cli = (vault: string, writes: BoardWrite[]): BoardWriteAnswer =>
  writeBoardRecords(vault, writes, { source: OWN_STORE, channel: "cli", boardHost: BOARD_HOST });

function writtenIds(answer: BoardWriteAnswer): string[] {
  if (!("written" in answer)) throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.written.map((result) => result.record.id);
}

function refusal(answer: BoardWriteAnswer): { refused: string; index: number | null } {
  if (!("refused" in answer)) throw new Error("expected a refusal, the write went through");
  return { refused: answer.refused, index: answer.index };
}

function fold(answer: ReturnType<typeof readBoardFold>): BoardRead {
  if ("refused" in answer) throw new Error(`refused: ${answer.refused}`);
  return answer;
}

const identityOf = (card: string): string => `c-${card.slice(-8).toLowerCase()}`;

/**
 * A board with a held card and a card whose record's blob is moved away:
 * the fold lacks the second card and names its shard as unreadable.
 * `whole()` moves the blob back.
 */
function boardNotWhole(e: StoreEnv) {
  const held = newCardId(Date.now());
  const [heldCreate] = writtenIds(cli(e.vault, [create(held, { title: "Pack the books" })]));
  const hidden = newCardId(Date.now() + 1);
  const answer = cli(e.vault, [create(hidden, { evidence: [1, 2, 3, 4, 5].map(long) })]);
  if (!("written" in answer)) throw new Error(`refused: ${JSON.stringify(answer)}`);
  expect(answer.written[0]!.spilled).toBe(true);
  const blob = blobPath(partitionDir(e.storeRoot, "private"), answer.written[0]!.record.sum);
  const aside = `${blob}.aside`;
  renameSync(blob, aside);
  const read = fold(readBoardFold(e.vault, { source: OWN_STORE }));
  expect(read.fold.cards.has(hidden)).toBe(false);
  expect(read.unreadable.length).toBe(1);
  return {
    held,
    heldCreate: heldCreate!,
    hidden,
    whole: () => renameSync(aside, blob),
  };
}

describe("the writer: store-incomplete while the fold may miss a record", () => {
  test("a record naming a card the fold lacks is store-incomplete; once whole it applies", () => {
    const e = (env = makeStoreEnv("o2b-board-incomplete-target-", { legacyTree: false }));
    const { held, heldCreate, hidden, whole } = boardNotWhole(e);
    const cases: BoardWrite[] = [
      // The card itself.
      { kind: "card-note", body: { card: hidden, progress: "half", seen: {} } },
      // A parent.
      { kind: "card-edit", body: { card: held, parent: hidden, seen: { parent: [] } } },
      // A merge target.
      {
        kind: "card-close",
        body: { card: held, reason: "merged", into: hidden, seen: { lifecycle: [heldCreate] } },
      },
      // An undo of a record the fold does not hold.
      { kind: "board-undo", body: { target: newCardId(Date.now() - 5000), seen: {} } },
    ];
    for (const write of cases) {
      expect({ kind: write.kind, ...refusal(cli(e.vault, [write])) }).toEqual({
        kind: write.kind,
        refused: "store-incomplete",
        index: 0,
      });
    }
    // A create is refused whole: the unread part may hold its key or its id.
    expect(refusal(cli(e.vault, [create(newCardId(Date.now() + 2))]))).toEqual({
      refused: "store-incomplete",
      index: null,
    });
    // A record on a card the fold holds proceeds.
    expect(
      writtenIds(
        cli(e.vault, [{ kind: "card-note", body: { card: held, progress: "two", seen: {} } }]),
      ),
    ).toHaveLength(1);
    whole();
    expect(fold(readBoardFold(e.vault, { source: OWN_STORE })).unreadable).toEqual([]);
    expect(
      writtenIds(
        cli(e.vault, [{ kind: "card-note", body: { card: hidden, progress: "half", seen: {} } }]),
      ),
    ).toHaveLength(1);
  });

  test("with the fold whole, a card nobody wrote is unknown-target", () => {
    const e = (env = makeStoreEnv("o2b-board-whole-unknown-", { legacyTree: false }));
    const held = newCardId(Date.now());
    writtenIds(cli(e.vault, [create(held)]));
    const never = newCardId(Date.now() - 9000);
    for (const write of [
      { kind: "card-note", body: { card: never, progress: "half", seen: {} } },
      { kind: "card-edit", body: { card: held, parent: never, seen: { parent: [] } } },
      { kind: "board-undo", body: { target: never, seen: {} } },
    ] as BoardWrite[]) {
      expect({ kind: write.kind, ...refusal(cli(e.vault, [write])) }).toEqual({
        kind: write.kind,
        refused: "unknown-target",
        index: 0,
      });
    }
    expect(
      refusal(cli(e.vault, [create(newCardId(Date.now() + 1), { discovered_from: never })])),
    ).toEqual({
      refused: "unknown-target",
      index: 0,
    });
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "POSIX only, not as root: a topic while a topics shard is denied is store-incomplete",
    () => {
      const e = (env = makeStoreEnv("o2b-board-incomplete-topic-", { legacyTree: false }));
      const held = newCardId(Date.now());
      writtenIds(cli(e.vault, [create(held)]));
      const topicId = topic("House move", "personal", true);
      const folder = join(e.storeRoot, "private", TOPIC_STREAM, "dev-a");
      const shards = readdirSync(folder).map((name) => join(folder, name));
      const edit: BoardWrite = {
        kind: "card-edit",
        body: { card: held, topic: topicId, seen: { topic: [] } },
      };
      for (const shard of shards) chmodSync(shard, 0o000);
      try {
        expect(refusal(cli(e.vault, [edit]))).toEqual({ refused: "store-incomplete", index: 0 });
      } finally {
        for (const shard of shards) chmodSync(shard, 0o600);
      }
      expect(writtenIds(cli(e.vault, [edit]))).toHaveLength(1);
    },
  );
});

describe("callers that decide from the fold: store-incomplete while it may miss a record", () => {
  test("runBoardAction: a move and why of a card the fold lacks; unknown-target once whole", () => {
    const e = (env = makeStoreEnv("o2b-board-incomplete-action-", { legacyTree: false }));
    const { held, hidden, whole } = boardNotWhole(e);
    for (const request of [
      { action: "move" as const, id: identityOf(hidden), column: "doing" as const },
      { action: "why" as const, id: identityOf(hidden) },
      { action: "merge" as const, id: identityOf(held), into: identityOf(hidden) },
    ]) {
      expect({
        action: request.action,
        code: runBoardAction(e.vault, request, humanContext()).refusal?.code,
      }).toEqual({
        action: request.action,
        code: "store-incomplete",
      });
    }
    // An identity nobody wrote is not known either way while the fold is not whole.
    expect(
      runBoardAction(e.vault, { action: "why", id: "c-zzzzzzzz" }, humanContext()).refusal?.code,
    ).toBe("store-incomplete");
    whole();
    expect(
      runBoardAction(e.vault, { action: "why", id: "c-zzzzzzzz" }, humanContext()).refusal?.code,
    ).toBe("unknown-target");
    expect(
      runBoardAction(
        e.vault,
        { action: "move", id: identityOf(hidden), column: "doing" },
        humanContext(),
      ).refusal,
    ).toBeNull();
  });

  test("completeItem: a card the fold lacks is store-incomplete; unknown-target once whole", () => {
    const e = (env = makeStoreEnv("o2b-board-incomplete-complete-", { legacyTree: false }));
    const { hidden, whole } = boardNotWhole(e);
    expect(
      completeItem(e.vault, identityOf(hidden), {
        topics: BOARD_TOPICS,
        source: OWN_STORE,
        actor: "human",
        boardHost: BOARD_HOST,
      }),
    ).toMatchObject({
      refused: "store-incomplete",
    });
    whole();
    expect(
      completeItem(e.vault, "c-zzzzzzzz", {
        topics: BOARD_TOPICS,
        source: OWN_STORE,
        actor: "human",
        boardHost: BOARD_HOST,
      }),
    ).toEqual({
      refused: "unknown-target",
    });
    expect(
      completeItem(e.vault, identityOf(hidden), {
        topics: BOARD_TOPICS,
        source: OWN_STORE,
        actor: "human",
        boardHost: BOARD_HOST,
      }),
    ).toBe("done");
  });
});
