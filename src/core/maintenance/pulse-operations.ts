/**
 * The host view and launch operations the pulse board and its watch
 * service receive from entry code: the human view's pulse page, its two
 * page-host reads, the loader of the board page step of the automatic view
 * pass and the one self-spawn helper for the board's background children.
 */

import { existsSync } from "node:fs";

import { boardHtmlPath, BOARD_HTML_REFRESH_MIN_MS } from "../pages/html-paths.ts";
import { readDeviceId, VIEW_TARGET_HOST } from "../config.ts";
import type { BoardPages } from "../board/index.ts";
import type { PulseSnapshot } from "../pulse/types.ts";
import type {
  BoardPageStep,
  BoardPageStepLoader,
  PulsePageOptions,
  PulseViewOperations,
} from "../pulse/view-operations.ts";
import { pulsePageHost } from "../pages/pulse/watch-state.ts";
import { inspectStore, type StoreHandle } from "../store/store-open.ts";
import { deviceStateDirFor, resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import {
  pulsePageFile,
  pulsePageLocation,
  refreshPulsePage,
  renderPulsePage,
} from "../view/pulse-page.ts";
import { HOST_PULSE_LAUNCH } from "./detached-launcher.ts";

/** The publisher with the fold of the topics bound to it. */
type BoardPageRefresh = (
  ...args: Parameters<BoardPages["refreshBoardHtml"]> extends [infer S, infer V, infer N, infer O]
    ? [store: S, vault: V, nowMs: N, options: Omit<O, "foldTopics">]
    : never
) => ReturnType<BoardPages["refreshBoardHtml"]>;

/**
 * The board page step around the publisher `refreshBoardHtml` of
 * `html-state.ts`, for a caller that holds the loaded publisher.
 */
export function boardPageStep(refreshBoardHtml: BoardPageRefresh): BoardPageStep {
  return {
    minBudgetMs: BOARD_HTML_REFRESH_MIN_MS,
    pageExists: (store) => existsSync(boardHtmlPath(store)),
    refresh: (input) =>
      refreshBoardHtml(input.store, input.vault, input.now(), {
        ...(input.leftMs !== undefined
          ? { waitMs: input.leftMs, deadlineMs: input.deadlineMs!, now: input.now }
          : {}),
        ...(input.configPath !== undefined ? { configPath: input.configPath } : {}),
        view: VIEW_TARGET_HOST,
      }),
  };
}

/**
 * The loader of the board page step: the entry that starts a dream or worker
 * pass awaits it before the pass. The publisher is loaded by a literal
 * dynamic import, and only when the store the machine config names has a
 * page: a pass without a page loads nothing. The fold of the topics the
 * page is drawn with is loaded beside it.
 *
 * The loader never rejects: what fails here, the store's look or the load,
 * is rethrown by the step's own refresh, inside the guard of the pass, which
 * reports the error it reports for a publisher that fails.
 */
const BOARD_PAGE_LOADER: BoardPageStepLoader = {
  load: async (configPath) => {
    try {
      const { root } = resolveConfiguredStoreRoot(configPath);
      const found = inspectStore(root);
      if (found === null || readDeviceId(configPath) === null) return null;
      const page = boardHtmlPath({ deviceStateDir: deviceStateDirFor(found.storeId) });
      if (!existsSync(page)) return null;
      const { boardPages } = await import("../pages/html-state.ts");
      const { openTopics } = await import("../topics/index.ts");
      const topics = await openTopics().fold();
      const { refreshBoardHtml } = boardPages();
      return boardPageStep((store, vault, nowMs, options) =>
        refreshBoardHtml(store, vault, nowMs, {
          ...options,
          foldTopics: topics.foldTopics,
        }),
      );
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      return boardPageStep(() => {
        throw failure;
      });
    }
  },
};

const PAGE_HOST = pulsePageHost();

const OPERATIONS: PulseViewOperations = {
  renderPage: (snapshot: PulseSnapshot) => renderPulsePage(snapshot),
  refreshPage: (store: StoreHandle, options: PulsePageOptions) =>
    refreshPulsePage(store, options, PAGE_HOST),
  pageFile: pulsePageFile,
  pageLocation: pulsePageLocation,
  launch: HOST_PULSE_LAUNCH,
  servedAddress: PAGE_HOST.servedAddress,
  outdatedServers: PAGE_HOST.outdatedServers,
  boardPage: BOARD_PAGE_LOADER,
};

/** The view and launch operations the pulse board and its watch service receive. */
export const PULSE_VIEW_OPERATIONS: PulseViewOperations = Object.freeze(OPERATIONS);
