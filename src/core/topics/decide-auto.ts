/**
 * The front door of a live dream pass's model work (change
 * `dream-closed-questions`, design D1): the asynchronous callers of a
 * live pass (the CLI dream verb, the MCP dream tool, the maintenance
 * lane's dream task) await this right before `dream()`. On the dream
 * owner's device of a brain served from the store it
 *
 *  1. produces every closed question as a dream work item, whether or not
 *     the pass will find anything else to change, and
 *  2. lets the decision model executor answer what it may,
 *
 * both within the model budget (`dream.model_budget_ms`, default
 * {@link DREAM_MODEL_BUDGET_MS}), production first. The answers take
 * effect in topic planning, at the tail of the pass. A synchronous dream
 * caller, a dry run and a preview never call it: they produce nothing
 * and ask nothing.
 *
 * Fail-open: every error but the refusal of a missing operation answers
 * `undefined`, and the pass runs as it would with nothing produced.
 */

import {
  openDream,
  type ClosedQuestionsRun,
  type DreamAgentHost,
  type DreamExecutorsGroup,
  type DreamOperations,
  type DreamPlace,
  type DreamQueue,
  type DreamQueueGroup,
  type DreamWorkItem,
  type DreamWorkStateName,
  type ProduceSpec,
} from "../dream/index.ts";
import type { DecisionProvider } from "../decision-model/index.ts";
import {
  closedProduceSpec,
  closedQuestions,
  readTopicQuestionState,
  wordingGroups,
  type ClosedQuestion,
  type TopicQuestionState,
  registerTopicWork,
} from "./decide-operations.ts";
import type { ClosedOperation } from "../decision-model/index.ts";
import {
  TOPIC_QUESTION_MEMBERS,
  TOPIC_WORDING_OPERATION,
  wordingProduceSpec,
  type TopicPlanningOperations,
  type TopicQuestionOperations,
  type TopicWorkOperations,
} from "./decide-questions.ts";
import { withBackgroundLockWait } from "../store/local-lock.ts";
import {
  MissingOperationError,
  requireOperationFacts,
  requireOwnerProtection,
  requirePolicyOperations,
  type BoardHost,
  type OwnerProtection,
  type PlatformDirsEnv,
} from "../paths/index.ts";
import { foldTopics } from "./fold.ts";
import { readTopicsOf } from "./read.ts";

/** The model budget of a live pass when `dream.model_budget_ms` is unset. */
export const DREAM_MODEL_BUDGET_MS = 20_000;

/** What asking the closed questions takes from the dream and the decision model (`loadTopicPassOperations`). */
export interface TopicAskOperations
  extends
    TopicQuestionOperations,
    Pick<
      DreamQueueGroup,
      | "DreamQueueIncompleteSnapshotError"
      | "askedAgainOccurrence"
      | "closeDuplicateWork"
      | "dreamQueueOn"
      | "produceWorkBatch"
    >,
    DreamExecutorsGroup {}

/** The members of {@link TopicAskOperations}, complete by its type. */
export const TOPIC_ASK_MEMBERS: Readonly<Record<keyof TopicAskOperations, true>> = {
  ...TOPIC_QUESTION_MEMBERS,
  DreamQueueIncompleteSnapshotError: true,
  RELEASE_EGRESS_REFUSED: true,
  RELEASE_SHADOW: true,
  askedAgainOccurrence: true,
  assertDreamOwner: true,
  closeDuplicateWork: true,
  dreamQueueOn: true,
  produceWorkBatch: true,
  runAgentExecutor: true,
  runDecisionExecutor: true,
};

/** What a live pass takes: the registration, the questions it asks and its planning. */
export interface TopicPassOperations
  extends TopicWorkOperations, TopicAskOperations, TopicPlanningOperations {}

/**
 * Load what a pass asks and plans the topics with, and register the topic
 * operations. A caller awaits this before it reads or writes anything.
 */
export async function loadTopicPassOperations(): Promise<TopicPassOperations> {
  const work = await registerTopicWork();
  const dream = await openDream().groups("queue", "executors");
  const { openDecisionModel } = await import("../decision-model/index.ts");
  const model = await openDecisionModel().groups("questions", "operations");
  return {
    ...work,
    BUILTIN_USE_THRESHOLDS: model.BUILTIN_USE_THRESHOLDS,
    DreamQueueIncompleteSnapshotError: dream.DreamQueueIncompleteSnapshotError,
    RELEASE_EGRESS_REFUSED: dream.RELEASE_EGRESS_REFUSED,
    RELEASE_SHADOW: dream.RELEASE_SHADOW,
    THRESHOLD_NAME: model.THRESHOLD_NAME,
    askedAgainOccurrence: dream.askedAgainOccurrence,
    assertDreamOwner: dream.assertDreamOwner,
    closeDuplicateWork: dream.closeDuplicateWork,
    dreamQueueOn: dream.dreamQueueOn,
    isClosedOperation: model.isClosedOperation,
    markAppliedByPlanning: dream.markAppliedByPlanning,
    produceWorkBatch: dream.produceWorkBatch,
    readDreamOwner: dream.readDreamOwner,
    recheckAccepted: dream.recheckAccepted,
    runAgentExecutor: dream.runAgentExecutor,
    runDecisionExecutor: dream.runDecisionExecutor,
  };
}

export interface PrepareClosedQuestionsOptions {
  readonly protectToOwner: OwnerProtection;
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The board's host operations the queue serves a `board-candidates` item with. */
  readonly boardHost: BoardHost;
  /** Builds this checkout's CLI argv prefix for managed model-work sessions. */
  readonly o2bCommand: () => ReadonlyArray<string>;
  /** This machine under the config naming the store. */
  readonly place: DreamPlace;
  /** How the dream agent's program is found and started. */
  readonly agentHost: DreamAgentHost;
  /** The operations of the pass about to run: what an item of its queue is reread with. */
  readonly operations: Pick<DreamOperations, "loadBrainConfig" | "preferencePageProse">;
  /** What the topics take from the dream and the decision model, loaded before the pass. */
  readonly topicOperations: TopicAskOperations;
  /** Wall clock (default `Date.now`): the budget runs on it. */
  readonly now?: () => number;
  /** The date the dream run is for (its `now`), when it has one. */
  readonly runAt?: Date;
  /** Injected provider (tests): replaces the whole chain. */
  readonly provider?: DecisionProvider;
  /** Config environment override (tests). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** What is left of the caller's own deadline, in ms: the budget is clamped to it. */
  readonly deadlineMs?: number;
  /** The agent the queue records name (default: the configured agent). */
  readonly agent?: string;
  /**
   * The launched agent's time budget for this pass, instead of
   * `dream_agent_budget_ms` (a catch-up run's: what is left of its own
   * budget); still clamped to the caller's deadline less the reserve.
   */
  readonly agentBudgetMs?: number;
  /**
   * The caller is a background pass (`o2b dream run`): production's store
   * locks wait as the pass's own do ({@link withBackgroundLockWait}), not
   * the five seconds of a command a person waits on.
   */
  readonly background?: boolean;
}

/**
 * What is left of a caller's deadline of `timeoutMs` (null: none) after
 * `elapsedMs`: the front door clamps its budget to it. `undefined` leaves
 * the front door its own budget.
 */
export function decideBudgetWithin(
  timeoutMs: number | null,
  elapsedMs: number,
): number | undefined {
  if (timeoutMs === null) return undefined;
  return Math.max(0, timeoutMs - elapsedMs);
}

/**
 * The model budget of `vault`'s live passes, in ms, read with the caller's
 * `loadBrainConfig`: settings that cannot be read give the default budget.
 */
function dreamModelBudgetMs(
  { loadBrainConfig }: Pick<DreamOperations, "loadBrainConfig">,
  vault: string | null,
  configPath: string,
): number {
  try {
    return loadBrainConfig(vault, configPath).dream.model_budget_ms ?? DREAM_MODEL_BUDGET_MS;
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return DREAM_MODEL_BUDGET_MS;
  }
}

/**
 * Produce the closed questions of the pass about to run and have the
 * decision model answer them, on the dream owner's device. `undefined`
 * when this device is not the owner's, the brain has no store, a shard
 * could not be read, or anything but a refusal by name was thrown. An
 * operation the caller left out is refused by name before anything is
 * read: it is a defect of the composition, never an absent question run.
 */
export async function prepareClosedQuestions(
  vault: string | null,
  options: PrepareClosedQuestionsOptions,
): Promise<ClosedQuestionsRun | undefined> {
  requireOwnerProtection(options.protectToOwner);
  requireOperationFacts(
    options,
    ["platformDirsEnv", "boardHost", "o2bCommand", "place", "agentHost", "topicOperations"],
    "the closed questions",
  );
  requirePolicyOperations(
    options.operations,
    ["preferencePageProse", "loadBrainConfig"],
    "the closed questions",
  );
  const topics = options.topicOperations;
  requireOperationFacts(topics, Object.keys(TOPIC_ASK_MEMBERS), "the closed questions");
  try {
    const { place } = options;
    // No question is produced and no model asked for a pass that is refused.
    const gate = topics.assertDreamOwner(vault, { live: true, place });
    if (gate.status !== "owner") return undefined;
    if (place.readDeviceId() === null) return undefined;
    const clock = options.now ?? Date.now;
    const startedAt = Date.now();
    const budget = Math.min(
      dreamModelBudgetMs(options.operations, vault, place.configPath),
      options.deadlineMs ?? Number.POSITIVE_INFINITY,
    );
    const until = clock() + budget;
    const queue = topics.dreamQueueOn(gate.store, {
      vault,
      writer: options.agent ?? place.agentName(),
      place,
      preferencePageProse: options.operations.preferencePageProse,
      boardHost: options.boardHost,
      boardTopics: { foldTopics, readTopicsOf },
    });
    const at = options.runAt?.getTime() ?? clock();
    const state = readTopicQuestionState(gate.store, at, topics);
    if (state === null) return undefined;
    // Production is unconditional (design D1): a quiet brain's backlog is
    // never stuck behind a pass that finds nothing else to change.
    const produce = () => produceTopicQuestions(queue, state, { until, clock }, topics);
    const produced = options.background === true ? withBackgroundLockWait(produce) : produce();
    const executed = await topics.runDecisionExecutor(queue, {
      until,
      clock,
      protectToOwner: options.protectToOwner,
      platformDirsEnv: options.platformDirsEnv,
      place,
      ...(options.env !== undefined ? { env: options.env } : {}),
      ...(options.provider !== undefined ? { provider: options.provider } : {}),
    });
    // The launched agent (change `dream-launched-agent`, design D4): what
    // only an agent may answer, under its own budget, clamped to what the
    // caller has left.
    const agent = await topics.runAgentExecutor(queue, gate.owner, {
      protectToOwner: options.protectToOwner,
      platformDirsEnv: options.platformDirsEnv,
      o2bCommand: options.o2bCommand,
      place,
      agentHost: options.agentHost,
      ...(options.env !== undefined ? { env: options.env } : {}),
      ...(options.agentBudgetMs !== undefined ? { budgetMs: options.agentBudgetMs } : {}),
      ...(options.deadlineMs !== undefined
        ? { callerRemainingMs: options.deadlineMs - (Date.now() - startedAt) }
        : {}),
    });
    return {
      produced: produced.produced,
      left: produced.left,
      asked: executed.status === "ran" ? executed.asked : {},
      answered: executed.status === "ran" ? executed.answered : 0,
      agent:
        agent.status === "ran"
          ? { status: "ran", answered: agent.answered }
          : { status: "skipped", reason: agent.reason, answered: 0 },
    };
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return undefined;
  }
}

// ----- Production -----------------------------------------------------------

/**
 * Producing the closed questions (change `dream-closed-questions`, design
 * D3): every eligible subject of every operation gets an item, oldest
 * first, with no lookback window and no per-pass cap. What bounds a run
 * is its deadline; the subjects it did not reach are counted, and the
 * next run continues, since an item already queued for the same input is
 * skipped by identity.
 *
 * Items are written in chunks through `produceWorkBatch` (one gate, one
 * lock, one read of the queue per chunk); the deadline is checked before
 * each chunk.
 *
 * A subject is asked once at a time: while an item of the same operation
 * about it is still open (waiting, out on a lease, or answered and not yet
 * applied), no second item is produced for a changed input. The take
 * rechecks the open item's input and replaces it then, once, with the
 * input of that moment. Without this every new topic or reworded topic
 * re-asked every waiting routing question (on a real brain, 20,518 route
 * items for 4,569 records in one night, each one a full copy of the
 * question).
 *
 * A question that still stands after the queue closed its asking (its
 * subject looked gone at a take, or it was superseded) is asked again,
 * a bounded number of times ({@link TOPIC_REASK_MAX}); one whose life
 * ended is not.
 */

/** Items written per batch: the deadline is checked between batches. */
export const PRODUCE_CHUNK = 100;

export interface ProduceTopicQuestionsResult {
  /** Items written by this run. */
  readonly produced: number;
  /** Subjects whose item was already queued for the same input. */
  readonly existing: number;
  /** Subjects the run did not reach before its deadline. */
  readonly left: number;
  /** Open items an older build had asked again, closed as superseded. */
  readonly duplicates: number;
  /** Items written by this run, per operation. */
  readonly asked: Readonly<Record<ClosedOperation, number>>;
}

/** States of an item that still stands for its subject: asked and not settled. */
const OPEN_STATES: ReadonlySet<DreamWorkStateName> = new Set([
  "waiting",
  "leased",
  "accepted",
  "awaiting-review",
]);

/** The releases after which no taker offers an item again for the same input. */
type SetAsideReasons = Pick<TopicAskOperations, "RELEASE_EGRESS_REFUSED" | "RELEASE_SHADOW">;

/** Whether no taker offers `item` again for its own input. */
function setAside(item: DreamWorkItem, reasons: SetAsideReasons): boolean {
  const release = item.last_release;
  return (
    release !== null &&
    release.input_hash === item.body.input_hash &&
    (release.reason === reasons.RELEASE_SHADOW || release.reason === reasons.RELEASE_EGRESS_REFUSED)
  );
}

/**
 * How many times a question that still stands is asked again after its
 * earlier askings were closed (cancelled or superseded) with its input
 * unchanged. An item's id is its question's identity, so without a new
 * asking such a question was never asked again: on a real brain the
 * groups that qualified for a topic each matched an item closed weeks
 * before, and no topic could be made of them.
 */
export const TOPIC_REASK_MAX = 5;

/**
 * The asking of `spec` to produce now, or `null` when none is due: the
 * first asking while no item of its identity exists; another one, with
 * `/again-<n>` on its occurrence, while each earlier asking was closed by
 * the queue (not by the end of its life, which ends the question) and
 * fewer than {@link TOPIC_REASK_MAX} were; none while an asking is open
 * or finished (its answer stands).
 */
function nextAsking(
  spec: ProduceSpec,
  queued: ReadonlyMap<string, DreamWorkItem>,
  {
    askedAgainOccurrence,
    DREAM_WORK_LIFE_OVER_NOTE,
    dreamWorkItemBody,
  }: Pick<
    TopicAskOperations,
    "DREAM_WORK_LIFE_OVER_NOTE" | "askedAgainOccurrence" | "dreamWorkItemBody"
  >,
): ProduceSpec | null {
  let asking = spec;
  for (let n = 1; ; n += 1) {
    const item = queued.get(dreamWorkItemBody(asking).id);
    if (item === undefined) return asking;
    if (item.state !== "closed" || item.closed?.note === DREAM_WORK_LIFE_OVER_NOTE) return null;
    if (n > TOPIC_REASK_MAX) return null;
    asking = { ...spec, occurrence: askedAgainOccurrence(spec.occurrence, n) };
  }
}

/** A question of one version about one subject. */
function subjectKey(spec: {
  readonly operation: string;
  readonly subject: string;
  readonly prompt_version: string;
  readonly schema_version: string;
}): string {
  return [spec.operation, spec.subject, spec.prompt_version, spec.schema_version].join("\u0000");
}

/**
 * The open item of each question (operation, subject, version): the first
 * in the fold that still waits to be asked or applied. An item set aside
 * for its own input (asked in shadow, refused by egress) does not stand:
 * no taker offers it again until its input changes, so a changed input
 * needs its own item.
 */
function openItemsBySubject(
  items: Iterable<DreamWorkItem>,
  reasons: SetAsideReasons,
): Map<string, string> {
  const open = new Map<string, string>();
  for (const item of items) {
    if (!OPEN_STATES.has(item.state) || setAside(item, reasons)) continue;
    const key = subjectKey(item.body);
    if (!open.has(key)) open.set(key, item.id);
  }
  return open;
}

function byOccurrence(x: ClosedQuestion, y: ClosedQuestion): number {
  if (x.occurrence !== y.occurrence) return x.occurrence < y.occurrence ? -1 : 1;
  if (x.operation !== y.operation) return x.operation < y.operation ? -1 : 1;
  return x.subject < y.subject ? -1 : x.subject > y.subject ? 1 : 0;
}

/**
 * Queue every closed question `state` asks, oldest first, until `until`
 * on `clock`.
 */
export function produceTopicQuestions(
  queue: DreamQueue,
  state: TopicQuestionState,
  options: { readonly until: number; readonly clock: () => number },
  operations: TopicAskOperations,
): ProduceTopicQuestionsResult {
  // Each qualifying group's wording item rides beside its `topic-new` item
  // (change `dream-launched-agent`, design D6): same occurrence, so both
  // land in one batch.
  // Questions an older build asked again are closed first, the newest of
  // each kept: the take rechecks that one.
  const duplicates = operations.closeDuplicateWork(
    queue,
    new Set<string>([...operations.CLOSED_OPERATIONS, TOPIC_WORDING_OPERATION]),
    (item) => setAside(item, operations),
  );
  const snapshot = operations.readDreamWork(queue.store);
  if (snapshot.unreadable.length > 0) {
    throw new operations.DreamQueueIncompleteSnapshotError(snapshot.unreadable);
  }
  const queued = snapshot.items;
  const open = openItemsBySubject(snapshot.items.values(), operations);
  const wordings = new Map<string, ProduceSpec>();
  const questions = closedQuestions(state).toSorted(byOccurrence);
  const asking = new Map<ClosedQuestion, ProduceSpec>();
  for (const question of questions) {
    const spec = closedProduceSpec(question, operations);
    if (open.has(subjectKey(spec))) continue;
    const next = nextAsking(spec, queued, operations);
    if (next !== null) asking.set(question, next);
  }
  const newQuestionOf = new Map(
    questions.filter((q) => q.operation === "topic-new").map((q) => [q.subject, q]),
  );
  for (const entry of wordingGroups(state)) {
    // A wording follows the live asking of its `topic-new` question: the
    // open one, or the one asked again now. One whose question is closed
    // for good is not asked: no approval can come for it.
    let after = entry.after;
    if (after !== null) {
      const question = newQuestionOf.get(entry.group.key);
      const spec = question === undefined ? undefined : closedProduceSpec(question, operations);
      const fresh = question === undefined ? undefined : asking.get(question);
      after =
        (spec === undefined ? undefined : open.get(subjectKey(spec))) ??
        (fresh === undefined ? undefined : operations.dreamWorkItemBody(fresh).id) ??
        after;
      if (queued.get(after)?.state === "closed") continue;
    }
    const spec = wordingProduceSpec(after === entry.after ? entry : { ...entry, after });
    if (open.has(subjectKey(spec))) continue;
    // Asked again, like its question, when the queue closed its asking.
    const next = nextAsking(spec, queued, operations);
    if (next !== null) wordings.set(entry.group.key, next);
  }
  const pending = questions.filter((question) => asking.has(question));
  const specsOf = (q: ClosedQuestion): ProduceSpec[] => {
    const spec = asking.get(q)!;
    if (q.operation !== "topic-new") return [spec];
    const wording = wordings.get(q.subject);
    wordings.delete(q.subject);
    return wording === undefined ? [spec] : [spec, wording];
  };
  const asked = Object.fromEntries(operations.CLOSED_OPERATIONS.map((op) => [op, 0])) as Record<
    ClosedOperation,
    number
  >;
  let produced = 0;
  let existing = questions.length - pending.length;
  let done = 0;
  while (done < pending.length) {
    if (options.clock() >= options.until) break;
    const chunk = pending.slice(done, done + PRODUCE_CHUNK);
    const specs: Array<{ spec: ProduceSpec; operation: ClosedOperation | null }> = chunk.flatMap(
      (q) =>
        specsOf(q).map((spec) => ({
          spec,
          operation: spec.operation === q.operation ? q.operation : null,
        })),
    );
    // Approved groups whose wording waits (no `topic-new` question any more).
    if (done + chunk.length >= pending.length) {
      for (const spec of wordings.values()) specs.push({ spec, operation: null });
      wordings.clear();
    }
    const result = operations.produceWorkBatch(
      queue,
      specs.map((s) => s.spec),
    );
    result.items.forEach((item, i) => {
      const operation = specs[i]!.operation;
      if (item.created) {
        produced += 1;
        if (operation !== null) asked[operation] += 1;
      } else existing += 1;
    });
    done += chunk.length;
  }
  if (pending.length === 0 && wordings.size > 0 && options.clock() < options.until) {
    const result = operations.produceWorkBatch(queue, [...wordings.values()]);
    for (const item of result.items) {
      if (item.created) produced += 1;
      else existing += 1;
    }
  }
  return { produced, existing, left: pending.length - done, asked, duplicates };
}
