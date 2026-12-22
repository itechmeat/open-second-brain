/**
 * An item the caller's board does not show is not acted on (review of WP3
 * and WP5, findings 1 and 2; design D4 "Local reach only", D5, D9.4,
 * D26 `runBoardAction`).
 *
 * A local caller's predicate over vault paths (its owner scope) leaves a
 * pledge or an obligation out of the projection. Every action that
 * resolves a projected identity uses the same predicate: an identity the
 * caller's board does not show answers `unknown-target` for `close`,
 * `why` and every other action, before anything is completed or written,
 * and the answer names nothing of the hidden item.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { OWN_STORE } from "../../helpers/own-store.ts";
import type { BoardActionAnswer, BoardActionRequest } from "../../../src/core/board/actions.ts";
import { readBoardFold } from "../../../src/core/board/read.ts";
import { explainItem } from "../../../src/core/board/why.ts";
import { obligationStemRel, showObligation } from "../../../src/core/commitments/obligations.ts";
import { pledgeRel, showPledge } from "../../../src/core/commitments/pledges.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { agentContext, dayFromToday, humanContext, run } from "./fixtures/actions.ts";
import { boardRecords, obligation, pledge, treeState, writeSource } from "./fixtures/projection.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** A store with one pledge and one obligation occurrence due within the lead window. */
function setup(prefix: string) {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  const p = pledge(env.vault, "Send the hidden draft", dayFromToday(2));
  const o = obligation(env.vault, "Pay the hidden rent", "weekly", dayFromToday(1));
  return {
    e: env,
    pledge: { identity: `pledge:${p}`, slug: p, rel: pledgeRel(p) },
    occurrence: {
      identity: `obligation:${o}@${dayFromToday(1)}`,
      slug: o,
      rel: obligationStemRel(o),
    },
  };
}

/** Every file of the store and the vault: what "nothing is written" compares. */
const state = (e: StoreEnv): string[] => [...treeState(e.storeRoot), ...treeState(e.vault)];

/** A context whose predicate refuses the vault path `hidden`. */
const scoped = (hidden: string) => humanContext({ readable: (rel) => rel !== hidden });

function refusalOf(answer: BoardActionAnswer): { code: string | null; leaks: boolean } {
  const text = `${answer.text}\n${JSON.stringify(answer.answer)}`;
  return {
    code: answer.refusal?.code ?? null,
    leaks: ["Send the hidden draft", "Pay the hidden rent", "weekly"].some((t) => text.includes(t)),
  };
}

describe("a hidden item answers unknown-target (review of WP3 and WP5, findings 1 and 2)", () => {
  test("close as done of a hidden obligation occurrence completes nothing and writes no board-done", () => {
    const { e, occurrence } = setup("o2b-scope-close-occurrence-");
    const before = state(e);
    const answer = run(
      e.vault,
      { action: "close", id: occurrence.identity, reason: "done" },
      scoped(occurrence.rel),
    );
    expect(refusalOf(answer)).toEqual({ code: "unknown-target", leaks: false });
    expect(showObligation(e.vault, occurrence.slug)?.nextDue).toBe(dayFromToday(1));
    expect(boardRecords(e.storeRoot, "private")).toEqual([]);
    expect(state(e)).toEqual(before);
  });

  test("close as done of a hidden pledge, by a person and by an agent with evidence, fulfils nothing", () => {
    const { e, pledge: p } = setup("o2b-scope-close-pledge-");
    const before = state(e);
    for (const context of [
      scoped(p.rel),
      agentContext("agent-a", { readable: (rel) => rel !== p.rel }),
    ]) {
      const answer = run(
        e.vault,
        { action: "close", id: p.identity, reason: "done", evidence: "the draft went out" },
        context,
      );
      expect(refusalOf(answer)).toEqual({ code: "unknown-target", leaks: false });
    }
    expect(showPledge(e.vault, { slug: p.slug })?.fulfilled).toBeNull();
    expect(state(e)).toEqual(before);
  });

  test("why of a hidden obligation occurrence or pledge names nothing of it", () => {
    const { e, pledge: p, occurrence } = setup("o2b-scope-why-");
    for (const item of [occurrence, p]) {
      const answer = run(e.vault, { action: "why", id: item.identity }, scoped(item.rel));
      expect(refusalOf(answer)).toEqual({ code: "unknown-target", leaks: false });
    }
    // `explainItem` itself applies the predicate, as the projection does (finding 2).
    const read = readBoardFold(e.vault, { source: OWN_STORE });
    if ("refused" in read) throw new Error("refused");
    const source = {
      fold: read.fold,
      items: [],
      topics: foldTopics([]),
      windows: { doneDays: 7, leadDays: 3 },
      now: new Date(),
      configPath: undefined,
    };
    expect(
      explainItem(e.vault, occurrence.identity, {
        ...source,
        readable: (rel) => rel !== occurrence.rel,
      }),
    ).toEqual({ found: false, identity: occurrence.identity });
    expect(
      explainItem(e.vault, occurrence.identity, { ...source, readable: () => true }),
    ).toMatchObject({ found: true, title: "Pay the hidden rent" });
  });

  test("every other action on a hidden item answers unknown-target before anything is written", () => {
    const { e, pledge: p, occurrence } = setup("o2b-scope-every-action-");
    const before = state(e);
    const requests: ReadonlyArray<Omit<BoardActionRequest, "id">> = [
      { action: "move", column: "doing" },
      { action: "claim" },
      { action: "release" },
      { action: "undo" },
      { action: "accept" },
      { action: "dismiss" },
      { action: "defer", until: dayFromToday(5) },
      { action: "reopen" },
      { action: "edit", title: "Another title" },
      { action: "note", progress: "half way" },
      { action: "ack" },
      { action: "close", reason: "cancelled" },
    ];
    const answers = [occurrence, p].flatMap((item) =>
      requests.map((request) => ({
        action: request.action,
        identity: item.identity,
        ...refusalOf(run(e.vault, { ...request, id: item.identity }, scoped(item.rel))),
      })),
    );
    expect(answers.filter((a) => a.code !== "unknown-target" || a.leaks)).toEqual([]);
    expect(state(e)).toEqual(before);
  });

  test("control: a caller whose predicate admits the items sees, explains and completes them", () => {
    const { e, pledge: p, occurrence } = setup("o2b-scope-control-");
    const open = humanContext({ readable: (rel) => rel === p.rel || rel === occurrence.rel });
    for (const item of [occurrence, p]) {
      expect(run(e.vault, { action: "why", id: item.identity }, open).refusal).toBeNull();
      const closed = run(e.vault, { action: "close", id: item.identity, reason: "done" }, open);
      expect(closed.refusal).toBeNull();
      expect(closed.changed).toEqual([{ identity: item.identity, before: "todo", after: "done" }]);
    }
    expect(showPledge(e.vault, { slug: p.slug })?.fulfilled).not.toBeNull();
    expect(showObligation(e.vault, occurrence.slug)?.nextDue).toBe(dayFromToday(7));
  });
});
