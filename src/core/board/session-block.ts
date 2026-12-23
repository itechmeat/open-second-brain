/**
 * The ready titles a session start shows (change task-board, WP11; design
 * D10, L1 to L4, Limits 2 and 24; spec board-reminders "Session start
 * shows up to three ready titles", "Board content stays out of shared and
 * remote answers").
 *
 * {@link boardSessionBlock} gives the block, or `""` when there is none:
 *
 *  1. **Refusals first.** Inside a caller's scope below local reach, on a
 *     store without the private partition and on a machine with no store,
 *     `""` before anything is read (L2, L3).
 *  2. **This device's board only.** One read of this device's `board`
 *     shards (`readBoardFold`, L1); a read that is not whole gives `""`, so
 *     a card the unread part closed is never shown as ready. The session
 *     start hook hands this block and the quiet questions of its notice one
 *     source of the board ({@link sessionBoardSource}, lead ruling on the
 *     report of WP12, item 4): the board is read at the first of them that
 *     can show something, and that read is shared; where neither can, it is
 *     not read at all (lead ruling on the hook cost report of WP20, item 1).
 *  3. **Ready cards of the session's project.** A card in To do (a
 *     deferred card whose date has come counts in the column it had), with
 *     no `waiting_for` and no open child, whose project is the session's
 *     (`sameProject`); a card without a project is never shown in a
 *     project session, and a session with no project shows nothing. In the
 *     ready order (`readyOrder`), at most `board.session_cards` of them
 *     (three by default and at most).
 *  4. **Titles only, as data.** Each title is one line (line breaks, tabs
 *     and control and format characters dropped) and cut to
 *     {@link SESSION_TITLE_MAX_CHARS} characters for this block only: the
 *     card keeps its whole title. The titles sit inside one
 *     untrusted-content fence of the origin {@link BOARD_READY_ORIGIN},
 *     whose body `fenceUntrustedContent` neutralises (a closing tag of the
 *     fence or of the host's wrapper inside a title is escaped), under the
 *     heading {@link BOARD_READY_HEADING}. No identity, due date or
 *     evidence. The whole block is at most `maxChars` (default
 *     {@link SESSION_BLOCK_MAX_CHARS}); titles are dropped from the end
 *     until it fits, and none fitting gives `""`.
 *
 * Nothing here writes anything.
 */

import { fenceUntrustedContent } from "../text/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import type { StoreHandle } from "../store/store-open.ts";
import {
  COLUMN_TODO,
  STATE_DEFERRED,
  BOARD_READY_HEADING,
  BOARD_READY_ORIGIN,
  SESSION_BLOCK_MAX_CHARS,
} from "./constants.ts";
import type { BoardCard, BoardTopicFold } from "./fold-types.ts";
import { sameProject } from "./project.ts";
import {
  boardHeld,
  boardStoreOf,
  boardTopicFoldOf,
  configuredBoardStore,
  readBoardFold,
  requireBoardStoreChoice,
  requireBoardStoreSource,
  type BoardRead,
  type BoardStoreChoice,
  type BoardStoreSource,
} from "./read.ts";
import { readyOrder } from "./ready.ts";

/** A title is cut to this many characters in the block (the card keeps its title). */
export const SESSION_TITLE_MAX_CHARS = 120;
/** The most titles a block holds, whatever `board.session_cards` says. */
export const SESSION_CARDS_MAX = 3;
const SETTING_SESSION_CARDS = "board.session_cards";

/** One read of this device's board on the store whose board a session start may show. */
export interface SessionBoard {
  readonly store: StoreHandle;
  readonly read: BoardRead;
}

/**
 * The board a session start may show, not read yet: its store, and the one
 * read of this device's board on it, made at the first call of `readOnce`
 * and given again at every later one; `null` when that read is refused or
 * fails.
 */
export interface SessionBoardSource extends BoardTopicFold {
  readonly store: StoreHandle;
  readonly readOnce: () => SessionBoard | null;
}

export type BoardSessionBlockOptions = BoardStoreChoice & {
  /** The session's project key; `null` for none (no block). */
  readonly project: string | null;
  readonly now: Date;
  /**
   * The caller's read of this device's board on `store`, asked for only once
   * the block has a project and a count above 0 (`null`: no read to show);
   * read here when absent.
   */
  readonly read?: () => BoardRead | null;
  /** The room the block may take, at most {@link SESSION_BLOCK_MAX_CHARS}. */
  readonly maxChars?: number;
  /** How the host measures the block (UTF-16 code units by default). */
  readonly measure?: (text: string) => number;
};

/** `board.session_cards` of the store's shared settings, three when unset or unreadable. */
function sessionCards(store: StoreHandle): number {
  if (!store.partitions.has("shared")) return SESSION_CARDS_MAX;
  const settings = foldSettings(
    readStreamRecords(store.root, "shared", { stream: "settings" }).records,
  );
  const value = Number(settingValue(settings, SETTING_SESSION_CARDS));
  return Number.isInteger(value) && value >= 0
    ? Math.min(value, SESSION_CARDS_MAX)
    : SESSION_CARDS_MAX;
}

/**
 * One line of a title: no line break, tab, control or format character; at
 * most 120 characters; every `<` and `>` escaped, so no tag of any wrapper
 * (the fence's own, or a host's such as `</system-reminder>`) survives in a
 * title (lead ruling on the report of WP11, item 4).
 */
export function boardTitleLine(title: string): string {
  const flat = title
    .replace(/[\r\n\t\u2028\u2029]+/gu, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim();
  // Cut for this block only, by code points so no surrogate pair is split;
  // escaped after the cut, so no entity is split.
  const cut = [...flat].slice(0, SESSION_TITLE_MAX_CHARS).join("").trimEnd();
  return cut.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** Whether `card` is ready in To do on `today` (design D4 "Ready"). */
function readyCard(card: BoardCard, today: string): boolean {
  if (card.into !== null) return false;
  const column =
    card.state === STATE_DEFERRED
      ? card.deferUntil !== null && card.deferUntil <= today
        ? (card.before ?? COLUMN_TODO)
        : null
      : card.column;
  return column === COLUMN_TODO && card.waitingFor === null && card.openChildren.length === 0;
}

/**
 * The store whose board a session start may show (item 1): `null` inside a
 * caller's scope below local reach, before anything is read, and on a
 * machine with no store or without the private partition. A caller asks it
 * before it resolves the session's project, so no git probe runs where the
 * board is not held.
 */
export function boardSessionStore(source: BoardStoreSource): StoreHandle | null {
  requireBoardStoreSource(source, "boardSessionStore", ["look"]);
  if (privateWithheld()) return null;
  return heldOf(configuredBoardStore(source));
}

const heldOf = (store: StoreHandle | null): StoreHandle | null =>
  store !== null && boardHeld(store) ? store : null;

/**
 * The store whose board a session start may show, with the board on it read
 * only when first asked for ({@link SessionBoardSource}), or `null` where
 * {@link boardSessionStore} gives no store; `null` too when the store cannot
 * be looked at. Nothing of the board is read here. Throws only the refusal
 * of a source that lacks a function.
 */
export function sessionBoardSource(
  vault: string | null,
  source: BoardStoreSource,
): SessionBoardSource | null {
  requireBoardStoreSource(source, "sessionBoardSource", ["look"]);
  try {
    const store = boardSessionStore(source);
    if (store === null) return null;
    let made: SessionBoard | null | undefined;
    const readOnce = (): SessionBoard | null => {
      if (made !== undefined) return made;
      try {
        const read = readBoardFold(vault, { source, store });
        made = "refused" in read ? null : { store, read };
      } catch {
        made = null;
      }
      return made;
    };
    return { store, readOnce, foldTopics: source.foldTopics };
  } catch {
    return null;
  }
}

/** The block of up to three ready titles of `options.project` (see the module docblock). */
export function boardSessionBlock(vault: string | null, options: BoardSessionBlockOptions): string {
  requireBoardStoreChoice(options, "boardSessionBlock");
  if (privateWithheld()) return "";
  const store = boardStoreOf(options);
  if (store === null || !boardHeld(store)) return "";
  if (options.project === null) return "";
  const count = sessionCards(store);
  if (count === 0) return "";
  const read =
    options.read === undefined
      ? readBoardFold(vault, { store, foldTopics: boardTopicFoldOf(options) })
      : options.read();
  if (read === null || "refused" in read || read.unreadable.length > 0) return "";
  const today = options.now.toISOString().slice(0, 10);
  const project = options.project;
  const ready = [...read.fold.cards.values()]
    .filter((card) => card.project !== null && sameProject(card.project, project))
    .filter((card) => readyCard(card, today))
    .map((card) => ({
      identity: card.identity,
      due: card.due,
      overdue: card.due !== null && card.due < today,
      createdMs: card.createdMs,
      createdCounter: card.createdCounter,
      title: card.title,
    }))
    .toSorted(readyOrder)
    .slice(0, count);
  const max = Math.min(options.maxChars ?? SESSION_BLOCK_MAX_CHARS, SESSION_BLOCK_MAX_CHARS);
  const measure = options.measure ?? ((text: string) => text.length);
  const lines = ready.map((item) => `- ${boardTitleLine(item.title)}`);
  while (lines.length > 0) {
    const block = `${BOARD_READY_HEADING}\n${fenceUntrustedContent(lines.join("\n"), BOARD_READY_ORIGIN)}`;
    if (measure(block) <= max) return block;
    lines.pop();
  }
  return "";
}
