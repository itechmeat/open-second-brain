/**
 * The board's shared settings: the eleven `board.*` keys with their
 * defaults and ranges (design D14 of the task-board change).
 *
 * A leaf of the policy module, below both readers: the board vocabulary
 * (`board/constants.ts`) re-exports these names, and the settings-names
 * registry (`settings-names.ts`) reads the keys from here, so the
 * settings registry need not reach up into the board for a vocabulary
 * table. Where D14 names no range, an integer setting is a positive
 * integer, as the topic day settings are.
 */

/** One shared setting of the board. */
export interface BoardSetting {
  readonly key: string;
  readonly default: string | number;
  /** The allowed values of a switch. */
  readonly values?: ReadonlyArray<string>;
  /** The inclusive range of an integer. */
  readonly min?: number;
  readonly max?: number;
}

const SWITCH = Object.freeze(["on", "off"]);

/** The eleven shared settings of design D14 with their defaults and ranges. */
export const BOARD_SETTINGS: ReadonlyArray<BoardSetting> = Object.freeze([
  { key: "board.capture", default: "on", values: SWITCH },
  { key: "board.session_cards", default: 3, min: 0, max: 3 },
  { key: "board.vault_board", default: "off", values: SWITCH },
  { key: "board.vault_notes", default: "on", values: SWITCH },
  { key: "board.vault_cap", default: 300, min: 50, max: 1000 },
  { key: "board.obligation_lead_days", default: 7, min: 1 },
  { key: "board.due_soon_days", default: 3, min: 1 },
  { key: "board.inbox_expiry_days", default: 30, min: 1 },
  { key: "board.quiet_days", default: 30, min: 1 },
  { key: "board.done_window_days", default: 14, min: 1 },
  { key: "board.trigger_daily_cap", default: 3, min: 1 },
]);

/** The default of `board.inbox_expiry_days`, the fold's expiry threshold when none is given. */
export const BOARD_INBOX_EXPIRY_DAYS_DEFAULT = 30;
