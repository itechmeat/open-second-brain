/**
 * The page operations the board actions receive from their caller, and the
 * types and constants their signatures name. The page files implement them;
 * `html-state.ts` exports the builder of the operation set, and the board
 * command and the board tool hand it to the actions as a required input.
 */

import type { ViewTargetHost } from "../paths/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import type { BoardTopicFold } from "./fold-types.ts";
import type { REFUSAL_LOCAL_ONLY, REFUSAL_NEEDS_PRIVATE } from "./constants.ts";
import type { BoardOpenCommand } from "./machine-settings.ts";
import type { BoardReadContext, BoardShowRequest, BoardShown } from "./show-answer.ts";

/** The refusal of a page folder in the vault, the store or the view folder. */
export const REFUSAL_HTML_REFUSED = "html-refused";

/** The stamp of a page that no `open` has stamped yet: older than every reuse window. */
export const NEVER_OPENED = "1970-01-01T00:00:00.000Z";

/**
 * The open stamp: when the page was last opened, with
 * which board and slice, and when an agent's request last started the
 * opener of the page (`html_launched_at`) or of the vault board
 * (`vault_launched_at`), which a failed launch does not take back.
 */
export interface HtmlStamp {
  readonly opened_at: string;
  readonly board: string;
  readonly slice: string;
  readonly html_launched_at?: string;
  readonly vault_launched_at?: string;
}

/** One publication: the board to compute inside the lock, and the write decision. */
export interface BoardHtmlPublish extends BoardShowRequest {
  readonly context: BoardReadContext;
  /** The view target resolution the caller supplies. */
  readonly view: ViewTargetHost;
  /** The machine config the view folder is resolved from; the default one when absent. */
  readonly configPath?: string;
  /**
   * Design D26's `publish(answer, stamp)`: from the answer computed inside
   * the lock and the stamp in place, the stamp to write after the page, or
   * `null` to write nothing.
   */
  decide(
    answer: Readonly<Record<string, unknown>>,
    stamp: HtmlStamp | null,
    shown: BoardShown,
  ): HtmlStamp | null;
  /**
   * The board and slice to compute from the stamp read inside the lock,
   * instead of the publication's own.
   */
  readonly follow?: (stamp: HtmlStamp | null) => BoardShowRequest;
}

/** How long a publication may take. */
export interface BoardHtmlPublishOptions {
  /** The wait for the lock, by default the shared lock budget. */
  readonly waitMs?: number;
  /**
   * The caller's deadline on its own clock (`now`): past it after the
   * projection, or before the staged write, nothing is published (`busy`).
   */
  readonly deadlineMs?: number;
  /** The caller's clock for `deadlineMs`; `Date.now` by default. */
  readonly now?: () => number;
}

/** What a publication did. */
export type BoardHtmlPublication =
  | {
      readonly answer: Readonly<Record<string, unknown>>;
      readonly wrote: boolean;
      readonly stamp: HtmlStamp | null;
    }
  | { readonly busy: true }
  | {
      readonly refused:
        | typeof REFUSAL_LOCAL_ONLY
        | typeof REFUSAL_NEEDS_PRIVATE
        | typeof REFUSAL_HTML_REFUSED;
    };

/** Why a session is not a desktop: a remote shell, or no display. */
export type NoDesktopReason = "remote-shell" | "no-display";

/** The program to start: its argv, the target's placeholder in one of its arguments. */
export interface OpenerProgram {
  readonly argv: ReadonlyArray<string>;
}

/** What an opener did. */
export type OpenResult =
  | { readonly result: "opened"; readonly program: string; readonly note?: "still-running" }
  | { readonly result: "opener-failed"; readonly program: string; readonly reason: string };

/** The page operations the board actions call, supplied by their caller. */
export interface BoardPages {
  /** Rewrite the page with the board and slice of its stamp while it exists. */
  readonly refreshBoardHtml: (
    store: StoreHandle,
    vault: string | null,
    nowMs: number,
    options: BoardHtmlPublishOptions &
      BoardTopicFold & {
        readonly configPath?: string;
        readonly view: ViewTargetHost;
      },
  ) => BoardHtmlPublication | null;
  /** A show's answer, and the page rewritten while it exists. */
  readonly showWithPage: (
    vault: string | null,
    store: StoreHandle,
    request: BoardShowRequest,
    context: BoardReadContext,
    configPath: string | undefined,
    viewTargets: ViewTargetHost,
  ) => Readonly<Record<string, unknown>>;
  /** The one writer of the page. */
  readonly publishBoardHtml: (
    store: StoreHandle,
    vault: string | null,
    publish: BoardHtmlPublish,
    options?: BoardHtmlPublishOptions,
  ) => BoardHtmlPublication;
  /** Change the open stamp alone under the page lock. */
  readonly updateHtmlStamp: (
    store: StoreHandle,
    vault: string | null,
    change: (stamp: HtmlStamp | null) => HtmlStamp | null,
    options: {
      readonly waitMs?: number;
      readonly configPath?: string;
      readonly view: ViewTargetHost;
    },
  ) => boolean;
  /** Whether the board's state folder lies where the publisher refuses the page. */
  readonly boardStateRefused: (
    store: StoreHandle,
    vault: string | null,
    configPath: string | undefined,
    viewTargets: ViewTargetHost,
  ) => boolean;
  /** The page of a store's device state. */
  readonly boardHtmlPath: (store: { readonly deviceStateDir: string }) => string;
  /** Why the session is not a desktop, or `null` when it is one. */
  readonly noDesktopReason: (
    env: Readonly<Record<string, string | undefined>>,
    platform: NodeJS.Platform,
  ) => NoDesktopReason | null;
  /** The program the opening command names, else the platform's opener; `null` for none. */
  readonly openerProgram: (
    command: BoardOpenCommand,
    platform: NodeJS.Platform,
    env: Readonly<Record<string, string | undefined>>,
  ) => OpenerProgram | null;
  /** Start `program` with `target` in place of its placeholder. */
  readonly openTarget: (
    program: OpenerProgram,
    target: string,
    options: {
      readonly runtimePath: string;
      readonly env?: Readonly<Record<string, string | undefined>>;
      readonly platform?: NodeJS.Platform;
      readonly deadlineMs?: number;
    },
  ) => OpenResult;
}
