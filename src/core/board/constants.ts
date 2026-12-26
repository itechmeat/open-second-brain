/**
 * The board's one vocabulary (change task-board, design D2, D3, D14, D26).
 *
 * Columns, history states, close reasons, origin kinds, record kinds and
 * every other closed list of the board live here, so every surface takes
 * these names from one place (spec board-cards "Columns and history
 * states come from one vocabulary"). A census
 * (`tests/core/board/vocabulary.test.ts`) finds no whole string literal
 * equal to a column, a history state or a column label in any other board
 * module: they use the named constants below.
 *
 * A leaf module: it loads no other file, so a command or tool table and a
 * hook read these names without the actions, the slices or the renderers.
 */
import type { TopicMilestoneDoneKind, TopicStream } from "../topics/index.ts";

/** The store stream every board record is written to (design D1). */
export const BOARD_STREAM = "board";

export const COLUMN_INBOX = "inbox";
export const COLUMN_TODO = "todo";
export const COLUMN_DOING = "doing";
export const COLUMN_WAITING = "waiting";
export const COLUMN_DONE = "done";

/** The five columns, in board order. */
export const BOARD_COLUMNS = Object.freeze([
  COLUMN_INBOX,
  COLUMN_TODO,
  COLUMN_DOING,
  COLUMN_WAITING,
  COLUMN_DONE,
] as const);
export type BoardColumn = (typeof BOARD_COLUMNS)[number];

/** The three columns an accepted, open card moves among. */
export const OPEN_COLUMNS: ReadonlyArray<BoardColumn> = Object.freeze([
  COLUMN_TODO,
  COLUMN_DOING,
  COLUMN_WAITING,
]);

export const STATE_DEFERRED = "deferred";
export const STATE_CANCELLED = "cancelled";
export const STATE_DISMISSED = "dismissed";
export const STATE_SUPERSEDED = "superseded";
export const STATE_MERGED = "merged";
export const STATE_EXPIRED = "expired";

/** History states: never a column (design D3.1). */
export const BOARD_HISTORY_STATES = Object.freeze([
  STATE_DEFERRED,
  STATE_CANCELLED,
  STATE_DISMISSED,
  STATE_SUPERSEDED,
  STATE_MERGED,
  STATE_EXPIRED,
] as const);
export type BoardHistoryState = (typeof BOARD_HISTORY_STATES)[number];

/** A card's lifecycle state: a column or a history state. */
export type BoardState = BoardColumn | BoardHistoryState;

/** The reasons of a close (design D2): `done` closes into the Done column, the rest into history. */
export const CLOSE_REASONS = Object.freeze([
  COLUMN_DONE,
  STATE_CANCELLED,
  STATE_DISMISSED,
  STATE_SUPERSEDED,
  STATE_MERGED,
] as const);
export type CloseReason = (typeof CLOSE_REASONS)[number];

/** The close reasons that name the card they go into (`into`). */
export const CLOSE_REASONS_WITH_TARGET: ReadonlyArray<CloseReason> = Object.freeze([
  STATE_SUPERSEDED,
  STATE_MERGED,
]);

/** The columns a card may be created in (design D2 item 1); {@link RULE_OBSERVED} adds Doing. */
export const CREATE_COLUMNS: ReadonlyArray<BoardColumn> = Object.freeze([
  COLUMN_INBOX,
  COLUMN_TODO,
  COLUMN_WAITING,
]);

/** The columns a `card-move` may ask for (design D2 item 2). */
export const MOVE_COLUMNS: ReadonlyArray<BoardColumn> = Object.freeze([
  COLUMN_TODO,
  COLUMN_DOING,
  COLUMN_WAITING,
]);

/** The origin kinds of a card (design D2 item 1). */
export const ORIGIN_KINDS = Object.freeze([
  "next-step",
  "request",
  "promise",
  "discovered",
  "finding",
  COLUMN_WAITING,
  "candidate",
  "manual",
] as const);
export type OriginKind = (typeof ORIGIN_KINDS)[number];

/** Origins an agent may create in Inbox (design D2, the permission table). */
export const AGENT_INBOX_ORIGINS: ReadonlyArray<OriginKind> = Object.freeze([
  "discovered",
  "finding",
  "candidate",
]);

/** Origins an agent may create in To do or Waiting without `relay` (design D2). */
export const AGENT_ACCEPTED_ORIGINS: ReadonlyArray<OriginKind> = Object.freeze([
  "next-step",
  "promise",
  COLUMN_WAITING,
]);

/** The origin an agent may create in To do or Waiting only with `relay`. */
export const RELAYED_ORIGIN: OriginKind = "request";

/** Who holds the ball while a card waits (design D2); `other` when not said. */
export const WAITING_ON = Object.freeze(["user", "agent", "other"] as const);
export type WaitingOn = (typeof WAITING_ON)[number];
export const WAITING_ON_DEFAULT: WaitingOn = "other";

/** How a card's project was found (design D2, D27). */
export const PROJECT_VIA = Object.freeze(["linked", "repository", "explicit"] as const);
export type ProjectVia = (typeof PROJECT_VIA)[number];

/** Record kinds of the `board` stream (design D2). */
export const CARD_CREATE_KIND = "card-create";
export const CARD_MOVE_KIND = "card-move";
export const CARD_CLOSE_KIND = "card-close";
export const CARD_REOPEN_KIND = "card-reopen";
export const CARD_DEFER_KIND = "card-defer";
export const CARD_EXPIRE_KIND = "card-expire";
export const CARD_EDIT_KIND = "card-edit";
export const CARD_EVIDENCE_KIND = "card-evidence";
export const CARD_CLAIM_KIND = "card-claim";
export const CARD_RELEASE_KIND = "card-release";
export const CARD_NOTE_KIND = "card-note";
export const CARD_PROPOSAL_KIND = "card-proposal";
export const CARD_ACK_KIND = "card-ack";
export const BOARD_PLACEMENT_KIND = "board-placement";
export const BOARD_RECEIPT_KIND = "board-receipt";
export const BOARD_DONE_KIND = "board-done";
export const BOARD_UNDO_KIND = "board-undo";

export const BOARD_RECORD_KINDS = Object.freeze([
  CARD_CREATE_KIND,
  CARD_MOVE_KIND,
  CARD_CLOSE_KIND,
  CARD_REOPEN_KIND,
  CARD_DEFER_KIND,
  CARD_EXPIRE_KIND,
  CARD_EDIT_KIND,
  CARD_EVIDENCE_KIND,
  CARD_CLAIM_KIND,
  CARD_RELEASE_KIND,
  CARD_NOTE_KIND,
  CARD_PROPOSAL_KIND,
  CARD_ACK_KIND,
  BOARD_PLACEMENT_KIND,
  BOARD_RECEIPT_KIND,
  BOARD_DONE_KIND,
  BOARD_UNDO_KIND,
] as const);
export type BoardRecordKind = (typeof BOARD_RECORD_KINDS)[number];

/** The kinds of a `card-proposal` (design D2 item 2). */
export const PROPOSAL_KINDS = Object.freeze([
  "looks-done",
  "merge",
  "quiet",
  "quote-missing",
] as const);
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
export const PROPOSAL_LOOKS_DONE: ProposalKind = "looks-done";
/** The dream's question on a quiet card (design D8 "Quiet cards"). */
export const PROPOSAL_QUIET: ProposalKind = "quiet";

/** The rules a rule record may name (design D2; `clustered` does not exist in the first version). */
export const BOARD_RULES = Object.freeze(["expiry", "corroborated", "routed", "observed"] as const);
export type BoardRule = (typeof BOARD_RULES)[number];
export const RULE_EXPIRY: BoardRule = "expiry";
export const RULE_CORROBORATED: BoardRule = "corroborated";
export const RULE_ROUTED: BoardRule = "routed";
/** A card from work a session was seen to do on a typed request, and how it follows the work. */
export const RULE_OBSERVED: BoardRule = "observed";

/**
 * Who makes a transition, the columns of the permission table (design
 * D2): the record's authority, or `rule` for a record that names a rule.
 */
export const BOARD_ACTORS = Object.freeze(["human", "agent", "model", "rule"] as const);
export type BoardActor = (typeof BOARD_ACTORS)[number];

/**
 * The field groups of a card (design D3.5): the keys of a record's
 * `seen`. Claims, notes, evidence and acknowledgements are additive and
 * belong to no group.
 */
export const GROUP_LIFECYCLE = "lifecycle";
export const GROUP_TITLE = "title";
export const GROUP_DUE = "due";
export const GROUP_WAITING = "waiting";
export const GROUP_TOPIC = "topic";
export const GROUP_PARENT = "parent";
export const GROUP_PROJECT = "project";
export const BOARD_FIELD_GROUPS = Object.freeze([
  GROUP_LIFECYCLE,
  GROUP_TITLE,
  GROUP_DUE,
  GROUP_WAITING,
  GROUP_TOPIC,
  GROUP_PARENT,
  GROUP_PROJECT,
] as const);
export type FieldGroup = (typeof BOARD_FIELD_GROUPS)[number];

/** The steps of a capture a `retry` value names (design D2 item 1, D6.4). */
export const CAPTURE_STEPS = Object.freeze(["create", "evidence", "accept", "on-board"] as const);
export type CaptureStep = (typeof CAPTURE_STEPS)[number];

/** Between a retry value's key and its step: `<retry key>/<step>` (design D2 item 1). */
export const RETRY_STEP_SEPARATOR = "/";

/** The `retry` value of a capture record: the capture's retry key and the step it writes. */
export function retryValue(key: string, step: CaptureStep): string {
  return `${key}${RETRY_STEP_SEPARATOR}${step}`;
}

/** The key and step of a `retry` value, or `null` when it names no known step. */
export function parseRetryValue(value: unknown): { key: string; step: CaptureStep } | null {
  if (typeof value !== "string") return null;
  const at = value.lastIndexOf(RETRY_STEP_SEPARATOR);
  if (at <= 0) return null;
  const step = value.slice(at + RETRY_STEP_SEPARATOR.length);
  if (!(CAPTURE_STEPS as ReadonlyArray<string>).includes(step)) return null;
  return { key: value.slice(0, at), step: step as CaptureStep };
}

/** The history reason of a later `card-create` of a retry key, folded into the key's card (design D6.4.1). */
export const HISTORY_ALIAS = "alias";

/** The role of the turn an evidence quote comes from (design D7.1). */
export const EVIDENCE_ROLES = Object.freeze(["user", "assistant", "tool"] as const);
export type EvidenceRole = (typeof EVIDENCE_ROLES)[number];

/** The lineage root of an evidence entry whose lineage could not be resolved (design D7.1). */
export const LINEAGE_UNKNOWN = "unknown";

/** The kinds of a projected item's identity (design D4). */
export const PROJECTED_KINDS = Object.freeze(["pledge", "obligation", "milestone"] as const);
export type ProjectedKind = (typeof PROJECTED_KINDS)[number];

/** The prefix of a card's short identity (design D2 item 1). */
export const CARD_ID_PREFIX = "c-";

/** A claim older than this is shown as stale (design D3.4). */
export const BOARD_CLAIM_STALE_MS = 24 * 60 * 60 * 1000;

/** The longest explicit project name a caller may give (design D4 "Project identity"). */
export const BOARD_PROJECT_NAME_MAX_CHARS = 200;

/**
 * The bounds of a record's text (design D2 "Bounds of text"; spec
 * board-cards "A card carries a fixed set of fields"), in characters
 * (code points), checked by the validators of `records.ts`:
 *
 *  - a title is one line of at most {@link BOARD_TITLE_MAX_CHARS};
 *  - every other one-line field (`waiting_for`, `progress`, `remainder`,
 *    `condition`, `relay`, `debtor`, a board-done's `actor`, `source`,
 *    `retry`) is one line of at most {@link BOARD_LINE_MAX_CHARS}; the
 *    record's own agent name is already one line of at most 200
 *    characters by the store envelope (`src/core/store/envelope.ts`);
 *  - an evidence quote and a close's `evidence` hold at most
 *    {@link BOARD_TEXT_MAX_CHARS} and may span lines.
 */
export const BOARD_TITLE_MAX_CHARS = 200;
export const BOARD_LINE_MAX_CHARS = 500;
export const BOARD_TEXT_MAX_CHARS = 4000;

/** The longest projected identity (`pledge:…`, `obligation:…@…`, `milestone:…/…`), in characters. */
export const BOARD_PROJECTED_IDENTITY_MAX_CHARS = 256;

/** Refusal reasons the fold and the writers name (design D2, D3). */
export const REFUSAL_NEEDS_RELAY = "needs-relay";
export const REFUSAL_OPEN_CHILDREN = "open-children";
export const REFUSAL_PARENT_CLOSED = "parent-closed";
export const REFUSAL_NOT_PERMITTED = "not-permitted";
export const REFUSAL_INVALID_PROJECT = "invalid-project";

export const REFUSAL_UNKNOWN_TARGET = "unknown-target";
/**
 * A record or a target the fold may miss: a shard it is folded from is not
 * read in full, so the target is not known to be absent (lead ruling on
 * design D29 "Readers of a fold"). `unknown-target` is for a target the
 * complete fold does not hold.
 */
export const REFUSAL_STORE_INCOMPLETE = "store-incomplete";
export const REFUSAL_GRANDCHILD = "grandchild";
export const REFUSAL_LOOKS_DONE = PROPOSAL_LOOKS_DONE;
export const REFUSAL_UNKNOWN_RULE = "unknown-rule";
export const REFUSAL_WEAKER_AUTHORITY = "weaker-authority";
export const REFUSAL_CORROBORATION = "corroboration-not-held";
export const REFUSAL_EXPIRY_NOT_DUE = "expiry-not-due";
export const REFUSAL_ROUTE_NOT_HELD = "route-not-held";
export const REFUSAL_TARGET_CLOSED = "target-closed";
export const REFUSAL_MALFORMED = "malformed";
/** The rule of observed work leaves a card alone once another hand moved it. */
export const REFUSAL_OTHER_HAND = "other-hand";
/** The rule of observed work takes a card to To do only after its note of what is open. */
export const REFUSAL_NEEDS_NOTE = "needs-note";

/**
 * The fold's second line of the local rule (design L1): a record of
 * another device, of a partition other than `private`, or with no device
 * is listed as refused and applies nothing.
 */
export const REFUSAL_FOREIGN_DEVICE = "foreign-device";
export const REFUSAL_NOT_PRIVATE = "not-private";
export const REFUSAL_NO_DEVICE = "no-device";

/** The stamp of a page that no `open` has stamped yet: older than every reuse window. */
export const NEVER_OPENED = "1970-01-01T00:00:00.000Z";

/** The placeholder of `board_open_command` the target replaces. */
export const BOARD_OPEN_TARGET = "{target}";

/** Refusals of the board writer and reader (design L2, L3, D26 `writeBoardRecords`). */
export const REFUSAL_NEEDS_PRIVATE = "needs-private";
export const REFUSAL_LOCAL_ONLY = "local-only";
/** The refusal of a page folder in the vault, the store or the view folder. */
export const REFUSAL_HTML_REFUSED = "html-refused";
export const REFUSAL_AUTHORITY_MISMATCH = "authority-mismatch";

/**
 * The one line every board entry point answers on a machine that does not
 * hold the `private` partition, or has no store (design L2).
 */
export const BOARD_NEEDS_PRIVATE =
  "brain_board: the board lives in this machine's private partition, which this machine does not hold";

/** Topic statuses that end a topic: a route names no such topic (design D8 `board-route`). */
export const ENDED_TOPIC_STATUSES: ReadonlyArray<string> = Object.freeze(["done", "closed"]);

/** The conflict a crossed close of a parent leaves on it (design D3.3). */
export const CONFLICT_OPEN_CHILD = "open-child";

/**
 * The least share of the longer title's words two open cards' normalised
 * titles hold in common for a `board-same` question (design D8 item 2).
 */
export const BOARD_SAME_WORD_SHARE = 0.5;
/**
 * The most `board-same` items open after a pass's production, the oldest
 * pairs first (lead ruling on the report of WP14's third part, part B
 * point 4: neither the design nor the package gives one).
 */
export const BOARD_SAME_ITEMS_PER_PASS = 20;
/**
 * The most similar pairs one pass examines for `board-same` items, the
 * oldest first, going on where the last pass stopped (lead ruling 9 on the
 * code review of WP14: on 1000 open cards of one project whose 4500
 * similar pairs were all answered, the walk of every pair took 844 ms).
 */
export const BOARD_SAME_PAIRS_PER_PASS = 500;
/** The least characters of a word a card and a topic share for a `board-route` question (design D8 item 3). */
export const BOARD_ROUTE_MIN_WORD = 4;
/** The most topics one card is asked about (design D8 item 3). */
export const BOARD_ROUTE_TOPICS_PER_CARD = 3;
/** The most `board-route` items open after a pass's production, the oldest cards first (design D8 item 3). */
export const BOARD_ROUTE_ITEMS_PER_PASS = 20;

const ENGLISH_COLUMN_LABELS: Readonly<Record<BoardColumn, string>> = Object.freeze({
  inbox: "Inbox",
  todo: "To do",
  doing: "Doing",
  waiting: "Waiting",
  done: "Done",
});

/** The label of `column`, English like every fixed word of the board. */
export function columnLabel(column: BoardColumn): string {
  return ENGLISH_COLUMN_LABELS[column];
}

/** Whether `value` names a column. */
export function isBoardColumn(value: unknown): value is BoardColumn {
  return typeof value === "string" && (BOARD_COLUMNS as ReadonlyArray<string>).includes(value);
}

/** Whether `value` names a history state. */
export function isBoardHistoryState(value: unknown): value is BoardHistoryState {
  return (
    typeof value === "string" && (BOARD_HISTORY_STATES as ReadonlyArray<string>).includes(value)
  );
}

/** Log stream: one page written, with its checksum and its merge base. */
export const VIEW_RENDER_KIND = "view-render";

/**
 * The board family's names in the view folder (change task-board, design
 * D13 "Owned names", D18, D22): the common board, its base, the folder of
 * item notes and the folder of project pages. With a name already taken
 * the family uses each with {@link VIEW_BOARD_PREFIX} for good ("A name
 * already taken"). Membership is decided by `isBoardFamilyPath`
 * (`board-names.ts`), never by these names alone.
 */
export const VIEW_BOARD_PAGE = "board.md";
export const VIEW_BOARD_BASE = "board.base";
export const VIEW_BOARD_CARDS_DIR = "board-cards";
export const VIEW_BOARD_PROJECTS_DIR = "board-projects";
export const VIEW_BOARD_PREFIX = "o2b-";
/**
 * Prefix of the view writer's own short-lived files in the view folder: the
 * new page before its rename and the replaced page right after it. A sync
 * setup should ignore names that start with it.
 */
export const VIEW_TEMP_PREFIX = ".o2b-view-";

/** The actions of the tool and the verb (design D9.1). */
export const BOARD_ACTIONS = Object.freeze([
  "show",
  "open",
  "why",
  "export",
  "check",
  "capture",
  "accept",
  "dismiss",
  "move",
  "close",
  "reopen",
  "defer",
  "edit",
  "merge",
  "claim",
  "release",
  "note",
  "ack",
  "undo",
] as const);
export type BoardAction = (typeof BOARD_ACTIONS)[number];

/** The slices of `show`, `open` and `export` (design D9.1). */
export const BOARD_SLICES = Object.freeze([
  "board",
  "next",
  "owed",
  "waiting-on-me",
  "stuck",
  "changed",
  COLUMN_DONE,
] as const);
export type BoardSlice = (typeof BOARD_SLICES)[number];

/** The fence's origin label for the board's card text. */
export const BOARD_FENCE_ORIGIN = "brain_board";

/** The heading of the session block. */
export const BOARD_READY_HEADING = "## Ready on the board";
/** The fence origin of the session block's titles. */
export const BOARD_READY_ORIGIN = "board-ready";
/** The session block's own bound, heading and fence included. */
export const SESSION_BLOCK_MAX_CHARS = 480;

/**
 * The stream of the topic records and the kind of a completed milestone.
 * Their types are the ones the topics door declares, so a changed value
 * there does not compile here; the values are written out because most
 * readers of the board never open the topics.
 */
export const TOPIC_STREAM: TopicStream = "topics";
export const TOPIC_MILESTONE_DONE_KIND: TopicMilestoneDoneKind = "milestone-done";
