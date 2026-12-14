/**
 * Names and limits of the pulse board (design D1, D2, D8, D13;
 * `FORMAT.md` "Pulse board"): the stream, its record kinds, the
 * refusal reasons of a board call, the text limits, the retention and
 * stale times, and the device-local files and locks of the board.
 *
 * A leaf: it imports only the line breaks of the store's settings grammar
 * (`../store/setting-grammar.ts`), so every pulse module and the view's
 * page writer can share it without an import cycle.
 */

import { PULSE_LINE_BREAK_CHARS } from "../store/setting-grammar.ts";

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

export const PULSE_PROJECT_KIND = "pulse-project";
export const PULSE_ADOPT_KIND = "pulse-adopt";
export const PULSE_MOVE_KIND = "pulse-move";
export const PULSE_RENAME_KIND = "pulse-rename";
export const PULSE_RAISE_KIND = "pulse-raise";
export const PULSE_TRANSITION_KIND = "pulse-transition";
export const PULSE_RENUMBER_KIND = "pulse-renumber";
export const PULSE_CHECKPOINT_DECLARED_KIND = "pulse-checkpoint-declared";
export const PULSE_ARCHIVE_2_KIND = "pulse-archive-2";
export const PULSE_LINES_SESSION_KIND = "pulse-lines-session";
export const PULSE_SESSION_END_KIND = "pulse-session-end";

/**
 * The record kinds of change pulse-repair (design D12), kept apart from
 * {@link PULSE_RECORD_KINDS}: a 2.2.0 machine folds only that list and
 * skips every other kind silently, so what an updated machine writes as
 * one of these is never rejected, renumbered or overwritten there.
 */
export const PULSE_V2_RECORD_KINDS = Object.freeze([
  PULSE_PROJECT_KIND,
  PULSE_ADOPT_KIND,
  PULSE_RENAME_KIND,
  PULSE_RAISE_KIND,
  PULSE_TRANSITION_KIND,
  PULSE_RENUMBER_KIND,
  PULSE_MOVE_KIND,
  PULSE_CHECKPOINT_DECLARED_KIND,
  PULSE_ARCHIVE_2_KIND,
  PULSE_LINES_SESSION_KIND,
  PULSE_SESSION_END_KIND,
] as const);
export type PulseV2RecordKind = (typeof PULSE_V2_RECORD_KINDS)[number];

/** What a `pulse-transition` does to its item (design D12, D15). */
export const PULSE_TRANSITION_OPS = Object.freeze([
  "edited",
  "closed",
  "withdrawn",
  "reopened",
  "answered",
] as const);
export type PulseTransitionOp = (typeof PULSE_TRANSITION_OPS)[number];

/** Where a project comes from (design D4): a folder associated with the vault, or a repository. */
export const PULSE_PROJECT_ORIGINS = Object.freeze(["association", "repository"] as const);
export type PulseProjectOrigin = (typeof PULSE_PROJECT_ORIGINS)[number];

/** The fixed project id of "Outside projects" (design D4). */
export const PULSE_OUTSIDE_ID = "outside";
/** The letters of "Outside projects", which no project takes (design D1). */
export const PULSE_OUTSIDE_LETTERS = "q";
/**
 * The group of "Outside projects" on the folded board: a name the
 * scoped-rule key rule never gives (it holds a space), so no project and
 * no 2.2.0 group keyed from a folder name is ever this group.
 */
export const PULSE_OUTSIDE_GROUP = "outside projects";
/**
 * A project's letters (design D1): two to four lower-case letters and
 * digits, the last a letter (`o2b`, `2ab`). Ending in a letter keeps a token
 * unambiguous: it splits at its last letter, so `o2b12` is the letters `o2b`
 * and the number 12.
 */
export const PULSE_LETTERS_PATTERN = "[a-z0-9]{1,3}[a-z]";
/** {@link PULSE_LETTERS_PATTERN}, whole. */
export const PULSE_LETTERS_RE = new RegExp(`^${PULSE_LETTERS_PATTERN}$`);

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

/** Who made the change a change-command entry reports: the owner's record, the product itself, or an agent's. */
export const PULSE_CHANGE_ACTORS = Object.freeze(["agent", "owner", "product"] as const);
export type PulseChangeActor = (typeof PULSE_CHANGE_ACTORS)[number];

/** The authorities a board record carries: `agent` from the tool, `human` from the verb. */
export const PULSE_AUTHORITIES = Object.freeze(["human", "agent"] as const);
export type PulseAuthority = (typeof PULSE_AUTHORITIES)[number];

/**
 * The refusal reasons of a board call, a closed list (design D8). The last
 * one is an agent's close or withdrawal of a notice, which only the owner
 * ends (change pulse-notices, design D4): it is judged after the others.
 */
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
  "owner-ends-notice",
] as const);
export type PulseRefusalReason = (typeof PULSE_REFUSAL_REASONS)[number];

/** The outcomes of an accepted change (design D8). */
export const PULSE_OUTCOMES = Object.freeze([
  "recorded",
  "updated",
  "already_recorded",
  "not-recorded",
] as const);
export type PulseOutcome = (typeof PULSE_OUTCOMES)[number];

/**
 * The actions of a write's changes: the six that change an item (an
 * `answer` relays the owner's words on an item named by its id, design
 * D2, D6), a `rename` of the project's letters relayed from the owner
 * (design D3), a `name`, the project's display name relayed from the
 * owner (change pulse-project-names, design D8), and a `checkpoint`.
 */
export const PULSE_ACTIONS = Object.freeze([
  "raise",
  "edit",
  "close",
  "withdraw",
  "reopen",
  "answer",
  "rename",
  "name",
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
/** The owner's words a relayed rename quotes (design D3). */
export const PULSE_QUOTE_MAX = 400;
/**
 * The change text an agent writes with a change of an item (design D15)
 * and with a write that changes the work lines (change pulse-spoken-text):
 * one sentence heard in about ten seconds. The limit binds new writes
 * only: a record a release before stored with a longer text still folds.
 */
export const PULSE_CHANGE_TEXT_MAX = 140;
/**
 * The most code points of a `spoken_text` (change pulse-spoken-ear): one
 * short sentence for the ear, saying that there is an update and what it
 * concerns. A little longer than the change text's, since words stand
 * where digits and names stood. The limit binds new writes only: a record
 * an earlier release stored with up to 200 still folds and is spoken.
 */
export const PULSE_SPOKEN_TEXT_MAX = 160;
/** The recent changes each item of the snapshot keeps, newest last (design D15). */
export const PULSE_DIFF_MAX = 10;
/** One work line. */
export const PULSE_LINE_MAX = 200;
/** Most `recent` and most `next` work lines. */
export const PULSE_LINES_MAX = 3;
/** Most changes of one write and most numbers of one read. */
export const PULSE_BATCH_MAX = 20;
/** A language tag such as `en` or `en-GB`: the shape `owner_language` takes to be recorded as a tag (change pulse-writing-language). */
export const LANGUAGE_TAG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;

/** An item key: lower-case letters, digits and hyphens, at most 64. */
export const PULSE_KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * The one rule of a line break on the board: `\n`, `\r`, a vertical tab, a
 * form feed, U+0085, U+2028 and U+2029, each of which some reader takes
 * for the end of a line. The write check refuses one in a one-line field
 * (`text-shape.ts`), and what a record already holds is collapsed by
 * {@link pulseOneLine} wherever a one-line field is shown (the snapshot,
 * the page's renderer, the prompt hook), so no text of an item ever
 * stands on a line of its own.
 */
export { PULSE_LINE_BREAK_CHARS };

/** A line break of the board's one rule. */
export const PULSE_LINE_BREAK_RE = new RegExp(`[${PULSE_LINE_BREAK_CHARS}]`, "u");

const LINE_BREAK_RUN_RE = new RegExp(`[${PULSE_LINE_BREAK_CHARS}]+`, "gu");

/** `text` with every run of line breaks of the board's one rule made one space. */
export const pulseOneLine = (text: string): string => text.replace(LINE_BREAK_RUN_RE, " ");

/** How long a closed item stays when its close names no retention: seven days. */
export const PULSE_DEFAULT_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** How long an item's author may stay silent before the item is marked stale: three days. */
export const PULSE_STALE_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Most characters of the session start block, in the host's measure
 * (design D11). 400 until the footer gained the ask rule's clause (the
 * pulse ask rule); 470 kept the room the items had. 562 since the line
 * under the header is the one instruction on the language of the board's
 * texts on every board (change pulse-writing-language): 470 and that
 * line with its line break (92 characters, ASCII, so the same in UTF-16
 * units and UTF-8 bytes), so the items keep the room they had.
 */
export const PULSE_BLOCK_CHARS = 562;
/** The fence origin of the text the board hands an agent: the session block and the reply lines. */
export const PULSE_BLOCK_ORIGIN = "pulse-board";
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

/** The board's folder in the store's device-local state directory. */
export const PULSE_STATE_DIR = "pulse";
/** The snapshot of the folded board, inside {@link PULSE_STATE_DIR}. */
export const PULSE_SNAPSHOT_FILE = "board.json";
/**
 * The schema version of the snapshot: 2 since the work lines are kept per
 * session block (design D11); a snapshot of schema 1 is no usable
 * previous snapshot, so the first rebuild is a baseline.
 */
export const PULSE_SNAPSHOT_SCHEMA = 2;
/** The most blocks of work lines a group shows (design D11.4). */
export const PULSE_SESSIONS_SHOWN = 3;
/**
 * The index of spellings (design D5.3), inside {@link PULSE_STATE_DIR}
 * beside the snapshot and written with it; the snapshot itself carries
 * none. The prompt hook reads it only for a prompt with a reply line.
 */
export const PULSE_INDEX_FILE = "spellings.json";
/** The schema version of the index file. */
export const PULSE_INDEX_SCHEMA = 1;
/** The code points of a summary the index keeps; the read of an item keeps the whole. */
export const PULSE_INDEX_SUMMARY = 120;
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
/**
 * The schema of the queue and of the change command's document: 2 since
 * a change carries `token`, `previous_token`, `item`, `id` and `text`
 * (design D15), and the fields `number` and `previous_number` are gone.
 */
export const PULSE_TRIGGER_SCHEMA = 2;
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
/**
 * The wake channel of the watch service, inside {@link PULSE_STATE_DIR}
 * (design D13): a named pipe a board write writes one byte to.
 */
export const PULSE_WAKE_FILE = "wake";
/**
 * The marks of the servers whose outdated-server guard refuses, inside
 * {@link PULSE_STATE_DIR} (change stale-session-after-update, design D7.5):
 * one `<pid>.json` per server.
 */
export const PULSE_OUTDATED_SERVERS_DIR = "outdated-servers";
/** Which watch service runs and what it last found, inside {@link PULSE_STATE_DIR} (design D10). */
export const PULSE_WATCH_STATE_FILE = "watch-state.json";
/** The watch service's log, inside {@link PULSE_STATE_DIR} (design D10.4). */
export const PULSE_WATCH_LOG_FILE = "watch.log";
/** The error output of a watch service `o2b brain pulse open` started, inside {@link PULSE_STATE_DIR}. */
export const PULSE_WATCH_ERRORS_FILE = "watch-run.log";
/** The lock of the watch service's start: one service per store and machine. */
export const PULSE_WATCH_LOCK = "watch";
/** The watch service's log keeps this many lines. */
export const PULSE_WATCH_LOG_LINES = 200;
