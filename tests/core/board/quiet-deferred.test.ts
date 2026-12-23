import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The quiet question on a card deferred until a condition (change
 * task-board; design D8 "Quiet cards"; spec board-dream): a deferred card
 * can be neither deferred again nor closed (a close is refused until it is
 * back), so its question offers keep (`ack`) and bring back (`reopen`)
 * only; the question on a card in a column is unchanged (keep, defer,
 * close). The full digest, the morning brief and the session-start notice
 * say so, and the command offered for the deferred card is accepted.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import { quietCardQuestions, runBoardDreamStep } from "../../../src/core/board/dream-step.ts";
import { pendingDreamDigest } from "../../../src/core/delivery/digest-brief.ts";
import { renderDigest } from "../../helpers/topic-review.ts";
import { buildMorningBrief } from "../../../src/core/brain/temporal/morning-brief.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { humanContext, ok } from "./fixtures/actions.ts";
import { dreamEnv, onDay, type DreamEnv } from "./fixtures/dream.ts";
import { card, writeSource } from "./fixtures/projection.ts";
import { runBoardAction } from "../../../src/core/board/actions.ts";
import { storePagesIn } from "../../../src/core/rules/memory-pages.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: DreamEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.e.cleanup();
  env = undefined;
});

/** A To do card and a card deferred until a condition, both quiet on day 31. */
function quietPair(prefix: string): { d: DreamEnv; todo: string; deferred: string } {
  const d = (env = dreamEnv(prefix, { switched: true }));
  writeSource(d.e.vault);
  const todo = card(d.e.vault, "Sort the photos");
  const deferred = card(d.e.vault, "Fix the fence");
  ok(d.e.vault, { action: "defer", id: deferred, condition: "the parts arrive" }, humanContext());
  runBoardDreamStep({
    topics: BOARD_TOPICS,
    dream: TEST_DREAM,
    boardHost: BOARD_HOST,
    place: testPlace(),
    vault: d.e.vault,
    store: d.store(),
    nowMs: onDay(31).getTime(),
    owned: true,
  });
  return { d, todo, deferred };
}

/** The `- ` line of the quiet section of `text` naming `id`. */
const lineOf = (text: string, id: string): string =>
  text.split("\n").find((line) => line.startsWith("- ") && line.includes(id)) ?? "";

describe("the quiet question on a card deferred until a condition", () => {
  test("offers keep and bring back, and neither defer nor close; a card in a column keeps keep, defer and close", () => {
    const { d, todo, deferred } = quietPair("o2b-quiet-deferred-q-");
    const questions = quietCardQuestions(d.e.vault, {
      source: OWN_STORE,
      reach: TRANSPORT_REACH.local,
      now: new Date(),
    });
    const of = (id: string) => questions.find((q) => q.identity === id)!;
    expect(of(deferred)).toEqual({
      identity: deferred,
      title: "Fix the fence",
      keep: `o2b brain board ack ${deferred}`,
      reopen: `o2b brain board reopen ${deferred}`,
    });
    expect(Object.keys(of(todo)).toSorted()).toEqual(
      ["close", "defer", "identity", "keep", "title"].toSorted(),
    );
  });

  test("the full digest and the morning brief name keep and bring back for the deferred card, keep, defer and close for the other", () => {
    const { d, todo, deferred } = quietPair("o2b-quiet-deferred-texts-");
    const digest = renderDigest(
      d.e.vault,
      { boardStore: OWN_STORE, policy: testRulePolicy, storePagesIn, format: "markdown" },
      defaultConfigPath(),
    ).content;
    const brief = buildMorningBrief(
      d.e.vault,
      { policy: testRulePolicy, now: new Date(), topK: 10, privateBoard: OWN_STORE },
      defaultConfigPath(),
    ).text;
    for (const text of [digest, brief]) {
      expect(lineOf(text, deferred)).toBe(
        `- ${deferred}: keep \`o2b brain board ack ${deferred}\`, bring back \`o2b brain board reopen ${deferred}\``,
      );
      expect(lineOf(text, todo)).toMatch(
        new RegExp(`^- ${todo}: keep \`[^\`]+\`, defer \`[^\`]+\`, close \`[^\`]+\`$`, "u"),
      );
    }
  });

  test("the session-start notice says what a deferred card is asked, and names its bring-back command", () => {
    const { d, deferred } = quietPair("o2b-quiet-deferred-notice-");
    const lines = pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, {
      source: OWN_STORE,
    })!.text.split("\n");
    expect(lines[0]).toBe(
      "Quiet cards on the board: 2 (keep, defer or close each; keep or bring back a deferred one)",
    );
    expect(lines).toContain(
      `- keep ${deferred}: o2b brain board ack ${deferred}, or bring back: o2b brain board reopen ${deferred}`,
    );
  });

  test("the bring-back command the question offers is accepted, the close it no longer offers is refused", () => {
    const { d, deferred } = quietPair("o2b-quiet-deferred-run-");
    const close = runBoardAction(
      d.e.vault,
      { action: "close", id: deferred, reason: "cancelled" },
      humanContext(),
    );
    expect(close.refusal).not.toBeNull();
    const back = runBoardAction(d.e.vault, { action: "reopen", id: deferred }, humanContext());
    expect(back.refusal).toBeNull();
  });
});
