/**
 * One read of the task board and one render of the human view look at the
 * store and fold the settings as often for nine entries as for two: no step
 * asks again for each entry. (A page of the commitments, a pledge or an
 * obligation, is parsed by its own module with a look of its own, so none is
 * seeded here.)
 */
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { join } from "node:path";

import { openView } from "../../../src/core/view/index.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";
import { countOpens, countReads, RACY_WINDOW_PASSED_MS } from "../../helpers/read-counter.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { seedPreference } from "../view/fixtures/seed.ts";
import { dreamEnv, type DreamEnv } from "./fixtures/dream.ts";
import { card, localBoard, writeSource } from "./fixtures/projection.ts";

const { runViewPass } = await openView().pass();

const LOOK = "/store.json";

let d: DreamEnv | undefined;
afterEach(() => {
  setSystemTime();
  d?.e.cleanup();
  d = undefined;
});

/** How often `run` looks at the store and reads its settings, with every stamp settled. */
function asked(run: () => void): { readonly looks: number; readonly settings: number } {
  setSystemTime(Date.now() + RACY_WINDOW_PASSED_MS);
  const looks = countOpens(LOOK, run);
  const reads = countReads();
  try {
    run();
  } finally {
    reads.stop();
  }
  return { looks, settings: reads.counts.settingsShards };
}

function setup(prefix: string): DreamEnv {
  d = dreamEnv(prefix);
  writeSource(d.e.vault);
  return d;
}

function seed(env: DreamEnv, from: number, to: number): void {
  for (let i = from; i < to; i += 1) {
    card(env.e.vault, `Card ${i}`);
    seedPreference(env.store(), Date.now() + i, `pref-r${i}`, {
      principle: `Rule ${i}.`,
      status: "confirmed",
    });
  }
}

test("a read of the board", () => {
  const env = setup("o2b-board-looks-");
  const read = (): void => void localBoard(env.e.vault);
  seed(env, 0, 2);
  read();
  const few = asked(read);
  seed(env, 2, 9);
  read();
  expect(few.looks).toBeGreaterThan(0);
  expect(asked(read)).toEqual(few);
});

test("a render of the view that changes no page", () => {
  const env = setup("o2b-view-looks-");
  const store = env.store();
  claimViewWriter(store, { agent: "t" });
  const render = (): void => {
    const report = runViewPass(store, {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: join(env.e.parent, "pages"),
      vault: env.e.vault,
      agent: "t",
    });
    expect(["rendered", "waiting-for-claim"]).toContain(report.status);
  };
  seed(env, 0, 2);
  for (let i = 0; i < 3; i += 1) render();
  const few = asked(render);
  seed(env, 2, 9);
  for (let i = 0; i < 3; i += 1) render();
  expect(asked(render)).toEqual(few);
});
