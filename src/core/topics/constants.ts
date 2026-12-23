/**
 * Names of topics (design D8, spec `topics`): the one place that spells
 * the topic record kinds, their statuses, log classes and scopes, so the
 * fold, the writers, the view and the format document cannot drift apart.
 *
 * A topic is a record family with an immutable id (a ULID): every topic
 * record carries that id in the envelope's `topic` field and is written to
 * the `topics` stream. Display values (the title, the folder name of its
 * page) change; the id never does.
 */

/** The stream every topic record is written to. */
export const TOPIC_STREAM = "topics" as const;
export type TopicStream = typeof TOPIC_STREAM;

export const TOPIC_CREATE_KIND = "topic-create";
export const TOPIC_RENAME_KIND = "topic-rename";
export const TOPIC_STATUS_KIND = "topic-status";
export const TOPIC_GOAL_KIND = "topic-goal";
export const TOPIC_DECISION_KIND = "decision";
export const TOPIC_QUESTION_KIND = "open-question";
export const TOPIC_QUESTION_RESOLVED_KIND = "question-resolved";
export const TOPIC_LOG_KIND = "log-entry";
export const TOPIC_MILESTONE_KIND = "milestone";
export const TOPIC_MILESTONE_DONE_KIND = "milestone-done";
export type TopicMilestoneDoneKind = typeof TOPIC_MILESTONE_DONE_KIND;
export const TOPIC_ASSIGN_KIND = "assign";
export const TOPIC_UNASSIGN_KIND = "unassign";
export const TOPIC_MERGE_KIND = "merge";
export const TOPIC_SPLIT_KIND = "split";
export const TOPIC_LINK_KIND = "link";
export const TOPIC_UNDO_KIND = "undo";

/** The canonical topic event list of design D8, in its order; FORMAT.md documents each. */
export const TOPIC_RECORD_KINDS = Object.freeze([
  TOPIC_CREATE_KIND,
  TOPIC_RENAME_KIND,
  TOPIC_STATUS_KIND,
  TOPIC_GOAL_KIND,
  TOPIC_DECISION_KIND,
  TOPIC_QUESTION_KIND,
  TOPIC_QUESTION_RESOLVED_KIND,
  TOPIC_LOG_KIND,
  TOPIC_MILESTONE_KIND,
  TOPIC_MILESTONE_DONE_KIND,
  TOPIC_ASSIGN_KIND,
  TOPIC_UNASSIGN_KIND,
  TOPIC_MERGE_KIND,
  TOPIC_SPLIT_KIND,
  TOPIC_LINK_KIND,
  TOPIC_UNDO_KIND,
] as const);
export type TopicRecordKind = (typeof TOPIC_RECORD_KINDS)[number];

/** The four kinds that carry a list item of a topic page. */
export const TOPIC_ITEM_KINDS = Object.freeze([
  TOPIC_DECISION_KIND,
  TOPIC_QUESTION_KIND,
  TOPIC_LOG_KIND,
  TOPIC_MILESTONE_KIND,
] as const);
export type TopicItemKind = (typeof TOPIC_ITEM_KINDS)[number];

/**
 * Topic statuses as records spell them; the page shows each in the view
 * language (`Active`, `Waiting`, `Blocked`, `On hold`, `Done`, `Closed`
 * in English).
 */
export const TOPIC_STATUSES = Object.freeze([
  "active",
  "waiting",
  "blocked",
  "on-hold",
  "done",
  "closed",
] as const);
export type TopicStatus = (typeof TOPIC_STATUSES)[number];

/** The status of a new topic. */
export const TOPIC_DEFAULT_STATUS: TopicStatus = "active";

/**
 * The repair records of a topic (change topics-by-project): written to the
 * `topics` stream only by the content repair `topics-by-project`, with the
 * product's authority and repair provenance, never by a tool or a page
 * edit. A release before them skips both kinds, as it skips every kind
 * that is not one of {@link TOPIC_RECORD_KINDS}.
 *
 *  - `topic-project` `{ authority: "product", project, repair }`: the
 *    project of a personal-scope topic its held records name; the topic
 *    reads as `project:<project>` from then on, unless the owner made it.
 *  - `topic-dormant` `{ authority: "product", quiet_since, repair }`: a
 *    topic with no activity in the quiet period reads as dormant until any
 *    topic record of it comes later (a record attached, a status, an
 *    edit), and never over a status the owner set.
 */
export const TOPIC_PROJECT_KIND = "topic-project";
export const TOPIC_DORMANT_KIND = "topic-dormant";
export const TOPIC_REPAIR_KINDS = Object.freeze([TOPIC_PROJECT_KIND, TOPIC_DORMANT_KIND] as const);

/**
 * The status a topic reads with while a `topic-dormant` holds: not one of
 * {@link TOPIC_STATUSES}, which records and page edits set, so nobody sets
 * it by hand; it is the product's reading of an active topic that went
 * quiet.
 */
export const TOPIC_DORMANT_STATUS = "dormant";

/** A topic's status as readers see it: a recorded status, or dormant. */
export type TopicShownStatus = TopicStatus | typeof TOPIC_DORMANT_STATUS;

/** The statuses of an open topic: one an agent may attach a record to. */
export const TOPIC_OPEN_STATUSES: ReadonlySet<TopicShownStatus> = new Set([
  "active",
  "waiting",
  "blocked",
  "on-hold",
  TOPIC_DORMANT_STATUS,
]);

/**
 * Classes of a `log-entry`. Only the earned ones reach the topic page
 * (spec "Log entries are earned"); `routine` progress stays in the store.
 * `note` is a line the user wrote into the log section of the page.
 */
export const TOPIC_LOG_CLASSES = Object.freeze([
  "correction",
  "decision",
  "blocker",
  "reframing",
  "rejected",
  "note",
  "routine",
] as const);
export type TopicLogClass = (typeof TOPIC_LOG_CLASSES)[number];

/** The log classes the topic page shows. */
export const TOPIC_EARNED_LOG_CLASSES: ReadonlySet<TopicLogClass> = new Set([
  "correction",
  "decision",
  "blocker",
  "reframing",
  "rejected",
  "note",
]);

/** The scope of a topic that belongs to no project. */
export const TOPIC_PERSONAL_SCOPE = "personal";

/** Prefix of a project scope: `project:<project>`. */
export const TOPIC_PROJECT_SCOPE_PREFIX = "project:";

/**
 * The page budget of `topic.md` (spec "Page stays scannable"): at most
 * this many entries of each section stay on the page. The oldest done
 * milestones, decisions and log entries over it move to the companion
 * archive page; open milestones and open questions never move.
 */
export const TOPIC_PAGE_BUDGET = Object.freeze({
  doneMilestones: 10,
  decisions: 25,
  log: 15,
});

/**
 * The life of a routing question (`topic-route`): dropped once it has
 * waited unanswered 72 hours from when the record was first asked about
 * and two runs that served routing questions have passed since, whichever
 * comes later. The record then stays where it is, held by no topic, and
 * may group into a new one; it is never asked about again.
 */
export const TOPIC_ROUTE_LIFE = Object.freeze({ ms: 72 * 60 * 60_000, runs: 2 });

/*
 * View facts that topic naming and topic planning share with the human
 * view: the topic page folder and page names and the writer state folder.
 * Defined here, below the view, so topic naming reads no view module.
 */

/**
 * Folder of the topic pages: `topics/<name>/<name>.md` and its archive
 * `topics/<name>/<name>-archive.md`, `<name>` the slug of the topic's first
 * title (`topic-pages.ts` `topicFolders`).
 */
export const VIEW_TOPICS_DIR = "topics";
/** Extension of every view page. */
export const VIEW_PAGE_EXT = ".md";
/**
 * What a topic's archive page adds to the topic's name: `<name>-archive.md`.
 * No space: the first line's marker is a space-separated list of
 * `key=value` fields, and a recovery command names the page as one word.
 */
export const VIEW_TOPIC_ARCHIVE_SUFFIX = "-archive";
/** Device-local subdirectory of the view writer's state (never synced). */
export const VIEW_STATE_DIR = "view";
/** Device-local file: the claim this device has already caught up on once. */
export const VIEW_CLAIM_SEEN_FILE = "claim-seen.json";
/** Device-local lock target held for a whole render pass and for a release. */
export const VIEW_RENDER_LOCK = "render";
/** Settings stream: the first machine records itself as the view writer. */
export const VIEW_WRITER_CLAIM_KIND = "view-writer-claim";
/** Settings stream: the user asks to move the role to the device that writes it. */
export const VIEW_WRITER_REQUEST_KIND = "view-writer-request";
/** Settings stream: the current writer hands the role over after a request. */
export const VIEW_WRITER_RELEASED_KIND = "view-writer-released";
/** Names Windows reserves for devices, refused with any extension. */
export const RESERVED_DEVICE_NAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

/** The fence origin of topic text below local reach. */
export const TOPIC_TEXT_ORIGIN = "stored text: agent-authored (topic records)";

/** What `brain_topic` and `o2b topic` can be asked to do; a schema reads the list at load. */
export const TOPIC_ACTIONS = Object.freeze([
  "list",
  "show",
  "review",
  "create",
  "rename",
  "status",
  "goal",
  "assign",
  "unassign",
  "merge",
  "split",
  "link",
  "archive",
  "undo",
  "record",
] as const);
export type TopicAction = (typeof TOPIC_ACTIONS)[number];

/** The kinds `record` writes. */
export const TOPIC_RECORD_ACTION_KINDS = Object.freeze([
  "decision",
  "open-question",
  "log-entry",
  "milestone",
  "question-resolved",
  "milestone-done",
] as const);
