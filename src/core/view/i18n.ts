/**
 * The fixed words of the human view (spec `human-view`): headings,
 * introductions and labels. They are English: the view's quoted source
 * text (a rule, a note, a decision) never passes through here and stays in
 * the language it was written in.
 */

import type { BoardColumn } from "../board/index.ts";
import { columnLabel } from "../board/constants.ts";
import type { PersonFacet } from "../rules/rule-subject.ts";
import type { TopicLogClass, TopicShownStatus } from "../topics/constants.ts";

/** Log classes a topic page shows (every class but `routine`). */
export type EarnedLogClass = Exclude<TopicLogClass, "routine">;

export interface ViewStrings {
  readonly aboutTitle: string;
  readonly aboutIntro: string;
  readonly aboutEmpty: string;
  /** The heading of each facet of `about-me.md`. */
  readonly facetTitle: Readonly<Record<PersonFacet, string>>;
  /** The closing line of `about-me.md`: how many more rules about the owner there are, and where. */
  readonly aboutMore: (count: number) => string;
  readonly generalSubject: string;
  readonly rulesTitle: string;
  readonly rulesIntro: string;
  readonly rulesEmpty: string;
  readonly rulesProject: (project: string) => string;
  readonly rulesSection: Readonly<
    Record<"person" | "environment" | "unclassified" | "held", string>
  >;
  readonly rulesHeldIntro: string;
  /** The mark of a rule held back from `about-me.md`, with the reason. */
  readonly heldBack: (reason: string) => string;
  /** The mark of a rule an agent recorded and no use was recorded for. */
  readonly notSeenInUse: string;
  readonly decisionsTitle: string;
  readonly decisionsIntro: string;
  readonly decisionsEmpty: string;
  /** `decisions.md` when every decision is older than its window. */
  readonly decisionsRecentEmpty: string;
  /** The line of `decisions.md` that links the year pages. */
  readonly decisionsOlder: (links: string) => string;
  readonly decisionsYearTitle: (year: string) => string;
  readonly decisionsYearIntro: string;
  readonly decisionsBack: string;
  /** The heading of the board's outside projects on a decisions page. */
  readonly outsideProjects: string;
  readonly reviewOn: (date: string) => string;
  readonly historyTitle: (year: number, week: number) => string;
  readonly historyIntro: string;
  readonly historyDecision: (text: string) => string;
  readonly historyRule: (text: string) => string;
  readonly historyRetired: (text: string) => string;
  /** Monday first, as ISO weeks count. */
  readonly weekdays: ReadonlyArray<string>;
  readonly topicStatus: Readonly<Record<TopicShownStatus, string>>;
  /** The status line of a topic page; `resolved` for a done topic. */
  readonly statusLine: (label: string, resolved: string | null) => string;
  /** The label before the status on its line, as {@link statusLine} writes it. */
  readonly statusLabel: string;
  readonly topicNoDescription: string;
  readonly topicGoal: string;
  readonly topicMilestones: string;
  readonly topicDecisions: string;
  readonly topicQuestions: string;
  readonly topicResolvedQuestions: string;
  readonly topicLog: string;
  readonly topicRelated: string;
  readonly milestoneDone: (day: string) => string;
  readonly milestoneLooksDone: string;
  readonly questionLooksAnswered: string;
  readonly questionAnswer: (answer: string) => string;
  readonly goalProposal: (agent: string, goal: string) => string;
  readonly serves: (list: string) => string;
  /** The mark of a decision item that closed an open decision. */
  readonly decisionResolved: string;
  /** The outcome backfilled for a decision item. */
  readonly decisionOutcome: (outcome: string) => string;
  readonly logClass: Readonly<Record<EarnedLogClass, string>>;
  readonly because: (reason: string) => string;
  readonly scopePersonal: string;
  readonly scopeProject: (project: string) => string;
  readonly mergedFrom: (title: string) => string;
  readonly archiveLink: string;
  /** The related line naming how many records a topic holds and the command that lists them. */
  readonly heldRecords: (count: number, command: string) => string;
  /** The related line naming how many held records a page that lists them could not fit. */
  readonly heldMore: (count: number, command: string) => string;
  /**
   * The one fixed line of a topic page naming how many rules were learned
   * in its records: the rules themselves stand on the rules page, never as
   * topic items.
   */
  readonly rulesLearned: (count: number) => string;
  /** The fixed line under a topic's status naming the day it was made. */
  readonly topicOpened: (day: string) => string;
  /** The heading of a topic page's links to the history weeks that show its records. */
  readonly topicWeeks: string;
  /** The line after the weeks a topic page links: how many earlier weeks it does not. */
  readonly topicWeeksMore: (count: number) => string;
  /** The heading of a history week's links to the topics its records belong to. */
  readonly historyTopics: string;
  /** The line after the topics a week or a decisions page links: how many it does not. */
  readonly topicsMore: (count: number) => string;
  /** A history week's link to the week before it that has a page. */
  readonly historyEarlier: (link: string) => string;
  /** A history week's link to the week after it that has a page. */
  readonly historyLater: (link: string) => string;
  /** The heading of a decisions page's links to the topics that hold its decisions. */
  readonly decisionsByTopic: string;
  /** The heading of a history week's links to the project hubs its topics belong to. */
  readonly historyProjects: string;
  /** A topic page's line naming its project, linked to the project's hub. */
  readonly topicProjectHub: (link: string) => string;
  /** The title of a project's hub page. */
  readonly hubTitle: (project: string) => string;
  /** The fixed line under a hub's title. */
  readonly hubIntro: string;
  /** The heading of a hub's living topics. */
  readonly hubLiving: string;
  /** The heading of a hub's dormant topics. */
  readonly hubDormant: string;
  /** The heading of a hub's topics closed or done lately. */
  readonly hubClosed: string;
  /** The heading of a hub's decisions of the last weeks. */
  readonly hubDecisions: string;
  /** The heading of a hub's links to the history weeks of its topics. */
  readonly hubWeeks: string;
  /** One topic's line on a hub: its link, its status and the day of its last activity. */
  readonly hubTopicLine: (link: string, status: string, day: string) => string;
  /** One decision's line on a hub: its day, its text and the topic that holds it. */
  readonly hubDecisionLine: (day: string, text: string, topic: string) => string;
  /** The hub's link to every decision. */
  readonly hubAllDecisions: (link: string) => string;
  /** One topic's line under that heading: its link and the days of its decisions on the page. */
  readonly decisionsOfTopic: (link: string, days: string, more: number) => string;
  /** The kind a held record's line names. */
  readonly heldKind: Readonly<Record<"rule" | "note", string>>;
  readonly archiveTitle: (title: string) => string;
  readonly archiveIntro: string;
  readonly archiveBack: string;
  readonly reportIntro: (day: string) => string;
  readonly sourceTitle: (source: string) => string;
  readonly sourceIntro: (day: string) => string;
  /** The line every board family file opens with (task-board design D13.1): a view, and where cards are. */
  readonly boardAbout: string;
  /** A board column's label, from the board's vocabulary (task-board design D13.2). */
  readonly boardColumn: (column: BoardColumn) => string;
}

const EN: ViewStrings = {
  aboutTitle: "About me",
  aboutIntro:
    "Who you are and how you want to be spoken to and worked with, as your agents know it: " +
    "only rules about you as a person that hold in any project. Reword a line to correct its " +
    "rule, or delete the line to retire the rule.",
  aboutEmpty: "No rules about you yet.",
  facetTitle: {
    identity: "Who you are",
    tone: "How to talk to you",
    "working-style": "How you work",
    "personal-project": "Personal projects",
  },
  aboutMore: (count) =>
    count === 0
      ? "Every rule your agents follow, about projects and tools too, is on rules.md."
      : `${count} more rule(s) about you, and every rule about projects and tools, are on rules.md.`,
  generalSubject: "General",
  rulesTitle: "Rules",
  rulesIntro:
    "Every confirmed rule your agents follow, by whom it is about and then by subject. Reword " +
    "a line to correct its rule, or delete the line to retire the rule. A rule marked not yet " +
    "seen in use was recorded by an agent and no use of it was recorded since.",
  rulesEmpty: "No confirmed rules yet.",
  rulesProject: (project) => `Project: ${project}`,
  rulesSection: {
    person: "About you",
    environment: "Tools, models, accounts and machines",
    unclassified: "Not yet classified",
    held: "Held back from About me",
  },
  rulesHeldIntro:
    "Rules recorded as about you that name a project or hold machine text. They are still " +
    "followed as rules, and stay off About me until they are classified again.",
  heldBack: (reason) => `held back: ${reason}`,
  notSeenInUse: "not yet seen in use",
  decisionsTitle: "Decisions",
  decisionsIntro:
    "Decisions of the last 90 days, newest first: the ones recorded by you and your agents, " +
    "and your answers to questions and approvals on the pulse board, by project. Deleting a " +
    "line hides it on this page; deleting an answer's line changes nothing on the board.",
  decisionsEmpty: "No decisions yet.",
  decisionsRecentEmpty: "No decisions in the last 90 days.",
  decisionsOlder: (links) => `Older decisions, one page per year: ${links}`,
  decisionsYearTitle: (year) => `Decisions of ${year}`,
  decisionsYearIntro:
    "Decisions older than 90 days, by month, newest first. Deleting a line hides it on this page.",
  decisionsBack: "Back to the decisions",
  outsideProjects: "Outside projects",
  reviewOn: (date) => `review on ${date}`,
  historyTitle: (year, week) => `Week ${week} of ${year}`,
  historyIntro: "What happened this week, day by day.",
  historyDecision: (text) => `Decision: ${text}`,
  historyRule: (text) => `New rule: ${text}`,
  historyRetired: (text) => `You retired a rule: ${text}`,
  weekdays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
  topicStatus: {
    active: "Active",
    waiting: "Waiting",
    blocked: "Blocked",
    "on-hold": "On hold",
    dormant: "Dormant",
    done: "Done",
    closed: "Closed",
  },
  statusLine: (label, resolved) =>
    resolved === null ? `Status: ${label}` : `Status: ${label} (resolved ${resolved})`,
  statusLabel: "Status",
  topicNoDescription: "No description yet.",
  topicGoal: "Goal",
  topicMilestones: "Milestones",
  topicDecisions: "Decisions",
  topicQuestions: "Open questions",
  topicResolvedQuestions: "Resolved questions",
  topicLog: "Log",
  topicRelated: "Related",
  milestoneDone: (day) => `done ${day}`,
  milestoneLooksDone: "looks done, confirm",
  questionLooksAnswered: "looks answered, confirm",
  questionAnswer: (answer) => `answer: ${answer}`,
  goalProposal: (agent, goal) => `Goal proposed by ${agent}: ${goal}`,
  serves: (list) => `serves: ${list}`,
  decisionResolved: "resolved open decision",
  decisionOutcome: (outcome) => `outcome: ${outcome}`,
  logClass: {
    correction: "correction",
    decision: "decision",
    blocker: "blocker",
    reframing: "reframing",
    rejected: "rejected approach",
    note: "note",
  },
  because: (reason) => `because ${reason}`,
  scopePersonal: "Personal matter",
  scopeProject: (project) => `Project: ${project}`,
  mergedFrom: (title) => `Merged from: ${title}`,
  archiveLink: "Older entries",
  heldRecords: (count, command) =>
    `Holds ${count} record(s) (notes, signals, decisions): \`${command}\` lists them`,
  heldMore: (count, command) => `${count} more record(s) not shown: \`${command}\` lists them all`,
  topicOpened: (day) => `Opened ${day}`,
  topicWeeks: "Weeks",
  topicWeeksMore: (count) => `and ${count} earlier ${count === 1 ? "week" : "weeks"}`,
  historyTopics: "Topics this week",
  topicsMore: (count) => `and ${count} more ${count === 1 ? "topic" : "topics"}`,
  historyEarlier: (link) => `Earlier week: ${link}`,
  historyLater: (link) => `Later week: ${link}`,
  decisionsByTopic: "Decisions by topic",
  historyProjects: "Projects this week",
  topicProjectHub: (link) => `Project: ${link}`,
  hubTitle: (project) => `Project ${project}`,
  hubIntro:
    "The living work of this project, rendered from its topics: edits of the lines below are not read, and the next render writes them again.",
  hubLiving: "Living topics",
  hubDormant: "Dormant topics",
  hubClosed: "Closed lately",
  hubDecisions: "Decisions of the last weeks",
  hubWeeks: "Weeks",
  hubTopicLine: (link, status, day) => `${link}: ${status}, last activity ${day}`,
  hubDecisionLine: (day, text, topic) => `${day}: ${text} (${topic})`,
  hubAllDecisions: (link) => `Every decision: ${link}`,
  decisionsOfTopic: (link, days, more) => `${link}: ${days}${more > 0 ? `, and ${more} more` : ""}`,
  rulesLearned: (count) =>
    `${count} ${count === 1 ? "rule was" : "rules were"} learned here; every rule stands on the rules page`,
  heldKind: { rule: "rule", note: "note" },
  archiveTitle: (title) => `${title}: archive`,
  archiveIntro: "Entries that moved off the topic page, newest first.",
  archiveBack: "Back to the topic",
  reportIntro: (day) => `Research report of ${day}.`,
  sourceTitle: (source) => `Source: ${source}`,
  sourceIntro: (day) => `Summary of a source, updated ${day}.`,
  boardAbout:
    "A view kept by Open Second Brain and written again at every render: change a card by " +
    "asking your agent or with o2b brain board. Cards are kept on the machine that created " +
    "them and shown by o2b brain board.",
  boardColumn: (column) => columnLabel(column),
};

/** The fixed words of the view. */
export const VIEW_STRINGS: ViewStrings = EN;
