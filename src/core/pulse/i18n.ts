/**
 * The fixed words of the pulse board (design D9; spec `pulse-board`): the
 * title, the counts, every state, kind and waiting word, the work line
 * labels, the marks, the words of the session block and of the reply
 * messages, the refusals and the fixed change sentences. They are English,
 * system words. The board has no language of its own (change
 * pulse-writing-language): every other text on it is what an agent wrote,
 * in the language it speaks with the user ({@link PULSE_LANGUAGE_RULE} in
 * `language-rule.ts`), and nothing here selects a word by a language.
 *
 * The record text (summaries, details, answers, work lines) never passes
 * through here: it is what an agent or the owner wrote, in any language.
 * Stored enum values (`open`, `blocked`, the kinds) never change; only
 * what is shown for them does.
 *
 * A leaf: it imports the board's constants and the leaf rule of a
 * display name only, so the view's page
 * writer, the session block, the reply hook, the handler and the verb
 * all take their words from here.
 */

import { OWNER_STATEMENT_FLAG } from "../store/constants.ts";
import {
  PULSE_OUTSIDE_GROUP,
  type PulseCloseState,
  type PulseItemKind,
  type PulseState,
  type PulseWaiting,
} from "./constants.ts";
import { pulseShownName } from "./name-rule.ts";
import { PULSE_NOTICE_RULE } from "./notice-rule.ts";
import {
  PULSE_CHANGE_SENTENCE_KEYS,
  PULSE_EARLIER_SENTENCE_KEYS,
  pulseSentence,
  type PulseEarlierOp,
} from "./sentences.ts";
import type { PulseDiffOp } from "./types.ts";

export type { PulseEarlierOp } from "./sentences.ts";

/**
 * The language of every fixed word, and the value the `language` field of
 * the snapshot and of the change document keeps for compatibility when no
 * agent stated a tag (change pulse-writing-language): it names no board
 * language, which no longer exists.
 */
export const PULSE_FIXED_LANGUAGE = "en";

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
  readonly blockHeader: (project: string, c: PulseBlockCounts) => string;
  /** The closing line of the session block. */
  readonly blockFooter: string;
  /** The line of the session block naming the replies that wait. */
  readonly blockReplies: (tokens: ReadonlyArray<string>, more: number) => string;
  /** The count line of the session block. */
  readonly blockMore: (n: number) => string;
  /** The turn reminder a later turn is given again (change pulse-notices, D11). */
  readonly turnReminder: string;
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
  /** The reply hook in a declared child session: the item, then what the line asks (`replyForChild`). */
  readonly replyChild: (
    token: string,
    kind: string,
    state: string,
    project: string,
    summary: string,
    asks: string,
  ) => string;
  /** What a line asks of a declared child, which writes nothing on the board and reports instead. */
  readonly replyForChild: {
    readonly own: string;
    readonly ownClosed: (state: string) => string;
    readonly show: string;
    readonly otherProject: (token: string) => string;
    readonly insist: (id: string) => string;
    readonly insistClosed: (state: string, project: string) => string;
    /** A spelling that names several items. */
    readonly several: (spelling: string, list: string) => string;
    /** Follows a line that names no item to work on: an unknown or an archived one. */
    readonly report: string;
    /** The count of candidates beyond the ones listed; a child has no tool to read them with. */
    readonly more: (n: number) => string;
    readonly dropped: (n: number) => string;
    readonly boardBusy: string;
  };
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
   * The sentences of the project changes of the change command (change
   * pulse-causal-scope): a rename of a project's letters, a 2.2.0 group a
   * project took, and an agent that owes news on its open items of a
   * project. They name no token, no machine and no path. An agent that
   * is not known (`null`) is named by the sentence itself.
   */
  readonly lettersChangedSentence: (was: string, letters: string) => string;
  readonly groupAdoptedSentence: (group: string | null) => string;
  readonly agentStaleSentence: (agent: string | null, project: string) => string;
  /**
   * The change text of the close the owner's mark of a notice writes on
   * the web page (change pulse-notices, design D5), stored with the record.
   */
  readonly seenSentence: string;
  /**
   * The summary and the text of the sample change `o2b brain pulse
   * trigger test` sends (change pulse-spoken-name).
   */
  readonly sampleSentence: string;
}

/**
 * The phrases that refer to an earlier reading (design D15): a change
 * text holding one of them, case-insensitively and as a substring, is
 * refused, in a text of any language.
 */
export const PULSE_CHANGE_PHRASES: ReadonlyArray<string> = Object.freeze([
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
]);

/** The English sentence of each op of `keys`, rendered from the table of sentences. */
function mapSentences<Op extends string>(
  keys: Readonly<Record<Op, Parameters<typeof pulseSentence>[0]>>,
): Readonly<Record<Op, string>> {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(keys).map(([op, key]) => [
        op,
        pulseSentence(key as Parameters<typeof pulseSentence>[0]),
      ]),
    ) as Record<Op, string>,
  );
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
  blockHeader: (project, c) =>
    `Pulse board, project ${project}: ${c.open} open, ${c.answered} answered, ` +
    `${c.news} notices, ${c.stale} stale.`,
  // The closing line is the notice rule's own duty sentence (change
  // pulse-notices, D11), taken from its one definition; it names
  // brain_pulse itself, so the block keeps its room for the items.
  blockFooter: PULSE_NOTICE_RULE.footer,
  blockReplies: (tokens, more) =>
    `Replies waiting: ${[...tokens, ...(more > 0 ? [`+${more}`] : [])].join(", ")}. ` +
    PULSE_NOTICE_RULE.footer,
  blockMore: (n) => `+${n} more`,
  turnReminder: PULSE_NOTICE_RULE.turnReminder,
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
  replyChild: (token, kind, state, project, summary, asks) =>
    `Pulse =${token} (${kind}, ${state}, project ${project}), summary "${summary}". ${asks} Do not write the board.`,
  replyForChild: {
    own:
      "A line of your prompt replies to this item: put the answer to it into your report; the " +
      "session that reads it records the answer.",
    ownClosed: (state) =>
      `A line of your prompt replies to this item, which is ${state} and takes no answer: put the ` +
      "line into your report, and that the item must be reopened first if the line needs it.",
    show:
      "A line of your prompt asks to see this item: show it in your report; nothing is to be " +
      "recorded.",
    otherProject: (token) =>
      "A line of your prompt replies to this item of another project: put the line into your " +
      `report; nothing is to be recorded unless the owner insists with =${token} ! and the answer.`,
    insist: (id) =>
      "A line of your prompt insists on an answer to this item of another project: put the words " +
      "after the ! into your report, and do no work on the item; the session that reads it " +
      `records them on item ${id}.`,
    insistClosed: (state, project) =>
      "A line of your prompt insists on an answer to this item of another project, but it is " +
      `${state} and takes none: put into your report that it must be reopened in project ${project} ` +
      "first; nothing is to be recorded.",
    several: (spelling, list) =>
      `Pulse =${spelling} names more than one item: ${list}. Put the question which one is meant ` +
      "into your report.",
    report: "Put the line of your prompt that names it into your report.",
    more: (n) => `and ${n} more`,
    dropped: (n) =>
      n === 1
        ? "Pulse: 1 reply line of your prompt was not read. Say so in your report."
        : `Pulse: ${n} reply lines of your prompt were not read. Say so in your report.`,
    boardBusy:
      "Pulse: the board could not be read just now. Put the line of your prompt that names an " +
      "item into your report, and that its item was not read.",
  },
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
    `to run o2b brain pulse adopt ${key} <project> ${OWNER_STATEMENT_FLAG} to place them, or ` +
    `adopt ${key} q ${OWNER_STATEMENT_FLAG} to allow the move; then write again.`,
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
  // Every fixed change sentence is rendered from the one table of
  // sentences by key (change pulse-sentence-key): the key a change
  // carries and the English sentence it prints come from the same entry.
  changeSentence: mapSentences(PULSE_CHANGE_SENTENCE_KEYS),
  earlierChangeSentence: mapSentences(PULSE_EARLIER_SENTENCE_KEYS),
  staleSentence: pulseSentence("item.stale"),
  lettersChangedSentence: (was, letters) =>
    pulseSentence("project.letters_changed", { previous_letters: was, letters }),
  groupAdoptedSentence: (group) =>
    group === null
      ? pulseSentence("project.group_adopted_unnamed")
      : pulseSentence("project.group_adopted", { group }),
  agentStaleSentence: (agent, project) =>
    agent === null
      ? pulseSentence("project.agent_stale_unnamed", { project_spoken_name: project })
      : pulseSentence("project.agent_stale", { agent, project_spoken_name: project }),
  seenSentence: pulseSentence("item.seen_by_owner"),
  sampleSentence: pulseSentence("test.sample"),
};

/** The fixed words of the board: English, system words. */
export const PULSE_STRINGS: PulseStrings = en;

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
