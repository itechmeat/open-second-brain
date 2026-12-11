/**
 * The fixed words of the pulse board (design D9; spec `pulse-board`
 * "Every fixed word follows the board language"): the title, the counts,
 * every state, kind and waiting word, the work line labels, the marks,
 * the words of the session block and of the reply messages, from one
 * table per language. The language is the board language the snapshot
 * names (`pulse.language`, seeded or set); a language with no table
 * falls back to `en`, and {@link PulseLanguage} says so, so an answer
 * can name it.
 *
 * The record text (summaries, details, answers, work lines) never passes
 * through here: it is what an agent or the owner wrote. Stored enum
 * values (`open`, `blocked`, the kinds) never change; only what is shown
 * for them does. A tag is matched on its primary subtag, so `ru-RU` uses
 * the `ru` table.
 *
 * A leaf: it imports the board's constants and the leaf rule of a
 * display name only, so the view's page
 * writer, the session block, the reply hook, the handler and the verb
 * all take their words from here.
 */

import {
  LANGUAGE_TAG_RE,
  PULSE_OUTSIDE_GROUP,
  type PulseCloseState,
  type PulseItemKind,
  type PulseState,
  type PulseWaiting,
} from "./constants.ts";
import { pulseShownName } from "./name-rule.ts";
import { PULSE_ASK_RULE } from "./ask-rule.ts";
import { PULSE_NOTICE_RULE } from "./notice-rule.ts";
import type { PulseDiffOp } from "./types.ts";

/** The ops a record of 2.2.0 makes on an item: a raise and the changes of an item (design D15). */
export type PulseEarlierOp = Extract<
  PulseDiffOp,
  "raised" | "edited" | "closed" | "withdrawn" | "reopened" | "answered"
>;

/** The default board language, used while nothing has seeded the setting. */
export const PULSE_DEFAULT_LANGUAGE = "en";

/** What the header of the page counts. */
export interface PulseHeaderCounts {
  /** Open items that are not notices: they wait for the owner. */
  readonly owner: number;
  /** Open notices: the news (change pulse-notices, D6). */
  readonly news: number;
  /** Open and answered items whose work stands. */
  readonly blocked: number;
  /** Closed items still on the board. */
  readonly closed: number;
}

/** What the header of the session block counts. */
export interface PulseBlockCounts {
  readonly open: number;
  readonly answered: number;
  /** Open notices (change pulse-notices, D6). */
  readonly news: number;
  readonly stale: number;
}

/** Every fixed word of the board, as functions over the values they name. */
export interface PulseStrings {
  /** The page's title. */
  readonly title: string;
  readonly kind: Readonly<Record<PulseItemKind, string>>;
  readonly state: Readonly<Record<PulseState, string>>;
  /** The state word of an answered item as a line shows it (it waits for the agent). */
  readonly answered: string;
  readonly waiting: Readonly<Record<PulseWaiting, string>>;
  /** The labels of the work lines. */
  readonly line: Readonly<Record<"now" | "recent" | "next", string>>;
  /** The mark of an item whose author has been silent. */
  readonly stale: string;
  /** The mark of an item displaced from the number it claimed, until its renumber (design D2). */
  readonly numberChanging: string;
  /** The mark of a renumbered item for seven days: the token it was shown by before. */
  readonly was: (token: string) => string;
  /** The label before the board language on the page. */
  readonly language: string;
  /** The label before the time of the board's last change on the page. */
  readonly lastChange: string;
  /** When the board never changed. */
  readonly noChange: string;
  /** An instant as the page shows it: its UTC day, its time to the minute, and the zone named. */
  readonly instant: (day: string, time: string) => string;
  /** The header's counts of the page. */
  readonly counts: (c: PulseHeaderCounts) => string;
  /**
   * The label line of a project's open notices on the page, with their
   * count (change pulse-notices, D6); a project with no open notice has
   * no label line.
   */
  readonly newsLabel: (n: number) => string;
  /** The name of the group of what lies outside every project. */
  readonly outsideProjects: string;
  /** A group with nothing on the board. */
  readonly emptyGroup: string;
  /** "since <day>": when an item was raised. */
  readonly since: (day: string) => string;
  /** "by <day>": the deadline of an open item. */
  readonly deadline: (day: string) => string;
  /** The label of the meanwhile line. */
  readonly meanwhile: string;
  /** The start of a closed item's line: its outcome and the day. */
  readonly closed: (state: PulseCloseState, day: string) => string;
  /**
   * The outcome of a notice the owner ended, with its day: "seen" where
   * another closed item reads "done" (change pulse-notices, D6).
   */
  readonly seen: (day: string) => string;
  /**
   * The line under a successor's summary naming the notices it replaced,
   * with their current tokens (change pulse-notices, D9.2).
   */
  readonly replaces: (tokens: ReadonlyArray<string>) => string;
  /**
   * The outcome of an item a successor replaced, with the successor's
   * token and the day, where a notice the owner ended reads "seen"
   * (change pulse-notices, D9.2); never both.
   */
  readonly replacedBy: (token: string, day: string) => string;
  /** The label before a closed item's answer. */
  readonly answer: string;
  /** The count of the closed items a group does not list. */
  readonly closedMore: (n: number) => string;
  /** The count of the blocks of work lines a group does not show (design D11.4). */
  readonly moreSessions: (n: number) => string;
  /** The page's notice while a machine still on 2.2.0 writes the board (design D12.3). */
  readonly notice220: string;
  /** The line naming the address of the board's web page (design D13), on the page and in the block. */
  readonly webPage: (address: string) => string;
  /**
   * The Markdown page's line naming how many outdated servers of the
   * machine that writes it cannot write the board (change
   * stale-session-after-update, design D7.5), "at least" that many when the
   * check stopped at its bounds; never called for zero.
   */
  readonly outdatedServers: (n: number, atLeast?: boolean) => string;
  /**
   * The Markdown page's line when the check of the outdated servers
   * stopped at its bounds having counted none: the count is unknown.
   */
  readonly outdatedServersUncompleted: () => string;
  /** The header of the session block. */
  readonly blockHeader: (tag: string, project: string, c: PulseBlockCounts) => string;
  /** The closing line of the session block. */
  readonly blockFooter: string;
  /** The line of the session block naming the replies that wait. */
  readonly blockReplies: (tokens: ReadonlyArray<string>, more: number) => string;
  /** The count line of the session block. */
  readonly blockMore: (n: number) => string;
  /** The turn reminder a later turn is given again (change pulse-notices, D11). */
  readonly turnReminder: string;
  /**
   * The ask rule in one line, which a read answer of `brain_pulse` carries
   * after the board language note (`pulseReadNoteOf`).
   */
  readonly readNote: string;
  /** The refusal message of a write in a child session. */
  readonly childSession: string;
  /** The reply hook: a spelling that names no item. */
  readonly replyUnknown: (spelling: string) => string;
  /** The reply hook: a spelling that names several items. */
  readonly replySeveral: (spelling: string, list: string) => string;
  /** The reply hook: the count of candidates beyond the ones listed. */
  readonly replyMore: (n: number) => string;
  /**
   * The reply hook: an archived item. In every reply line an item's
   * summary stands in quotation marks after a fixed label, made harmless
   * by the hook first (one line, no quotation mark of its own), so the
   * item's text reads as data and the instruction follows it.
   */
  readonly replyArchived: (
    token: string,
    project: string,
    raisedAt: string,
    summary: string,
  ) => string;
  /**
   * The reply hook: a reply to an item of another project (design D6):
   * nothing was recorded, and the two forms the owner may use there.
   */
  readonly replyOtherProject: (token: string, project: string) => string;
  /** The reply hook: the item of the session's project. */
  readonly replyOwn: (
    token: string,
    kind: string,
    state: string,
    project: string,
    summary: string,
  ) => string;
  /** The reply hook: the item of the session's project, closed. */
  readonly replyClosed: (state: string) => string;
  /** The reply hook: `=<token> ?` or a bare `=<token>`, in any project: the item is shown (design D6). */
  readonly replyShow: (
    token: string,
    kind: string,
    state: string,
    project: string,
    summary: string,
  ) => string;
  /**
   * The reply hook: `=<token> ! <text>` in another project's session
   * (design D6): record the owner's words on the item named by its
   * immutable `id`, with a change text, and do no work and no close.
   */
  readonly replyInsist: (
    token: string,
    kind: string,
    state: string,
    project: string,
    summary: string,
    id: string,
  ) => string;
  /** The reply hook: the same on a closed item, which takes no answer. */
  readonly replyInsistClosed: (
    token: string,
    kind: string,
    state: string,
    project: string,
    summary: string,
  ) => string;
  /**
   * The reply hook: the last line when `n` reply lines of the owner were
   * not read (past the five a prompt has, or past the host's budget).
   */
  readonly replyDropped: (n: number) => string;
  /**
   * The reply hook: the board could not be read just now (its refresh
   * lock stayed busy and no snapshot is on disk).
   */
  readonly replyBoardBusy: string;
  /**
   * The reply hook: a candidate in the list of a several spelling, with
   * the marks of its token ("number is changing", design D2).
   */
  readonly candidate: (
    token: string,
    marks: ReadonlyArray<string>,
    project: string,
    raisedAt: string,
    summary: string,
  ) => string;
  /**
   * The reply hook: the notice its context ends with when the host's
   * output budget cut it, naming how much of how much was kept.
   */
  readonly contextCut: (kept: number, total: number) => string;
  /** The instruction of every read and write answer: write owner-facing text in the board language. */
  readonly languageNote: (tag: string) => string;
  /** Said when the board language has no table, so its fixed words are English. */
  readonly noTable: (tag: string) => string;
  /** The verb: its line for the board being empty. */
  readonly emptyBoard: string;
  /** The verb: the outcome of a write's result. */
  readonly written: (outcome: string) => string;
  /** The verb `order`: the order set, by the projects' letters (change pulse-project-order). */
  readonly orderSet: (letters: ReadonlyArray<string>) => string;
  /** The verb `order --clear`: the order removed. */
  readonly orderCleared: string;
  /** The verb `order`: an argument that names no project of the board. */
  readonly orderUnknown: (name: string) => string;
  /** The verb `order`: the board could not be read whole, so nothing was written. */
  readonly orderIncomplete: (shards: ReadonlyArray<string>) => string;
  /** The verb `order`: the configuration names another store than the one opened. */
  readonly orderOtherStore: string;
  /** The verb `name`: the project of `letters` is shown as `name` (change pulse-project-names, D7). */
  readonly nameSet: (letters: string, name: string) => string;
  /** The verb `name --clear`: the project of `letters` is shown by its key again. */
  readonly nameCleared: (letters: string) => string;
  /** The verb `name`: an argument that names no project of the board. */
  readonly nameUnknown: (name: string) => string;
  /** The verb `name`: "Outside projects" or a 2.2.0 group, which keep their labels. */
  readonly nameNotAProject: (name: string) => string;
  /** The verb `name`: the name breaks the rule of a name; `problem` names the rule. */
  readonly nameInvalid: (problem: string) => string;
  /** The verb `name`: the board or the settings could not be read whole, so nothing was written. */
  readonly nameIncomplete: (shards: ReadonlyArray<string>) => string;
  /** The verb `name`: the configuration names another store than the one opened. */
  readonly nameOtherStore: string;
  /**
   * The refusal of a write that would move the live 2.2.0 items of `key`
   * into "Outside projects" for good (change pulse-project-names, D9).
   */
  readonly adoptionRefused: (key: string, open: number, answered: number) => string;
  /** The verb `adopt`: the group of `key` now belongs to `target`, with `items` items (D10). */
  readonly adoptDone: (key: string, target: string, items: number) => string;
  /** The verb `adopt`: no 2.2.0 record of the board names the key. */
  readonly adoptUnknownGroup: (key: string) => string;
  /** The verb `adopt`: an adoption binds the key already, to `target`. */
  readonly adoptAlready: (key: string, target: string) => string;
  /** The verb `adopt`: the board could not be read whole, so nothing was written. */
  readonly adoptIncomplete: (shards: ReadonlyArray<string>) => string;
  /** The verb `move`: recorded, naming the new token (design D10.1). */
  readonly moveRecorded: (token: string) => string;
  /** The verb `move`: item already belongs to `target` (exit 0, nothing written). */
  readonly moveNothing: (target: string) => string;
  /** The verb `move`: item is archived and cannot be moved. */
  readonly moveArchived: (token: string) => string;
  /** The verb `move`: invalid item spelling. */
  readonly moveInvalidToken: (token: string) => string;
  /** The verb `move`: the board could not be read whole, so nothing was written. */
  readonly moveIncomplete: (shards: ReadonlyArray<string>) => string;
  /** The verb: `show` of an item, its summary, waiting, meanwhile, deadline, stale and archived labels. */
  readonly itemLabels: Readonly<{
    summary: string;
    details: string;
    waiting: string;
    meanwhile: string;
    deadline: string;
    key: string;
    agent: string;
    raised: string;
    formerNumbers: string;
    displaced: string;
    stale: string;
    archived: string;
    keptUntil: string;
    keptUntilCheckpoint: string;
    answer: string;
    round: string;
    project: string;
    updated: string;
    /** Who wrote an answer: the owner, or an agent. */
    human: string;
    byAgent: string;
  }>;
  /** The verb: the refusal of an unknown number in `show`. */
  readonly noSuchNumber: (number: string) => string;
  /**
   * The fixed sentence of a change no agent makes, by op (design D15):
   * the owner's command, a renumber, a rename, an adoption, an archive
   * and a raise of 2.2.0. It names no token, no machine and no path.
   */
  readonly changeSentence: Readonly<Record<PulseDiffOp, string>>;
  /**
   * The fixed sentence of a change a record of 2.2.0 made, by op (design
   * D15): such a record carries no text and may have been written by an
   * agent or by the owner, so the sentence claims neither.
   */
  readonly earlierChangeSentence: Readonly<Record<PulseEarlierOp, string>>;
  /**
   * The sentence of a `stale` change of the change command, which no
   * record makes and nothing stores (design D15).
   */
  readonly staleSentence: string;
  /**
   * The change text of the close the owner's mark of a notice writes on
   * the web page (change pulse-notices, design D5), stored with the record.
   */
  readonly seenSentence: string;
  /**
   * The summary and the text of the sample change `o2b brain pulse
   * trigger test` sends, in the board language (change pulse-spoken-name).
   */
  readonly sampleSentence: string;
}

/**
 * The phrases that refer to an earlier reading, by language (design
 * D15): a change text holding one of them, case-insensitively and as a
 * substring, is refused. A language with no row here uses `en`, whatever
 * table gives it its fixed words.
 */
const CHANGE_PHRASES: Readonly<Record<string, ReadonlyArray<string>>> = Object.freeze({
  en: [
    "since last time",
    "since the last time",
    "like last time",
    "as last time",
    "as before",
    "same as before",
    "as earlier",
    "as above",
    "see above",
    "as mentioned",
    "as discussed",
    "as previously",
  ],
  ru: [
    "с прошлого раза",
    "как в прошлый раз",
    "как раньше",
    "как ранее",
    "как прежде",
    "то же что раньше",
    "как выше",
    "см. выше",
    "смотри выше",
    "как упоминалось",
    "как обсуждалось",
    "как сказано выше",
  ],
});

/** The phrases that refer to an earlier reading in the board language `tag`; `en` for a language with no row. */
export function pulseChangePhrases(tag: string): ReadonlyArray<string> {
  const primary = LANGUAGE_TAG_RE.test(tag) ? tag.split("-")[0]!.toLowerCase() : "en";
  return Object.hasOwn(CHANGE_PHRASES, primary) ? CHANGE_PHRASES[primary]! : CHANGE_PHRASES.en!;
}

const en: PulseStrings = {
  title: "Pulse board",
  kind: { question: "question", approval: "approval", action: "action", notice: "notice" },
  state: { open: "open", answered: "answered", done: "done", withdrawn: "withdrawn" },
  answered: "answered (waits for the agent)",
  waiting: { blocked: "blocked", continuing: "continuing" },
  line: { now: "now", recent: "recent", next: "next" },
  stale: "stale",
  numberChanging: "number is changing",
  was: (token) => `was ${token}`,
  language: "Language",
  lastChange: "Last change",
  noChange: "none",
  instant: (day, time) => `${day} ${time} UTC`,
  counts: (c) =>
    `${c.owner} waiting for the owner, ${c.news} news, ${c.blocked} blocking work, ${c.closed} closed recently.`,
  newsLabel: (n) => `News: ${n}`,
  outsideProjects: "Outside projects",
  emptyGroup: "No item is on the board.",
  since: (day) => `since ${day}`,
  deadline: (day) => `by ${day}`,
  meanwhile: "Meanwhile",
  closed: (state, day) => `${state} ${day}`,
  seen: (day) => `seen ${day}`,
  replaces: (tokens) => `Replaces: ${tokens.join(", ")}`,
  replacedBy: (token, day) => `replaced by ${token} ${day}`,
  answer: "answer",
  closedMore: (n) => `${n} more closed`,
  moreSessions: (n) => `${n} more ${n === 1 ? "session" : "sessions"}`,
  notice220:
    "A machine still on version 2.2.0 writes this board and no longer sees every change made " +
    "here: update every machine.",
  webPage: (address) => `Web page: ${address}`,
  outdatedServers: (n, atLeast = false) =>
    (atLeast ? "At least " : "") +
    (n === 1
      ? "1 outdated Open Second Brain server on the machine that writes this page cannot write " +
        "the board: restart its session."
      : `${n} outdated Open Second Brain servers on the machine that writes this page cannot ` +
        "write the board: restart their sessions."),
  outdatedServersUncompleted: () =>
    "The check of the outdated Open Second Brain servers on the machine that writes this page " +
    "could not be completed: their count is unknown.",
  blockHeader: (tag, project, c) =>
    `Pulse board (${tag}), project ${project}: ${c.open} open, ${c.answered} answered, ` +
    `${c.news} notices, ${c.stale} stale.`,
  // The closing line is the notice rule's own duty sentence (change
  // pulse-notices, D11), taken from its one definition; it names
  // brain_pulse itself, so the block keeps its room for the items.
  blockFooter: `${PULSE_NOTICE_RULE.footer.en} ${PULSE_ASK_RULE.footer.en}`,
  blockReplies: (tokens, more) =>
    `Replies waiting: ${[...tokens, ...(more > 0 ? [`+${more}`] : [])].join(", ")}. ` +
    `${PULSE_NOTICE_RULE.footer.en} ${PULSE_ASK_RULE.footer.en}`,
  blockMore: (n) => `+${n} more`,
  turnReminder: `${PULSE_NOTICE_RULE.turnReminder.en} ${PULSE_ASK_RULE.turnReminder.en}`,
  readNote: PULSE_ASK_RULE.readNote.en,
  childSession:
    "This session runs as a child session (OPEN_SECOND_BRAIN_SESSION_ROLE=child): it may read " +
    "the pulse board but not write it. Put your question for the owner into your report to " +
    "the session that started you.",
  replyUnknown: (spelling) => `Pulse =${spelling}: no item has this number.`,
  replySeveral: (spelling, list) =>
    `Pulse =${spelling} names more than one item: ${list}. Ask the owner which one is meant.`,
  replyMore: (n) => `and ${n} more: read them with the tool`,
  replyArchived: (token, project, raisedAt, summary) =>
    `Pulse =${token} is archived (project ${project}, raised ${raisedAt}), summary "${summary}". Nothing is to be recorded.`,
  replyOtherProject: (token, project) =>
    `Pulse =${token} belongs to project ${project}. Nothing was recorded. Tell the owner, and ` +
    `that =${token} ? shows the item here and =${token} ! followed by the answer records the ` +
    "answer on it from here.",
  replyOwn: (token, kind, state, project, summary) =>
    `Pulse =${token} (${kind}, ${state}, project ${project}), summary "${summary}". The owner's line is a reply to this ` +
    "item: act on it, record the answer on it with brain_pulse and close it.",
  replyClosed: (state) => ` It is ${state}; reopen it with a reason if the reply needs it.`,
  replyShow: (token, kind, state, project, summary) =>
    `Pulse =${token} (${kind}, ${state}, project ${project}), summary "${summary}". The owner asks to see ` +
    "this item: read it in full with brain_pulse and show it to the owner; nothing is to be recorded.",
  replyInsist: (token, kind, state, project, summary, id) =>
    `Pulse =${token} (${kind}, ${state}, project ${project}), summary "${summary}". The owner insists from ` +
    "another project's session: record the owner's words after the ! as the answer on this " +
    `item with brain_pulse, an answer change with item ${id}, a change_text saying that the ` +
    "owner answered and a spoken_text saying it in one short sentence for the ear; do no work " +
    "on it and do not close it: the work and the close stay with " +
    `project ${project}.`,
  replyInsistClosed: (token, kind, state, project, summary) =>
    `Pulse =${token} (${kind}, ${state}, project ${project}), summary "${summary}". The owner insists from ` +
    `another project's session, but the item is ${state} and takes no answer: record nothing, ` +
    `and tell the owner it must be reopened in project ${project} first.`,
  replyDropped: (n) =>
    n === 1
      ? "Pulse: 1 reply line of the owner was not read. Tell the owner to send it again."
      : `Pulse: ${n} reply lines of the owner were not read. Tell the owner to send them again.`,
  replyBoardBusy:
    "Pulse: the board could not be read just now. Read the item with brain_pulse before " +
    "acting on the owner's line.",
  candidate: (token, marks, project, raisedAt, summary) =>
    `${token} (${[...marks, `project ${project}`, `raised ${raisedAt}`].join(", ")}), summary "${summary}"`,
  contextCut: (kept, total) =>
    `_Injection truncated to budget: kept ${kept} of ${total} characters to fit the host's context limit._`,
  languageNote: (tag) =>
    `Board language: ${tag}. Write every text the owner reads (summaries, details, work lines, answers, change texts) in ${tag}.`,
  noTable: (tag) => `the board language ${tag} has no table, so the fixed words are English`,
  emptyBoard: "the pulse board is empty",
  written: (outcome) => outcome,
  orderSet: (letters) =>
    `project order: ${letters.join(", ")}; the projects not named follow in their order of first appearance`,
  orderCleared: "project order cleared: the projects come in their order of first appearance",
  orderUnknown: (name) => `no project of the board is named ${name}`,
  orderIncomplete: (shards) =>
    `${shards.join(", ")} could not be read whole, so the order was not changed; try again once the sync is done`,
  orderOtherStore:
    "the configuration now names another brain store than the one opened, so the order was not changed",
  nameSet: (letters, name) => `project ${letters} is shown as ${name}`,
  nameCleared: (letters) => `project ${letters} is shown by its key again`,
  nameUnknown: (name) => `no project of the board is named ${name}`,
  nameNotAProject: (name) =>
    `${name} is no project: Outside projects and a group of an earlier version keep their labels`,
  nameInvalid: (problem) => `the name was not set: ${problem}`,
  nameIncomplete: (shards) =>
    `${shards.join(", ")} could not be read whole, so the name was not changed; try again once the sync is done`,
  nameOtherStore:
    "the configuration now names another brain store than the one opened, so the name was not changed",
  adoptionRefused: (key, open, answered) =>
    `The first write from this folder would move the 2.2.0 items of ${key} (${open} open, ` +
    `${answered} answered) into Outside projects for good. Nothing was written. Ask the owner ` +
    `to run o2b brain pulse adopt ${key} <project> to place them, or adopt ${key} q to allow ` +
    "the move; then write again.",
  adoptDone: (key, target, items) =>
    `Group ${key} now belongs to ${target} (${items} ${items === 1 ? "item" : "items"}).`,
  adoptUnknownGroup: (key) => `no group of an earlier version on the board has the key ${key}`,
  adoptAlready: (key, target) => `group ${key} belongs to ${target} already`,
  adoptIncomplete: (shards) =>
    `${shards.join(", ")} could not be read whole, so nothing was adopted; try again once the sync is done`,
  moveRecorded: (token) => `recorded, now =${token}`,
  moveNothing: (target) => `nothing to move (already in ${target})`,
  moveArchived: (token) => `item ${token} is archived and cannot be moved`,
  moveInvalidToken: (token) =>
    `${token} is not an item token such as o2b4, or a number of an earlier version such as 2.11`,
  moveIncomplete: (shards) =>
    `${shards.join(", ")} could not be read whole, so nothing was moved; try again once the sync is done`,
  itemLabels: {
    summary: "summary",
    details: "details",
    waiting: "waiting",
    meanwhile: "meanwhile",
    deadline: "deadline",
    key: "key",
    agent: "agent",
    raised: "raised",
    formerNumbers: "former numbers",
    displaced: "number is changing: another item holds the number it claimed",
    stale: "stale",
    archived: "archived",
    keptUntil: "kept until",
    keptUntilCheckpoint: "kept until checkpoint",
    answer: "answer",
    round: "round",
    project: "project",
    updated: "updated",
    human: "human",
    byAgent: "agent",
  },
  noSuchNumber: (number) => `no item has the number ${number}`,
  changeSentence: {
    raised: "Raised by an earlier version.",
    // Only an edit of 2.2.0 reaches it: an edit of this release always carries the agent's text.
    edited: "Edited by an earlier version.",
    closed: "Closed by the owner from a terminal.",
    withdrawn: "Withdrawn by the owner from a terminal.",
    reopened: "Reopened by the owner from a terminal.",
    answered: "Answered by the owner from a terminal.",
    renumbered: "Given a new number after two machines raised at once.",
    renamed: "Given new letters for its project.",
    adopted: "Moved to its project.",
    moved: "Moved to another project by the owner.",
    archived: "Archived after its retention ended.",
  },
  earlierChangeSentence: {
    raised: "Raised by an earlier version.",
    edited: "Edited by an earlier version.",
    closed: "Closed by an earlier version.",
    withdrawn: "Withdrawn by an earlier version.",
    reopened: "Reopened by an earlier version.",
    answered: "Answered by an earlier version.",
  },
  staleSentence: "No news from the agent for three days.",
  seenSentence: "Marked as seen by the owner on the page.",
  sampleSentence: "A sample change to test the change command",
};

/**
 * The form of a Russian noun after the number `n`: `one` after 1, 21,
 * 31 and the like, `few` after 2 to 4 and their like, `many` otherwise
 * (5 to 20, and 11 to 14 of every hundred).
 */
function ruPlural(n: number, one: string, few: string, many: string): string {
  const tens = n % 100;
  const units = n % 10;
  if (tens >= 11 && tens <= 14) return many;
  if (units === 1) return one;
  if (units >= 2 && units <= 4) return few;
  return many;
}

const ru: PulseStrings = {
  title: "Пульс",
  kind: {
    question: "вопрос",
    approval: "согласование",
    action: "действие",
    notice: "уведомление",
  },
  state: { open: "открыт", answered: "отвечен", done: "закрыт", withdrawn: "снят" },
  answered: "отвечен (ждёт агента)",
  waiting: { blocked: "работа стоит", continuing: "работа идёт" },
  line: { now: "сейчас", recent: "недавно", next: "дальше" },
  stale: "давно ждёт",
  numberChanging: "номер меняется",
  was: (token) => `был ${token}`,
  language: "Язык",
  lastChange: "Последнее изменение",
  noChange: "ещё не было",
  instant: (day, time) => `${day} ${time} UTC`,
  counts: (c) =>
    `Ждут владельца: ${c.owner}, новости: ${c.news}, работа стоит: ${c.blocked}, закрыто недавно: ${c.closed}.`,
  newsLabel: (n) => `Новости: ${n}`,
  outsideProjects: "Вне проектов",
  emptyGroup: "На доске ничего нет.",
  since: (day) => `с ${day}`,
  deadline: (day) => `до ${day}`,
  meanwhile: "Тем временем",
  closed: (state, day) => `${state === "done" ? "закрыт" : "снят"} ${day}`,
  seen: (day) => `просмотрено ${day}`,
  replaces: (tokens) => `Заменяет: ${tokens.join(", ")}`,
  replacedBy: (token, day) => `заменено пунктом ${token} ${day}`,
  answer: "ответ",
  closedMore: (n) => `ещё закрыто: ${n}`,
  moreSessions: (n) => `ещё ${n} ${ruPlural(n, "сеанс", "сеанса", "сеансов")}`,
  notice220:
    "На эту доску пишет машина, где ещё стоит версия 2.2.0, и она видит не все изменения " +
    "отсюда: обновите каждую машину.",
  webPage: (address) => `Веб-страница: ${address}`,
  outdatedServers: (n, atLeast = false) =>
    (atLeast ? "Как минимум " : "") +
    `${n} ${ruPlural(n, "устаревший сервер", "устаревших сервера", "устаревших серверов")} ` +
    "Open Second Brain на машине, которая пишет эту страницу, " +
    `${ruPlural(n, "не может", "не могут", "не могут")} писать на доску: перезапустите ` +
    `${ruPlural(n, "его сеанс", "их сеансы", "их сеансы")}.`,
  outdatedServersUncompleted: () =>
    "Проверка устаревших серверов Open Second Brain на машине, которая пишет эту страницу, не " +
    "завершена: их число неизвестно.",
  blockHeader: (tag, project, c) =>
    `Пульс (${tag}), проект ${project}: открыто: ${c.open}, отвечено: ${c.answered}, ` +
    `уведомлений: ${c.news}, давно ждут: ${c.stale}.`,
  blockFooter: `${PULSE_NOTICE_RULE.footer.ru} ${PULSE_ASK_RULE.footer.ru}`,
  blockReplies: (tokens, more) =>
    `Ответы ждут: ${[...tokens, ...(more > 0 ? [`ещё ${more}`] : [])].join(", ")}. ` +
    `${PULSE_NOTICE_RULE.footer.ru} ${PULSE_ASK_RULE.footer.ru}`,
  blockMore: (n) => `ещё ${n}`,
  turnReminder: `${PULSE_NOTICE_RULE.turnReminder.ru} ${PULSE_ASK_RULE.turnReminder.ru}`,
  readNote: PULSE_ASK_RULE.readNote.ru,
  childSession:
    "Этот сеанс запущен как дочерний (OPEN_SECOND_BRAIN_SESSION_ROLE=child): он может читать " +
    "доску Пульса, но не писать на неё. Свой вопрос владельцу включите в отчёт сеансу, " +
    "который вас запустил.",
  replyUnknown: (spelling) => `Пульс =${spelling}: пункта с таким номером нет.`,
  replySeveral: (spelling, list) =>
    `Пульс =${spelling} называет несколько пунктов: ${list}. Спросите владельца, какой из них он имеет в виду.`,
  replyMore: (n) => `и ещё ${n}: прочитайте их инструментом`,
  replyArchived: (token, project, raisedAt, summary) =>
    `Пульс =${token} в архиве (проект ${project}, поднят ${raisedAt}), тема "${summary}". Записывать ничего не нужно.`,
  replyOtherProject: (token, project) =>
    `Пульс =${token} относится к проекту ${project}. Ничего не записано. Скажите об этом ` +
    `владельцу и о том, что =${token} ? показывает пункт здесь, а =${token} ! с текстом ` +
    "ответа записывает отсюда ответ на него.",
  replyOwn: (token, kind, state, project, summary) =>
    `Пульс =${token} (${kind}, ${state}, проект ${project}), тема "${summary}". Строка владельца — ответ на этот ` +
    "пункт: выполните его, запишите ответ через brain_pulse и закройте пункт.",
  replyClosed: (state) =>
    ` Пункт ${state}; если ответ этого требует, откройте его снова с причиной.`,
  replyShow: (token, kind, state, project, summary) =>
    `Пульс =${token} (${kind}, ${state}, проект ${project}), тема "${summary}". Владелец просит показать ` +
    "этот пункт: прочитайте его целиком через brain_pulse и покажите владельцу; записывать " +
    "ничего не нужно.",
  replyInsist: (token, kind, state, project, summary, id) =>
    `Пульс =${token} (${kind}, ${state}, проект ${project}), тема "${summary}". Владелец настаивает из ` +
    "сеанса другого проекта: запишите слова владельца после ! как ответ на этот пункт через " +
    `brain_pulse, назвав пункт неизменным идентификатором ${id}, с текстом изменения о том, ` +
    "что владелец ответил; работу по пункту не выполняйте и не закрывайте его: работа и " +
    `закрытие остаются за проектом ${project}.`,
  replyInsistClosed: (token, kind, state, project, summary) =>
    `Пульс =${token} (${kind}, ${state}, проект ${project}), тема "${summary}". Владелец настаивает из ` +
    `сеанса другого проекта, но пункт ${state} и ответа не принимает: ничего не записывайте и ` +
    `скажите владельцу, что сначала пункт нужно открыть снова в проекте ${project}.`,
  replyDropped: (n) =>
    `Пульс: не прочитано строк ответа владельца: ${n}. Попросите владельца прислать их снова.`,
  replyBoardBusy:
    "Пульс: доску сейчас не удалось прочитать. Прочитайте пункт через brain_pulse, прежде " +
    "чем выполнять строку владельца.",
  candidate: (token, marks, project, raisedAt, summary) =>
    `${token} (${[...marks, `проект ${project}`, `поднят ${raisedAt}`].join(", ")}), тема "${summary}"`,
  contextCut: (kept, total) =>
    `_Текст сокращён до бюджета: оставлено ${kept} из ${total} символов, чтобы уложиться в предел хоста._`,
  languageNote: (tag) =>
    `Язык доски: ${tag}. Пишите каждый текст, который читает владелец (темы, подробности, строки работы, ответы, тексты изменений), на языке ${tag}.`,
  noTable: (tag) => `у языка доски ${tag} нет таблицы, поэтому служебные слова — по-английски`,
  emptyBoard: "доска Пульса пуста",
  written: (outcome) => {
    switch (outcome) {
      case "recorded":
        return "записано";
      case "updated":
        return "обновлено";
      case "already_recorded":
        return "уже записано";
      default:
        return outcome;
    }
  },
  orderSet: (letters) =>
    `порядок проектов: ${letters.join(", ")}; остальные проекты идут за ними в порядке появления на доске`,
  orderCleared: "порядок проектов снят: проекты идут в порядке появления на доске",
  orderUnknown: (name) => `на доске нет проекта ${name}`,
  orderIncomplete: (shards) =>
    `${shards.join(", ")} не прочитаны целиком, поэтому порядок не изменён; повторите после синхронизации`,
  orderOtherStore:
    "конфигурация теперь указывает на другое хранилище, а не на открытое, поэтому порядок не изменён",
  nameSet: (letters, name) => `проект ${letters} показан как ${name}`,
  nameCleared: (letters) => `проект ${letters} снова показан по ключу`,
  nameUnknown: (name) => `на доске нет проекта ${name}`,
  nameNotAProject: (name) =>
    `${name} — не проект: «Вне проектов» и группа предыдущей версии сохраняют свои подписи`,
  nameInvalid: (problem) => `название не задано: ${problem}`,
  nameIncomplete: (shards) =>
    `${shards.join(", ")} не прочитаны целиком, поэтому название не изменено; повторите после синхронизации`,
  nameOtherStore:
    "конфигурация теперь указывает на другое хранилище, а не на открытое, поэтому название не изменено",
  adoptionRefused: (key, open, answered) =>
    `Первая запись из этой папки навсегда перенесла бы пункты группы ${key} версии 2.2.0 ` +
    `(открыто: ${open}, отвечено: ${answered}) во «Вне проектов». Ничего не записано. Попросите ` +
    `владельца выполнить o2b brain pulse adopt ${key} <проект>, чтобы разместить их, или adopt ` +
    `${key} q, чтобы разрешить перенос; затем запишите снова.`,
  adoptDone: (key, target, items) =>
    `Группа ${key} теперь относится к ${target} (${ruPlural(items, "пункт", "пункта", "пунктов")}: ${items}).`,
  adoptUnknownGroup: (key) => `на доске нет группы предыдущей версии с ключом ${key}`,
  adoptAlready: (key, target) => `группа ${key} уже относится к ${target}`,
  adoptIncomplete: (shards) =>
    `${shards.join(", ")} не прочитаны целиком, поэтому ничего не перенесено; повторите после синхронизации`,
  moveRecorded: (token) => `записано, теперь =${token}`,
  moveNothing: (target) => `переносить нечего (уже в ${target})`,
  moveArchived: (token) => `пункт ${token} в архиве и не может быть перенесён`,
  moveInvalidToken: (token) => `${token} не является токеном пункта или номером предыдущей версии`,
  moveIncomplete: (shards) =>
    `${shards.join(", ")} не прочитаны целиком, поэтому пункт не перенесён; повторите после синхронизации`,
  itemLabels: {
    summary: "тема",
    details: "подробности",
    waiting: "ожидание",
    meanwhile: "тем временем",
    deadline: "срок",
    key: "ключ",
    agent: "агент",
    raised: "поднят",
    formerNumbers: "прежние номера",
    displaced: "номер меняется: заявленный номер занят другим пунктом",
    stale: "давно ждёт",
    archived: "в архиве",
    keptUntil: "держать до",
    keptUntilCheckpoint: "держать до контрольной точки",
    answer: "ответ",
    round: "раунд",
    project: "проект",
    updated: "обновлён",
    human: "владелец",
    byAgent: "агент",
  },
  noSuchNumber: (number) => `пункта с номером ${number} нет`,
  changeSentence: {
    raised: "Создано предыдущей версией.",
    edited: "Изменено предыдущей версией.",
    closed: "Закрыто владельцем из терминала.",
    withdrawn: "Отозвано владельцем из терминала.",
    reopened: "Открыто снова владельцем из терминала.",
    answered: "Отвечено владельцем из терминала.",
    renumbered: "Дан новый номер после одновременного создания на двух машинах.",
    renamed: "Даны новые буквы проекта.",
    adopted: "Перенесено в свой проект.",
    moved: "Перенесено владельцем в другой проект.",
    archived: "Архивировано после истечения срока хранения.",
  },
  earlierChangeSentence: {
    raised: "Создано предыдущей версией.",
    edited: "Изменено предыдущей версией.",
    closed: "Закрыто предыдущей версией.",
    withdrawn: "Отозвано предыдущей версией.",
    reopened: "Открыто снова предыдущей версией.",
    answered: "Отвечено предыдущей версией.",
  },
  staleSentence: "От агента нет новостей три дня.",
  seenSentence: "Отмечено владельцем как просмотренное на странице.",
  sampleSentence: "Пробное изменение для проверки команды изменений",
};

const TABLES: Readonly<Record<string, PulseStrings>> = Object.freeze({ en, ru });

/** The languages that have a table. */
export const PULSE_LANGUAGES: ReadonlyArray<{ readonly tag: string }> = Object.freeze(
  Object.keys(TABLES).map((tag) => Object.freeze({ tag })),
);

/** The tags that have a table. */
export const pulseLanguages = (): string[] => Object.keys(TABLES);

/**
 * The primary-language subtags whose script is not Latin (change
 * pulse-spoken-ear): on a board of one of these a `spoken_text` holds no
 * Latin letter, since a voice of that language reads one badly. Every
 * other language is written in the Latin script or reads one well.
 */
const NON_LATIN_PRIMARY: ReadonlySet<string> = new Set([
  "ru",
  "uk",
  "be",
  "bg",
  "mk",
  "sr",
  "kk",
  "ky",
  "tg",
  "mn",
  "el",
  "he",
  "yi",
  "ar",
  "fa",
  "ur",
  "ps",
  "hi",
  "bn",
  "pa",
  "gu",
  "ta",
  "te",
  "kn",
  "ml",
  "mr",
  "ne",
  "si",
  "th",
  "lo",
  "km",
  "my",
  "ka",
  "hy",
  "am",
  "zh",
  "ja",
  "ko",
]);

/**
 * Whether the board language `language` is written in the Latin script
 * (change pulse-spoken-ear), from the language tag and never from the
 * table of the interface: an explicit script subtag decides (`Latn`
 * allows Latin letters, any other script subtag refuses them), else the
 * primary-language subtag does, against {@link NON_LATIN_PRIMARY}; a tag
 * that is none of the set allows them.
 */
export function pulseLatinScript(language: string): boolean {
  const subtags = (LANGUAGE_TAG_RE.test(language) ? language : "en").toLowerCase().split("-");
  // A script subtag is four letters (BCP 47): a four-character numeric
  // variant (`de-1996`) is not one, so the primary language decides.
  const script = subtags.slice(1).find((subtag) => /^[a-z]{4}$/.test(subtag));
  if (script !== undefined) return script === "latn";
  return !NON_LATIN_PRIMARY.has(subtags[0]!);
}

/** The resolved board language: its tag, its words, and whether it fell back to `en`. */
export interface PulseLanguage {
  readonly tag: string;
  readonly strings: PulseStrings;
  /** `true` when the tag has no table and the words are English. */
  readonly fallback: boolean;
  /** The sentence that names the fallback; "" when there is none. */
  readonly noTable: string;
}

/** Resolve `tag` to its table, on its primary subtag; no table: `en`, and the answer names it. */
export function pulseLanguage(tag: string): PulseLanguage {
  const primary = LANGUAGE_TAG_RE.test(tag) ? tag.split("-")[0]!.toLowerCase() : "en";
  const table = Object.hasOwn(TABLES, primary) ? TABLES[primary] : undefined;
  if (table !== undefined) return { tag, strings: table, fallback: false, noTable: "" };
  return { tag, strings: en, fallback: true, noTable: en.noTable(tag) };
}

/** The refusal message of a write in a child session, in the board language `tag` (design D12, D9). */
export const childSessionMessage = (tag: string): string => pulseLanguage(tag).strings.childSession;

/**
 * The instruction to write owner-facing text in the board language `tag`,
 * which every read and write answer carries (design D9.3); a language
 * with no table adds that its fixed words are English.
 */
export function pulseLanguageNote(tag: string): string {
  const { strings, noTable } = pulseLanguage(tag);
  const note = strings.languageNote(tag);
  return noTable === "" ? note : `${note} ${noTable.charAt(0).toUpperCase()}${noTable.slice(1)}.`;
}

/**
 * The note a read answer of `brain_pulse` carries: the board language
 * note, then the ask rule in one line (a host without hooks gets the rule
 * from no hook, so the tool's answer repeats it; change of the pulse ask
 * rule). A write answer keeps the language note alone.
 */
export function pulseReadNoteOf(tag: string): string {
  return `${pulseLanguageNote(tag)} ${pulseLanguage(tag).strings.readNote}`;
}

/**
 * The name a group is shown by: a project's display name when one is
 * given (change pulse-project-names, design D6), rendered defensively by
 * `pulseShownName`; else a project's or a 2.2.0 group's key as it is, and
 * the group of outside projects by its name in the table.
 */
export function pulseGroupLabel(
  group: string,
  strings: PulseStrings,
  displayName: string | null = null,
): string {
  if (group === PULSE_OUTSIDE_GROUP) return strings.outsideProjects;
  return pulseShownName(displayName) ?? group;
}

/**
 * The marks of an item's token (design D2, D7.4): "number is changing"
 * while another item holds the number it claimed, "was <token>" for seven
 * days after its renumber. The page, the session block, the command's
 * listing and the reply hook's candidates show the same marks.
 */
export const pulseTokenMarks = (
  item: { readonly displaced: boolean; readonly was: string | null },
  strings: PulseStrings,
): string[] => [
  ...(item.displaced ? [strings.numberChanging] : []),
  ...(item.was === null ? [] : [strings.was(item.was)]),
];

/** The words of a language with no table, as the page's header names it. */
export const pulseNoTableNote = (tag: string): string => pulseLanguage(tag).noTable;
