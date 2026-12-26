/**
 * The host view and launch operations the pulse board and its watch
 * service receive from entry code: the human view's pulse page, its two
 * page-host reads, the writer role, the host values the view reads, the
 * loader of the board page step of the automatic view pass and the one
 * self-spawn helper for the board's background children; and what a render
 * of the human view takes from the pulse board and the task board. The
 * operations of the other modules are loaded through their doors at the
 * point where a caller asks for the record.
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";

import {
  BOARD_HTML_REFRESH_MIN_MS,
  boardHtmlPath,
  openPages,
  pulsePageHost,
} from "../pages/index.ts";
import {
  callerLinkConfigPaths,
  discoverConfig,
  PULSE_COMMAND_TIMEOUT_MS,
  PULSE_COMMAND_WINDOW_MS,
  readDeviceId,
  resolveAgentName,
  resolvePulseCommand,
  resolvePulseCommandTimeoutMs,
  resolvePulseCommandWindowMs,
  resolveVault,
  resolveViewTarget,
  VIEW_TARGET_HOST,
} from "../config.ts";
import type { BoardPages } from "../board/index.ts";
import { repositoryRoot, repositoryRootNameBefore, systemTempRoots } from "../fs/index.ts";
import type {
  BoardPageStep,
  BoardPageStepLoader,
  PulseHostFacts,
  PulseQuoteOperations,
  PulseSettingsOperations,
  PulseViewOperations,
} from "../pulse/index.ts";
import { MissingOperationError } from "../paths/index.ts";
import { processAlive } from "../runtime/index.ts";
import { inspectStore, type StoreHandle } from "../store/store-open.ts";
import { deviceStateDirFor, resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import type {
  ViewBoardOperations,
  ViewPassHost,
  ViewPulseOperations,
  ViewPulsePageOperations,
} from "../view/index.ts";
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
 * What fails here, the store's look or the load, is rethrown by the step's
 * own refresh, inside the guard of the pass, which reports the error it
 * reports for a publisher that fails. An operation left out is the one
 * rejection of the loader: no pass repairs it, so the caller hears its name
 * before the pass.
 */
const BOARD_PAGE_LOADER: BoardPageStepLoader = {
  load: async (configPath) => {
    try {
      const { root } = resolveConfiguredStoreRoot(configPath);
      const found = inspectStore(root);
      if (found === null || readDeviceId(configPath) === null) return null;
      const page = boardHtmlPath({ deviceStateDir: deviceStateDirFor(found.storeId) });
      if (!existsSync(page)) return null;
      const { boardPages } = await openPages().boardPage();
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
      if (error instanceof MissingOperationError) throw error;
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

/**
 * What the board reads of this process and machine. Every value is read when
 * the board asks for it; in the shared process `process.env` is the one of
 * the connection being served.
 */
export const PULSE_HOST_FACTS: PulseHostFacts = Object.freeze({
  env: () => process.env,
  homeDir: () => homedir(),
  tempRoots: systemTempRoots,
  linkConfigPaths: callerLinkConfigPaths,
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
    const { resolveSessionRootsFor, SESSION_RUNTIME_ID } = await import("../runtime/index.ts");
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

const PAGE_HOST = { ...pulsePageHost(PULSE_HOST_FACTS), ...VIEW_PASS_HOST };

/** What the text of the pulse page takes from the board, named one by one. */
async function pulsePageText(): Promise<ViewPulsePageOperations> {
  const { openPulse } = await import("../pulse/index.ts");
  const listing = await openPulse().listing();
  return {
    PULSE_LINE_BREAK_CHARS: listing.PULSE_LINE_BREAK_CHARS,
    PULSE_OUTSIDE_GROUP: listing.PULSE_OUTSIDE_GROUP,
    PULSE_OUTSIDE_ID: listing.PULSE_OUTSIDE_ID,
    PULSE_PAGE_LOCK: listing.PULSE_PAGE_LOCK,
    PULSE_STATE_DIR: listing.PULSE_STATE_DIR,
    PULSE_STRINGS: listing.PULSE_STRINGS,
    orderPulseGroups: listing.orderPulseGroups,
    pulseDetailsBlocks: listing.pulseDetailsBlocks,
    pulseDetailsSpans: listing.pulseDetailsSpans,
    pulseReplaces: listing.pulseReplaces,
    pulseSections: listing.pulseSections,
    pulseShownDeadline: listing.pulseShownDeadline,
    pulseShownName: listing.pulseShownName,
    pulseShownStale: listing.pulseShownStale,
    pulseTally: listing.pulseTally,
    pulseTokenMarks: listing.pulseTokenMarks,
  };
}

/**
 * The view and launch operations the pulse board and its watch service
 * receive, with the page of the human view and the writer role of the topics
 * loaded through their doors. A caller awaits the record before it starts
 * the board's work, which is synchronous and loads nothing.
 */
export async function pulseViewOperations(): Promise<PulseViewOperations> {
  const text = await pulsePageText();
  const viewPage = await (await import("../view/index.ts")).openView().pulsePage();
  const writerRole = await (await import("../topics/index.ts")).openTopics().viewWriter();
  const pageHost = { ...PAGE_HOST, ...text };
  return Object.freeze({
    renderPage: (snapshot) => viewPage.renderPulsePage(snapshot, text),
    refreshPage: (store, options) => viewPage.refreshPulsePage(store, options, pageHost),
    viewWriterOf: (records) => writerRole.foldViewWriter(records).writer,
    pageFile: (store, configPath) => viewPage.pulsePageFile(store, VIEW_PASS_HOST, configPath),
    pageLocation: (store, configPath) =>
      viewPage.pulsePageLocation(store, VIEW_PASS_HOST, configPath),
    launch: HOST_PULSE_LAUNCH,
    servedAddress: PAGE_HOST.servedAddress,
    outdatedServers: PAGE_HOST.outdatedServers,
    boardPage: BOARD_PAGE_LOADER,
    host: PULSE_HOST_FACTS,
  } satisfies PulseViewOperations);
}

/**
 * What a render of the human view takes from the pulse board: the record the
 * board's refresh receives, the text of its page and the members of the
 * groups `fold` and `board` the pages read.
 */
export async function viewRenderPulse(): Promise<ViewPulseOperations> {
  const { openPulse } = await import("../pulse/index.ts");
  const operations = await pulseViewOperations();
  const text = await pulsePageText();
  const pulseFold = await openPulse().groups("fold", "board");
  return Object.freeze({
    ...operations,
    ...text,
    foldPulse: pulseFold.foldPulse,
    isPulseRecordKind: pulseFold.isPulseRecordKind,
    isPulseV2RecordKind: pulseFold.isPulseV2RecordKind,
    readPulseSnapshot: pulseFold.readPulseSnapshot,
    refreshPulse: pulseFold.refreshPulse,
    requirePulseViewOperations: pulseFold.requirePulseViewOperations,
  });
}

/** What a render of the human view takes from the task board: its groups `names` and `view`, named one by one. */
export async function viewRenderBoard(): Promise<ViewBoardOperations> {
  const { openBoard } = await import("../board/index.ts");
  const view = await openBoard().groups("names", "view");
  return Object.freeze({
    BOARD_COLUMNS: view.BOARD_COLUMNS,
    COLUMN_DOING: view.COLUMN_DOING,
    COLUMN_DONE: view.COLUMN_DONE,
    COLUMN_INBOX: view.COLUMN_INBOX,
    COLUMN_TODO: view.COLUMN_TODO,
    COLUMN_WAITING: view.COLUMN_WAITING,
    MARK_CONFLICT: view.MARK_CONFLICT,
    MARK_LOOKS_DONE: view.MARK_LOOKS_DONE,
    boardFamilyNames: view.boardFamilyNames,
    boardItemKey: view.boardItemKey,
    boardNoteName: view.boardNoteName,
    buildBoard: view.buildBoard,
    chooseBoardFamilyNames: view.chooseBoardFamilyNames,
    columnLabel: view.columnLabel,
    entryTaking: view.entryTaking,
    isBoardNoteName: view.isBoardNoteName,
    isProjectPageFileName: view.isProjectPageFileName,
    projectPageName: view.projectPageName,
  });
}
