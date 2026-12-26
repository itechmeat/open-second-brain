/**
 * What the human view receives from its callers: the values of the host, the
 * two steps of an automatic pass that other modules own, and the operations
 * of the rules, the topics, the task board and the pulse board. The view
 * resolves none of them itself. Each entry checks every
 * member its run needs before its first read, write or early return, so a
 * caller that left one out is refused by name and nothing is half done.
 */

import {
  MissingOperationError,
  requireOperationFacts,
  requirePolicyOperations,
} from "../paths/index.ts";
import type { ViewTarget, ViewTargetHost } from "../paths/index.ts";
import type { BoardNamesGroup, BoardViewGroup } from "../board/index.ts";
import type {
  BoardPageStep,
  PulseBoardGroup,
  PulseFoldGroup,
  PulseListingGroup,
  PulseViewOperations,
} from "../pulse/index.ts";
import type { RulesPersonRulesGroup, RulesSubjectsGroup } from "../rules/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import type {
  TopicsFoldGroup,
  TopicsPagesGroup,
  TopicsShowGroup,
  TopicsViewWriterGroup,
} from "../topics/index.ts";

/**
 * The values of the host, each a function of the configuration path, called
 * at the point of the pass that needs the value: a pass that stops earlier
 * calls none after it.
 */
export interface ViewPassHost {
  /** The device id of this machine, or `null` when none is configured; none is ever minted. */
  readonly deviceId: (configPath?: string) => string | null;
  /** The vault the configuration names, or `null`. */
  readonly vault: (configPath?: string) => string | null;
  /** The agent the records of a pass name. */
  readonly agent: (configPath?: string) => string;
  /** The checked view folder of a store and a vault, or `null` when none is configured. */
  readonly viewTarget: (
    storeRoot: string,
    configPath: string | undefined,
    vault: string | null,
  ) => ViewTarget | null;
  /** The view folder operations the board's page takes. */
  readonly viewTargetHost: ViewTargetHost;
}

/** What the import of late writes gets from the pass. */
export interface LateWritesInput {
  readonly store: StoreHandle;
  readonly vault: string | null;
  readonly agent: string;
  /** The vault's marker id, or null: the import then asks what else tells which vault it is. */
  readonly vaultId: string | null;
  readonly trigger: "dream" | "session-start" | "worker";
  readonly now?: () => number;
}

/** The two steps before the render of an automatic pass. */
export interface ViewPassSteps {
  /** Import what machines on an earlier release still wrote; never fails the pass. */
  readonly importLateWrites: (input: LateWritesInput) => unknown;
  /** Collect the garbage of the import before the render reads the store again. */
  readonly collectGarbage: () => void;
}

/** What the pages of the rules take from the rules module. */
export type ViewRuleOperations = Pick<
  RulesPersonRulesGroup,
  "PERSON_FACETS" | "foldRuleSubjects" | "heldBackFromAboutMe"
>;

/** The nightly check of the rules about the person, run by the step of a dream pass. */
export type ViewRuleCheck = Pick<RulesSubjectsGroup, "holdBackMisfiled" | "writeRuleSummary">;

/** What the pages and a render take from the topics module: groups `fold`, `pages` and `viewWriter`. */
export type ViewTopicOperations = TopicsFoldGroup &
  TopicsPagesGroup &
  Pick<
    TopicsViewWriterGroup,
    "claimSettled" | "foldViewWriter" | "releaseIfRequested" | "renderLockTarget"
  >;

/** What a claim of the writer role or a request for it takes from the topics module. */
export type ViewWriterRole = Pick<
  TopicsViewWriterGroup,
  "appendSetting" | "assertClockShape" | "readViewWriter"
>;

/** What the page of one topic takes from the topics module: groups `pages` and `show`. */
export type ViewTopicPageOperations = ViewTopicPages & Pick<TopicsShowGroup, "runTopicShow">;

/** The members of the topics a topic page is rendered with. */
export type ViewTopicPages = Pick<TopicsPagesGroup, (typeof TOPIC_PAGE)[number]>;

/** What the pages of the task board take from the board module: its group `view`. */
export type ViewBoardOperations = Omit<BoardNamesGroup, "isBoardFamilyPath"> & BoardViewGroup;

/** What the text of the pulse page takes from the pulse board: members of its group `listing`. */
export type ViewPulsePageOperations = Pick<
  PulseListingGroup,
  (typeof PAGE_FUNCTIONS)[number] | (typeof PAGE_FACTS)[number]
>;

/**
 * What a render takes from the pulse board: the operations the board itself
 * receives from its callers, handed on to its refresh, the text of its page,
 * and its groups `fold` and `board` as far as the pages read them.
 */
export type ViewPulseOperations = PulseViewOperations &
  ViewPulsePageOperations &
  Pick<PulseFoldGroup, "foldPulse" | "isPulseRecordKind" | "isPulseV2RecordKind"> &
  Pick<PulseBoardGroup, "readPulseSnapshot" | "refreshPulse" | "requirePulseViewOperations">;

/** What one automatic pass takes from its caller. */
export interface ViewAutoPorts {
  readonly pulse: ViewPulseOperations;
  readonly board: ViewBoardOperations;
  readonly host: ViewPassHost;
  readonly steps: ViewPassSteps;
  readonly rules: ViewRuleOperations;
  readonly topics: ViewTopicOperations;
}

/** What the step of a dream pass takes from its caller. */
export interface ViewDreamPorts extends ViewAutoPorts {
  readonly rules: ViewRuleOperations & ViewRuleCheck;
}

/** The functions the text of the pulse page is made with. */
const PAGE_FUNCTIONS = [
  "orderPulseGroups",
  "pulseDetailsBlocks",
  "pulseDetailsSpans",
  "pulseReplaces",
  "pulseSections",
  "pulseShownDeadline",
  "pulseShownName",
  "pulseShownStale",
  "pulseTally",
  "pulseTokenMarks",
] as const;

/** The values of the pulse board its page is made with. */
const PAGE_FACTS = [
  "PULSE_LINE_BREAK_CHARS",
  "PULSE_OUTSIDE_GROUP",
  "PULSE_OUTSIDE_ID",
  "PULSE_PAGE_LOCK",
  "PULSE_STATE_DIR",
  "PULSE_STRINGS",
] as const;

/** The members of {@link ViewPulseOperations} one render calls itself. */
const PASS_PULSE = [
  "foldPulse",
  "isPulseRecordKind",
  "isPulseV2RecordKind",
  "outdatedServers",
  "readPulseSnapshot",
  "refreshPulse",
  "requirePulseViewOperations",
  "servedAddress",
] as const;

/** The members of {@link ViewBoardOperations} that are functions. */
const PASS_BOARD = [
  "boardFamilyNames",
  "boardItemKey",
  "boardNoteName",
  "buildBoard",
  "chooseBoardFamilyNames",
  "columnLabel",
  "entryTaking",
  "isBoardNoteName",
  "isProjectPageFileName",
  "projectPageName",
] as const;

/** The values of the task board its pages are made with. */
const BOARD_FACTS = [
  "BOARD_COLUMNS",
  "COLUMN_DOING",
  "COLUMN_DONE",
  "COLUMN_INBOX",
  "COLUMN_TODO",
  "COLUMN_WAITING",
  "MARK_CONFLICT",
  "MARK_LOOKS_DONE",
] as const;

/** The members of {@link ViewRuleOperations} that are functions. */
const PASS_RULES = ["foldRuleSubjects", "heldBackFromAboutMe"] as const;

/** The members of {@link ViewTopicPages}. */
const TOPIC_PAGE = [
  "heldRecordCounts",
  "heldRecordIds",
  "renderedTopics",
  "topicArchivePath",
  "topicFolders",
  "topicPagePath",
] as const;

/** The members of {@link ViewTopicOperations}. */
const PASS_TOPICS = [
  ...TOPIC_PAGE,
  "foldTopics",
  "topicCandidates",
  "decisionEventTitle",
  "decisionTitlesOfCatchUp",
  "isDecisionEvent",
  "withHeldDecisions",
  "isTopicRecordKind",
  "topicBodyRejection",
  "projectHubNames",
  "claimSettled",
  "foldViewWriter",
  "releaseIfRequested",
  "renderLockTarget",
] as const;

/** Refuse a page of one topic whose caller left out a member it needs. */
export function requireTopicPageOperations(
  topics: Partial<ViewTopicPageOperations> | undefined,
  entry: string,
): void {
  requirePolicyOperations(topics, [...TOPIC_PAGE, "runTopicShow"], entry);
}

/** Refuse a text of the pulse page whose caller left out a member it needs. */
export function requirePulsePageOperations(
  pulse: Partial<ViewPulsePageOperations> | undefined,
  entry: string,
): void {
  requirePolicyOperations(pulse, PAGE_FUNCTIONS, entry);
  requireOperationFacts(pulse, PAGE_FACTS, entry);
}

/** Refuse a render whose caller left out a member it needs. */
export function requireViewPassPorts(
  ports: Partial<Pick<ViewAutoPorts, "pulse" | "board" | "rules" | "topics">>,
  entry: string,
): void {
  requirePolicyOperations(ports.pulse, PASS_PULSE, entry);
  requirePulsePageOperations(ports.pulse, entry);
  // What the board's own refresh needs is the board's to say.
  ports.pulse?.requirePulseViewOperations?.(ports.pulse as PulseViewOperations, entry);
  requirePolicyOperations(ports.board, PASS_BOARD, entry);
  requireOperationFacts(ports.board, BOARD_FACTS, entry);
  requirePolicyOperations(ports.rules, PASS_RULES, entry);
  requireOperationFacts(ports.rules, ["PERSON_FACETS"], entry);
  requirePolicyOperations(ports.topics, PASS_TOPICS, entry);
}

/** Refuse an automatic pass whose caller left out a member it or its render needs. */
export function requireViewAutoPorts(ports: Partial<ViewAutoPorts>, entry: string): void {
  requireViewPassPorts(ports, entry);
  requirePolicyOperations(ports.host, ["deviceId", "vault", "agent", "viewTarget"], entry);
  requireOperationFacts(ports.host, ["viewTargetHost"], entry);
  // Asked inside a catch that takes a failure for an unresolved folder.
  requirePolicyOperations(ports.host?.viewTargetHost, ["configuredViewTargetDir"], entry);
  requireOperationFacts(ports.host?.viewTargetHost, ["platform"], entry);
  requirePolicyOperations(ports.steps, ["importLateWrites", "collectGarbage"], entry);
}

/** Refuse a board page step without a member the pass needs; `null` is an entry that found no page. */
export function requireBoardPageMembers(step: BoardPageStep | null, entry: string): void {
  if (step === null) return;
  requirePolicyOperations(step, ["pageExists", "refresh"], entry);
  requireOperationFacts(step, ["minBudgetMs"], entry);
}

/** Refuse a dream pass step whose caller left out a member the step or its pass needs. */
export function requireViewDreamPorts(ports: Partial<ViewDreamPorts>, entry: string): void {
  requireViewAutoPorts(ports, entry);
  requirePolicyOperations(ports.rules, ["holdBackMisfiled", "writeRuleSummary"], entry);
}

/**
 * Thrown by a read of the store in a pass whose time ran out. Where the pass
 * reads again after it stored an edit, the edit is stored when this is thrown.
 */
export class ViewOutOfTimeError extends Error {
  constructor() {
    super("the pass ran out of its time while it read the store");
  }
}

/**
 * Whether `err` is a caller's missing operation: a defect of the composition,
 * which no catch of the view turns into another answer.
 */
export function isMissingOperation(err: unknown): boolean {
  return err instanceof MissingOperationError;
}
