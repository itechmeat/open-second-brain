import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The quiet questions in the morning brief, only under the option
 * `includePrivateBoard` at local reach, and in none of the brief's other
 * callers (task-board WP12 12.3; design D10.2, L4.4; spec board-reminders
 * "Board content stays out of shared and remote answers"; finding 8 of the
 * first post-cut check). The full digest: `digest-board.test.ts`.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import { runBoardDreamStep } from "../../../src/core/board/dream-step.ts";
import { discoverIdeas } from "../../../src/core/brain/temporal/idea-discovery.ts";
import { buildMorningBrief } from "../../../src/core/brain/temporal/morning-brief.ts";
import { buildProfileDoc } from "../../../src/core/brain/temporal/profile-doc.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { cmdBrainMorningBrief } from "../../../src/cli/brain/verbs/morning-brief.ts";
import { DREAM_MARKER, dreamEnv, onDay, type DreamEnv } from "../board/fixtures/dream.ts";
import { card, writeSource } from "../board/fixtures/projection.ts";
import { briefThrough, verbOutput } from "./fixtures/board-briefs.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: DreamEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.e.cleanup();
  env = undefined;
});

function quietBoard(prefix: string): { d: DreamEnv; ids: string[] } {
  const d = (env = dreamEnv(prefix, { switched: true }));
  writeSource(d.e.vault);
  const ids = [0, 1].map((i) => card(d.e.vault, `Quiet ${DREAM_MARKER} card ${i}`));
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
  setSystemTime();
  return { d, ids };
}

/** What of the cards `text` holds: a title, an identity, or a count of quiet cards. */
function holdsBoard(text: string, ids: ReadonlyArray<string>): string[] {
  const found: string[] = [];
  if (text.includes(DREAM_MARKER)) found.push("title");
  for (const id of ids) if (text.includes(id)) found.push(id);
  if (/quiet cards?/iu.test(text)) found.push("quiet");
  return found;
}

describe("the morning brief (12.3)", () => {
  test("without includePrivateBoard no board item; with it at local reach the questions", () => {
    const { d, ids } = quietBoard("o2b-morning-board-option-");
    const now = new Date();
    const without = buildMorningBrief(
      d.e.vault,
      { policy: testRulePolicy, now, topK: 10 },
      defaultConfigPath(),
    );
    expect(holdsBoard(JSON.stringify(without), ids)).toEqual([]);
    const withBoard = buildMorningBrief(
      d.e.vault,
      { policy: testRulePolicy, now, topK: 10, privateBoard: OWN_STORE },
      defaultConfigPath(),
    );
    for (const id of ids) expect(withBoard.text).toContain(`o2b brain board ack ${id}`);
    expect(withBoard.board?.map((q) => q.identity)).toEqual(ids);
  });

  test("o2b brain morning-brief shows them; brain_brief view=morning over a remote transport does not, over a local one it does", async () => {
    const { d, ids } = quietBoard("o2b-morning-board-surfaces-");
    const cli = (await verbOutput(cmdBrainMorningBrief, ["--vault", d.e.vault])).out;
    for (const id of ids) expect(cli).toContain(`o2b brain board ack ${id}`);
    const remote = await briefThrough(d.e, TRANSPORT_REACH.remote, { view: "morning" });
    expect(holdsBoard(JSON.stringify(remote), ids)).toEqual([]);
    const local = await briefThrough(d.e, TRANSPORT_REACH.local, { view: "morning" });
    expect(JSON.stringify(local)).toContain(`o2b brain board ack ${ids[0]!}`);
  });

  test("the profile document and idea discovery hold no card title, identity or count", () => {
    const { d, ids } = quietBoard("o2b-morning-board-callers-");
    const now = new Date();
    const profile = buildProfileDoc(
      d.e.vault,
      { policy: testRulePolicy, now },
      defaultConfigPath(),
    );
    expect(holdsBoard(JSON.stringify(profile), ids)).toEqual([]);
    for (const withholdsPrivate of [false, true]) {
      const ideas = discoverIdeas(
        d.e.vault,
        { policy: testRulePolicy, now, withholdsPrivate },
        defaultConfigPath(),
      );
      expect(holdsBoard(JSON.stringify(ideas), ids)).toEqual([]);
    }
  });
});
