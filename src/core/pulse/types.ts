/**
 * The device-local snapshot of the pulse board, the index of spellings
 * written beside it, and the changes taken between two snapshots (design
 * D5, D7), and what a check of the outdated servers found.
 *
 * A leaf: it imports nothing of the board but `constants.ts`, and
 * nothing of the human view, so the snapshot module, the resolver of
 * spellings, the view's page writer and the change command can all import
 * it without an import cycle.
 */

import type {
  PULSE_INDEX_SCHEMA,
  PULSE_SNAPSHOT_SCHEMA,
  PulseAuthority,
  PulseChangeActor,
  PulseItemKind,
  PulseOutcome,
  PulseState,
  PulseWaiting,
} from "./constants.ts";

/**
 * The key of a fixed sentence of the table of sentences (change
 * pulse-sentence-key, `sentences.ts`), which imports this module: named
 * here as a string so the leaf imports nothing of it.
 */
export type PulseSentenceKeyName = string;

/** The values a fixed sentence takes, by name. */
export type PulseSentenceValueMap = Readonly<Record<string, string>>;

/** One answer of an item's current round. */
export interface SnapshotAnswer {
  readonly round: number;
  readonly text: string;
  readonly authority: PulseAuthority;
  /** ISO 8601 instant of the record's clock. */
  readonly at: string;
}

/** The ops of an item's recent changes (design D15), as the records name them. */
export const PULSE_DIFF_OPS = Object.freeze([
  "raised",
  "edited",
  "closed",
  "withdrawn",
  "reopened",
  "answered",
  "renumbered",
  "renamed",
  "adopted",
  "moved",
  "archived",
] as const);
export type PulseDiffOp = (typeof PULSE_DIFF_OPS)[number];

/**
 * One recent change of an item (design D15): the record that made it, by
 * its id (the same on every machine and for ever) and its clock, its op,
 * and the sentence the owner reads, one line of at most 200 code points
 * (140 for a change 2.5.0 or later wrote: the lower limit binds new writes).
 */
export interface SnapshotDiffEntry {
  readonly id: string;
  /** ISO 8601 instant of the record's clock. */
  readonly at: string;
  readonly op: PulseDiffOp;
  readonly text: string;
  /**
   * The sentence as it is pronounced (change pulse-spoken-ear); `null`
   * when the record carries none. Absent in a snapshot of an earlier
   * release, which a reader takes as `null`.
   */
  readonly spoken_text: string | null;
  /**
   * The language tag the writing agent stated with the write that made
   * the change (change pulse-writing-language); `null` when none was
   * stated or no agent wrote it. Absent in a snapshot of an earlier
   * release, which a reader takes as `null`.
   */
  readonly language?: string | null;
  /**
   * Whether `text` is the fixed sentence of the op,
   * written by the product or the owner's authority, and not by a writer
   * (change pulse-spoken-ear). Absent in a snapshot of an earlier
   * release, which a reader takes as `false`.
   */
  readonly fixed?: boolean;
  /**
   * The authority the record's own body names, as it was written (change
   * pulse-spoken-name): the actor a queue an earlier release wrote is
   * restored from it. Absent in a snapshot of an earlier release: the
   * snapshot is rebuilt once (the old one stays the diff baseline), and a
   * queue met before that restores no actor from it.
   */
  readonly authority?: PulseAuthority;
  /**
   * The semantic marker of the record that made the change (change
   * pulse-silence): `"seen"` for the close the owner's mark of a notice
   * seen on the page makes, so a voice stays silent for it and a queue
   * an earlier release wrote keeps the silence. Absent in a snapshot of
   * an earlier release, which a reader takes as `null`.
   */
  readonly via?: "seen" | null;
  /**
   * The answer text the record holds: a close's `answer`, or the text of
   * an owner answer. Absent in a snapshot of an earlier release, which a
   * reader takes as `null`.
   */
  readonly answer?: string | null;
  /**
   * The reason a reopen record holds. Absent in a snapshot of an earlier
   * release, which a reader takes as `null`.
   */
  readonly reason?: string | null;
  /**
   * The key of the fixed sentence `text` is (change pulse-sentence-key),
   * `null` when `text` is its writer's own. Absent in a snapshot of an
   * earlier release.
   */
  readonly sentence_key?: PulseSentenceKeyName | null;
  /**
   * The values the fixed sentence takes, by name; `null` exactly when
   * `sentence_key` is. Absent in a snapshot of an earlier release.
   */
  readonly sentence_values?: PulseSentenceValueMap | null;
}

/** One notice an item replaced, frozen in the snapshot at replacement time (design D9.2). */
export interface SnapshotReplacedNotice {
  /** The predecessor's immutable item id. */
  readonly item: string;
  /** Its token at replacement, used as fallback once it leaves the board. */
  readonly token_at: string;
  /** Its summary as it stood when replaced. */
  readonly summary: string;
  /** Its details as they stood when replaced; `null` when it held none. */
  readonly details: string | null;
  /** ISO 8601 instant of the replacement. */
  readonly replaced_at: string;
}

/** One item on the board. */
export interface SnapshotItem {
  readonly id: string;
  readonly number: string;
  /**
   * The item's ten newest changes, newest last (design D15); nothing
   * else is kept of them, and no page shows them.
   */
  readonly diff: ReadonlyArray<SnapshotDiffEntry>;
  readonly former_numbers: ReadonlyArray<string>;
  /** Whether its number is changing: another item holds the number it claimed (design D2). */
  readonly displaced: boolean;
  /** The token it claimed before its renumber, while the seven-day mark "was" stands; else `null`. */
  readonly was: string | null;
  /** ISO 8601 instant the mark "was" ends; `null` without the mark. */
  readonly was_until: string | null;
  readonly kind: PulseItemKind;
  readonly state: PulseState;
  readonly round: number;
  readonly waiting: PulseWaiting | null;
  readonly meanwhile: string | null;
  readonly deadline: string | null;
  readonly summary: string;
  readonly details: string | null;
  readonly agent: string;
  readonly device: string;
  readonly raised_at: string;
  readonly updated_at: string;
  readonly updated_device: string;
  /**
   * The session stamp of the session that raised the item; `null` when its
   * record names none. Absent in a snapshot of an earlier release, which a
   * reader takes as `null` (the pulse ask rule: the end-of-turn check
   * skips a session that already holds an open ask of its own).
   */
  readonly session?: string | null;
  /** Effective-change instant that orders open notices (finding 6); absent in 2.3.1 snapshots. */
  readonly notice_changed_at?: string | null;
  readonly stale: boolean;
  /** The current round's answers. */
  readonly answers: ReadonlyArray<SnapshotAnswer>;
  /** ISO 8601 instant of the winning close while the item is closed; `null` while it is open or answered. */
  readonly closed_at: string | null;
  /**
   * The token of the item that replaced it, while a replacement is its
   * winning close (change pulse-notices, design D9.2); else `null`.
   * Absent in a snapshot of 2.3.1, which a reader takes as `null`.
   */
  readonly replaced_by?: string | null;
  /**
   * The notices this item replaced, frozen at replacement time in record
   * order (design D9.1, D9.2). Absent in a snapshot of 2.3.1, which a
   * reader takes as empty.
   */
  readonly replaces?: ReadonlyArray<SnapshotReplacedNotice>;
  readonly keep_until: string | null;
  readonly checkpoint: string | null;
}

/** The work lines of a group. */
export interface SnapshotLines {
  readonly now: string | null;
  readonly recent: ReadonlyArray<string>;
  readonly next: ReadonlyArray<string>;
}

/**
 * One block of work lines of a group (design D11): a session's, or the
 * lines 2.2.0 wrote, which name no session.
 */
export interface SnapshotSession {
  /** The agent's name while the group shows two blocks or more; `null` otherwise and for 2.2.0 lines. */
  readonly label: string | null;
  /** The first six characters of the session stamp when two labels match; else `null`. */
  readonly tag: string | null;
  /** The agent of its newest lines. */
  readonly agent: string;
  /** The session stamp (a hash of the host's session id); `null` for 2.2.0 lines. */
  readonly session: string | null;
  readonly lines: SnapshotLines;
  /**
   * The sentence of the record that set the lines (change
   * pulse-spoken-text): the agent's `lines.change_text`; `null` when the
   * record carries none. A snapshot of 2.4.0 holds none on the block;
   * `readPulseSnapshot` returns it with `text` `null`.
   */
  readonly text?: string | null;
  /**
   * The sentence as it is pronounced (change pulse-spoken-ear); `null`
   * when the record carries none. Absent in a snapshot of an earlier
   * release, which a reader takes as `null`.
   */
  readonly spoken_text?: string | null;
  /**
   * The language tag the agent stated with the write that set the lines
   * (change pulse-writing-language); `null` when none. Absent in a
   * snapshot of an earlier release, which a reader takes as `null`.
   */
  readonly language?: string | null;
  /** ISO 8601 instant of the block's last board write. */
  readonly at: string;
  /** The device of its newest lines (for the change command's origin; never shown). */
  readonly device: string;
}

/** What a group is (design D4): a project, a 2.2.0 group nobody adopted yet, or outside projects. */
export type SnapshotGroupKind = "project" | "old" | "outside";

/** One group of the board. */
export interface SnapshotGroup {
  /** The group's key: a project's key, an old group's key, or the group of outside projects. */
  readonly project: string;
  /** The canonical id of its project, `outside` for outside projects, `null` for an old group. */
  readonly id: string | null;
  readonly kind: SnapshotGroupKind;
  /** A project's name as its folder is named, an old group's key; `null` for outside projects. */
  readonly name: string | null;
  /**
   * The project's display name (change pulse-project-names, design D6):
   * the entry of `pulse.project_names` for its key; `null` for a project
   * without one, an old group and outside projects. Absent in a snapshot
   * of 2.3.0, which a reader takes as `null`. A human reader passes it
   * through `pulseShownName` before it prints it.
   */
  readonly display_name?: string | null;
  /** A project's letters, `q` for outside projects; `null` for an old group. */
  readonly letters: string | null;
  /** The blocks of work lines shown, at most three, the most recently active first (design D11.4). */
  readonly sessions: ReadonlyArray<SnapshotSession>;
  /** The live blocks beyond the ones shown. */
  readonly more_sessions: number;
  readonly open_by_agent: Readonly<Record<string, number>>;
  /** Items on the board, in board order. */
  readonly items: ReadonlyArray<SnapshotItem>;
}

/** What the cheap check compares a shard with. */
export interface SnapshotSource {
  readonly size: number;
  readonly mtime_ms: number;
  readonly ctime_ms: number;
  /** Whether the stamp was trusted at the build (design D5). */
  readonly settled: boolean;
}

export interface SnapshotCounts {
  readonly groups: number;
  readonly open: number;
  readonly answered: number;
  readonly blocked: number;
  readonly stale: number;
  /** Closed items still on the board. */
  readonly closed: number;
}

/**
 * The snapshot file, `pulse/board.json` in the store's device-local state
 * directory. It carries no index of spellings: that is the file of its
 * own beside it ({@link PulseIndexFile}), which only the prompt hook
 * reads, and only for a prompt with a reply line.
 */
export interface PulseSnapshot {
  readonly schema: typeof PULSE_SNAPSHOT_SCHEMA;
  readonly store_id: string;
  readonly device: string;
  readonly built_at: string;
  /**
   * The generation stamp of the index of spellings written with this
   * snapshot (the digest of that index): the prompt hook reads the index
   * file only while its stamp is this one, and otherwise resolves from
   * the snapshot's own items. `null` for a snapshot folded in memory and
   * never written, and for one of a build before the stamp.
   */
  readonly generation: string | null;
  /**
   * Kept for a reader of an earlier release, which refuses a snapshot
   * without it: always `en` (change pulse-writing-language). The board
   * has no language; a snapshot an earlier release wrote may hold
   * another tag, which nothing reads.
   */
  readonly language: string;
  /** Kept for a reader of an earlier release, as `language`: always `false`. */
  readonly language_seeded: boolean;
  /**
   * Whether the page carries the notice that a machine still on 2.2.0
   * writes the board (design D12.3): a record of a 2.2.0 kind is newer
   * than the newest record of a kind beside 2.2.0.
   */
  readonly notice: boolean;
  readonly last_change_at: string | null;
  readonly next_change_at: string | null;
  /** Keyed by the partition-relative shard path with the partition: `shared/pulse/<device>/<file>`. */
  readonly source: Readonly<Record<string, SnapshotSource>>;
  readonly counts: SnapshotCounts;
  /**
   * The owner's order of the projects in force (change
   * pulse-project-order, design D2): canonical project ids, `outside`
   * for "Outside projects"; absent when none is set. `groups` come in
   * that order; a reader that adds the empty "Outside projects" group
   * places it by this list.
   */
  readonly project_order?: ReadonlyArray<string>;
  /**
   * The shared setting keys whose values the build applied (change
   * pulse-project-names, design D6 "Upgrade"): `pulse.project_order` and
   * `pulse.project_names` in this release, and `pulse.language`, kept so
   * an earlier release does not rebuild the snapshot (no setting now).
   * Absent in a snapshot of 2.3.0; a snapshot that lacks a key the running
   * release applies is rebuilt once, whatever its stamps.
   */
  readonly settings_applied?: ReadonlyArray<string>;
  /**
   * The language of the fixed sentences the snapshot holds: `en` from the
   * release that made every fixed word English. Absent in a snapshot of an
   * earlier release, whose fixed sentences followed the language of its time: it
   * is rebuilt once, whatever its stamps.
   */
  readonly fixed_words?: string;
  /**
   * The state of every project the board knows, empty ones included
   * (change pulse-causal-scope): the change command takes its project
   * changes from this state, never from the items. Absent in a snapshot of
   * an earlier release, whose project groups then stand for it.
   */
  readonly projects?: ReadonlyArray<SnapshotProject>;
  readonly groups: ReadonlyArray<SnapshotGroup>;
}

/** One project of the board as the snapshot holds its state (change pulse-causal-scope). */
export interface SnapshotProject {
  /** The project's key; the fixed key of outside projects for them. */
  readonly project: string;
  /** Its letters; `q` for outside projects. */
  readonly letters: string;
  /** The keys of the 2.2.0 groups bound to it, in key order. */
  readonly adopted: ReadonlyArray<string>;
}

/** An item's metadata in the index of spellings, as every listing of a spelling shows it. */
export interface SpellingItem {
  /** The token the item is shown by; never `n@device`. */
  readonly number: string;
  /**
   * Present, `true`, while its number is changing: another item holds the
   * number it claimed (design D2), so a list of candidates shows it with
   * that mark. Absent otherwise.
   */
  readonly displaced?: true;
  readonly project: string;
  /** The item's summary, cut to `PULSE_INDEX_SUMMARY` code points. */
  readonly summary: string;
  /** ISO 8601 instant of the item's raise. */
  readonly raised_at: string;
}

/**
 * Every spelling of the board (design D5.3; built by `resolver.ts`): each
 * item's metadata once under its immutable id, and each spelling with the
 * ids of the items it names, in fold order.
 */
export interface SpellingIndex {
  readonly items: Readonly<Record<string, SpellingItem>>;
  readonly spellings: Readonly<Record<string, ReadonlyArray<string>>>;
}

/**
 * The index file, `pulse/spellings.json` beside the snapshot: the index
 * of every spelling of every item, archived ones included (design D5.3),
 * with the store it belongs to. The refresh writes it with the snapshot
 * and replaces it at every successful rebuild; a snapshot of a build that
 * wrote none is still a snapshot, answered with an empty index.
 */
export interface PulseIndexFile extends SpellingIndex {
  readonly schema: typeof PULSE_INDEX_SCHEMA;
  readonly store_id: string;
  /** The stamp of the snapshot written with it ({@link PulseSnapshot.generation}). */
  readonly generation: string;
}

/** The ops of an item change, in their precedence (design D7, D15). */
export const PULSE_CHANGE_OPS = Object.freeze([
  "raised",
  "archived",
  "reopened",
  "closed",
  "withdrawn",
  "answered",
  "moved",
  "renumbered",
  "renamed",
  "adopted",
  "edited",
  "stale",
] as const);
export type PulseChangeOp = (typeof PULSE_CHANGE_OPS)[number];

/** Where a change came from: this device's record, another device's, or time alone. */
export type PulseChangeOrigin = "local" | "sync" | "time";

/**
 * One item change between two snapshots: the item as the page shows it,
 * and the entry of its recent changes that made it (design D15): `id`,
 * `at` and `text` are the entry's. A `stale` change has no record: its
 * `id` is `null`, its `at` the boundary instant and its `text` the fixed
 * sentence of the stale mark.
 */
export interface PulseItemChange {
  readonly op: PulseChangeOp;
  /** The item's token as the page shows it (`o2b4`, `q1`, or a 2.2.0 number). */
  readonly token: string;
  /** Its token before the change when it changed; else `null`. */
  readonly previous_token: string | null;
  /** The item's immutable id. */
  readonly item: string;
  readonly kind: PulseItemKind;
  readonly project: string;
  /**
   * The display name of `project` in force in the rebuild that built the
   * document (change pulse-project-names); `null` when none is set, for a
   * 2.2.0 group and outside projects.
   */
  readonly project_name: string | null;
  /**
   * What a voice says for the entry's group (change pulse-spoken-name):
   * the display name when one is set, else the label the page shows for
   * the group (the project's own label, the key of
   * a 2.2.0 group, the fixed name of "Outside projects"). Never `null`.
   */
  readonly project_spoken_name: string;
  /** Who made the change (change pulse-spoken-name): an owner verb or the page's mark (`owner`), no record or the product's own sentence (`product`), an agent's write otherwise (`agent`). */
  readonly actor: PulseChangeActor;
  readonly summary: string;
  readonly waiting: PulseWaiting | null;
  readonly state: PulseState;
  readonly origin: PulseChangeOrigin;
  readonly at: string;
  /** The identifier of the record that made the change; `null` for `stale`. */
  readonly id: string | null;
  /** The sentence of the change, as the board's JSON holds it. */
  readonly text: string;
  /**
   * What the writer gave as the sentence pronounced (change
   * pulse-spoken-ear); `null` when none. A change of a queue a release
   * before this change wrote is delivered with `null`.
   */
  readonly spoken_text: string | null;
  /**
   * The sentence a voice says (change pulse-spoken-ear): `spoken_text`
   * when it was given, else the fixed sentence of the op followed by the
   * item's summary when the change's sentence is the product's, else
   * `text`; `null` when the voice stays silent (change pulse-silence):
   * the close the owner's mark of a notice seen made, and an archive no
   * record made whose origin is `time` (a retention or a reached
   * checkpoint). A consumer speaks the change when `spoken` is not
   * `null` and stays silent when it is.
   */
  readonly spoken: string | null;
  /**
   * The key of the fixed sentence of the change (change
   * pulse-sentence-key): `null` exactly when `text` is its writer's own
   * words. With a key, `text` is the sentence of the key rendered with
   * `sentence_values` (for a change a queue an earlier release wrote,
   * `text` stays as that release wrote it, possibly in another language).
   */
  readonly sentence_key: PulseSentenceKeyName | null;
  /** The values the sentence of `sentence_key` takes, by name; `null` exactly when the key is. */
  readonly sentence_values: PulseSentenceValueMap | null;
  /**
   * The first sentence of the item's summary as the product cuts it for
   * the ear (change pulse-spoken-ear, change pulse-writing-language), a
   * field of its own beside a fixed sentence: a change an agent made
   * speaks it as `spoken`, and a change the owner or the product made
   * keeps it while `spoken` is `null`, for a consumer that says its own
   * sentence for `sentence_key`. `null` when that first sentence is
   * longer than 140 code points, on a change whose `text` is the
   * writer's own words, on a renumber and on the owner's mark of a
   * notice seen.
   */
  readonly spoken_summary: string | null;
  /**
   * The language tag the writing agent stated with the write that made
   * the change (change pulse-writing-language), a BCP 47 style tag such
   * as `en-GB`, as the agent gave it (`owner_language` of its write);
   * `null` when none was stated or no agent wrote the change (the
   * owner's commands, the product's acts). A change of a queue a release
   * before this change wrote is delivered with `null`.
   */
  readonly language: string | null;
  /**
   * The item's details exactly as the snapshot item holds them (change
   * pulse-spoken-ear, the whole item): `null` when it holds none, and on
   * a change of a queue a release before this change wrote whose item is
   * no longer on the board at delivery.
   */
  readonly details: string | null;
  /**
   * The names of the editable item fields whose value differs between
   * the previous and the current snapshot item, in the editable set's
   * own order; only an `edited` change holds a list. `null` on every
   * other op, on an `edited` change of an item the previous snapshot did
   * not hold, and on an `edited` change of a queue a release before this
   * change wrote, where the previous values are not known ("not known").
   */
  readonly changed: ReadonlyArray<string> | null;
  /**
   * The answer text the record of the change holds: a close's `answer`,
   * or the text of an owner answer (`answered`, and a `closed` or
   * `withdrawn` change that ends with an answer). `null` on every other
   * op and where the record carries none. A change of a queue a release
   * before this change wrote whose record's entry is not reachable at
   * delivery is delivered with `null`.
   */
  readonly answer: string | null;
  /**
   * The reason a `reopened` change's record holds; `null` on every other
   * op and where the record carries none. The same null rule of an old
   * queue applies as on `answer`.
   */
  readonly reason: string | null;
}

/** One session block whose work lines changed. */
export interface PulseLineChange {
  readonly project: string;
  /** The display name of `project` in force, as in {@link PulseItemChange}. */
  readonly project_name: string | null;
  /** What a voice says for the entry's group, as in {@link PulseItemChange}. */
  readonly project_spoken_name: string;
  /** The session stamp of the block; `null` for the lines 2.2.0 wrote. */
  readonly session: string | null;
  readonly now: string | null;
  readonly recent: ReadonlyArray<string>;
  readonly next: ReadonlyArray<string>;
  /**
   * The sentence the agent wrote with the write that set the lines (change
   * pulse-spoken-text), since 2.5.0; `null` for a block a release before
   * wrote, for the lines 2.2.0 wrote, and for a line change a queue a
   * release before wrote holds.
   */
  readonly text: string | null;
  /**
   * What the writer gave as the sentence pronounced (change
   * pulse-spoken-ear); `null` when none, as on a block a release before
   * wrote. A line change of a queue a release before this change wrote
   * is delivered with `null`.
   */
  readonly spoken_text: string | null;
  /** The sentence a voice says (change pulse-spoken-ear): `spoken_text` when it was given, else `text`. */
  readonly spoken: string | null;
  /**
   * The language tag the agent stated with the write that set the lines
   * (change pulse-writing-language), as in {@link PulseItemChange};
   * `null` when none.
   */
  readonly language: string | null;
  readonly origin: PulseChangeOrigin;
  readonly at: string;
}

/**
 * The ops of a project change (change pulse-causal-scope): a change whose
 * cause is a record or a time boundary of a whole project, never of one
 * item, and so one change for the cause whatever the number of items it
 * touched. `letters_changed`: a rename of the project's letters;
 * `group_adopted`: a 2.2.0 group bound to the project; `agent_stale`: an
 * agent that raised open items in the project gave no news on them for
 * three days.
 */
export const PULSE_PROJECT_CHANGE_OPS = Object.freeze([
  "letters_changed",
  "group_adopted",
  "agent_stale",
] as const);
export type PulseProjectChangeOp = (typeof PULSE_PROJECT_CHANGE_OPS)[number];

/**
 * One project change between two snapshots (change pulse-causal-scope),
 * taken from the project state the two snapshots hold, never from the
 * items: a project with no item still has its one change, and an item
 * whose recent changes rotated changes nothing. What the cause did to the
 * items (a token rewritten, an item carried into the project) stays in
 * the items' recent changes and on the page, and is no change of its own.
 */
export interface PulseProjectChange {
  readonly op: PulseProjectChangeOp;
  /** The group's key, as `project` of an item change. */
  readonly project: string;
  /** The display name of `project` in force, as in {@link PulseItemChange}. */
  readonly project_name: string | null;
  /** What a voice says for the group, as in {@link PulseItemChange}. */
  readonly project_spoken_name: string;
  /** The project's letters after the change: `q` for outside projects, `null` for a 2.2.0 group. */
  readonly letters: string | null;
  /** `letters_changed`: the letters before the change; `null` on every other op. */
  readonly previous_letters: string | null;
  /**
   * `group_adopted`: the key of the 2.2.0 group the project took; `null`
   * on every other op and where it is not known (a queue an earlier
   * release left).
   */
  readonly group: string | null;
  /** `agent_stale`: the agent that owes news; `null` on every other op and where it is not known. */
  readonly agent: string | null;
  /** Who made the change: the record's own authority, `product` for a time boundary. */
  readonly actor: PulseChangeActor;
  readonly origin: PulseChangeOrigin;
  /** The clock of the record that made the change, or the instant a time boundary took effect. */
  readonly at: string;
  /** The identifier of the record that made the change; `null` for `agent_stale`. */
  readonly id: string | null;
  /** The product's fixed sentence of the change, in English. */
  readonly text: string;
  /** Always `null`: no writer gives a project change a sentence for the ear. */
  readonly spoken_text: null;
  /**
   * The sentence a voice says, or `null` for silence. `null` on
   * `letters_changed` and `group_adopted`, whoever made them: the page
   * and a text feed show them, no voice says them.
   */
  readonly spoken: string | null;
  /**
   * The key of the fixed sentence `text` is (change
   * pulse-sentence-key): a project change always carries one.
   */
  readonly sentence_key: PulseSentenceKeyName;
  /** The values the sentence of `sentence_key` takes, by name. */
  readonly sentence_values: PulseSentenceValueMap;
  /**
   * The language tag the writing agent stated (change
   * pulse-writing-language): on `letters_changed` made by a rename
   * through the agent's tool, the tag of that write; `null` on every
   * other change and where none was stated.
   */
  readonly language: string | null;
}

/** The changes of one rebuild. */
export interface PulseChanges {
  readonly changes: ReadonlyArray<PulseItemChange>;
  readonly line_changes: ReadonlyArray<PulseLineChange>;
  /** The project changes (change pulse-causal-scope); empty when there are none. */
  readonly project_changes: ReadonlyArray<PulseProjectChange>;
}

/** The change command's queue, `trigger-pending.json` (design D7). */
export interface PulseTriggerQueue {
  readonly schema: number;
  /** The `last_change_at` of the snapshot the batch's first rebuild replaced. */
  readonly previous_change_at: string | null;
  readonly first_queued_at: string;
  readonly changes: ReadonlyArray<PulseItemChange>;
  readonly line_changes: ReadonlyArray<PulseLineChange>;
  /**
   * The project changes (change pulse-causal-scope). A queue an earlier
   * release left holds none: the reader gives it an empty list.
   */
  readonly project_changes: ReadonlyArray<PulseProjectChange>;
}

/** Which dispatcher runs, `trigger-state.json` (design D7). */
export interface PulseTriggerState {
  readonly pid: number;
  /** The dispatcher's process start identity; `null` until the dispatcher records it. */
  readonly started: string | null;
  readonly beat_at: string;
  /**
   * The dispatcher a refresh started this one over, when its pid was still
   * alive with a stale beat: the new dispatcher's start checks it exactly
   * and gives the file back when it truly runs (design D7).
   */
  readonly replaces?: PulseTriggerHolder;
  /**
   * The command the dispatcher runs now, written when it is spawned and
   * removed when the run ends: a dispatcher that was killed mid-run leaves
   * it, and the one that takes the file over stops that command before
   * its own first call (design D7).
   */
  readonly command?: PulseTriggerCommand;
}

/** A dispatcher as the liveness file names it. */
export interface PulseTriggerHolder {
  readonly pid: number;
  readonly started: string | null;
  readonly beat_at: string;
}

/** The command a dispatcher runs, as the liveness file names it while it runs. */
export interface PulseTriggerCommand {
  readonly pid: number;
  /** The command's process start identity; `null` when it could not be read at the spawn. */
  readonly started: string | null;
  /**
   * The pid of the dispatcher that runs the command, recorded with it: the
   * dispatcher that takes the file over names that one, not itself, when it
   * stops the command.
   */
  readonly dispatcher?: number;
}

/** The document the change command reads on standard input (design D7). */
export interface PulseTriggerPayload {
  readonly schema: number;
  readonly event: "pulse-changed" | "pulse-test";
  readonly store_id: string | null;
  readonly device: string | null;
  /**
   * Kept for compatibility, always a string (change
   * pulse-writing-language): the board has no language. The tag of the
   * newest change of the document an agent wrote that carries one (by
   * `at`, the later in the document on a tie), else `en`. Each change
   * carries its own `language`, which a consumer reads instead.
   */
  readonly language: string;
  readonly changes: ReadonlyArray<PulseItemChange>;
  readonly line_changes: ReadonlyArray<PulseLineChange>;
  /** The project changes (change pulse-causal-scope); always present, empty when there are none. */
  readonly project_changes: ReadonlyArray<PulseProjectChange>;
  readonly previous_change_at: string | null;
  readonly seconds_since_previous: number | null;
  /** The absolute path of the snapshot. */
  readonly snapshot: string | null;
  readonly counts: SnapshotCounts | null;
}

/** What one change of a write did, as the write's answer reports it. */
export interface PulseResult {
  readonly index: number;
  readonly action: string;
  /** The item's token as the board shows it; `null` for a checkpoint and a rename. */
  readonly token: string | null;
  readonly outcome: PulseOutcome;
  /** A rename's new letters (design D3); absent for every other change. */
  readonly letters?: string;
  /**
   * The item's kind and state after the change, as the board holds it
   * (the pulse ask rule: the end-of-turn ask check tells an ask from a
   * notice and a live item from a closed one by them, whether or not the
   * compact board lists the item). Present on a change of an item the
   * board holds; absent on a checkpoint, a rename, a name and an answer of
   * an earlier release.
   */
  readonly kind?: PulseItemKind;
  readonly state?: PulseState;
  /**
   * The tokens of its `replaces` whose notices had ended without a
   * successor, by the owner's mark for one: left out of the replacement,
   * and unchanged. Absent when there are none.
   */
  readonly already_ended?: ReadonlyArray<string>;
}

/** What the page names of one outdated server besides its versions. */
export interface OutdatedServerFacts {
  /** The host that runs the server ("Claude Code", "Codex"), `null` when unknown. */
  readonly host: string | null;
  /** The project of its working folder as the board names projects, `null` when none. */
  readonly project: string | null;
  /** The last part of its working folder, `~` for the home folder, `null` when unknown. */
  readonly folder: string | null;
  /** When its process started, an ISO instant, `null` when unknown. */
  readonly started: string | null;
}

/**
 * One server a check counted, as the page names it: what its mark holds,
 * and for a mark of an earlier release, which holds none of the facts,
 * what the process table tells (`outdated-facts.ts`).
 */
export interface OutdatedServerRow extends OutdatedServerFacts {
  readonly pid: number;
  /** The version the server runs. */
  readonly running: string;
  /** The version installed when it was refused. */
  readonly installed: string;
  /** When it was refused, an ISO instant: the mark's time. */
  readonly refused_at: string;
}

/** What a check found: the live refused servers, and whether the count is exact. */
export interface OutdatedServerCount {
  /** The marks that count, the unjudged live ones by their time. */
  readonly count: number;
  /**
   * The servers counted, at most `OUTDATED_SERVERS_NAMED_MAX`, by
   * project, folder and process id; fewer than {@link count} past that.
   */
  readonly servers: ReadonlyArray<OutdatedServerRow>;
  /**
   * True unless the check read the whole folder within its entry cap,
   * judged every mark and met no deadline: the servers are then at least
   * {@link count}, and unknown at zero.
   */
  readonly atLeast: boolean;
}
