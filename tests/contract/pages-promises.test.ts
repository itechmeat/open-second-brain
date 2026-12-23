/**
 * What the pages of this machine promise about who may see them, through
 * their door. The remaining promises are held elsewhere and are not repeated
 * here:
 *
 * - a page and its folder are readable by their owner only, and one process
 *   at a time publishes: `tests/core/board/html-publish.test.ts` and
 *   `tests/core/board/html-publish-fence.test.ts`;
 * - the page server answers no request without its token, and refuses a
 *   foreign host: `tests/core/pulse/web-server.test.ts`.
 */
import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { boardHtmlPath, openPages } from "../../src/core/pages/index.ts";
import { withPrivateWithheld } from "../../src/core/store/caller-reach.ts";
import { handle, stampAt, writeAlways } from "../core/board/fixtures/html-publish.ts";
import { card, treeState, writeSource } from "../core/board/fixtures/projection.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

const pages = openPages();
const { publishBoardHtml } = (await pages.boardPage()).boardPages();
const { readPulseWebSettings } = await pages.webSettings();

const FIRST = stampAt("2026-06-19T10:00:00.000Z");
const SECOND = stampAt("2026-06-19T11:00:00.000Z");

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

test("below local reach the board's page is not written, and the one that is there stays", () => {
  env = makeStoreEnv("o2b-pages-promise-");
  writeSource(env.vault);
  card(env.vault, "Renew the lease");
  const { vault, storeRoot } = env;
  const store = handle(storeRoot);
  expect("answer" in publishBoardHtml(store, vault, writeAlways(FIRST), {})).toBe(true);
  expect(readFileSync(boardHtmlPath(store), "utf8")).toContain("Renew the lease");
  const before = treeState(store.deviceStateDir);
  withPrivateWithheld(true, () => {
    expect(publishBoardHtml(store, vault, writeAlways(SECOND), {})).toEqual({
      refused: "local-only",
    });
  });
  expect(treeState(store.deviceStateDir)).toEqual(before);
});

test("without the private partition no page is written", () => {
  env = makeStoreEnv("o2b-pages-no-private-", { partitions: ["shared"] });
  const store = handle(env.storeRoot);
  expect(publishBoardHtml(store, env.vault, writeAlways(FIRST), {})).toEqual({
    refused: "needs-private",
  });
  expect(existsSync(boardHtmlPath(store))).toBe(false);
});

test("the settings of the page server are those of the configuration it is given", () => {
  env = makeStoreEnv("o2b-pages-settings-");
  const open = join(env.parent, "open.yaml");
  const closed = join(env.parent, "closed.yaml");
  writeFileSync(open, "pulse_web: on\npulse_web_bind: 0.0.0.0\n");
  writeFileSync(closed, "pulse_web: off\n");
  // A bind beyond this machine needs a token, and says so.
  expect(readPulseWebSettings(open)).toMatchObject({ enabled: true, token: null });
  expect(readPulseWebSettings(open).refusal).toContain("pulse_web_token");
  expect(readPulseWebSettings(closed)).toMatchObject({ enabled: false, refusal: null });
});
