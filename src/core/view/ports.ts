/**
 * What the human view receives from its callers: the values of the host, the
 * two steps of an automatic pass that other modules own, and the operations
 * of the rules and the topics. The view resolves none of them itself. Each entry checks every
 * member its run needs before its first read, write or early return, so a
 * caller that left one out is refused by name and nothing is half done.
 */

import {
  MissingOperationError,
  requireOperationFacts,
  requirePolicyOperations,
} from "../paths/index.ts";
import type { ViewTarget, ViewTargetHost } from "../paths/index.ts";
import {
  PulseLaunchOperationsError,
  PulseViewOperationsError,
  requirePulseViewOperations,
} from "../pulse/view-operations.ts";
import type { BoardPageStep, PulseViewOperations } from "../pulse/view-operations.ts";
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

/** What one automatic pass takes from its caller. */
export interface ViewAutoPorts {
  readonly pulse: PulseViewOperations;
  readonly host: ViewPassHost;
  readonly steps: ViewPassSteps;
  readonly rules: ViewRuleOperations;
  readonly topics: ViewTopicOperations;
}

/** What the step of a dream pass takes from its caller. */
export interface ViewDreamPorts extends ViewAutoPorts {
  readonly rules: ViewRuleOperations & ViewRuleCheck;
}

/** The members of the pulse operations one render calls, itself or through the board's refresh. */
const PASS_PULSE = ["renderPage", "refreshPage", "servedAddress", "outdatedServers"] as const;

/** The launch operations the board's refresh starts its change command with. */
const PASS_LAUNCH = ["o2bCommand", "spawnSelfDetached"] as const;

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

/** Refuse a render whose caller left out a member it needs. */
export function requireViewPassPorts(
  ports: Partial<Pick<ViewAutoPorts, "pulse" | "rules" | "topics">>,
  entry: string,
): void {
  requirePulseViewOperations(ports.pulse, entry);
  requirePolicyOperations(ports.pulse, PASS_PULSE, entry);
  requirePolicyOperations(ports.pulse?.launch, PASS_LAUNCH, entry);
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
 * Whether `err` is a caller's missing operation: a defect of the composition,
 * which no catch of the view turns into another answer.
 */
export function isMissingOperation(err: unknown): boolean {
  return (
    err instanceof MissingOperationError ||
    err instanceof PulseViewOperationsError ||
    err instanceof PulseLaunchOperationsError
  );
}
