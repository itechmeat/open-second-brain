/**
 * FROZEN COPY of the 2.2.0 release (design D12): the constants of the pulse
 * board exactly as a machine still on 2.2.0 runs it, kept for the test of
 * an updated machine beside it (`tests/core/pulse/beside-220.test.ts`).
 * Only the import paths differ from the released file; never change it.
 */

/**
 * Names and limits of the pulse board (design D1, D2, D8, D13;
 * `FORMAT.md` "Pulse board"): the stream, its record kinds, the
 * refusal reasons of a board call, the text limits, the retention and
 * stale times, and the device-local files and locks of the board.
 *
 * A leaf: it imports nothing, so every pulse module and the view's
 * page writer can share it without an import cycle.
 */

/** The store stream of the board, written in `shared` only. */
export const PULSE_STREAM = "pulse";

export const PULSE_SLOT_KIND = "pulse-slot";
export const PULSE_ITEM_KIND = "pulse-item";
export const PULSE_NUMBER_KIND = "pulse-number";
export const PULSE_EDIT_KIND = "pulse-edit";
export const PULSE_STATE_KIND = "pulse-state";
export const PULSE_ANSWER_KIND = "pulse-answer";
export const PULSE_REOPEN_KIND = "pulse-reopen";
export const PULSE_LINES_KIND = "pulse-lines";
export const PULSE_CHECKPOINT_KIND = "pulse-checkpoint";
export const PULSE_ARCHIVE_KIND = "pulse-archive";

/** Every record kind of the `pulse` stream (design D2). */
export const PULSE_RECORD_KINDS = Object.freeze([
  PULSE_SLOT_KIND,
  PULSE_ITEM_KIND,
  PULSE_NUMBER_KIND,
  PULSE_EDIT_KIND,
  PULSE_STATE_KIND,
  PULSE_ANSWER_KIND,
  PULSE_REOPEN_KIND,
  PULSE_LINES_KIND,
  PULSE_CHECKPOINT_KIND,
  PULSE_ARCHIVE_KIND,
] as const);
export type PulseRecordKind = (typeof PULSE_RECORD_KINDS)[number];

/** The kinds of an item. */
export const PULSE_ITEM_KINDS = Object.freeze([
  "question",
  "approval",
  "action",
  "notice",
] as const);
export type PulseItemKind = (typeof PULSE_ITEM_KINDS)[number];

/** Whether the agent of an item stopped (`blocked`) or goes on meanwhile. */
export const PULSE_WAITING = Object.freeze(["blocked", "continuing"] as const);
export type PulseWaiting = (typeof PULSE_WAITING)[number];

/** The four states of an item's current round. */
export const PULSE_STATES = Object.freeze(["open", "answered", "done", "withdrawn"] as const);
export type PulseState = (typeof PULSE_STATES)[number];

/** The two states a close record sets. */
export const PULSE_CLOSE_STATES = Object.freeze(["done", "withdrawn"] as const);
export type PulseCloseState = (typeof PULSE_CLOSE_STATES)[number];

/** Why a `pulse-archive` record took an item off the board. */
export const PULSE_ARCHIVE_REASONS = Object.freeze(["retention", "checkpoint"] as const);
export type PulseArchiveReason = (typeof PULSE_ARCHIVE_REASONS)[number];

/** The authorities a board record carries: `agent` from the tool, `human` from the verb. */
export const PULSE_AUTHORITIES = Object.freeze(["human", "agent"] as const);
export type PulseAuthority = (typeof PULSE_AUTHORITIES)[number];

/** The refusal reasons of a board call, a closed list (design D8). */
export const PULSE_REFUSAL_REASONS = Object.freeze([
  "not-on-store",
  "child-session",
  "no-group",
  "busy",
  "incomplete-read",
  "invalid",
  "unknown-number",
  "other-project",
  "not-closed",
  "closed",
] as const);
export type PulseRefusalReason = (typeof PULSE_REFUSAL_REASONS)[number];

/** The outcomes of an accepted change (design D8). */
export const PULSE_OUTCOMES = Object.freeze(["recorded", "updated", "already_recorded"] as const);
export type PulseOutcome = (typeof PULSE_OUTCOMES)[number];

/** The actions of a write's changes. */
export const PULSE_ACTIONS = Object.freeze([
  "raise",
  "edit",
  "close",
  "withdraw",
  "reopen",
  "checkpoint",
] as const);
export type PulseAction = (typeof PULSE_ACTIONS)[number];

/** Text limits, in Unicode code points (spec "Item texts are bounded"). */
export const PULSE_SUMMARY_MAX = 400;
export const PULSE_DETAILS_MAX = 1500;
export const PULSE_ANSWER_MAX = 1500;
/**
 * The largest file the verb's `--text-file` reads, in bytes: an answer of
 * at most {@link PULSE_ANSWER_MAX} code points, at most four bytes each
 * in UTF-8, and a final line break (`\r\n`).
 */
export const PULSE_TEXT_FILE_MAX_BYTES = PULSE_ANSWER_MAX * 4 + 2;
export const PULSE_MEANWHILE_MAX = 200;
export const PULSE_REASON_MAX = 400;
/** A checkpoint label, on a close or declared. */
export const PULSE_LABEL_MAX = 60;
/** One work line. */
export const PULSE_LINE_MAX = 200;
/** Most `recent` and most `next` work lines. */
export const PULSE_LINES_MAX = 3;
/** Most changes of one write and most numbers of one read. */
export const PULSE_BATCH_MAX = 20;
/** The longest fenced code block of details, in lines. */
export const PULSE_CODE_LINES_MAX = 20;
/** The largest table of details: rows (the header counted) and columns. */
export const PULSE_TABLE_ROWS_MAX = 10;
export const PULSE_TABLE_COLUMNS_MAX = 6;

/** An item key: lower-case letters, digits and hyphens, at most 64. */
export const PULSE_KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** How long a closed item stays when its close names no retention: seven days. */
export const PULSE_DEFAULT_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** How long an item's author may stay silent before the item is marked stale: three days. */
export const PULSE_STALE_MS = 3 * 24 * 60 * 60 * 1000;

/** Most characters of the session start block, in the host's measure (design D11). */
export const PULSE_BLOCK_CHARS = 400;
/** The preview budget of `brain_pulse`'s answer, in characters (design D8). */
export const PULSE_PREVIEW_BUDGET = 6000;
/** Most items in a compact listing of one group (design D8). */
export const PULSE_COMPACT_ITEMS = 15;
/** Summaries in a compact listing are cut to this many characters. */
export const PULSE_COMPACT_SUMMARY = 120;
/** Owner answers in `replies` are cut to this many characters. */
export const PULSE_REPLY_CHARS = 400;

/** The environment variable that marks a child session (value {@link PULSE_CHILD_ROLE}). */
export const SESSION_ROLE_ENV = "OPEN_SECOND_BRAIN_SESSION_ROLE";
/** The role value of a child session. */
export const PULSE_CHILD_ROLE = "child";

/** The refusal message of a write in a child session (design D12). */
export const CHILD_SESSION_MESSAGE =
  "This session runs as a child session (OPEN_SECOND_BRAIN_SESSION_ROLE=child): it may read " +
  "the pulse board but not write it. Put your question for the owner into your report to " +
  "the session that started you.";

/** The board's folder in the store's device-local state directory. */
export const PULSE_STATE_DIR = "pulse";
/** The snapshot of the folded board, inside {@link PULSE_STATE_DIR}. */
export const PULSE_SNAPSHOT_FILE = "board.json";
/** The schema version of the snapshot. */
export const PULSE_SNAPSHOT_SCHEMA = 1;
/** The board lock: numbers and appends (design D3, D8). */
export const PULSE_WRITE_LOCK = "write";
/** The refresh lock: the diff, the snapshot and the queue (design D5). */
export const PULSE_REFRESH_LOCK = "refresh";
/** The page lock of the view writer (design D6). */
export const PULSE_PAGE_LOCK = "page";
/** How long a hook waits for the refresh lock, in milliseconds (design D5). */
export const PULSE_HOOK_LOCK_BUDGET_MS = 250;
/** A shard of another device is trusted by its stamp once that is this old (design D5). */
export const PULSE_SETTLE_MS = 2000;
/** The change command's queue, inside {@link PULSE_STATE_DIR} (design D7). */
export const PULSE_TRIGGER_PENDING_FILE = "trigger-pending.json";
/** Which change command dispatcher runs, inside {@link PULSE_STATE_DIR}. */
export const PULSE_TRIGGER_STATE_FILE = "trigger-state.json";
/** The change command's log, inside {@link PULSE_STATE_DIR}. */
export const PULSE_TRIGGER_LOG_FILE = "trigger.log";
/** The dispatcher's own error output, inside {@link PULSE_STATE_DIR}; emptied at each start. */
export const PULSE_TRIGGER_ERRORS_FILE = "trigger-run.log";
/** The change command's log keeps this many lines. */
export const PULSE_TRIGGER_LOG_LINES = 200;
/** The schema of the queue and of the change command's document. */
export const PULSE_TRIGGER_SCHEMA = 1;
/** A dispatcher's beat counts as fresh for the window plus the time limit plus this. */
export const PULSE_TRIGGER_GRACE_MS = 30_000;
/**
 * A run stopped at its limit settles at most this long after the stop,
 * even when a process that left the command's group still holds an
 * output pipe.
 */
export const PULSE_COMMAND_SETTLE_MS = 1000;
/** `trigger test` prints this many characters of each output stream. */
export const PULSE_TRIGGER_TEST_OUTPUT_CHARS = 2000;
/** `trigger test` captures at most this many bytes of each output stream. */
export const PULSE_TRIGGER_TEST_BUFFER = 1024 * 1024;
