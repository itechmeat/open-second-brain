/**
 * The board writer and reader after the review of WP2 (findings 1, 2, 3,
 * 5, 6 and 7; design L2, D2.1, D26 `writeBoardRecords` and
 * `readBoardFold`, D29 "Readers of a fold").
 *
 *  - The writer's judge refuses an undo whose target is already undone,
 *    as the fold does (finding 1).
 *  - While a `private/board` shard of this device cannot be read in full,
 *    a batch that creates a card or names a retry key is refused whole
 *    (`store-incomplete`, the lead ruling on D29 "Readers of a fold"); a
 *    batch acting only on cards the fold holds, with no retry key,
 *    proceeds (finding 2).
 *  - A store that exists and cannot be inspected is not "no store": the
 *    reader names it in `unreadable`, the writer throws the store's own
 *    error (finding 3).
 *  - Every record of one batch lands in one shard, also at a month's last
 *    millisecond (finding 5).
 *  - A store handle the caller gives passes the store identity check
 *    (finding 6); the board's record read takes a store handle (finding 7).
 */
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import ts from "typescript-api";

import { boardStoreWith } from "../../../src/core/maintenance/board-store.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { readLocal, seenFor } from "../../../src/core/board/action-writes.ts";
import {
  BOARD_STREAM,
  CARD_EXPIRE_KIND,
  GROUP_LIFECYCLE,
  REFUSAL_EXPIRY_NOT_DUE,
  RULE_EXPIRY,
  retryValue,
} from "../../../src/core/board/constants.ts";
import {
  BOARD_UNREADABLE_STORE,
  configuredBoardStore,
  readBoardFold,
  type BoardRead,
} from "../../../src/core/board/read.ts";
import { buildBoard } from "../../../src/core/board/projection.ts";
import { newCardId } from "../../../src/core/board/records.ts";
import { completeItem } from "../../../src/core/board/route-completion.ts";
import {
  writeBoardRecords,
  type BoardWrite,
  type BoardWriteAnswer,
} from "../../../src/core/board/write.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import { STORE_IDENTITY_FILE } from "../../../src/core/store-engine/index.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { parseHlc } from "../../../src/core/store-engine/index.ts";
import {
  assertStoreIdentityForWrite,
  StoreIdentityMismatchError,
} from "../../../src/core/store/store-identity.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { StoreIdentityError } from "../../../src/core/store-engine/index.ts";
import { blobPath } from "../../../src/core/store/store-paths.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { clockForward, DAY } from "./fixtures/actions.ts";
import { evidenceEntry } from "./fixtures/records.ts";
import { BOARD_FOLD, BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

const REPO = join(import.meta.dir, "..", "..", "..");

let env: StoreEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.cleanup();
  env = undefined;
});

// ----- helpers -----------------------------------------------------------------

/** Every file under `root` with its size, relative and `/`-separated: what "nothing is written" compares. */
function storeState(root: string): string[] {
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

function written(answer: BoardWriteAnswer): StoreRecord[] {
  if (!("written" in answer)) throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.written.map((result) => result.record);
}

function refusal(answer: BoardWriteAnswer): { refused: string; index: number | null } {
  if (!("refused" in answer)) throw new Error("expected a refusal, the write went through");
  return { refused: answer.refused, index: answer.index };
}

function fold(answer: ReturnType<typeof readBoardFold>): BoardRead {
  if ("refused" in answer) throw new Error(`refused: ${answer.refused}`);
  return answer;
}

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

const cli = (vault: string | null, writes: BoardWrite[]): BoardWriteAnswer =>
  writeBoardRecords(vault, writes, { source: OWN_STORE, channel: "cli", boardHost: BOARD_HOST });

// ----- finding 1 ---------------------------------------------------------------

describe("the writer's judge refuses an undo of a target already undone (finding 1)", () => {
  test("the reviewer's sequence through writeBoardRecords: the second undo of C1 is refused, nothing appended", () => {
    env = makeStoreEnv("o2b-board-undo-twice-", { legacyTree: false });
    const card = newCardId(Date.now());
    const [made] = written(cli(env.vault, [create(card)]));
    written(
      cli(env.vault, [{ kind: "card-claim", body: { card, seen: { lifecycle: [made!.id] } } }]),
    );
    const [c1] = written(
      cli(env.vault, [
        { kind: "card-close", body: { card, reason: "done", seen: { lifecycle: [made!.id] } } },
      ]),
    );
    const [u1] = written(
      cli(env.vault, [
        { kind: "board-undo", body: { target: c1!.id, seen: { lifecycle: [c1!.id] } } },
      ]),
    );
    const [c2] = written(
      cli(env.vault, [
        { kind: "card-close", body: { card, reason: "done", seen: { lifecycle: [u1!.id] } } },
      ]),
    );
    const before = storeState(env.storeRoot);
    const u2 = cli(env.vault, [
      { kind: "board-undo", body: { target: c1!.id, seen: { lifecycle: [c2!.id] } } },
    ]);
    expect(refusal(u2)).toEqual({ refused: "unknown-target", index: 0 });
    expect(storeState(env.storeRoot)).toEqual(before);
    const read = fold(readBoardFold(env.vault, { source: OWN_STORE })).fold.cards.get(card)!;
    expect([read.state, read.claims.length]).toEqual(["done", 0]);
  });
});

// ----- finding 2 ---------------------------------------------------------------

describe("a batch the unread part of this device's board could change is refused whole (finding 2)", () => {
  test.skipIf(CHMOD_CANNOT_DENY)(
    "POSIX only, not as root: a create or a retry key is refused store-incomplete; a note on a held card proceeds",
    () => {
      env = makeStoreEnv("o2b-board-incomplete-", { legacyTree: false });
      const first = newCardId(Date.now());
      written(cli(env.vault, [create(first, { retry: retryValue("k-held", "create") })]));
      const deviceFolder = join(env.storeRoot, "private", BOARD_STREAM, "dev-a");
      const [shard] = readdirSync(deviceFolder);
      // The first card's shard becomes an older month's shard this device cannot read.
      const unreadable = join(deviceFolder, "2001-01.jsonl");
      renameSync(join(deviceFolder, shard!), unreadable);
      const held = newCardId(Date.now() + 1);
      const [made] = written(cli(env.vault, [create(held, { title: "Pack the books" })]));
      chmodSync(unreadable, 0o000);
      try {
        expect(fold(readBoardFold(env.vault, { source: OWN_STORE })).unreadable).toEqual([
          "private/board/dev-a/2001-01.jsonl",
        ]);
        const before = storeState(join(env.storeRoot, "private"));
        for (const batch of [
          // A second create of a key the unread shard holds would be a second card.
          [create(newCardId(Date.now() + 2), { retry: retryValue("k-held", "create") })],
          // Any create: the unread shard may hold its key or its id.
          [create(newCardId(Date.now() + 3), { title: "Label the boxes" })],
          // A retry key on a held card.
          [
            {
              kind: "card-evidence",
              body: {
                card: held,
                evidence: [quote("label them")],
                seen: {},
                retry: retryValue("k-held", "evidence"),
              },
            },
          ],
          // A capture receipt names a retry key.
          [
            {
              kind: "board-receipt",
              body: {
                identity: "pledge:renew-the-policy",
                retry: retryValue("k-other", "on-board"),
              },
            },
          ],
          // One record of the batch is enough to refuse it whole.
          [
            { kind: "card-note", body: { card: held, progress: "packed two boxes", seen: {} } },
            create(newCardId(Date.now() + 4), { title: "Book the van" }),
          ],
        ] as BoardWrite[][]) {
          expect(refusal(cli(env.vault, batch))).toEqual({
            refused: "store-incomplete",
            index: null,
          });
        }
        expect(storeState(join(env.storeRoot, "private"))).toEqual(before);
        // A batch that acts only on a card the fold holds, with no retry key, proceeds.
        const [note] = written(
          cli(env.vault, [
            { kind: "card-note", body: { card: held, progress: "packed two boxes", seen: {} } },
            {
              kind: "card-move",
              body: { card: held, to: "doing", seen: { lifecycle: [made!.id] } },
            },
          ]),
        );
        expect(note!.body["card"]).toBe(held);
      } finally {
        chmodSync(unreadable, 0o600);
      }
    },
  );
});

describe("a record whose body is a blob that is not there leaves the board not whole (finding 2)", () => {
  test("the reader names the shard and the writer refuses a create", () => {
    env = makeStoreEnv("o2b-board-pending-blob-", { legacyTree: false });
    const card = newCardId(Date.now());
    // Five long quotes put the record above the line cap: its body goes to a blob.
    const answer = cli(env.vault, [create(card, { evidence: [1, 2, 3, 4, 5].map(long) })]);
    if (!("written" in answer)) throw new Error(`refused: ${JSON.stringify(answer)}`);
    expect(answer.written[0]!.spilled).toBe(true);
    rmSync(blobPath(partitionDir(env.storeRoot, "private"), answer.written[0]!.record.sum));
    const read = fold(readBoardFold(env.vault, { source: OWN_STORE }));
    expect(read.fold.cards.has(card)).toBe(false);
    expect(read.unreadable).toEqual([
      `private/board/dev-a/${answer.written[0]!.rel.split("/").at(-1)}`,
    ]);
    const before = storeState(env.storeRoot);
    expect(refusal(cli(env.vault, [create(newCardId(Date.now() + 1))]))).toEqual({
      refused: "store-incomplete",
      index: null,
    });
    expect(storeState(env.storeRoot)).toEqual(before);
  });
});

// ----- finding 3 ---------------------------------------------------------------

describe("a store that exists and cannot be inspected is not 'no store' (finding 3)", () => {
  test("the reader names the store as unreadable; the writer throws the store's own error", () => {
    env = makeStoreEnv("o2b-board-broken-store-", { legacyTree: false });
    written(cli(env.vault, [create(newCardId(Date.now()))]));
    // A corrupt identity file: the partitions can no longer be told apart.
    writeFileSync(join(env.storeRoot, "private", STORE_IDENTITY_FILE), "{ not json");
    const before = storeState(env.storeRoot);
    const read = fold(readBoardFold(env.vault, { source: OWN_STORE }));
    expect(read.unreadable).toEqual([BOARD_UNREADABLE_STORE]);
    expect(read.fold.cards.size).toBe(0);
    expect(() => cli(env!.vault, [create(newCardId(Date.now() + 1))])).toThrow(StoreIdentityError);
    expect(storeState(env.storeRoot)).toEqual(before);
  });

  test("buildBoard and completeItem throw the store's own error, never the needs-private line (lead ruling on 3.3)", () => {
    env = makeStoreEnv("o2b-board-broken-store-callers-", { legacyTree: false });
    const card = newCardId(Date.now());
    written(cli(env.vault, [create(card)]));
    writeFileSync(join(env.storeRoot, "private", STORE_IDENTITY_FILE), "{ not json");
    const before = storeState(env.storeRoot);
    const options = {
      readable: () => true,
      now: new Date(),
      level: { kind: "common" as const },
      project: null,
      captureProject: null,
    };
    expect(() =>
      buildBoard(env!.vault, { source: OWN_STORE, audience: "local", ...options }),
    ).toThrow(StoreIdentityError);
    expect(() =>
      buildBoard(env!.vault, { source: OWN_STORE, audience: "vault", ...options }),
    ).toThrow(StoreIdentityError);
    const identity = `c-${card.slice(-8).toLowerCase()}`;
    expect(() =>
      completeItem(env!.vault, identity, {
        topics: BOARD_TOPICS,
        source: OWN_STORE,
        actor: "human",
        boardHost: BOARD_HOST,
      }),
    ).toThrow(StoreIdentityError);
    expect(() =>
      completeItem(env!.vault, "pledge:renew-the-policy", {
        topics: BOARD_TOPICS,
        source: OWN_STORE,
        actor: "human",
        boardHost: BOARD_HOST,
      }),
    ).toThrow(StoreIdentityError);
    expect(storeState(env.storeRoot)).toEqual(before);
  });

  test("no store keeps the one fixed answer", () => {
    env = makeStoreEnv("o2b-board-no-store-review-", { legacyTree: false, partitions: [] });
    expect(fold(readBoardFold(env.vault, { source: OWN_STORE }))).toMatchObject({ unreadable: [] });
    expect(refusal(cli(env.vault, [create(newCardId(Date.now()))])).refused).toBe("needs-private");
  });

  test("a store without private keeps the one fixed answer", () => {
    env = makeStoreEnv("o2b-board-shared-review-", { legacyTree: false, partitions: ["shared"] });
    expect(fold(readBoardFold(env.vault, { source: OWN_STORE }))).toMatchObject({ unreadable: [] });
    expect(refusal(cli(env.vault, [create(newCardId(Date.now()))])).refused).toBe("needs-private");
  });
});

// ----- finding 5 ---------------------------------------------------------------

describe("every record of one batch lands in one shard (finding 5)", () => {
  test("a batch stamped at the last millisecond of a month stays whole in that month's shard", () => {
    env = makeStoreEnv("o2b-board-month-edge-", { legacyTree: false });
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    const now = new Date();
    const lastMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - 1;
    // The device's clock already stands at the month's last millisecond.
    const clock = clockFilePath(store.deviceStateDir, "dev-a");
    mkdirSync(dirname(clock), { recursive: true });
    writeFileSync(clock, JSON.stringify({ hlc: `${lastMs}.0` }));
    const card = newCardId(Date.now());
    const answer = writeBoardRecords(
      env.vault,
      [
        create(card),
        { kind: "card-move", body: { card, to: "doing", seen: {} } },
        { kind: "card-note", body: { card, progress: "started", seen: {} } },
      ],
      { source: OWN_STORE, channel: "cli", store, boardHost: BOARD_HOST },
    );
    if (!("written" in answer)) throw new Error(`refused: ${JSON.stringify(answer)}`);
    const month = new Date(lastMs).toISOString().slice(0, 7);
    expect(answer.written.map((r) => r.rel)).toEqual(Array(3).fill(`board/dev-a/${month}.jsonl`));
    expect(answer.written.map((r) => parseHlc(r.record.hlc)!.physical)).toEqual(
      Array(3).fill(lastMs),
    );
    expect(readdirSync(join(env.storeRoot, "private", BOARD_STREAM, "dev-a"))).toEqual([
      `${month}.jsonl`,
    ]);
  });
});

// ----- findings 6 and 7 --------------------------------------------------------

describe("the store handle a caller gives (findings 6 and 7)", () => {
  test("a handle whose root this machine bound to another device is refused before anything is written", () => {
    env = makeStoreEnv("o2b-board-handle-identity-", { legacyTree: false });
    const root = join(env.parent, "other-store");
    initStore({ root, partitions: ["shared", "private"] });
    const store = openStore({ root, device: "dev-a" });
    // This machine's device-local state binds the root to another device.
    assertStoreIdentityForWrite(root, store.storeId, "dev-b");
    const before = storeState(root);
    expect(() =>
      writeBoardRecords(null, [create(newCardId(Date.now()))], {
        source: OWN_STORE,
        channel: "cli",
        store,
        boardHost: BOARD_HOST,
      }),
    ).toThrow(StoreIdentityMismatchError);
    expect(storeState(root)).toEqual(before);
  });

  test("census: readBoardRecords takes a StoreHandle, nothing narrower", () => {
    const path = join(REPO, "src", "core", "board", "read.ts");
    const file = ts.createSourceFile(
      path,
      readFileSync(path, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    let parameterType = "";
    const visit = (node: ts.Node): void => {
      if (ts.isFunctionDeclaration(node) && node.name?.text === "readBoardRecords") {
        parameterType = node.parameters.map((p) => p.type?.getText(file) ?? "").join(", ");
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(parameterType).toBe("StoreHandle");
  });
});

// ----- lead ruling A.4 of the run after WP8: the judge's time ------------------

/** An Inbox candidate, its expiry write as the rule writes it, and the time of its last record. */
function candidate(e: StoreEnv) {
  const id = newCardId(Date.now());
  written(cli(e.vault, [create(id, { column: "inbox", origin: "candidate" })]));
  const local = readLocal(
    configuredBoardStore(boardStoreWith(e.configPath, BOARD_FOLD))!,
    BOARD_TOPICS.foldTopics,
  );
  const held = local.fold.cards.get(id)!;
  const expiry: BoardWrite = {
    kind: CARD_EXPIRE_KIND,
    body: { card: id, rule: RULE_EXPIRY, seen: seenFor(local, held, [GROUP_LIFECYCLE]) },
  };
  return { id, expiry, last: held.updatedMs };
}

describe("the judge stamps a batch at the time the appender will (lead ruling on the report of WP8)", () => {
  test("a device whose persisted clock is ahead of the wall clock: an expiry due by the stamped time is written", () => {
    env = makeStoreEnv("o2b-write-judge-clock-due-");
    const e = env;
    const { id, expiry, last } = candidate(e);
    // The wall clock stays where it is; this device's clock is a month and a day ahead.
    clockForward(e.storeRoot, last + 31 * DAY);
    const answer = writeBoardRecords(e.vault, [expiry], {
      source: OWN_STORE,
      channel: "rule",
      boardHost: BOARD_HOST,
    });
    const [record] = written(answer);
    expect(parseHlc(record!.hlc)!.physical).toBeGreaterThanOrEqual(last + 31 * DAY);
    expect(fold(readBoardFold(e.vault, { source: OWN_STORE })).fold.cards.get(id)!.state).toBe(
      "expired",
    );
  });

  test("a clock ahead by less than the threshold: refused expiry-not-due and nothing written (a judge at the wall clock refuses it too)", () => {
    env = makeStoreEnv("o2b-write-judge-clock-early-");
    const e = env;
    const { id, expiry, last } = candidate(e);
    clockForward(e.storeRoot, last + 29 * DAY);
    const before = storeState(e.storeRoot);
    expect(
      refusal(
        writeBoardRecords(e.vault, [expiry], {
          source: OWN_STORE,
          channel: "rule",
          boardHost: BOARD_HOST,
        }),
      ),
    ).toEqual({
      refused: REFUSAL_EXPIRY_NOT_DUE,
      index: 0,
    });
    expect(storeState(e.storeRoot)).toEqual(before);
    expect(fold(readBoardFold(e.vault, { source: OWN_STORE })).fold.cards.get(id)!.state).toBe(
      "inbox",
    );
  });

  test("finding 2 of the review of the WP8 fixes: the newest record more than the drift bound ahead, this device's clock at the wall clock: the judge stamps as the appender, behind it, and refuses an expiry the fold would not apply", () => {
    env = makeStoreEnv("o2b-write-judge-no-bump-");
    const e = env;
    const { id, expiry, last } = candidate(e);
    // Another card written with the wall clock two months ahead: the newest record.
    setSystemTime(new Date(last + 62 * DAY));
    written(cli(e.vault, [create(newCardId(Date.now()))]));
    setSystemTime();
    clockForward(e.storeRoot, Date.now());
    const before = storeState(e.storeRoot);
    // Judged one past the newest record it would be due; stamped as the appender stamps, it is not.
    expect(
      refusal(
        writeBoardRecords(e.vault, [expiry], {
          source: OWN_STORE,
          channel: "rule",
          boardHost: BOARD_HOST,
        }),
      ),
    ).toEqual({
      refused: REFUSAL_EXPIRY_NOT_DUE,
      index: 0,
    });
    expect(storeState(e.storeRoot)).toEqual(before);
    expect(fold(readBoardFold(e.vault, { source: OWN_STORE })).fold.cards.get(id)!.state).toBe(
      "inbox",
    );
  });
});
