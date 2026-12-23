/**
 * The host view and launch operations the pulse board and its watch
 * service receive from entry code: the human view's pulse page, its two
 * page-host reads, the loader of the board page step of the automatic view
 * pass and the one self-spawn helper for the board's background children.
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";

import { boardHtmlPath, BOARD_HTML_REFRESH_MIN_MS } from "../pages/html-paths.ts";
import {
  discoverConfig,
  PULSE_COMMAND_TIMEOUT_MS,
  PULSE_COMMAND_WINDOW_MS,
  readDeviceId,
  resolveAgentName,
  resolvePulseCommand,
  resolvePulseCommandTimeoutMs,
  resolvePulseCommandWindowMs,
  VIEW_TARGET_HOST,
} from "../config.ts";
import { systemTempRoots } from "../brain/project-identity.ts";
import type { BoardPages } from "../board/index.ts";
import { repositoryRoot, repositoryRootNameBefore } from "../fs/index.ts";
import type {
  BoardPageStep,
  BoardPageStepLoader,
  PulseHostFacts,
  PulsePageOptions,
  PulseQuoteOperations,
  PulseSettingsOperations,
  PulseSnapshot,
  PulseViewOperations,
} from "../pulse/index.ts";
import { pulsePageHost } from "../pages/pulse/watch-state.ts";
import { MissingOperationError } from "../paths/index.ts";
import { processAlive } from "../runtime/process-alive.ts";
import { inspectStore, type StoreHandle } from "../store/store-open.ts";
import { deviceStateDirFor, resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import {
  pulsePageFile,
  pulsePageLocation,
  refreshPulsePage,
  renderPulsePage,
} from "../view/pulse-page.ts";
import { viewWriterOf } from "../view/writer-fold.ts";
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

/**
 * What the board reads of this process and machine. Every value is read when
 * the board asks for it; in the shared process `process.env` is the one of
 * the connection being served.
 */
export const PULSE_HOST_FACTS: PulseHostFacts = Object.freeze({
  env: () => process.env,
  homeDir: () => homedir(),
  tempRoots: systemTempRoots,
  agentName: resolveAgentName,
  deviceId: readDeviceId,
  config: discoverConfig,
  pulseCommand: resolvePulseCommand,
  pulseCommandTimeoutMs: resolvePulseCommandTimeoutMs,
  pulseCommandWindowMs: resolvePulseCommandWindowMs,
  pulseCommandDefaultsMs: Object.freeze({
    timeout: PULSE_COMMAND_TIMEOUT_MS.fallback,
    window: PULSE_COMMAND_WINDOW_MS.fallback,
  }),
  repositoryRoot,
  repositoryRootNameBefore,
  // Loaded when a transcript is looked for: no hook that renders the board needs it.
  claudeSessionRoots: async (input) => {
    const { resolveSessionRootsFor, SESSION_RUNTIME_ID } = await import("../runtime/host-facts.ts");
    return resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, input).map((root) => root.path);
  },
  alive: processAlive,
} satisfies PulseHostFacts);

/**
 * The settings writes of the board's names and order, loaded by the one
 * caller that is about to write a name or the order.
 */
export async function pulseSettingsOperations(context: {
  readonly vault: string | null;
  readonly configPath: string;
}): Promise<PulseSettingsOperations> {
  const { openPolicy } = await import("../brain/policy/index.ts");
  return await openPolicy(context).boardSettings();
}

/**
 * The task board's reading of a session log and its check of a relayed
 * request, loaded by the one caller that is about to look for the owner's
 * words.
 */
export async function pulseQuoteOperations(): Promise<PulseQuoteOperations> {
  const { openBoard } = await import("../board/index.ts");
  const quotes = await openBoard().quotes();
  return {
    checkTurnsQuote: quotes.checkTurnsQuote,
    locateQuote: quotes.locateQuote,
    readSessionTurns: quotes.readSessionTurns,
  };
}

/**
 * What a caller whose board part is best effort says when the board refused
 * a call because an operation was left out: the name of the member on
 * standard error, after `caller`. The caller goes on with everything that
 * does not come from the board, so the defect is seen and costs the board's
 * part alone. Nothing for any other failure. Never throws.
 */
export function noteMissingPulseOperation(caller: string, err: unknown): void {
  if (!(err instanceof MissingOperationError)) return;
  try {
    process.stderr.write(`${caller}: ${err.message}\n`);
  } catch {
    // a closed standard error: the caller still gives its output
  }
}

const PAGE_HOST = pulsePageHost(PULSE_HOST_FACTS);

const OPERATIONS: PulseViewOperations = {
  renderPage: (snapshot: PulseSnapshot) => renderPulsePage(snapshot),
  refreshPage: (store: StoreHandle, options: PulsePageOptions) =>
    refreshPulsePage(store, options, PAGE_HOST),
  viewWriterOf,
  pageFile: pulsePageFile,
  pageLocation: pulsePageLocation,
  launch: HOST_PULSE_LAUNCH,
  servedAddress: PAGE_HOST.servedAddress,
  outdatedServers: PAGE_HOST.outdatedServers,
  boardPage: BOARD_PAGE_LOADER,
  host: PULSE_HOST_FACTS,
};

/** The view and launch operations the pulse board and its watch service receive. */
export const PULSE_VIEW_OPERATIONS: PulseViewOperations = Object.freeze(OPERATIONS);
