/**
 * The board's two closed questions in the dream pass (task-board WP14
 * 14.1e; design D8 items 2 and 3, L1, L7; spec board-dream "Similarity
 * and routing are closed questions", "A board queue item stays on the
 * device that produced it"; lead ruling on the report of WP14's third
 * part, part B points 1 to 4): which pairs the step asks about, what an
 * item holds, what an answer writes, and the bounds. Beside
 * `dream-operations.test.ts`, sharing its fixture module (that file would
 * pass 700 lines with these). The routing rule itself:
 * `route-candidates.test.ts`.
 */
import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import {
  afterEach,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { chmodSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";

import * as actionWrites from "../../../src/core/board/action-writes.ts";
import { readLocal } from "../../../src/core/board/action-writes.ts";
import { offerBoardQuestions } from "../../../src/core/board/board-questions-operations.ts";
import * as queueModule from "../../../src/core/dream/queue/queue.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import * as topicsRead from "../../../src/core/topics/read.ts";
import { dreamWorkOperation } from "../../../src/core/dream/queue/operations.ts";
import { BOARD_SAME_ITEMS_PER_PASS } from "../../../src/core/board/constants.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { ok } from "./fixtures/actions.ts";
import {
  applyWithReads,
  boardPass,
  fakeAgent,
  itemsOf,
  opsEnv,
  ROUTE,
  SAME,
  type OpsEnv,
} from "./fixtures/dream-operations.ts";
import { card, topic } from "./fixtures/projection.ts";
import { TEST_WORK } from "../../helpers/dream-queue-fixtures.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: OpsEnv | undefined;
const restores: Array<() => void> = [];
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  setSystemTime();
  env?.d.e.cleanup();
  env = undefined;
});

const setup = (prefix: string): OpsEnv => (env = opsEnv(prefix));

/** The card of this device's board whose identity is `identity`. */
const cardOf = (e: OpsEnv, identity: string) =>
  [...readLocal(e.store(), BOARD_TOPICS.foldTopics).fold.cards.values()].find(
    (c) => c.identity === identity,
  )!;

/** The ordered pair subject of two card identities. */
const pairOf = (e: OpsEnv, a: string, b: string) =>
  [cardOf(e, a).id, cardOf(e, b).id].toSorted().join("|");

/** The subjects of the open items of `operation`, sorted. */
const openSubjects = (e: OpsEnv, operation: string) =>
  itemsOf(e, operation)
    .filter((i) => i.state !== "finished" && i.state !== "closed")
    .map((i) => i.body.subject)
    .toSorted();

/** What a person sees of a card that an answer may not change. */
const fixedFields = (e: OpsEnv, identity: string) => {
  const c = cardOf(e, identity);
  return {
    title: c.title,
    column: c.column,
    project: c.project,
    debtor: c.debtor,
    state: c.state,
    into: c.into,
  };
};

/** The topic id of a route item as the take hands it (its served payload). */
const topicOf = (item: Record<string, unknown>) =>
  (item["payload"] as { topic: { id: string } }).topic.id;

/** Every file under `root`, relative, whose bytes hold `marker`. */
function filesHolding(root: string, marker: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((rel) => {
      try {
        return readFileSync(join(root, rel), "latin1").includes(marker);
      } catch {
        return false;
      }
    })
    .map((rel) => rel.split(sep).join("/"))
    .toSorted();
}

describe("board-same: which pairs are asked (14.1e)", () => {
  test("two open cards of one project, or both without one, whose normalised titles share at least half of the longer title's words are one item; cards of different projects, sharing less, or Done are none; Inbox candidates are open cards", async () => {
    const e = setup("o2b-questions-same-pairs-");
    const a = card(e.d.e.vault, "Fix the garden gate latch");
    const b = card(e.d.e.vault, "fix the GARDEN gate hinge.");
    const app = card(e.d.e.vault, "Fix the garden gate latch", { project: "app" });
    const site = card(e.d.e.vault, "Fix the garden gate latch", { project: "site" });
    const fence = card(e.d.e.vault, "Paint the fence");
    // Exactly half of the longer title's words: asked.
    const half = card(e.d.e.vault, "renew passport");
    const inbox = card(e.d.e.vault, "renew insurance", { column: "inbox", origin: "candidate" });
    // A third of them: not asked.
    const third = card(e.d.e.vault, "renew the licence");
    const done = card(e.d.e.vault, "Fix the garden gate latch now");
    ok(e.d.e.vault, { action: "close", id: done, reason: "done" });
    await boardPass(e);
    expect(openSubjects(e, SAME)).toEqual([pairOf(e, a, b), pairOf(e, half, inbox)].toSorted());
    void [app, site, fence, third];
    // Every item is private and names this device.
    for (const item of itemsOf(e, SAME)) {
      expect(item.partition).toBe("private");
      expect(item.body.payload["device"]).toBe(e.store().device);
    }
  });

  test("a card of a board shard that cannot be read is in no item: while this device's board is not read whole, no pair is asked (POSIX only)", async () => {
    if (CHMOD_CANNOT_DENY) return;
    const e = setup("o2b-questions-same-unread-");
    card(e.d.e.vault, "Fix the garden gate latch");
    card(e.d.e.vault, "Fix the garden gate hinge");
    const shard = join(e.d.e.storeRoot, "private", "board", e.store().device);
    const files = readdirSync(shard).map((name) => join(shard, name));
    for (const file of files) chmodSync(file, 0o000);
    restores.push(() => {
      for (const file of files) chmodSync(file, 0o644);
    });
    await boardPass(e);
    expect(itemsOf(e, SAME)).toEqual([]);
    expect(itemsOf(e, ROUTE)).toEqual([]);
  });
});

describe("the production below local reach (the rules: every board entry point refuses first)", () => {
  test("offerBoardQuestions below local reach reads neither the board nor the topics nor the queue, and produces nothing", () => {
    const e = setup("o2b-questions-reach-");
    card(e.d.e.vault, "Fix the garden gate latch");
    card(e.d.e.vault, "Fix the garden gate hinge");
    topic("Garden gate repairs", "personal");
    const spies = [
      spyOn(actionWrites, "readLocal"),
      spyOn(topicsRead, "readTopicsOf"),
      spyOn(queueModule, "readDreamWork"),
    ];
    restores.push(() => {
      for (const spy of spies) spy.mockRestore();
    });
    const answer = withPrivateWithheld(true, () =>
      offerBoardQuestions({
        topics: BOARD_TOPICS,
        dream: TEST_DREAM,
        place: testPlace(),
        vault: e.d.e.vault,
        store: e.store(),
      }),
    );
    expect(answer).toEqual({ produced: 0 });
    expect(spies.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0]);
    expect([...itemsOf(e, SAME), ...itemsOf(e, ROUTE)]).toEqual([]);
  });
});

describe("board-same: what an answer writes (14.1e; part B point 3)", () => {
  test("same adds a merge proposal on both cards and never merges; neither changes a column, a project, a debtor or a title; an answered pair is not asked again, an acknowledged one neither, while neither title changes, and is asked again after one changes", async () => {
    const e = setup("o2b-questions-same-answer-");
    const a = card(e.d.e.vault, "Fix the garden gate latch", { project: "app" });
    const b = card(e.d.e.vault, "Fix the garden gate hinge", { project: "app" });
    await boardPass(e);
    const before = [fixedFields(e, a), fixedFields(e, b)];
    const answered = await fakeAgent(e, () => "same", [SAME]);
    expect(answered.map((r) => r.result?.["status"])).toEqual(["accepted"]);
    await boardPass(e);
    expect([fixedFields(e, a), fixedFields(e, b)]).toEqual(before);
    expect(cardOf(e, a).proposals.map((p) => [p.proposal, p.into])).toEqual([
      ["merge", cardOf(e, b).id],
    ]);
    expect(cardOf(e, b).proposals.map((p) => [p.proposal, p.into])).toEqual([
      ["merge", cardOf(e, a).id],
    ]);
    expect(itemsOf(e, SAME).map((i) => i.state)).toEqual(["finished"]);
    // Answered: not asked again.
    await boardPass(e);
    expect(itemsOf(e, SAME).length).toBe(1);
    // Acknowledged: both cards kept, the proposal closed, the pair not asked again.
    ok(e.d.e.vault, { action: "ack", id: a });
    ok(e.d.e.vault, { action: "ack", id: b });
    await boardPass(e);
    expect([cardOf(e, a).proposals, cardOf(e, b).proposals]).toEqual([[], []]);
    expect(itemsOf(e, SAME).length).toBe(1);
    // A title changed: asked again under a new item.
    ok(e.d.e.vault, { action: "edit", id: b, title: "Fix the garden gate hinge pin" });
    await boardPass(e);
    expect(openSubjects(e, SAME)).toEqual([pairOf(e, a, b)]);
    expect(itemsOf(e, SAME).length).toBe(2);
  });

  test("different writes nothing, and the pair is not asked again while neither title changes", async () => {
    const e = setup("o2b-questions-same-different-");
    const a = card(e.d.e.vault, "Water the plants on the balcony");
    const b = card(e.d.e.vault, "Water the plants in the kitchen");
    await boardPass(e);
    const before = [fixedFields(e, a), fixedFields(e, b)];
    await fakeAgent(e, () => "different", [SAME]);
    await boardPass(e);
    await boardPass(e);
    expect([fixedFields(e, a), fixedFields(e, b)]).toEqual(before);
    expect([cardOf(e, a).proposals, cardOf(e, b).proposals]).toEqual([[], []]);
    expect(itemsOf(e, SAME).map((i) => [i.state, i.applied?.effects])).toEqual([["finished", []]]);
  });

  test("an answer for a card that changed since the question ends rejected:stale with nothing written", async () => {
    const e = setup("o2b-questions-same-stale-");
    const a = card(e.d.e.vault, "Fix the garden gate latch");
    const b = card(e.d.e.vault, "Fix the garden gate hinge");
    await boardPass(e);
    await fakeAgent(e, () => "same", [SAME]);
    ok(e.d.e.vault, { action: "edit", id: a, title: "Fix the garden gate latch today" });
    await applyWithReads(e);
    expect(itemsOf(e, SAME).map((i) => i.applied?.effects)).toEqual([["rejected:stale"]]);
    expect([cardOf(e, a).proposals, cardOf(e, b).proposals]).toEqual([[], []]);
  });
});

describe("board-route in the pass (14.1e)", () => {
  test("a card of the project app is asked about an active topic whose scope is project:site, and a private topic, when they share a word; every route item and answer lies in the private partition; a yes sets only the card's topic, by rule, and leaves its project app; the other route of the card is then stale", async () => {
    const e = setup("o2b-questions-route-");
    const c = card(e.d.e.vault, "Rewrite the parser module", { project: "app" });
    const shared = topic("Parser rewrite", "project:site");
    const own = topic("Parser benchmarks", "personal", true);
    topic("Garden", "personal");
    await boardPass(e);
    const id = cardOf(e, c).id;
    expect(openSubjects(e, ROUTE)).toEqual([`${id}|${shared}`, `${id}|${own}`].toSorted());
    const before = fixedFields(e, c);
    // Only the shared topic's question is answered; the private one's is left out.
    await fakeAgent(e, (item) => (topicOf(item) === shared ? "yes" : undefined), [ROUTE]);
    const routeTo = (t: string) => itemsOf(e, ROUTE).find((i) => i.body.subject.endsWith(t))!;
    expect(routeTo(shared).state).toBe("accepted");
    for (const item of itemsOf(e, ROUTE)) expect(item.partition).toBe("private");
    expect(routeTo(shared).answer?.value).toMatchObject({ choice: "yes" });
    await boardPass(e);
    expect(cardOf(e, c).topic).toBe(shared);
    expect(fixedFields(e, c)).toEqual(before);
    const local = readLocal(e.store(), BOARD_TOPICS.foldTopics);
    const routed = local.fold.history
      .get(id)!
      .map((entry) => local.records.get(entry.record)?.body)
      .filter((body) => body?.["topic"] === shared);
    expect(routed.map((body) => body?.["rule"])).toEqual(["routed"]);
    expect(routeTo(shared).applied?.effects?.length).toBe(1);
    // The card changed (its topic set): the private topic's question is stale.
    const other = routeTo(own);
    const context = {
      store: e.store(),
      place: testPlace(),
      vault: e.d.e.vault,
      now: Date.now(),
      work: TEST_WORK,
      boardTopics: BOARD_TOPICS,
    };
    expect(dreamWorkOperation(ROUTE)!.currentInput(other, context)).toBeNull();
  });

  test("two yes answers for one card: the first sets its topic, the second ends rejected:stale (the card's topic is its one assignment)", async () => {
    const e = setup("o2b-questions-route-one-");
    const c = card(e.d.e.vault, "Rewrite the parser module");
    topic("Parser rewrite", "personal");
    topic("Parser benchmarks", "personal");
    await boardPass(e);
    expect(itemsOf(e, ROUTE).length).toBe(2);
    await fakeAgent(e, () => "yes", [ROUTE]);
    await applyWithReads(e);
    const effects = itemsOf(e, ROUTE).map((i) => i.applied?.effects ?? []);
    expect(effects.filter((list) => list[0] === "rejected:stale").length).toBe(1);
    expect(cardOf(e, c).topic).not.toBeNull();
  });
});

describe("what a board question's item holds (part B point 1)", () => {
  test("with a marker in two cards' titles and a private topic's name, no file under the store outside this device's board shard and topic records holds it after the production; the agent is served the titles; the answer record holds the closed answer only", async () => {
    const e = setup("o2b-questions-marker-");
    const MARK = "zqboardmarkerzq";
    card(e.d.e.vault, `Fix the ${MARK} garden gate latch`);
    card(e.d.e.vault, `Fix the ${MARK} garden gate hinge`);
    topic(`Garden gate ${MARK} repairs`, "personal", true);
    await boardPass(e);
    expect(itemsOf(e, SAME).length).toBe(1);
    expect(itemsOf(e, ROUTE).length).toBe(2);
    const device = e.store().device;
    const allowed = (rel: string) =>
      rel.startsWith(`private/board/${device}/`) || rel.startsWith(`private/topics/${device}/`);
    const held = filesHolding(e.d.e.storeRoot, MARK);
    expect(held.length).toBeGreaterThan(0);
    expect(held.filter((rel) => !allowed(rel))).toEqual([]);
    expect(filesHolding(e.store().deviceStateDir, MARK)).toEqual([]);
    for (const item of [...itemsOf(e, SAME), ...itemsOf(e, ROUTE)]) {
      expect(JSON.stringify(item.body)).not.toContain(MARK);
      expect(JSON.stringify(item.body)).not.toContain("garden");
    }
    const handed = await fakeAgent(e, (item) => (item["operation"] === SAME ? "same" : "no"), [
      SAME,
      ROUTE,
    ]);
    const same = handed.find((h) => h.item["operation"] === SAME)!;
    const served = same.item["payload"] as { cards: Array<Record<string, unknown>> };
    expect(served.cards.map((c) => String(c["title"])).every((t) => t.includes(MARK))).toBe(true);
    const route = handed.find((h) => h.item["operation"] === ROUTE)!;
    const routeServed = route.item["payload"] as Record<string, Record<string, unknown>>;
    expect(String(routeServed["card"]!["title"])).toContain(MARK);
    expect(String(routeServed["topic"]!["title"])).toContain(MARK);
    // After the answers: still nowhere else, and the answers hold only the closed choice.
    expect(filesHolding(e.d.e.storeRoot, MARK).filter((rel) => !allowed(rel))).toEqual([]);
    for (const item of [...itemsOf(e, SAME), ...itemsOf(e, ROUTE)]) {
      expect(item.answer?.value).toEqual({
        choice: item.body.operation === SAME ? "same" : "no",
        model: "fake-model",
        provider: "fake-agent",
      });
    }
  });
});

describe("the bound of board-same items (part B point 4)", () => {
  test(`at most ${BOARD_SAME_ITEMS_PER_PASS} board-same items are open after a pass, the oldest pairs first; the next pass after answers asks the rest`, async () => {
    const e = setup("o2b-questions-same-bound-");
    const start = Date.now();
    const pairs: Array<[string, string]> = [];
    for (let i = 0; i < BOARD_SAME_ITEMS_PER_PASS + 2; i++) {
      setSystemTime(new Date(start + i * 1000));
      pairs.push([
        card(e.d.e.vault, `alpha${i} beta${i} gamma`),
        card(e.d.e.vault, `alpha${i} beta${i} delta`),
      ]);
    }
    setSystemTime(new Date(start + 60_000));
    await boardPass(e);
    const subjects = pairs.map(([a, b]) => pairOf(e, a, b));
    expect(openSubjects(e, SAME)).toEqual(subjects.slice(0, BOARD_SAME_ITEMS_PER_PASS).toSorted());
    // Nothing answered: the next pass asks nothing more.
    await boardPass(e);
    expect(itemsOf(e, SAME).length).toBe(BOARD_SAME_ITEMS_PER_PASS);
    await fakeAgent(e, () => "different", [SAME]);
    await boardPass(e);
    expect(openSubjects(e, SAME)).toEqual(subjects.slice(BOARD_SAME_ITEMS_PER_PASS).toSorted());
  });
});

describe("no threshold of the planner in the board's questions (14.1e)", () => {
  test("a census of board-dream-work.ts, route-candidates.ts and board-questions-operations.ts: no number but 0 and 1 in their code (comments and strings left out), and no import from the topic planner", () => {
    const dir = join(import.meta.dir, "..", "..", "..", "src", "core");
    const planner = /from\s+"(?:\.\.\/)+topics\/(?:plan|planning|candidates|plan-outcome)\.ts"/u;
    for (const name of [
      "upkeep/maintenance/board-dream-work.ts",
      "board/route-candidates.ts",
      "board/board-questions-operations.ts",
    ]) {
      const text = readFileSync(join(dir, name), "utf8");
      expect(planner.test(text)).toBe(false);
      const code = text
        .replace(/\/\*[\s\S]*?\*\//gu, "")
        .replace(/\/\/.*$/gmu, "")
        .replace(/"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/gu, '""');
      const numbers = [...code.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/gu)].map((m) => m[0]);
      expect({ name, numbers: numbers.filter((n) => n !== "0" && n !== "1") }).toEqual({
        name,
        numbers: [],
      });
    }
  });
});
