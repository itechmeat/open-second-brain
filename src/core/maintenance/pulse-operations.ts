/**
 * The host view and launch operations the pulse board and its watch
 * service receive from entry code: the human view's pulse page, its two
 * page-host reads, the host values the view reads, the loader of the board page step of the automatic view
 * pass and the one self-spawn helper for the board's background children.
 */

import { existsSync } from "node:fs";

import { boardHtmlPath, BOARD_HTML_REFRESH_MIN_MS } from "../pages/html-paths.ts";
import {
  readDeviceId,
  resolveAgentName,
  resolveVault,
  resolveViewTarget,
  VIEW_TARGET_HOST,
} from "../config.ts";
import type { BoardPages } from "../board/board-pages.ts";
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
import type { ViewPassHost } from "../view/index.ts";
import { HOST_PULSE_LAUNCH } from "./detached-launcher.ts";

/**
 * The board page step around the publisher `refreshBoardHtml` of
 * `html-state.ts`, for a caller that holds the loaded publisher.
 */
export function boardPageStep(refreshBoardHtml: BoardPages["refreshBoardHtml"]): BoardPageStep {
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
 * page: a pass without a page loads nothing.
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
      return boardPageStep(boardPages().refreshBoardHtml);
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      return boardPageStep(() => {
        throw failure;
      });
    }
  },
};

/**
 * The values of the host an automatic pass of the view and the pulse page
 * read, each at the point that needs it: functions only, no value of a vault.
 */
export const VIEW_PASS_HOST: ViewPassHost = Object.freeze({
  deviceId: (configPath?: string) => readDeviceId(configPath),
  vault: (configPath?: string) => resolveVault(configPath),
  agent: (configPath?: string) => resolveAgentName(configPath),
  viewTarget: resolveViewTarget,
  viewTargetHost: VIEW_TARGET_HOST,
});

const PAGE_HOST = { ...pulsePageHost(), ...VIEW_PASS_HOST };

const OPERATIONS: PulseViewOperations = {
  renderPage: (snapshot: PulseSnapshot) => renderPulsePage(snapshot),
  refreshPage: (store: StoreHandle, options: PulsePageOptions) =>
    refreshPulsePage(store, options, PAGE_HOST),
  pageFile: (store, configPath) => pulsePageFile(store, VIEW_PASS_HOST, configPath),
  pageLocation: (store, configPath) => pulsePageLocation(store, VIEW_PASS_HOST, configPath),
  launch: HOST_PULSE_LAUNCH,
  servedAddress: PAGE_HOST.servedAddress,
  outdatedServers: PAGE_HOST.outdatedServers,
  boardPage: BOARD_PAGE_LOADER,
};

/** The view and launch operations the pulse board and its watch service receive. */
export const PULSE_VIEW_OPERATIONS: PulseViewOperations = Object.freeze(OPERATIONS);
