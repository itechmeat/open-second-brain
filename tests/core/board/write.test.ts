/**
 * The board writer and the board reader (task-board WP2, task 2.3; design
 * L1, L2, L3, D1, D2, D26 `writeBoardRecords` and `readBoardFold`, D29 I1
 * and "Readers of a fold"; spec board-cards "Cards are written to the
 * store whether or not the machine has switched", "The board is this
 * device's own", "A machine without the private partition has no board").
 *
 * Every board record is written as a private operation to this device's
 * own `private/board/<device>/` shard; a machine without the private
 * partition, or without a store, writes nothing and answers the fixed
 * line; a caller below local reach is refused before anything is read;
 * the reader folds this device's `board` shards only.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript-api";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import {
  BOARD_NEEDS_PRIVATE,
  BOARD_STREAM,
  retryValue,
} from "../../../src/core/board/constants.ts";
import { boardHeld, readBoardFold, type BoardRead } from "../../../src/core/board/read.ts";
import { newCardId } from "../../../src/core/board/records.ts";
import {
  writeBoardRecords,
  type BoardWrite,
  type BoardWriteAnswer,
  type BoardWriteChannel,
} from "../../../src/core/board/write.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { appendStoreRecords } from "../../../src/core/store/dual-write.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import * as streamRead from "../../../src/core/store/read/stream-read.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { evidenceEntry } from "./fixtures/records.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

const REPO = join(import.meta.dir, "..", "..", "..");

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

// ----- helpers -----------------------------------------------------------------

/** Every file under `root`, relative and `/`-separated, sorted; empty when it does not exist. */
function filesUnder(root: string): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else out.push(relative(root, path).split("\\").join("/"));
    }
  };
  walk(root);
  return out.toSorted();
}

/** Every file of the store with its size: what "nothing is written" compares. */
function storeState(root: string): string[] {
  return filesUnder(root).map((rel) => `${rel}:${statSync(join(root, rel)).size}`);
}

const boardFolder = (root: string, partition: "shared" | "private"): string =>
  join(root, partition, BOARD_STREAM);

/** The board records of `partition`, by shard device. */
function boardRecords(root: string, partition: "shared" | "private"): Array<[string, StoreRecord]> {
  if (!existsSync(join(root, partition))) return [];
  return readPartition(join(root, partition))
    .filter((shard) => shard.stream === BOARD_STREAM)
    .flatMap((shard) =>
      shard.records.map((record) => [shard.device, record] as [string, StoreRecord]),
    );
}

/** The identifiers and property names of a source file's code (comments and strings left out). */
function identifiersOf(path: string, source: string): Set<string> {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) names.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return names;
}

function written(answer: BoardWriteAnswer): StoreRecord[] {
  if (!("written" in answer)) throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.written.map((result) => result.record);
}

function refusal(answer: BoardWriteAnswer): { refused: string; field: string | null } {
  if (!("refused" in answer)) throw new Error("expected a refusal, the write went through");
  return { refused: answer.refused, field: answer.field };
}

function fold(answer: ReturnType<typeof readBoardFold>): BoardRead {
  if ("refused" in answer) throw new Error(`refused: ${answer.refused}`);
  return answer;
}

const quote = (text = "please renew the house policy") =>
  evidenceEntry({ quote: text, span: { start: 0, end: text.length } });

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

/** One write of each kind the local rule names, for a card `card` created by `made`. */
function everyKind(card: string, made: StoreRecord): BoardWrite[] {
  const identity = "pledge:renew-the-policy";
  return [
    create(newCardId(Date.now())),
    { kind: "card-move", body: { card, to: "doing", seen: { lifecycle: [made.id] } } },
    {
      kind: "card-close",
      body: { card, reason: "done", evidence: "renewed", seen: { lifecycle: [made.id] } },
    },
    { kind: "card-note", body: { card, progress: "called the agent", seen: {} } },
    { kind: "card-evidence", body: { card, evidence: [quote("renew it")], seen: {} } },
    { kind: "board-placement", body: { identity, column: "doing", seen: {} } },
    { kind: "board-receipt", body: { identity, retry: retryValue("k-kind", "on-board") } },
    {
      kind: "board-done",
      body: { identity, actor: "agent:agent-1", evidence: "the pledge is kept", seen: {} },
    },
  ];
}

const write = (
  vault: string | null,
  writes: BoardWrite[],
  channel: BoardWriteChannel = "mcp",
  store?: StoreHandle,
): BoardWriteAnswer =>
  writeBoardRecords(vault, writes, {
    source: OWN_STORE,
    channel,
    agent: "agent-1",
    ...(store ? { store } : {}),
  });

// ----- the local rule (design L1) ---------------------------------------------

describe("the local rule: every board record is private and this device's (design L1)", () => {
  test("each kind is written under private/board/<this device>/ and no shared/board folder exists", () => {
    env = makeStoreEnv("o2b-board-write-", { legacyTree: false });
    const card = newCardId(Date.now());
    const [made] = written(
      write(env.vault, [
        create(card, {
          project: "Café",
          project_via: "explicit",
          retry: retryValue("k-create", "create"),
        }),
      ]),
    );
    const privateTitle = newCardId(Date.now() + 1);
    written(
      write(env.vault, [
        create(privateTitle, { title: "Call <private>the bank</private> about the loan" }),
      ]),
    );
    const candidate = newCardId(Date.now() + 2);
    const [candidateMade] = written(
      write(env.vault, [create(candidate, { column: "inbox", origin: "candidate" })]),
    );
    written(
      write(env.vault, [
        {
          kind: "card-move",
          body: {
            card: candidate,
            to: "todo",
            relay: "yes, renew it",
            seen: { lifecycle: [candidateMade!.id] },
            retry: retryValue("k-accept", "accept"),
          },
        },
      ]),
    );
    const kinds = everyKind(card, made!);
    let lastLife = made!.id;
    for (const one of kinds) {
      const body =
        one.kind === "card-close" ? { ...one.body, seen: { lifecycle: [lastLife] } } : one.body;
      const [record] = written(
        write(env.vault, [
          one.kind === "card-evidence"
            ? { kind: one.kind, body: { ...body, retry: retryValue("k-evidence", "evidence") } }
            : { kind: one.kind, body },
        ]),
      );
      if (one.kind === "card-move") lastLife = record!.id;
    }
    expect(existsSync(boardFolder(env.storeRoot, "shared"))).toBe(false);
    expect(boardRecords(env.storeRoot, "shared")).toEqual([]);
    const records = boardRecords(env.storeRoot, "private");
    expect(new Set(records.map(([device]) => device))).toEqual(new Set(["dev-a"]));
    expect(
      filesUnder(boardFolder(env.storeRoot, "private")).every((rel) => rel.startsWith("dev-a/")),
    ).toBe(true);
    expect(new Set(records.map(([, record]) => record.kind))).toEqual(
      new Set([
        "card-create",
        "card-move",
        "card-close",
        "card-note",
        "card-evidence",
        "board-placement",
        "board-receipt",
        "board-done",
      ]),
    );
    // The explicit project is stored as its key, with how it was found.
    const stored = records.find(([, r]) => r.kind === "card-create" && r.body["card"] === card)!;
    expect(stored[1].body["project"]).toBe("café");
    expect(stored[1].body["project_via"]).toBe("explicit");
    // Every record a capture step writes carries its retry value.
    const retries = records
      .map(([, r]) => r.body["retry"])
      .filter((value) => value !== undefined)
      .toSorted();
    expect(retries).toEqual(
      [
        retryValue("k-accept", "accept"),
        retryValue("k-create", "create"),
        retryValue("k-evidence", "evidence"),
        retryValue("k-kind", "on-board"),
      ].toSorted(),
    );
    const read = fold(readBoardFold(env.vault, { source: OWN_STORE }));
    expect(read.unreadable).toEqual([]);
    expect(read.fold.cards.get(card)!.state).toBe("done");
    expect(read.fold.cards.get(privateTitle)!.title).toContain("<private>");
    expect(new Map(read.fold.retries)).toEqual(
      new Map([
        ["k-create", card],
        ["k-accept", candidate],
        ["k-evidence", card],
        ["k-kind", "pledge:renew-the-policy"],
      ]),
    );
  });

  test("census: write.ts marks every record it hands to appendStoreRecords private: true, and never privateWhenHeld", () => {
    const path = join(REPO, "src", "core", "board", "write.ts");
    const source = readFileSync(path, "utf8");
    expect(identifiersOf(path, source).has("privateWhenHeld")).toBe(false);
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const declarations = new Map<string, ts.Expression>();
    const calls: ts.CallExpression[] = [];
    const recordLiterals: ts.ObjectLiteralExpression[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        declarations.set(node.name.text, node.initializer);
      }
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "appendStoreRecords"
      ) {
        calls.push(node);
      }
      if (
        ts.isObjectLiteralExpression(node) &&
        node.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText(file) === "stream")
      ) {
        recordLiterals.push(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(calls.length).toBeGreaterThan(0);
    expect(recordLiterals.length).toBeGreaterThan(0);
    // Every record literal (one with a stream) is marked private: true.
    for (const literal of recordLiterals) {
      const marked = literal.properties.some(
        (p) =>
          ts.isPropertyAssignment(p) &&
          p.name.getText(file) === "private" &&
          p.initializer.kind === ts.SyntaxKind.TrueKeyword,
      );
      expect({ literal: literal.getText(file), marked }).toEqual({
        literal: literal.getText(file),
        marked: true,
      });
    }
    // Every call hands it a list built from those literals.
    for (const call of calls) {
      const arg = call.arguments[1]!;
      const built = ts.isIdentifier(arg) ? declarations.get(arg.text) : arg;
      expect(built).toBeDefined();
      expect(
        recordLiterals.some((literal) => built!.getText(file).includes(literal.getText(file))),
      ).toBe(true);
    }
  });

  test("census (design D29 I1): no module of src/ but write.ts appends a record to the board stream", () => {
    const appendCall =
      /\b(appendStoreRecords|appendRecords|appendRecord|storeWrite|routeWrite|dualWrite)\s*\(/;
    const namesBoard = /\bBOARD_STREAM\b|stream:\s*["'`]board["'`]/;
    const appenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith(".ts")) {
          const source = readFileSync(path, "utf8");
          if (appendCall.test(source) && namesBoard.test(source)) {
            appenders.push(relative(REPO, path).split("\\").join("/"));
          }
          if (namesBoard.test(source)) {
            expect({
              path,
              privateWhenHeld: identifiersOf(path, source).has("privateWhenHeld"),
            }).toEqual({ path, privateWhenHeld: false });
          }
        }
      }
    };
    walk(join(REPO, "src"));
    expect(appenders).toEqual(["src/core/board/write.ts"]);
  });
});

// ----- the device rule (design L1) --------------------------------------------

describe("the device rule: another device's board shard is left alone (design L1)", () => {
  test("a shard of another device is not folded, not written to, and its bytes stay", () => {
    env = makeStoreEnv("o2b-board-device-", { legacyTree: false });
    // Another device of the same store wrote a card; its shard arrives through the sync.
    // It is placed with the store's appender: this machine's board writer binds the
    // root to this device and refuses a handle of another (review of WP2, finding 6).
    const other = openStore({ root: env.storeRoot, device: "dev-b" });
    const theirs = newCardId(Date.now());
    appendStoreRecords(
      other,
      [
        {
          stream: BOARD_STREAM,
          kind: "card-create",
          agent: "agent-2",
          body: {
            ...create(theirs, { retry: retryValue("k-theirs", "create") }).body,
            authority: "human",
          },
          private: true,
        },
      ],
      { vault: null },
    );
    const theirFolder = join(boardFolder(env.storeRoot, "private"), "dev-b");
    const theirFiles = filesUnder(theirFolder);
    expect(theirFiles.length).toBe(1);
    const theirBytes = (): Buffer => readFileSync(join(theirFolder, theirFiles[0]!));
    const before = theirBytes();

    const ours = newCardId(Date.now() + 1);
    const [made] = written(write(env.vault, [create(ours)]));
    expect(theirBytes().equals(before)).toBe(true);
    const read = fold(readBoardFold(env.vault, { source: OWN_STORE }));
    expect([...read.fold.cards.keys()]).toEqual([ours]);
    expect(read.fold.retries.has("k-theirs")).toBe(false);
    expect(read.fold.history.has(theirs)).toBe(false);
    expect([...read.fold.history.keys()]).toEqual([ours]);

    const ourShard = (): string[] =>
      boardRecords(env!.storeRoot, "private")
        .filter(([device]) => device === "dev-a")
        .map(([, r]) => r.id);
    const ourBefore = ourShard();
    for (const naming of [
      { kind: "card-move", body: { card: theirs, to: "doing", seen: { lifecycle: [] } } },
      { kind: "card-note", body: { card: theirs, progress: "looked at it", seen: {} } },
    ] as BoardWrite[]) {
      expect(refusal(write(env.vault, [naming])).refused).toBe("unknown-target");
      expect(ourShard()).toEqual(ourBefore);
      expect(theirBytes().equals(before)).toBe(true);
    }
    expect(made).toBeDefined();
  });
});

// ----- a machine without the private partition (design L2) ---------------------

describe("a machine without the private partition has no board (design L2)", () => {
  test("on a store opened with shared only, every write is refused needs-private and nothing is written", () => {
    env = makeStoreEnv("o2b-board-shared-", { legacyTree: false, partitions: ["shared"] });
    const handle = openStore({ root: env.storeRoot, device: "dev-a" });
    expect(boardHeld(handle)).toBe(false);
    const before = storeState(env.storeRoot);
    const card = newCardId(Date.now());
    const made = { id: newCardId(Date.now()) } as StoreRecord;
    for (const one of everyKind(card, made)) {
      for (const answer of [write(env.vault, [one]), write(null, [one], "cli", handle)]) {
        expect(answer).toMatchObject({ refused: "needs-private", message: BOARD_NEEDS_PRIVATE });
      }
    }
    expect(storeState(env.storeRoot)).toEqual(before);
    expect(existsSync(boardFolder(env.storeRoot, "shared"))).toBe(false);
    expect(existsSync(boardFolder(env.storeRoot, "private"))).toBe(false);
  });

  test("on a machine with no store, every write is refused needs-private and nothing is written", () => {
    env = makeStoreEnv("o2b-board-nostore-", { legacyTree: false, partitions: [] });
    const before = storeState(env.storeRoot);
    const card = newCardId(Date.now());
    const made = { id: newCardId(Date.now()) } as StoreRecord;
    for (const one of everyKind(card, made)) {
      expect(write(env.vault, [one])).toMatchObject({
        refused: "needs-private",
        message: BOARD_NEEDS_PRIVATE,
      });
    }
    expect(storeState(env.storeRoot)).toEqual(before);
    expect(existsSync(boardFolder(env.storeRoot, "private"))).toBe(false);
  });

  test("readBoardFold on a store opened with shared only, configured or by handle, answers an empty fold", () => {
    env = makeStoreEnv("o2b-board-shared-read-", { legacyTree: false, partitions: ["shared"] });
    const handle = openStore({ root: env.storeRoot, device: "dev-a" });
    const before = storeState(env.storeRoot);
    for (const answer of [
      readBoardFold(env.vault, { source: OWN_STORE }),
      readBoardFold(null, { ...BOARD_FOLD, store: handle }),
    ]) {
      const read = fold(answer);
      expect(read.unreadable).toEqual([]);
      expect(read.fold.cards.size).toBe(0);
      expect(read.fold.retries.size).toBe(0);
      expect(read.fold.history.size).toBe(0);
    }
    expect(storeState(env.storeRoot)).toEqual(before);
    expect(existsSync(boardFolder(env.storeRoot, "shared"))).toBe(false);
    expect(existsSync(boardFolder(env.storeRoot, "private"))).toBe(false);
  });

  test("readBoardFold on a machine with no store answers an empty fold and creates no folder", () => {
    env = makeStoreEnv("o2b-board-nostore-read-", { legacyTree: false, partitions: [] });
    const before = storeState(env.storeRoot);
    const read = fold(readBoardFold(env.vault, { source: OWN_STORE }));
    expect(read).toMatchObject({ unreadable: [] });
    expect(read.fold.cards.size).toBe(0);
    expect(storeState(env.storeRoot)).toEqual(before);
  });
});

// ----- below local reach (design L3) -------------------------------------------

describe("a caller below local reach (design L3, second line of defence)", () => {
  test("a write inside a withheld scope is refused local-only with nothing written", () => {
    env = makeStoreEnv("o2b-board-reach-", { legacyTree: false });
    const before = storeState(env.storeRoot);
    const answer = withPrivateWithheld(true, () =>
      write(env!.vault, [create(newCardId(Date.now()))]),
    );
    expect(refusal(answer).refused).toBe("local-only");
    expect(storeState(env.storeRoot)).toEqual(before);
    expect(existsSync(boardFolder(env.storeRoot, "private"))).toBe(false);
  });

  test("readBoardFold inside a withheld scope is refused before any store read", () => {
    env = makeStoreEnv("o2b-board-reach-read-", { legacyTree: false });
    const before = storeState(env.storeRoot);
    const spy = spyOn(streamRead, "readStreamRecords");
    try {
      const answer = withPrivateWithheld(true, () =>
        readBoardFold(env!.vault, { source: OWN_STORE }),
      );
      expect(answer).toEqual({ refused: "local-only" });
      expect(spy).toHaveBeenCalledTimes(0);
      // The spy sees the reads of a local caller: the count above is not vacuous.
      fold(readBoardFold(env.vault, { source: OWN_STORE }));
      expect(spy.mock.calls.length).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
    }
    expect(storeState(env.storeRoot)).toEqual(before);
    expect(existsSync(boardFolder(env.storeRoot, "private"))).toBe(false);
  });
});

// ----- the store in use, channels, batches -------------------------------------

describe("the writer's store, channels and batches", () => {
  test("a temp store handle no machine config names is written and read; the configured store is not", () => {
    env = makeStoreEnv("o2b-board-handle-", { legacyTree: false });
    const root = join(env.parent, "other-store");
    initStore({ root, partitions: ["shared", "private"] });
    const store = openStore({ root, device: "dev-a" });
    const card = newCardId(Date.now());
    const [made] = written(
      write(
        null,
        [create(card, { column: "inbox", origin: "candidate", evidence: [quote()] })],
        "cli",
        store,
      ),
    );
    const [more] = written(
      write(
        null,
        [
          {
            kind: "card-evidence",
            body: {
              card,
              evidence: [
                evidenceEntry({
                  quote: "renew it",
                  session: "s-2",
                  lineage_root: "s-2",
                  span: null,
                }),
              ],
              seen: {},
            },
          },
        ],
        "cli",
        store,
      ),
    );
    const configuredBefore = storeState(env.storeRoot);
    const [ruled] = written(
      writeBoardRecords(
        null,
        [
          {
            kind: "card-move",
            body: {
              card,
              to: "todo",
              rule: "corroborated",
              references: [made!.id, more!.id],
              seen: { lifecycle: [made!.id] },
            },
          },
        ],
        { source: OWN_STORE, store, channel: "rule", boardHost: BOARD_HOST },
      ),
    );
    expect(ruled!.body["authority"]).toBe("model");
    expect(boardRecords(root, "private").map(([, r]) => r.id)).toContain(ruled!.id);
    expect(storeState(env.storeRoot)).toEqual(configuredBefore);
    expect(existsSync(boardFolder(env.storeRoot, "private"))).toBe(false);
    const read = fold(readBoardFold(null, { ...BOARD_FOLD, store }));
    expect(read.fold.cards.get(card)!.state).toBe("todo");
    expect(fold(readBoardFold(env.vault, { source: OWN_STORE })).fold.cards.size).toBe(0);
  });

  test("authority follows the channel: a named other authority or rule is refused authority-mismatch", () => {
    env = makeStoreEnv("o2b-board-authority-", { legacyTree: false });
    const before = storeState(env.storeRoot);
    const card = newCardId(Date.now());
    for (const [channel, extra] of [
      ["mcp", { authority: "human" }],
      ["checkpoint", { authority: "model" }],
      ["queue", { authority: "agent" }],
      ["cli", { authority: "agent" }],
      ["mcp", { rule: "corroborated" }],
    ] as Array<[BoardWriteChannel, Record<string, unknown>]>) {
      const answer = write(env.vault, [create(card, extra)], channel);
      expect({ channel, extra, ...refusal(answer) }).toEqual({
        channel,
        extra,
        refused: "authority-mismatch",
        field: Object.keys(extra)[0]!,
      });
    }
    const ruleWithout = write(
      env.vault,
      [{ kind: "card-note", body: { card, progress: "x" } }],
      "rule",
    );
    expect(refusal(ruleWithout).refused).toBe("authority-mismatch");
    expect(storeState(env.storeRoot)).toEqual(before);
    const [human] = written(write(env.vault, [create(card)], "cli"));
    expect(human!.body["authority"]).toBe("human");
    const [agent] = written(
      write(env.vault, [create(newCardId(Date.now() + 1), { authority: "agent" })], "checkpoint"),
    );
    expect(agent!.body["authority"]).toBe("agent");
  });

  test("an explicit project that keys to nothing is refused invalid-project with nothing written", () => {
    env = makeStoreEnv("o2b-board-project-", { legacyTree: false });
    const before = storeState(env.storeRoot);
    const answer = write(env.vault, [
      create(newCardId(Date.now()), { project: "!!!", project_via: "explicit" }),
    ]);
    expect(refusal(answer)).toEqual({ refused: "invalid-project", field: "project" });
    expect(storeState(env.storeRoot)).toEqual(before);
  });

  test("a card is written to the store on a machine that has not switched; nothing appears under Brain/", () => {
    env = makeStoreEnv("o2b-board-unswitched-");
    const brain = join(env.vault, "Brain");
    const brainBefore = filesUnder(brain);
    expect(brainBefore.length).toBeGreaterThan(0);
    const card = newCardId(Date.now());
    written(write(env.vault, [create(card)]));
    expect(boardRecords(env.storeRoot, "private").map(([, r]) => r.body["card"])).toEqual([card]);
    expect(filesUnder(brain)).toEqual(brainBefore);
  });

  test("one bad record of a batch writes nothing", () => {
    env = makeStoreEnv("o2b-board-batch-", { legacyTree: false });
    const before = storeState(env.storeRoot);
    const { title: _title, ...untitled } = create(newCardId(Date.now())).body;
    const malformed = write(env.vault, [
      create(newCardId(Date.now() + 1)),
      { kind: "card-create", body: untitled },
    ]);
    expect(refusal(malformed)).toEqual({ refused: "malformed", field: "title" });
    expect(malformed).toMatchObject({ index: 1 });
    // A record the permission table refuses fails the batch the same way.
    const candidate = newCardId(Date.now() + 2);
    const unrelayed = write(env.vault, [
      create(newCardId(Date.now() + 3)),
      create(candidate, { column: "inbox", origin: "candidate" }),
      { kind: "card-move", body: { card: candidate, to: "todo", seen: {} } },
    ]);
    expect(refusal(unrelayed).refused).toBe("needs-relay");
    expect(unrelayed).toMatchObject({ index: 2 });
    expect(storeState(env.storeRoot)).toEqual(before);
    expect(existsSync(boardFolder(env.storeRoot, "private"))).toBe(false);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "POSIX only, not as root: a parent in an unreadable shard is store-incomplete for a child, a parent edit and a merge",
    () => {
      env = makeStoreEnv("o2b-board-unreadable-", { legacyTree: false });
      const parent = newCardId(Date.now());
      written(write(env.vault, [create(parent, { title: "Move house" })], "cli"));
      const deviceFolder = join(boardFolder(env.storeRoot, "private"), "dev-a");
      const [shard] = filesUnder(deviceFolder);
      // The parent's shard becomes an older month's shard this device cannot read.
      const unreadable = join(deviceFolder, "2001-01.jsonl");
      renameSync(join(deviceFolder, shard!), unreadable);
      // Created before the shard is denied: while it is, a create is refused whole (review of WP2, finding 2).
      const card = newCardId(Date.now() + 1);
      const [made] = written(write(env.vault, [create(card, { title: "Pack the books" })], "cli"));
      chmodSync(unreadable, 0o000);
      try {
        const read = fold(readBoardFold(env.vault, { source: OWN_STORE }));
        expect(read.unreadable).toEqual(["private/board/dev-a/2001-01.jsonl"]);
        expect(read.fold.cards.has(parent)).toBe(false);
        const before = storeState(join(env.storeRoot, "private"));
        for (const naming of [
          create(newCardId(Date.now() + 2), { title: "Label the boxes", parent }),
          { kind: "card-edit", body: { card, parent, seen: { parent: [] } } },
          {
            kind: "card-close",
            body: { card, reason: "merged", into: parent, seen: { lifecycle: [made!.id] } },
          },
        ] as BoardWrite[]) {
          expect(refusal(write(env.vault, [naming], "cli")).refused).toBe("store-incomplete");
        }
        expect(storeState(join(env.storeRoot, "private"))).toEqual(before);
      } finally {
        chmodSync(unreadable, 0o600);
      }
    },
  );

  test("a discovered_from card or a topic the writer's fold does not hold is unknown-target", () => {
    env = makeStoreEnv("o2b-board-refs-", { legacyTree: false });
    const before = storeState(env.storeRoot);
    for (const over of [
      { discovered_from: newCardId(Date.now() - 1000) },
      { topic: newCardId(Date.now() - 2000) },
    ]) {
      expect(refusal(write(env.vault, [create(newCardId(Date.now()), over)], "cli")).refused).toBe(
        "unknown-target",
      );
    }
    expect(storeState(env.storeRoot)).toEqual(before);
  });
});
