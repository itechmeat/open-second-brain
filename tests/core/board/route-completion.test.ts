/**
 * Completion through the board, once, through each item's own record
 * (task-board WP3, task 3.5; design D5, L8, Limits 22, D26 `completeItem`;
 * spec board-projection "Completing a projected item goes through its own
 * record, once", "The grounds of a board completion stay on the board", "A
 * completion through the board rests on the kept standing of 2.0.5", "A
 * pledge or an obligation is completed through the configured store", "An
 * obligation's next occurrence follows the one completed", "Looks done is
 * a mark, never a close").
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { BOARD_TEXT_MAX_CHARS } from "../../../src/core/board/constants.ts";
import { buildBoard } from "../../../src/core/board/projection.ts";
import { readBoardFold } from "../../../src/core/board/read.ts";
import { completeItem } from "../../../src/core/board/route-completion.ts";
import { completeObligation, showObligation } from "../../../src/core/commitments/obligations.ts";
import { showPledge } from "../../../src/core/commitments/pledges.ts";
import { isoDate } from "../../../src/core/paths/index.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import {
  clearOriginChannel,
  ORIGIN_CHANNEL,
  setOriginChannel,
} from "../../../src/core/origin-channel.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { SIGNAL_STATE_KIND } from "../../../src/core/store/fold-signals.ts";
import { HLC_MAX_DRIFT_MS } from "../../../src/core/store-engine/index.ts";
import * as foldCache from "../../../src/core/store/lane-fold-cache.ts";
import { wholeLaneStoreFold } from "../../../src/core/store/lane-fold-cache.ts";
import { lanePlaceOf } from "../../../src/core/store/lane-paths.ts";
import { LANE_ENTRY_KIND } from "../../../src/core/store/lane-records.ts";
import { readStoreEntities } from "../../../src/core/store/read/store-entities.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { runTopicAction } from "../../../src/core/topics/actions.ts";
import { TOPIC_STREAM } from "../../../src/core/topics/constants.ts";
import { readTopicsOf } from "../../../src/core/topics/read.ts";
import { createTopicEvent } from "../../../src/core/topics/write.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { agentContext, run } from "./fixtures/actions.ts";
import {
  boardRecords,
  card,
  itemOf,
  localBoard,
  milestone,
  obligation,
  placement,
  pledge,
  topic,
  treeState,
  writeBoard,
  writeSource,
} from "./fixtures/projection.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: StoreEnv | undefined;
afterEach(() => {
  clearOriginChannel();
  env?.cleanup();
  env = undefined;
});

/** The real today and its neighbours: `completeItem` completes on the real date. */
const TODAY = isoDate(new Date());
const shift = (days: number): string =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const NOW_REAL = (): Date => new Date(`${TODAY}T12:00:00Z`);

function setup(prefix: string, options: Parameters<typeof makeStoreEnv>[1] = {}): StoreEnv {
  env = makeStoreEnv(prefix, options);
  writeSource(env.vault);
  return env;
}

function switchedMachine(prefix: string): StoreEnv {
  const made = setup(prefix, { legacyTree: false });
  switchDevice(made.storeRoot);
  return made;
}

const human = {
  actor: "human",
  boardHost: BOARD_HOST,
  source: OWN_STORE,
  topics: BOARD_TOPICS,
} as const;
const agentWith = (over: Record<string, string>) => ({
  actor: "agent" as const,
  source: OWN_STORE,
  boardHost: BOARD_HOST,
  topics: BOARD_TOPICS,
  agent: "helper",
  ...over,
});

/** The `board-done` records of this device's board. */
function grounds(root: string) {
  return boardRecords(root, "private").filter((r) => r.record.kind === "board-done");
}

function board(vault: string | null) {
  return localBoard(vault, { kind: "common" }, { now: NOW_REAL() });
}

describe("a pledge", () => {
  test("done fulfils it once; a second done answers already-done with nothing written", () => {
    const e = setup("o2b-route-pledge-once-");
    const slug = pledge(e.vault, "Send the draft", shift(5));
    expect(completeItem(e.vault, `pledge:${slug}`, human)).toBe("done");
    expect(showPledge(e.vault, { slug })?.fulfilled).toBe(TODAY);
    const before = [...treeState(e.storeRoot), ...treeState(e.vault)];
    expect(completeItem(e.vault, `pledge:${slug}`, human)).toBe("already-done");
    expect([...treeState(e.storeRoot), ...treeState(e.vault)]).toEqual(before);
  });

  test("an agent's done with relay and no evidence fulfils it", () => {
    const e = setup("o2b-route-pledge-relay-");
    const slug = pledge(e.vault, "Send the draft", shift(5));
    expect(completeItem(e.vault, `pledge:${slug}`, agentWith({ relay: "yes, it is sent" }))).toBe(
      "done",
    );
    expect(showPledge(e.vault, { slug })?.fulfilled).toBe(TODAY);
  });

  test("the twin-card trap: after show, a move to Doing and done, no board record holds the title", () => {
    const e = setup("o2b-route-twin-");
    const slug = pledge(e.vault, "Send the quarterly draft", shift(5));
    expect(itemOf(board(e.vault), `pledge:${slug}`)?.column).toBe("todo");
    writeBoard(e.vault, [placement(`pledge:${slug}`, "doing")]);
    expect(completeItem(e.vault, `pledge:${slug}`, human)).toBe("done");
    const records = boardRecords(e.storeRoot, "private").map((r) => r.record);
    const placed = records.find((r) => r.kind === "board-placement")!;
    for (const key of ["title", "due", "fulfilled"]) expect(placed.body).not.toHaveProperty(key);
    expect(JSON.stringify(records)).not.toContain("Send the quarterly draft");
    expect(itemOf(board(e.vault), `pledge:${slug}`)?.column).toBe("done");
  });
});

describe("an obligation occurrence", () => {
  test("sent twice, the obligation advances one period and gains one completion date", () => {
    const e = setup("o2b-route-occurrence-twice-");
    const slug = obligation(e.vault, "Water plants", "weekly", TODAY);
    expect(completeItem(e.vault, `obligation:${slug}@${TODAY}`, human)).toBe("done");
    expect(completeItem(e.vault, `obligation:${slug}@${TODAY}`, human)).toBe("already-done");
    expect(showObligation(e.vault, slug)).toMatchObject({
      nextDue: shift(7),
      completions: [TODAY],
    });
  });

  test("tomorrow's occurrence of a daily obligation, sent today and again", () => {
    const e = setup("o2b-route-occurrence-tomorrow-");
    const slug = obligation(e.vault, "Water plants", "daily", shift(1));
    expect(completeItem(e.vault, `obligation:${slug}@${shift(1)}`, human)).toBe("done");
    expect(completeItem(e.vault, `obligation:${slug}@${shift(1)}`, human)).toBe("already-done");
    expect(showObligation(e.vault, slug)).toMatchObject({
      nextDue: shift(2),
      completions: [TODAY],
    });
  });

  test("after the obligation's own done, a board done on that occurrence answers already-done", () => {
    const e = setup("o2b-route-occurrence-own-first-");
    const slug = obligation(e.vault, "Water plants", "daily", shift(1));
    completeObligation(e.vault, { slug });
    const before = treeState(e.storeRoot);
    expect(completeItem(e.vault, `obligation:${slug}@${shift(1)}`, human)).toBe("already-done");
    expect(showObligation(e.vault, slug)).toMatchObject({
      nextDue: shift(2),
      completions: [TODAY],
    });
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("sent by two callers started together, it completes once", async () => {
    const e = setup("o2b-route-occurrence-race-");
    const slug = obligation(e.vault, "Water plants", "weekly", TODAY);
    const script = join(e.parent, "complete-item.ts");
    const modulePath = join(import.meta.dir, "../../../src/core/board/route-completion.ts");
    writeFileSync(
      script,
      [
        `import { completeItem } from ${JSON.stringify(modulePath)};`,
        `import { BOARD_HOST } from ${JSON.stringify(join(import.meta.dir, "../../../src/core/install/board-host.ts"))};`,
        `import { boardStoreWith } from ${JSON.stringify(join(import.meta.dir, "../../../src/core/maintenance/board-store.ts"))};`,
        `import { openTopics } from ${JSON.stringify(join(import.meta.dir, "../../../src/core/topics/index.ts"))};`,
        'const topics = await openTopics().groups("fold", "reads", "writes");',
        "const [vault, identity, startAt] = process.argv.slice(2);",
        "while (Date.now() < Number(startAt)) Bun.sleepSync(1);",
        'console.log(JSON.stringify(completeItem(vault, identity, { actor: "human", boardHost: BOARD_HOST, source: boardStoreWith(undefined, topics), topics })));',
      ].join("\n"),
      "utf8",
    );
    const startAt = String(Date.now() + 1_500);
    const children = [0, 1].map(() =>
      Bun.spawn([process.execPath, script, e.vault, `obligation:${slug}@${TODAY}`, startAt], {
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env },
      }),
    );
    const answers = await Promise.all(
      children.map(async (child) => {
        const out = await new Response(child.stdout).text();
        const err = await new Response(child.stderr).text();
        expect({ code: await child.exited, err }).toEqual({ code: 0, err: "" });
        return JSON.parse(out.trim()) as string;
      }),
    );
    expect(answers.toSorted()).toEqual(["already-done", "done"]);
    expect(showObligation(e.vault, slug)).toMatchObject({
      nextDue: shift(7),
      completions: [TODAY],
    });
    expect(grounds(e.storeRoot)).toHaveLength(1);
  }, 60_000);
});

describe("a milestone", () => {
  test("an agent without evidence gets looks-done; a human's done completes it; a second answers already-done", () => {
    setup("o2b-route-milestone-");
    const id = topic("App work", "project:app");
    milestone(id, "m1", "Ship the beta");
    const identity = `milestone:${id}/m1`;
    expect(completeItem(env!.vault, identity, agentWith({}))).toBe("looks-done");
    expect(itemOf(board(env!.vault), identity)).toMatchObject({
      column: "todo",
      marks: ["looks-done"],
    });
    expect(grounds(env!.storeRoot)).toEqual([]);
    expect(completeItem(env!.vault, identity, human)).toBe("done");
    expect(itemOf(board(env!.vault), identity)?.column).toBe("done");
    const before = treeState(env!.storeRoot);
    expect(completeItem(env!.vault, identity, human)).toBe("already-done");
    expect(treeState(env!.storeRoot)).toEqual(before);
  });

  test("a milestone of a merged topic is completed under the topic that owns it", () => {
    setup("o2b-route-milestone-merged-");
    const a = topic("First", "personal");
    const b = topic("Second", "personal");
    milestone(a, "m1", "First milestone");
    milestone(b, "m1", "Second milestone");
    runTopicAction(
      { action: "merge", topic: a, into: b, authority: "human" },
      { humanRequest: true },
    );
    expect(completeItem(env!.vault, `milestone:${a}/m1`, agentWith({ evidence: "shipped" }))).toBe(
      "done",
    );
    const answer = board(env!.vault);
    expect(itemOf(answer, `milestone:${a}/m1`)?.column).toBe("done");
    expect(itemOf(answer, `milestone:${b}/m1`)?.column).toBe("todo");
  });
});

describe("a card", () => {
  test("done on a native card already done answers already-done", () => {
    const e = setup("o2b-route-card-done-");
    const identity = card(e.vault, "Renew the house policy");
    expect(completeItem(e.vault, identity, human)).toBe("done");
    const before = treeState(e.storeRoot);
    expect(completeItem(e.vault, identity, human)).toBe("already-done");
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("an agent's done with neither evidence nor relay produces the looks-done mark", () => {
    const e = setup("o2b-route-card-looks-done-");
    const identity = card(e.vault, "Renew the house policy");
    expect(completeItem(e.vault, identity, agentWith({}))).toBe("looks-done");
    expect(itemOf(board(e.vault), identity)).toMatchObject({
      column: "todo",
      marks: ["looks-done"],
    });
  });

  test("an agent's done of an Inbox card with evidence and no relay is refused needs-relay, nothing written", () => {
    const e = setup("o2b-route-card-inbox-");
    const identity = card(e.vault, "Maybe renew the policy", { column: "inbox" });
    const before = treeState(e.storeRoot);
    expect(completeItem(e.vault, identity, agentWith({ evidence: "renewed it" }))).toMatchObject({
      refused: "needs-relay",
    });
    expect(itemOf(board(e.vault), identity)).toMatchObject({ column: "inbox", marks: [] });
    expect(treeState(e.storeRoot)).toEqual(before);
  });
});

describe("the completion grounds", () => {
  test("an operation missing while the grounds are written is refused by name, never answered as done without grounds", () => {
    const e = setup("o2b-route-grounds-missing-");
    const p = pledge(e.vault, "Send the draft", shift(5));
    const o = obligation(e.vault, "Water plants", "weekly", TODAY);
    const source = {
      ...OWN_STORE,
      openWriter: () => {
        throw new MissingOperationError("openWriter requires the clock of the store");
      },
    };
    for (const identity of [`pledge:${p}`, `obligation:${o}@${TODAY}`]) {
      expect(() => completeItem(e.vault, identity, { ...human, source })).toThrow(
        MissingOperationError,
      );
    }
  });

  test("a routed completion writes one private board-done; the pages gain no line from the board", () => {
    const e = setup("o2b-route-grounds-");
    const p = pledge(e.vault, "Send the draft", shift(5));
    const o = obligation(e.vault, "Water plants", "weekly", TODAY);
    expect(
      completeItem(e.vault, `pledge:${p}`, agentWith({ evidence: "the draft went out" })),
    ).toBe("done");
    expect(
      completeItem(e.vault, `obligation:${o}@${TODAY}`, agentWith({ relay: "I watered them" })),
    ).toBe("done");
    const done = grounds(e.storeRoot).map((r) => ({
      device: r.device,
      agent: r.record.agent,
      body: r.record.body,
    }));
    expect(done).toMatchObject([
      {
        device: "dev-a",
        agent: "helper",
        body: { identity: `pledge:${p}`, actor: "agent:helper", evidence: "the draft went out" },
      },
      {
        device: "dev-a",
        agent: "helper",
        body: {
          identity: `obligation:${o}@${TODAY}`,
          actor: "agent:helper",
          relay: "I watered them",
        },
      },
    ]);
    expect(boardRecords(e.storeRoot, "shared")).toEqual([]);
    const read = readBoardFold(e.vault, { source: OWN_STORE });
    if ("refused" in read) throw new Error("refused");
    expect(read.fold.completions.get(`pledge:${p}`)).toHaveLength(1);
    expect(read.fold.completions.get(`obligation:${o}@${TODAY}`)).toHaveLength(1);
    const pages = [`pledges/${p}.md`, `obligations/${o}.md`].map((rel) =>
      readFileSync(join(e.vault, "Brain", rel), "utf8"),
    );
    for (const page of pages) {
      for (const leak of [
        "the draft went out",
        "I watered them",
        "helper",
        "pledge:",
        "obligation:",
      ]) {
        expect(page).not.toContain(leak);
      }
    }
    // already-done and a refusal write no grounds.
    expect(completeItem(e.vault, `pledge:${p}`, agentWith({ evidence: "again" }))).toBe(
      "already-done",
    );
    expect(completeItem(e.vault, "pledge:no-such-pledge", human)).toMatchObject({
      refused: "unknown-target",
    });
    expect(grounds(e.storeRoot)).toHaveLength(2);
  });
});

describe("the board side of tool-lane-write-keeps-standing (design L8)", () => {
  test("an obligation a person added completed by an agent holds on a fresh read; the repeat is already-done", () => {
    const e = switchedMachine("o2b-route-standing-obligation-");
    setOriginChannel(ORIGIN_CHANNEL.cli);
    const slug = obligation(e.vault, "Water plants", "weekly", TODAY);
    setOriginChannel(ORIGIN_CHANNEL.mcpTool);
    const identity = `obligation:${slug}@${TODAY}`;
    expect(completeItem(e.vault, identity, agentWith({ evidence: "watered at noon" }))).toBe(
      "done",
    );
    expect(itemOf(board(e.vault), identity)?.column).toBe("done");
    expect(grounds(e.storeRoot).map((r) => r.record.body)).toMatchObject([
      { identity, actor: "agent:helper", evidence: "watered at noon" },
    ]);
    const before = treeState(e.storeRoot);
    expect(completeItem(e.vault, identity, agentWith({ evidence: "watered at noon" }))).toBe(
      "already-done",
    );
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("a pledge a person added fulfilled by an agent with the user's words holds; the repeat is already-done", () => {
    const e = switchedMachine("o2b-route-standing-pledge-");
    setOriginChannel(ORIGIN_CHANNEL.cli);
    const slug = pledge(e.vault, "Send the draft", shift(5));
    setOriginChannel(ORIGIN_CHANNEL.mcpTool);
    const identity = `pledge:${slug}`;
    expect(completeItem(e.vault, identity, agentWith({ relay: "it is sent" }))).toBe("done");
    expect(itemOf(board(e.vault), identity)?.column).toBe("done");
    expect(grounds(e.storeRoot).map((r) => r.record.body)).toMatchObject([
      { identity, actor: "agent:helper", relay: "it is sent" },
    ]);
    const before = treeState(e.storeRoot);
    expect(completeItem(e.vault, identity, agentWith({ relay: "it is sent" }))).toBe(
      "already-done",
    );
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("a lane write refused by 2.0.5's version check answers entry-changed and writes no board-done", () => {
    const e = switchedMachine("o2b-route-standing-changed-");
    const slug = obligation(e.vault, "Water plants", "weekly", TODAY);
    // A shard read and then gone: the next base is not whole (lane-standing case (i)).
    const peer = appendRecord(openStore({ root: e.storeRoot, device: "dev-b" }), {
      partition: "shared",
      stream: "events",
      kind: SIGNAL_STATE_KIND,
      agent: "u",
      body: { authority: "human", signal: "sig-elsewhere", fields: { topic: "elsewhere" } },
    }).path;
    readStoreEntities();
    wholeLaneStoreFold();
    rmSync(peer);
    expect(completeItem(e.vault, `obligation:${slug}@${TODAY}`, human)).toMatchObject({
      refused: "entry-changed",
    });
    expect(grounds(e.storeRoot)).toEqual([]);
    expect(showObligation(e.vault, slug)?.nextDue).toBe(TODAY);
  });
});

/**
 * The lane double of `lane-standing-reach.test.ts`: the first fresh fold
 * read made by the read-back of a lane write (`assertWriteApplied`)
 * appends a `human` version of `rel` from another device, stamped further
 * ahead than the clock accepts, so the store keeps that version.
 */
function aheadOnReadBack(e: StoreEnv, rel: string): { fired: boolean; restore: () => void } {
  const place = lanePlaceOf(rel)!;
  const state = { fired: false, restore: () => {} };
  const original = foldCache.freshLaneStoreFold;
  const spy = spyOn(foldCache, "freshLaneStoreFold").mockImplementation((...args) => {
    if (!state.fired && (new Error().stack ?? "").includes("assertWriteApplied")) {
      state.fired = true;
      appendRecord(
        openStore({ root: e.storeRoot, device: "dev-b" }),
        {
          partition: "shared",
          stream: "events",
          kind: LANE_ENTRY_KIND,
          agent: "o2b",
          body: {
            authority: "human",
            lane: place.lane,
            entry: place.entry,
            fields: { kind: "note" },
            text: "held elsewhere\n",
          },
        },
        { now: () => Date.now() + HLC_MAX_DRIFT_MS + 60 * 60 * 1000 },
      );
    }
    return original(...args);
  });
  state.restore = () => spy.mockRestore();
  return state;
}

describe("2.0.5's not-applied and a grounds write that fails (review of WP3 and WP5, finding 5)", () => {
  test("a lane write the store does not apply answers not-applied and writes no board-done", () => {
    const e = switchedMachine("o2b-route-not-applied-");
    const slug = obligation(e.vault, "Water plants", "weekly", TODAY);
    const race = aheadOnReadBack(e, `obligations/${slug}.md`);
    let answer: unknown;
    try {
      answer = completeItem(
        e.vault,
        `obligation:${slug}@${TODAY}`,
        agentWith({ evidence: "watered at noon" }),
      );
    } finally {
      race.restore();
    }
    expect(race.fired).toBe(true);
    expect(answer).toMatchObject({ refused: "not-applied" });
    expect(String((answer as { message: string }).message)).toContain("authority human");
    expect(grounds(e.storeRoot)).toEqual([]);
  });

  test("grounds the board writer refuses: the pledge is done, the answer names the lost grounds, a retry is already-done", () => {
    const e = setup("o2b-route-grounds-refused-");
    const slug = pledge(e.vault, "Send the draft", shift(5));
    const evidence = "x".repeat(BOARD_TEXT_MAX_CHARS + 1);
    const answer = completeItem(e.vault, `pledge:${slug}`, agentWith({ evidence }));
    expect(answer).toMatchObject({ done: true });
    expect(String((answer as { groundsNotRecorded: string }).groundsNotRecorded)).toContain(
      "could not be recorded",
    );
    expect(showPledge(e.vault, { slug })?.fulfilled).toBe(TODAY);
    expect(grounds(e.storeRoot)).toEqual([]);
    expect(completeItem(e.vault, `pledge:${slug}`, agentWith({ evidence }))).toBe("already-done");
    // Through the board's action: done, the identity changed, the lost grounds named.
    const other = pledge(e.vault, "Call the bank", shift(5));
    const closed = run(
      e.vault,
      { action: "close", id: `pledge:${other}`, reason: "done", evidence },
      agentContext("helper"),
    );
    expect(closed.refusal).toBeNull();
    expect(closed.changed).toEqual([
      { identity: `pledge:${other}`, before: "todo", after: "done" },
    ]);
    expect(closed.answer).toMatchObject({ result: "changed" });
    expect(String(closed.answer?.["groundsNotRecorded"])).toContain("could not be recorded");
    expect(closed.text).toContain("could not be recorded");
    expect(
      run(
        e.vault,
        { action: "close", id: `pledge:${other}`, reason: "done", evidence },
        agentContext("helper"),
      ).answer,
    ).toMatchObject({ unchanged: true });
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "POSIX only, not as root: a grounds write that throws leaves the occurrence done and throws nothing",
    () => {
      const e = setup("o2b-route-grounds-throws-");
      const slug = obligation(e.vault, "Water plants", "weekly", TODAY);
      const folder = join(e.storeRoot, "private", "board");
      mkdirSync(folder, { recursive: true });
      chmodSync(folder, 0o555);
      let answer: unknown;
      try {
        answer = completeItem(e.vault, `obligation:${slug}@${TODAY}`, human);
      } finally {
        chmodSync(folder, 0o755);
      }
      expect(answer).toMatchObject({ done: true });
      expect(String((answer as { groundsNotRecorded: string }).groundsNotRecorded)).toContain(
        "could not be recorded",
      );
      expect(showObligation(e.vault, slug)).toMatchObject({
        nextDue: shift(7),
        completions: [TODAY],
      });
      expect(grounds(e.storeRoot)).toEqual([]);
      expect(completeItem(e.vault, `obligation:${slug}@${TODAY}`, human)).toBe("already-done");
    },
  );
});

describe("a store handle that no machine config names (design L8, Limits 22)", () => {
  test("a pledge and an obligation are refused, a milestone of the handle is completed on it", () => {
    const e = setup("o2b-route-handle-");
    const p = pledge(e.vault, "Send the draft", shift(5));
    const o = obligation(e.vault, "Water plants", "weekly", TODAY);
    const root = join(e.parent, "other-store");
    initStore({ root, partitions: ["shared", "private"] });
    const handle = openStore({ root, device: "dev-a" });
    const created = createTopicEvent({
      title: "Handle work",
      scope: "project:app",
      authority: "human",
    });
    for (const [kind, body] of [
      [created.kind, { ...created.body, authority: "human" }],
      ["milestone", { item: "m1", text: "Ship it", authority: "human" }],
    ] as const) {
      appendRecord(handle, {
        partition: "shared",
        stream: TOPIC_STREAM,
        kind,
        agent: "a",
        topic: created.topic,
        ...(kind === created.kind ? { scope: "project:app" } : {}),
        body,
      });
    }
    const before = {
      configured: treeState(e.storeRoot),
      handle: treeState(root),
      vault: treeState(e.vault),
    };
    for (const identity of [`pledge:${p}`, `obligation:${o}@${TODAY}`]) {
      expect(completeItem(e.vault, identity, { ...human, store: handle })).toMatchObject({
        refused: "no-configured-store",
      });
    }
    expect({
      configured: treeState(e.storeRoot),
      handle: treeState(root),
      vault: treeState(e.vault),
    }).toEqual(before);
    const identity = `milestone:${created.topic}/m1`;
    expect(completeItem(e.vault, identity, { ...human, store: handle })).toBe("done");
    const item = readTopicsOf(handle)
      .fold.topics.get(created.topic)
      ?.items.find((i) => i.id === "m1");
    expect(item?.done).toBeDefined();
    expect(grounds(root).map((r) => r.record.body["identity"])).toEqual([identity]);
    expect(grounds(e.storeRoot)).toEqual([]);
    expect(treeState(e.storeRoot)).toEqual(before.configured);
    const shown = buildBoard(e.vault, {
      source: OWN_STORE,
      store: handle,
      audience: "vault",
      readable: () => true,
      now: NOW_REAL(),
      level: { kind: "common" },
      project: null,
      captureProject: null,
    });
    if ("refused" in shown) throw new Error("refused");
    expect(itemOf(shown, identity)?.column).toBe("done");
  });
});
