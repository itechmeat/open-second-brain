/**
 * The pulse board's change command, on the side of the refresh
 * (design D7): the queue of changes, the rule that says whether a
 * dispatcher serves it, and the dispatcher's start.
 *
 * `refreshPulse` calls {@link queuePulseChanges} under its
 * refresh lock, only after it wrote a snapshot with a non-empty diff, and
 * {@link checkPulseQueue} on every path but an incomplete read and a
 * baseline. Nothing here runs the operator's command: the dispatcher
 * (`o2b brain pulse trigger run`, `trigger-run.ts`) does, in a
 * detached process of its own, so a board write never waits for it.
 * Every failure is a line in the device-local trigger log and never
 * reaches the caller.
 *
 * Files, in the board's folder of the store's device-local state:
 *
 *  - `trigger-pending.json`: the queue, rewritten atomically under the
 *    refresh lock (never an append-mode file);
 *  - `trigger-state.json`: which dispatcher runs (`pid`, its process
 *    start identity `started`, its last beat `beat_at`), and, while it
 *    runs the command, that command (`command`: its `pid` and `started`),
 *    so the dispatcher that takes the file over from one that was killed
 *    stops it before its own first call;
 *  - `trigger.log`: one line per failure, kept to its last 200 lines;
 *  - `trigger-run.log`: the dispatcher's own error output, emptied at
 *    each start.
 */

import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import { atomicWriteText } from "../fs-atomic.ts";
import type { MachineCommand } from "../paths/index.ts";
import { withLocalLock } from "../store/local-lock.ts";
import type { StoreHandle } from "../store/store-open.ts";
import {
  PULSE_ITEM_KINDS,
  PULSE_REFRESH_LOCK,
  PULSE_STATE_DIR,
  PULSE_STATES,
  PULSE_TRIGGER_ERRORS_FILE,
  PULSE_TRIGGER_GRACE_MS,
  PULSE_TRIGGER_LOG_FILE,
  PULSE_TRIGGER_LOG_LINES,
  PULSE_TRIGGER_PENDING_FILE,
  PULSE_TRIGGER_SCHEMA,
  PULSE_TRIGGER_STATE_FILE,
  PULSE_WAITING,
  pulseOneLine,
} from "./constants.ts";
import type { PulseDispatcherHost } from "./dispatcher-host.ts";
import type { PulseCommandSettings, PulseDispatchHost } from "./host-facts.ts";
import { PULSE_STRINGS, pulseGroupLabel, type PulseStrings } from "./i18n.ts";
import { rethrowMissingOperation, type PulseLaunchOperations } from "./view-operations.ts";
import { parseSpelling, resolveSpelling } from "./resolver.ts";
import { leftOutLine, type LeftOut } from "./causal-scope.ts";
import { spokenOfChange, spokenSummaryOf } from "./text-shape.ts";
import {
  PULSE_SENTENCES,
  pulseOpSentenceKeys,
  pulseQueuedSentenceKey,
  pulseSentenced,
  type PulseSentenceValues,
} from "./sentences.ts";
import {
  PULSE_CHANGE_OPS,
  type PulseChangeOrigin,
  type PulseChanges,
  type PulseItemChange,
  type PulseLineChange,
  type PulseSnapshot,
  type PulseTriggerCommand,
  type PulseTriggerHolder,
  type PulseTriggerQueue,
  type PulseTriggerState,
  type SnapshotDiffEntry,
  type SpellingIndex,
} from "./types.ts";

/** The change command's files and the refresh lock beside them. */
export interface PulseTriggerFiles {
  readonly dir: string;
  readonly pending: string;
  readonly state: string;
  readonly log: string;
  readonly errors: string;
  /** The refresh lock's target (design D5), which also guards the queue and the state. */
  readonly lock: string;
}

/** The change command's files of this machine's board. */
export function pulseTriggerFiles(store: StoreHandle): PulseTriggerFiles {
  const dir = join(store.deviceStateDir, PULSE_STATE_DIR);
  return {
    dir,
    pending: join(dir, PULSE_TRIGGER_PENDING_FILE),
    state: join(dir, PULSE_TRIGGER_STATE_FILE),
    log: join(dir, PULSE_TRIGGER_LOG_FILE),
    errors: join(dir, PULSE_TRIGGER_ERRORS_FILE),
    lock: join(dir, PULSE_REFRESH_LOCK),
  };
}

const isoOf = (ms: number): string => new Date(ms).toISOString();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Append one line to the trigger log, keeping its last 200 lines by
 * rewriting it atomically. The caller holds the refresh lock when another
 * process may write the log too. Never throws.
 */
export function appendPulseTriggerLog(
  store: StoreHandle,
  message: string,
  now: number = Date.now(),
): void {
  const files = pulseTriggerFiles(store);
  try {
    let lines: string[] = [];
    try {
      lines = readFileSync(files.log, "utf8")
        .split("\n")
        .filter((line) => line !== "");
    } catch {
      // no log yet
    }
    lines.push(`${isoOf(now)} ${message.replace(/[\r\n]+/g, " ")}`);
    mkdirSync(files.dir, { recursive: true });
    atomicWriteText(files.log, `${lines.slice(-PULSE_TRIGGER_LOG_LINES).join("\n")}\n`);
  } catch {
    // the log is best effort
  }
}

/** A queue file that is there and cannot be read, with the read failure. */
export interface UnreadableTriggerQueue {
  readonly unreadable: string;
}

/** The schema of the queue the previous build wrote (release 2.2.0). */
const PULSE_TRIGGER_SCHEMA_1 = 1;

/**
 * What carries a queue of the previous build over (design D15): the
 * board's index of spellings, through which the one resolver names the
 * item a change of it numbers and the token the page shows it by, and the
 * snapshot on disk, whose items' recent changes give the record, the time
 * and the sentence of the change, and whose language gives the fixed
 * sentence of a change no record made. Read only when such a queue is
 * found.
 */
export interface EarlierQueueContext {
  readonly index: SpellingIndex;
  readonly snapshot: PulseSnapshot | null;
}

/**
 * A queue of the previous build, in the shape of schema 2: the changes
 * whose fields allow it, and how many did not and were dropped.
 */
export interface CarriedTriggerQueue {
  readonly carried: PulseTriggerQueue;
  readonly dropped: number;
}

/**
 * A queue the previous build wrote, met before this build wrote a
 * snapshot and its index: it is left as it is, for the first refresh.
 */
export interface WaitingTriggerQueue {
  readonly waiting: true;
}

/**
 * The queue: `null` when there is none, `"corrupt"` when content that was
 * read does not parse (only that is removed as corrupt),
 * {@link UnreadableTriggerQueue} when the file is there and cannot be
 * read (its content may be a whole batch, so it is left in place), and
 * {@link CarriedTriggerQueue} for a queue the previous build wrote
 * (schema 1), which `earlier` carries over to schema 2;
 * {@link WaitingTriggerQueue} for such a queue while `earlier` has no
 * snapshot of this build and its index to carry it with (`null`): no
 * change of it is dropped for want of them.
 */
export function readTriggerQueue(
  path: string,
  earlier: () => EarlierQueueContext | null,
):
  | PulseTriggerQueue
  | null
  | "corrupt"
  | UnreadableTriggerQueue
  | CarriedTriggerQueue
  | WaitingTriggerQueue {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    const failure = err as NodeJS.ErrnoException;
    if (failure.code === "ENOENT") return null;
    return { unreadable: messageOf(err) };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return "corrupt";
  }
  if (
    !isRecord(parsed) ||
    (parsed["schema"] !== PULSE_TRIGGER_SCHEMA && parsed["schema"] !== PULSE_TRIGGER_SCHEMA_1) ||
    typeof parsed["first_queued_at"] !== "string" ||
    (parsed["previous_change_at"] !== null && typeof parsed["previous_change_at"] !== "string") ||
    !Array.isArray(parsed["changes"]) ||
    !Array.isArray(parsed["line_changes"]) ||
    (parsed["project_changes"] !== undefined && !Array.isArray(parsed["project_changes"]))
  ) {
    return "corrupt";
  }
  if (parsed["schema"] === PULSE_TRIGGER_SCHEMA_1) {
    const context = earlier();
    return context === null ? { waiting: true } : carryOver(parsed, context);
  }
  // A queue an earlier release left holds no project changes (change pulse-causal-scope).
  if (parsed["project_changes"] === undefined) parsed["project_changes"] = [];
  return parsed as unknown as PulseTriggerQueue;
}

/** The line a carried queue leaves in the log when some of its changes were dropped, else `null`. */
export function carriedQueueLine(queue: CarriedTriggerQueue): string | null {
  if (queue.dropped === 0) return null;
  return (
    `dropped ${queue.dropped} of the changes an earlier version queued in ` +
    `${PULSE_TRIGGER_PENDING_FILE}: their fields name no single item of the board, match no ` +
    "recent change of the item one to one, or do not fit the shape of schema 2; the others are " +
    "delivered"
  );
}

const isString = (value: unknown): value is string => typeof value === "string";
const isStringOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === "string";
const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isString);
const isOneOf = <T extends string>(list: ReadonlyArray<T>, value: unknown): value is T =>
  typeof value === "string" && (list as ReadonlyArray<string>).includes(value);
const CHANGE_ORIGINS: ReadonlyArray<PulseChangeOrigin> = ["local", "sync", "time"];

/** A change of the previous build's queue whose fields have their shape, its item resolved. */
interface ResolvedChange {
  readonly change: PulseItemChange;
  /** Whether a record made it, one of the item's recent changes: every op but `stale` and `archived`. */
  readonly recorded: boolean;
}

/**
 * The spelling the page showed for a former spelling of `item`, through
 * the one resolver (design D5.3): a token as it is, a 2.2.0 number
 * without the `@device` part of a displaced form; `null` when the
 * spelling does not name `item` among the items it names.
 */
function formerPageSpelling(spelling: string, item: string, index: SpellingIndex): string | null {
  const parsed = parseSpelling(spelling);
  if (parsed === null) return null;
  if (!resolveSpelling(spelling, index).items.some((e) => e.item === item)) return null;
  return parsed.form === "token" ? parsed.text : parsed.number;
}

/**
 * One change of the previous build's queue with its fields checked and
 * its spellings resolved, or `null` when they do not allow it: a field is
 * missing or of another type, its number names no item of the index or
 * more than one holder, or its former number does not name that item. Its token and
 * former token are the spellings the page shows today, so no device
 * reaches a payload of schema 2. Its record is matched apart
 * ({@link carryOver}); a `stale` change and an `archived` one have none
 * (a 2.2.0 archive is a retention end or a checkpoint, never its record).
 */
function resolvedChange(change: unknown, context: EarlierQueueContext): ResolvedChange | null {
  if (!isRecord(change)) return null;
  const { op, number, at } = change;
  const previous = change["previous_number"];
  if (
    !isOneOf(PULSE_CHANGE_OPS, op) ||
    !isString(number) ||
    !isStringOrNull(previous) ||
    !isOneOf(PULSE_ITEM_KINDS, change["kind"]) ||
    !isString(change["project"]) ||
    !isString(change["summary"]) ||
    !(change["waiting"] === null || isOneOf(PULSE_WAITING, change["waiting"])) ||
    !isOneOf(PULSE_STATES, change["state"]) ||
    !isOneOf(CHANGE_ORIGINS, change["origin"]) ||
    !isString(at)
  ) {
    return null;
  }
  // The one resolver names the item and the token the page shows it by
  // today: a plain number as 2.2.0 meant it, its holder (also while the
  // board names two items by it), and `n@device` the item that lost it,
  // never the device.
  const named = resolveSpelling(number, context.index, { holder: true });
  if (named.kind !== "one") return null;
  const { item, number: token } = named.items[0]!;
  const previousToken =
    previous === null ? null : formerPageSpelling(previous, item, context.index);
  if (previous !== null && previousToken === null) return null;
  const strings = PULSE_STRINGS;
  const recorded = op !== "stale" && op !== "archived";
  const noRecordSentence = pulseSentenced(op === "stale" ? "item.stale" : "item.archived");
  return {
    recorded,
    change: {
      op,
      token,
      previous_token: previousToken,
      item,
      kind: change["kind"],
      project: change["project"],
      project_name: displayNameIn(context.snapshot, change["project"]),
      project_spoken_name: pulseGroupLabel(
        change["project"],
        strings,
        labelIn(context.snapshot, change["project"]),
      ),
      // A change of a queue 2.2.0 wrote: the product's when no record
      // made it, the agent's when one did, whatever the record's write
      // carried; carryOver may still null the id, and delivery fills the
      // actor anew from it (change pulse-spoken-name).
      actor: recorded ? "agent" : "product",
      summary: pulseOneLine(change["summary"]),
      waiting: change["waiting"],
      state: change["state"],
      origin: change["origin"],
      at,
      // A change with a record takes its record's id and text in carryOver;
      // a stale change and an archive keep these.
      id: null,
      // The fixed sentence of a change no record made, by its key (change
      // pulse-sentence-key); a change with a record takes its entry's in
      // carryOver.
      ...noRecordSentence,
      spoken_text: null,
      // A change no record made is the product's: its fixed sentence is
      // never spoken (change pulse-writing-language); a change with a
      // record has both filled in carryOver (change pulse-spoken-ear). An
      // archive whose origin is time — a retention or a reached checkpoint
      // — keeps no summary either (change pulse-silence).
      spoken: null,
      spoken_summary:
        op !== "stale" && change["origin"] === "time"
          ? null
          : spokenSummaryOf(pulseOneLine(change["summary"])),
      // No agent's tag is known for a change of a queue 2.2.0 wrote.
      language: null,
      // The item's details, filled in carryOver from the snapshot where
      // the item is reachable there; a schema 2 queue an earlier release
      // wrote gets the same at delivery (change pulse-whole-item).
      details: null,
      // No previous values are known for a change an earlier build queued:
      // `null`, and no answer, no reason and no list of edited fields
      // until carryOver and delivery restore what the snapshot holds
      // (change pulse-whole-item).
      changed: null,
      answer: null,
      reason: null,
    },
  };
}

/**
 * The display name the snapshot `snapshot` shows for the project of key
 * `project` (change pulse-project-names); `null` for none, a 2.2.0 group
 * and outside projects.
 */
function displayNameIn(snapshot: PulseSnapshot | null | undefined, project: string): string | null {
  const group = snapshot?.groups.find((g) => g.project === project && g.kind === "project");
  return group?.display_name ?? null;
}

/**
 * What a voice says for the group `project`, as the page shows it (change
 * pulse-spoken-name, change pulse-spoken-ear): a project's display name
 * when one is set, else the group's own name — the project's label, or a
 * 2.2.0 group's key — through the one label function. Outside projects
 * are named by the localized string the label function takes.
 */
function labelIn(snapshot: PulseSnapshot | null | undefined, project: string): string | null {
  const group = snapshot?.groups.find((g) => g.project === project);
  return group === undefined ? null : (group.display_name ?? group.name);
}

/**
 * A line change with its sentence (change pulse-spoken-text): a queue a
 * release before 2.5.0 wrote holds no `text` on its line changes, and each
 * is delivered with `text` `null`; one that carries the field keeps it.
 */
const spoken = (change: PulseLineChange): PulseLineChange =>
  Object.hasOwn(change, "text") ? change : { ...change, text: null };

/**
 * The changes of `queue` as the dispatcher delivers them (change
 * pulse-project-names): each change and line change with `project_name`.
 * A queue release 2.3.0 wrote is of schema 2 too and holds none, also
 * when a rebuild of this release queued behind it: such a change gets the
 * display name `snapshot`, the snapshot read for the delivery, shows for
 * its project, `null` when the project has none or names no project of
 * the snapshot. A change that carries the field keeps it. The same holds
 * for `text` on a line change (change pulse-spoken-text): a queue a
 * release before 2.5.0 wrote holds none on its line changes, and each is
 * delivered with `text` `null`. The same for what a voice says for the
 * group and for who made the change (change pulse-spoken-name): a queue a
 * release before this change wrote holds neither, and each change gets
 * the label `snapshot` shows for its project and
 * the actor `product` when no record made it, `agent` otherwise.
 */
export function namedQueueChanges(
  queue: PulseTriggerQueue,
  snapshot: PulseSnapshot | null,
): PulseChanges {
  const strings = PULSE_STRINGS;
  const spokenName = (change: { readonly project: string }): string =>
    pulseGroupLabel(change.project, strings, labelIn(snapshot, change.project));
  const named = <T extends { readonly project: string }>(change: T): T =>
    Object.hasOwn(change, "project_name")
      ? change
      : { ...change, project_name: displayNameIn(snapshot, change.project) };
  // The item's recent changes the snapshot holds, by the id of the record
  // that made each, together with the item it belongs to: an edit that
  // replaces a notice shares its record id with the withdrawn notice's
  // entry, and the two entries carry different authorities — the owner's
  // edit keeps its own (change pulse-spoken-name).
  const byId = new Map(
    (snapshot?.groups ?? []).flatMap((g) =>
      g.items.flatMap((i) => i.diff.map((entry) => [`${entry.id}\u0000${i.id}`, entry] as const)),
    ),
  );
  // The record's entry by its id and the item it belongs to; `undefined`
  // when it is not reachable, or when the entry a release before the
  // authority carried holds none to restore from.
  const entryOf = (change: {
    readonly id: string | null;
    readonly item: string;
  }): SnapshotDiffEntry | undefined =>
    change.id === null ? undefined : byId.get(`${change.id}\u0000${change.item}`);
  // The snapshot's items by id: the source an item's details are filled
  // from at delivery, when the item is still on the board (change
  // pulse-whole-item).
  const items = new Map(
    (snapshot?.groups ?? []).flatMap((g) => g.items.map((i) => [i.id, i] as const)),
  );
  const actorOf = (change: PulseItemChange): PulseItemChange => {
    if (Object.hasOwn(change, "actor")) return change;
    // The record's own authority when its entry is reachable in the
    // snapshot and carries the authority to restore from: a close the
    // owner wrote keeps the owner's, whatever build queued it (change
    // pulse-spoken-name). An entry a release before the authority carried
    // restores nothing: the simple fallback below decides.
    const found = entryOf(change);
    if (found !== undefined && found.authority !== undefined)
      return { ...change, actor: found.authority === "human" ? "owner" : "agent" };
    // Not reachable — the item left the board, the entry aged out of
    // the ten, or its entry holds no authority: the simple fallback, the
    // record's bare existence names the agent's.
    return { ...change, actor: change.id === null ? "product" : "agent" };
  };
  const itemChange = (change: PulseItemChange): PulseItemChange =>
    Object.hasOwn(change, "project_spoken_name")
      ? actorOf(change)
      : actorOf({ ...change, project_spoken_name: spokenName(change) });
  const lineChange = (change: PulseLineChange): PulseLineChange =>
    Object.hasOwn(change, "project_spoken_name")
      ? change
      : { ...change, project_spoken_name: spokenName(change) };
  /**
   * The whole-item fields of a change (change pulse-whole-item): a queue
   * a release before this change wrote holds none of them on its entries.
   * `details` comes from the snapshot item when the item is still on the
   * board, else `null`; `changed` is not computable at delivery (the
   * previous values are gone) and is `null`; `answer` and `reason` are
   * restored from the record's entry where that entry is reachable by its
   * id, else `null`. An entry that carries the fields keeps them.
   */
  const wholeOf = (change: PulseItemChange): PulseItemChange => {
    if (
      Object.hasOwn(change, "details") &&
      Object.hasOwn(change, "changed") &&
      Object.hasOwn(change, "answer") &&
      Object.hasOwn(change, "reason")
    )
      return change;
    const found = entryOf(change);
    return {
      ...change,
      details: change.details ?? items.get(change.item)?.details ?? null,
      changed: change.changed ?? null,
      answer: change.answer ?? found?.answer ?? null,
      reason: change.reason ?? found?.reason ?? null,
    };
  };
  return {
    changes: queue.changes
      .map(named)
      .map(itemChange)
      .map(wholeOf)
      .map((c) => voicedItemChange(c, entryOf))
      .map((c) => sentencedItemChange(c, entryOf))
      .map((c) => taggedItemChange(c, entryOf)),
    line_changes: queue.line_changes
      .map(named)
      .map(spoken)
      .map(lineChange)
      .map(voicedLineChange)
      .map((c) => (Object.hasOwn(c, "language") ? c : { ...c, language: null })),
    // A project change carries a fixed sentence alone: never spoken
    // (change pulse-writing-language), whatever an earlier build queued.
    project_changes: (queue.project_changes ?? []).map((c) => ({
      ...c,
      spoken: null,
      language: Object.hasOwn(c, "language") ? c.language : null,
    })),
  };
}

/**
 * What a voice says for a change (change pulse-spoken-ear): a queue a
 * release before this change wrote holds neither field on its entries,
 * and each is delivered with `spoken_text` `null` and `spoken` by the one
 * rule ({@link spokenOfChange}); an entry that carries the fields keeps
 * them. When the record's entry is reachable in the snapshot, the rule
 * takes the sentence's origin from it — the fixed flag and the semantic
 * marker of the record — so a close the owner's mark of a notice seen
 * made stays silent and a fixed one keeps the summary after it; where it
 * is not, the actor alone decides, as before.
 */
function voicedItemChange(
  change: PulseItemChange,
  entryOf: (change: {
    readonly id: string | null;
    readonly item: string;
  }) => SnapshotDiffEntry | undefined,
): PulseItemChange {
  const withSpoken: PulseItemChange = Object.hasOwn(change, "spoken_text")
    ? change
    : { ...change, spoken_text: null };
  if (Object.hasOwn(withSpoken, "spoken")) return withSpoken;
  // An archive no record made whose origin is time — a retention that
  // passed or a reached checkpoint — stays silent, as the fresh path
  // delivers it: a voice says nothing for an item the board forgot by its
  // rule (change pulse-silence). Its text and spoken_text stand. An
  // archive an earlier release queued with another origin — a sync or a
  // local one restored from an old queue — speaks, as the fresh path
  // delivers it.
  if (withSpoken.op === "archived" && withSpoken.id === null && withSpoken.origin === "time")
    return { ...withSpoken, spoken: null, spoken_summary: null };
  const found = entryOf(withSpoken);
  if (found === undefined) {
    // Not reachable: the fallback of the actor — the product's sentence is
    // the fixed one, a record's own stands as written.
    const voice = spokenOfChange(
      {
        text: withSpoken.text,
        spoken_text: withSpoken.spoken_text,
        fixed: withSpoken.actor === "product",
        actor: withSpoken.actor,
      },
      withSpoken.summary,
    );
    return {
      ...withSpoken,
      spoken_text: voice.spoken_text,
      spoken: voice.spoken,
      spoken_summary: voice.spoken_summary,
    };
  }
  // The pronounced sentence the record carried is restored with the rest.
  const pronounced = withSpoken.spoken_text ?? found.spoken_text ?? null;
  const voice = spokenOfChange(
    {
      text: withSpoken.text,
      spoken_text: pronounced,
      fixed: found.fixed ?? false,
      via: found.via ?? null,
      actor: withSpoken.actor,
    },
    withSpoken.summary,
  );
  return {
    ...withSpoken,
    spoken_text: pronounced,
    spoken: voice.spoken,
    spoken_summary: voice.spoken_summary,
  };
}

/**
 * The key and the values of the sentence of a change a queue an earlier
 * release wrote (change pulse-sentence-key): the key the record's entry
 * in the snapshot names, when the entry is reachable and holds one; else
 * the key the change's own sentence names ({@link pulseQueuedSentenceKey}),
 * the sentence judged the product's by the entry's own flag where the
 * entry is reachable, by `fixed` where it is not. Every key an item
 * change carries takes no value.
 */
function queuedSentence(
  change: { readonly op: PulseItemChange["op"]; readonly text: string },
  entry: SnapshotDiffEntry | undefined,
  fixed: boolean,
): {
  readonly sentence_key: string | null;
  readonly sentence_values: PulseSentenceValues | null;
} {
  const key: string | null =
    entry?.sentence_key !== undefined
      ? entry.sentence_key
      : pulseQueuedSentenceKey({
          op: change.op,
          text: change.text,
          fixed: entry === undefined ? fixed : (entry.fixed ?? false),
          via: entry?.via ?? null,
        });
  return key === null
    ? { sentence_key: null, sentence_values: null }
    : { sentence_key: key, sentence_values: {} };
}

/**
 * The sentence key of a change (change pulse-sentence-key): a queue a
 * release before this change wrote holds no `sentence_key`,
 * `sentence_values` or `spoken_summary` on its changes. Each is delivered
 * with the key and the values of {@link queuedSentence}, the sentence
 * judged the product's where the record's entry is not reachable when
 * the owner's authority or the product made the change (neither ever
 * wrote a sentence of its own) or its text is the English template of
 * one of its op's sentences exactly, and with
 * `spoken_summary` what its `spoken` carries after its own `text` and one
 * space when the sentence is a fixed one. `text` and `spoken` stand as
 * the queue holds them. A change that carries the fields keeps them.
 */
function sentencedItemChange(
  change: PulseItemChange,
  entryOf: (change: {
    readonly id: string | null;
    readonly item: string;
  }) => SnapshotDiffEntry | undefined,
): PulseItemChange {
  const keyed: PulseItemChange = Object.hasOwn(change, "sentence_key")
    ? change
    : {
        ...change,
        ...queuedSentence(
          change,
          entryOf(change),
          // Not reachable: only an agent writes its own sentence; the
          // owner's authority and the product always wrote a fixed one,
          // and an agent's record that carried none shows the English
          // template of its op.
          change.actor !== "agent" ||
            pulseOpSentenceKeys(change.op).some(
              (key) => PULSE_SENTENCES[key].template === change.text,
            ),
        ),
      };
  if (Object.hasOwn(keyed, "spoken_summary")) return keyed;
  const prefix = `${keyed.text} `;
  return {
    ...keyed,
    spoken_summary:
      keyed.sentence_key !== null && keyed.spoken !== null && keyed.spoken.startsWith(prefix)
        ? keyed.spoken.slice(prefix.length)
        : null,
  };
}

/**
 * The language tag of a change and the voice of its fixed sentence
 * (change pulse-writing-language), for a change of any queue: a queue a
 * release before this change wrote holds no `language`, which is
 * restored from the record's entry in the snapshot where it is reachable,
 * else `null`; and an earlier release spoke a fixed sentence, which no
 * change says now: a change with a key speaks only `spoken_summary`, the
 * summary's first sentence, and only when an agent made it (as
 * {@link spokenOfChange} decides for a fresh change). `text` stands.
 */
function taggedItemChange(
  change: PulseItemChange,
  entryOf: (change: {
    readonly id: string | null;
    readonly item: string;
  }) => SnapshotDiffEntry | undefined,
): PulseItemChange {
  const tagged: PulseItemChange = Object.hasOwn(change, "language")
    ? change
    : { ...change, language: entryOf(change)?.language ?? null };
  if (tagged.sentence_key === null) return tagged;
  return { ...tagged, spoken: tagged.actor === "agent" ? tagged.spoken_summary : null };
}

/** The same for a line change (change pulse-spoken-ear): `spoken` is the spoken sentence, else the text. */
function voicedLineChange(change: PulseLineChange): PulseLineChange {
  const withSpoken: PulseLineChange = Object.hasOwn(change, "spoken_text")
    ? change
    : { ...change, spoken_text: null };
  if (Object.hasOwn(withSpoken, "spoken")) return withSpoken;
  return { ...withSpoken, spoken: withSpoken.spoken_text ?? withSpoken.text };
}

/**
 * One work line change of the previous build's queue in the shape of schema 2
 * (the lines of 2.2.0 name no session and carry no sentence), or `null`.
 */
function carriedLineChange(change: unknown, strings: PulseStrings): PulseLineChange | null {
  if (
    !isRecord(change) ||
    !isString(change["project"]) ||
    !isStringOrNull(change["now"]) ||
    !isStringList(change["recent"]) ||
    !isStringList(change["next"]) ||
    !isOneOf(CHANGE_ORIGINS, change["origin"]) ||
    !isString(change["at"])
  ) {
    return null;
  }
  // 2.2.0 refused only CR and LF: the board's one line-break rule is
  // applied here, so no other break reaches a schema 2 payload.
  return {
    project: change["project"],
    // A change 2.2.0 queued names a group key; its display name, if any, is not known here.
    project_name: null,
    project_spoken_name: pulseGroupLabel(change["project"], strings),
    session: null,
    now: change["now"] === null ? null : pulseOneLine(change["now"]),
    recent: change["recent"].map(pulseOneLine),
    next: change["next"].map(pulseOneLine),
    text: null,
    spoken_text: null,
    spoken: null,
    language: null,
    origin: change["origin"],
    at: change["at"],
  };
}

/**
 * A queue of schema 1, its batch kept, its changes in the shape of schema
 * 2 where their fields allow it. A change with a record takes its id, its
 * time and its sentence from one entry of the item's recent changes in
 * the snapshot (design D15): the n-th queued change of an item and op is
 * the n-th entry of that op, entries ordered by their own time, so two
 * deliveries never share an id. The queued change's own `at` is no
 * condition: a 2.2.0 queue carries the item's `updated_at`, the time of
 * its newest record of any kind, not of the record that made the change,
 * so a raise queued under a later edit's time still takes its raise
 * entry. A queued change with no such entry (more queued than the list
 * holds at that time, an item no longer on the board, or a change no
 * record made, as a 2.2.0 `renumbered` of a letters rename) is dropped.
 * The answer and the reason the entry holds are restored only when the
 * entry is the queued change's record beyond doubt: exactly one entry of
 * that op for the item in the snapshot, exactly one queued change of
 * that op for the item in the batch, the entry stamped no later than the
 * queued change, and the item's `raised` entry still among its entries
 * (its history whole). A positional match alone can name
 * the entry of another change (the answer an earlier delivery took has
 * left the queue, an entry fell out of the ten), and then both stay
 * `null`; so does `changed`, which no entry holds.
 */
function carryOver(
  parsed: Record<string, unknown>,
  context: EarlierQueueContext,
): CarriedTriggerQueue {
  const items = new Map(
    (context.snapshot?.groups ?? []).flatMap((g) => g.items.map((i) => [i.id, i] as const)),
  );
  const strings = PULSE_STRINGS;
  const taken = new Map<string, number>();
  // How many entries of each (item, op) pair the snapshot holds, and how
  // many queued changes of each pair this batch carries: the source record
  // of a positional match is known with certainty only when both sides
  // hold exactly one (change pulse-whole-item).
  const entryCounts = new Map<string, number>();
  for (const item of items.values())
    for (const e of item.diff) {
      const key = `${item.id}\u0000${e.op}`;
      entryCounts.set(key, (entryCounts.get(key) ?? 0) + 1);
    }
  const queuedCounts = new Map<string, number>();
  for (const raw of parsed["changes"] as unknown[]) {
    const resolved = resolvedChange(raw, context);
    if (resolved === null || !resolved.recorded) continue;
    const key = `${resolved.change.item}\u0000${resolved.change.op}`;
    queuedCounts.set(key, (queuedCounts.get(key) ?? 0) + 1);
  }
  // The item's details as the snapshot holds them, when the item is still
  // on the board (change pulse-whole-item).
  const detailsOf = (item: string): string | null => items.get(item)?.details ?? null;
  const changes = (parsed["changes"] as unknown[]).map((raw): PulseItemChange | null => {
    const resolved = resolvedChange(raw, context);
    if (resolved === null || !resolved.recorded)
      return resolved === null
        ? null
        : { ...resolved.change, details: detailsOf(resolved.change.item) };
    const { change } = resolved;
    const key = `${change.item}\u0000${change.op}`;
    const n = taken.get(key) ?? 0;
    taken.set(key, n + 1);
    const entry = (items.get(change.item)?.diff ?? [])
      .filter((e) => e.op === change.op)
      .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))[n];
    if (entry === undefined) return null;
    // The record's own authority, as the fresh path reports it (change
    // pulse-spoken-name), and the one rule of what a voice says (change
    // pulse-spoken-ear), from the entry's own flag and marker. The answer
    // and the reason come with the entry only when the entry is the
    // record's beyond doubt: one entry of that op for the item in the
    // snapshot and one queued change of that op for the item in this
    // batch. A positional match alone names the entry of another change
    // (the answer an earlier delivery took left the queue, entries fell
    // out of the ten), so it restores neither (change pulse-whole-item).
    // The list of edited fields is never computable here: `null`.
    // The counts alone are no proof of record identity: an answer an
    // earlier delivery took can have left the ten while a later answer of
    // the item is the only entry of that op left. A 2.2.0 queue stamps
    // its `at` with the item's `updated_at`, never before the record that
    // made the change — so an entry stamped later than the queue's change
    // took place cannot be that change's record, and restores neither.
    // And a later answer of the item can be stamped before the queue's
    // `at` (the item's `updated_at`) while the change's own answer and the
    // raise that started its round both fell out of the ten: the item's
    // history in the diff is then provably incomplete, and the entry
    // still cannot be named. Only when the item's `raised` entry is
    // still among the diff entries is the item's history whole enough to
    // restore either field (change pulse-whole-item).
    const certain =
      entryCounts.get(key) === 1 &&
      queuedCounts.get(key) === 1 &&
      Date.parse(entry.at) <= Date.parse(change.at) &&
      (items.get(change.item)?.diff ?? []).some((e) => e.op === "raised");
    return {
      ...change,
      details: detailsOf(change.item),
      at: entry.at,
      id: entry.id,
      // An entry a release before the authority carried holds none to
      // restore from: the simple fallback, a record made it, so the
      // agent's — as delivery decides for a schema 2 queue (change
      // pulse-spoken-name).
      actor: entry.authority === "human" ? "owner" : "agent",
      text: entry.text,
      // The key of the entry's sentence (change pulse-sentence-key).
      ...queuedSentence({ op: change.op, text: entry.text }, entry, false),
      answer: certain ? (entry.answer ?? null) : null,
      reason: certain ? (entry.reason ?? null) : null,
      ...spokenOfChange(
        {
          text: entry.text,
          spoken_text: entry.spoken_text ?? null,
          fixed: entry.fixed ?? false,
          via: entry.via ?? null,
          actor: entry.authority === "human" ? "owner" : "agent",
        },
        change.summary,
      ),
      // The tag the writing agent stated, as the entry holds it.
      language: entry.language ?? null,
    };
  });
  const lines = (parsed["line_changes"] as unknown[]).map((raw) => carriedLineChange(raw, strings));
  const kept = changes.filter((c): c is PulseItemChange => c !== null);
  const keptLines = lines.filter((c): c is PulseLineChange => c !== null);
  return {
    carried: {
      schema: PULSE_TRIGGER_SCHEMA,
      previous_change_at: parsed["previous_change_at"] as string | null,
      first_queued_at: parsed["first_queued_at"] as string,
      changes: kept,
      line_changes: keptLines,
      project_changes: [],
    },
    dropped: changes.length - kept.length + lines.length - keptLines.length,
  };
}

/** Whether `value` names a dispatcher: a positive pid, a start identity or `null`, a beat. */
function isHolder(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    Number.isInteger(value["pid"]) &&
    (value["pid"] as number) > 0 &&
    (value["started"] === null || typeof value["started"] === "string") &&
    typeof value["beat_at"] === "string"
  );
}

/** Whether `value` names a command a dispatcher runs: a positive pid and a start identity or `null`. */
function isCommand(value: unknown): value is PulseTriggerCommand {
  return (
    isRecord(value) &&
    Number.isInteger(value["pid"]) &&
    (value["pid"] as number) > 0 &&
    (value["started"] === null || typeof value["started"] === "string")
  );
}

/** The liveness file, or `null` when there is none or it does not parse. */
export function readTriggerState(path: string): PulseTriggerState | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isHolder(parsed) || (parsed["replaces"] !== undefined && !isHolder(parsed["replaces"]))) {
      return null;
    }
    if (parsed["command"] !== undefined && !isCommand(parsed["command"])) return null;
    return parsed as unknown as PulseTriggerState;
  } catch {
    return null;
  }
}

/** Write the liveness file atomically. */
export function writeTriggerState(path: string, state: PulseTriggerState): void {
  atomicWriteText(path, `${JSON.stringify(state)}\n`);
}

/** How long a beat stays fresh: the window plus the time limit plus a grace. */
function freshBeatMs(configPath: string | undefined, host: PulseCommandSettings): number {
  try {
    return (
      host.pulseCommandWindowMs(configPath) +
      host.pulseCommandTimeoutMs(configPath) +
      PULSE_TRIGGER_GRACE_MS
    );
  } catch (err) {
    rethrowMissingOperation(err);
    return (
      host.pulseCommandDefaultsMs.window +
      host.pulseCommandDefaultsMs.timeout +
      PULSE_TRIGGER_GRACE_MS
    );
  }
}

/** How old `holder`'s beat is, in milliseconds (`Infinity` when it does not parse). */
function beatAge(holder: PulseTriggerHolder, now: number): number {
  const beat = Date.parse(holder.beat_at);
  return Number.isFinite(beat) ? now - beat : Number.POSITIVE_INFINITY;
}

/** Whether `holder`'s beat is at most the window plus the time limit plus the grace old. */
function freshBeat(
  holder: PulseTriggerHolder,
  now: number,
  configPath: string | undefined,
  host: PulseCommandSettings,
): boolean {
  return beatAge(holder, now) <= freshBeatMs(configPath, host);
}

/**
 * Whether the dispatcher `state` names runs, by the cheap judge the
 * refresh paths use (design D7): its pid is alive by the signal probe and
 * its beat is fresh. No identity query and no process start. A healthy
 * dispatcher beats before every run and a run lasts at most the time
 * limit, so a stale beat means it does not serve the queue: a dispatcher
 * that died before it beat again and whose pid another process took, or
 * one that stopped. A new dispatcher may then start; its own start makes
 * the exact check ({@link dispatcherTrulyRuns}).
 */
export function dispatcherRuns(
  state: PulseTriggerState | null,
  now: number,
  configPath: string | undefined,
  host: PulseDispatchHost,
): boolean {
  if (state === null || !host.alive(state.pid)) return false;
  return freshBeat(state, now, configPath, host);
}

/**
 * The exact judge, paid only by a dispatcher's own start, in the
 * background: `holder` runs when its pid is alive and either its beat is
 * fresh or its process start identity is the recorded one and its beat is
 * under the hand-back ceiling, twice the fresh-beat bound. A holder with
 * no recorded identity, or one that cannot be read, and a stale beat does
 * not count as running; nor does one whose beat is past the ceiling: a
 * healthy dispatcher beats at least once per bound (a run settles by the
 * limit plus a second), so it is stuck (stopped, or held by a run that
 * never settled), and a new start that handed it the file back would
 * leave the queue unserved while every write started another dispatcher.
 */
export function dispatcherTrulyRuns(
  holder: PulseTriggerHolder,
  now: number,
  configPath: string | undefined,
  host: Pick<PulseDispatcherHost, "alive" | "liveness">,
  settings: PulseCommandSettings,
): boolean {
  if (!host.alive(holder.pid)) return false;
  const bound = freshBeatMs(configPath, settings);
  const age = beatAge(holder, now);
  if (age <= bound) return true;
  if (age > 2 * bound) return false;
  return host.liveness(holder.pid, holder.started) === "alive";
}

/** What {@link configuredPulseCommand} answers. */
export type ConfiguredCommand =
  | { readonly kind: "command"; readonly command: MachineCommand }
  | { readonly kind: "none" }
  | { readonly kind: "unreadable"; readonly reason: string };

/**
 * The change command the machine config sets: a `command`; `none` for a
 * config that was read and sets none (or a blank one); `unreadable` for a
 * config that cannot be read at this moment, with the read failure. The
 * three are never confused: `none` alone removes a queue, and `unreadable`
 * leaves everything for the next entry point, as the operator's command
 * may well be set behind the failure.
 */
export function configuredPulseCommand(
  configPath: string | undefined,
  host: Pick<PulseCommandSettings, "pulseCommand">,
): ConfiguredCommand {
  try {
    const command = host.pulseCommand(configPath);
    return command === undefined ? { kind: "none" } : { kind: "command", command };
  } catch (err) {
    rethrowMissingOperation(err);
    return { kind: "unreadable", reason: messageOf(err) };
  }
}

/**
 * Start the dispatcher, detached, and record its pid with no start
 * identity and a fresh beat, so no second refresh starts another. The
 * caller holds the refresh lock. A failure to start is logged and leaves
 * the queue for the next entry point.
 */
function startDispatcher(
  store: StoreHandle,
  now: number,
  configPath: string | undefined,
  previous: PulseTriggerState | null,
  launch: PulseLaunchOperations,
  host: Pick<PulseDispatchHost, "alive">,
): void {
  const files = pulseTriggerFiles(store);
  // The dispatcher this one starts over, when its pid is still alive (its
  // beat is stale, or the cheap judge would have kept it), or the one that
  // dispatcher itself was started over: the new start checks it exactly.
  let replaces: PulseTriggerHolder | undefined;
  if (previous !== null) {
    replaces = host.alive(previous.pid)
      ? { pid: previous.pid, started: previous.started, beat_at: previous.beat_at }
      : previous.replaces;
  }
  try {
    const { pid } = launch.spawnSelfDetached(
      [...launch.o2bCommand(), "brain", "pulse", "trigger", "run"],
      {
        stderrLog: files.errors,
        // The dispatcher reads the machine config this refresh read.
        ...(configPath !== undefined ? { configPath } : {}),
      },
    );
    writeTriggerState(files.state, {
      pid,
      started: null,
      beat_at: isoOf(now),
      ...(replaces !== undefined ? { replaces } : {}),
      // The command the dispatcher replaced ran when it died or stopped: the
      // new one stops it before its first run, when it is still alive.
      ...(previous?.command !== undefined ? { command: previous.command } : {}),
    });
  } catch (err) {
    rethrowMissingOperation(err);
    appendPulseTriggerLog(
      store,
      `could not start the change command dispatcher: ${messageOf(err)}`,
      now,
    );
  }
}

/** What {@link queuePulseChanges} takes. */
export interface QueueChangesInput {
  /** The `last_change_at` of the snapshot this rebuild replaced. */
  readonly previousChangeAt: string | null;
  readonly changes: PulseChanges;
  /**
   * The item changes the rebuild left out, by reason (change
   * pulse-causal-scope): named in one line of the trigger log; absent or
   * empty when it left out none.
   */
  readonly leftOut?: LeftOut;
  readonly now: number;
  readonly configPath?: string;
  /** What carries a queue of the previous build over: the rebuild's index and snapshot. */
  readonly earlier: EarlierQueueContext;
  /** The host launch operations of the dispatcher. */
  readonly launch: PulseLaunchOperations;
  /** The settings of the change command and the probe of the dispatcher. */
  readonly host: PulseDispatchHost;
}

/**
 * Queue a written rebuild's changes for the change command and make sure
 * a dispatcher serves them (design D7). Runs under the refresh lock, only
 * after the snapshot was written and only with a non-empty diff; with no
 * command configured it does nothing, and with a machine config that
 * cannot be read it queues the changes but starts no dispatcher (design
 * D7). A queue that is absent or empty
 * starts a batch (`previous_change_at` and `first_queued_at` set now);
 * otherwise the changes are appended. A queue the previous build wrote is
 * carried over to schema 2 first, the changes its fields do not allow
 * dropped with one line in the log. A queue file whose read content does
 * not parse is replaced and named in the log; one that cannot be read is
 * left as it is, the failure is logged and no dispatcher is started for
 * it (it could not read the queue either). Never throws.
 */
export function queuePulseChanges(store: StoreHandle, input: QueueChangesInput): void {
  const configured = configuredPulseCommand(input.configPath, input.host);
  if (configured.kind === "none") return;
  const files = pulseTriggerFiles(store);
  // Every change a rule left out is named, with its count and its reason,
  // so a change that should have been made and was not can be found
  // (change pulse-causal-scope).
  const left = input.leftOut === undefined ? null : leftOutLine(input.leftOut);
  if (left !== null) appendPulseTriggerLog(store, left, input.now);
  const fresh = input.changes;
  if (
    fresh.changes.length === 0 &&
    fresh.line_changes.length === 0 &&
    fresh.project_changes.length === 0
  )
    return;
  try {
    let read = readTriggerQueue(files.pending, () => input.earlier);
    // The rebuild that queues wrote the snapshot and its index: never waiting here.
    if (read !== null && typeof read === "object" && "waiting" in read) return;
    if (read !== null && typeof read === "object" && "carried" in read) {
      const line = carriedQueueLine(read);
      if (line !== null) appendPulseTriggerLog(store, line, input.now);
      read = read.carried;
    }
    if (read !== null && typeof read === "object" && "unreadable" in read) {
      appendPulseTriggerLog(
        store,
        `could not read ${PULSE_TRIGGER_PENDING_FILE} (${read.unreadable}): left it as it is`,
        input.now,
      );
      return;
    }
    if (read === "corrupt") {
      appendPulseTriggerLog(
        store,
        `replaced ${PULSE_TRIGGER_PENDING_FILE}, which did not parse`,
        input.now,
      );
    }
    const open =
      read === null ||
      read === "corrupt" ||
      (read.changes.length === 0 &&
        read.line_changes.length === 0 &&
        read.project_changes.length === 0)
        ? null
        : read;
    const queue: PulseTriggerQueue =
      open === null
        ? {
            schema: PULSE_TRIGGER_SCHEMA,
            previous_change_at: input.previousChangeAt,
            first_queued_at: isoOf(input.now),
            changes: input.changes.changes,
            line_changes: input.changes.line_changes,
            project_changes: input.changes.project_changes,
          }
        : {
            ...open,
            changes: [...open.changes, ...input.changes.changes],
            line_changes: [...open.line_changes, ...input.changes.line_changes],
            project_changes: [...open.project_changes, ...input.changes.project_changes],
          };
    mkdirSync(files.dir, { recursive: true });
    atomicWriteText(files.pending, `${JSON.stringify(queue)}\n`);
  } catch (err) {
    appendPulseTriggerLog(store, `could not queue a board change: ${messageOf(err)}`, input.now);
    return;
  }
  if (configured.kind === "unreadable") return;
  const state = readTriggerState(files.state);
  if (!dispatcherRuns(state, input.now, input.configPath, input.host)) {
    startDispatcher(store, input.now, input.configPath, state, input.launch, input.host);
  }
}

/** What {@link checkPulseQueue} takes. */
export interface CheckQueueInput {
  readonly now: number;
  readonly configPath?: string;
  /** How long to wait for the refresh lock; absent: the store lock wait. */
  readonly budgetMs?: number;
  /** The caller already holds the refresh lock. */
  readonly locked: boolean;
  /** The host launch operations of the dispatcher. */
  readonly launch: PulseLaunchOperations;
  /** The settings of the change command and the probe of the dispatcher. */
  readonly host: PulseDispatchHost;
}

/**
 * The queue check (design D5 step 5, D7): when a queue exists and no
 * dispatcher runs, start one, under the refresh lock and after checking
 * again under it. A dispatcher killed mid-run leaves no queue (it removed
 * the file before it spawned its command) but its liveness file naming
 * the command, whose time limit died with it: a liveness file that names
 * no running dispatcher and a command starts a dispatcher too, which
 * stops that command. A liveness file that names no running dispatcher,
 * no command and belongs with no queue serves nothing: it is removed
 * under the lock, after a check under it, so the idle entry points stop
 * reading it. A lock busy past the caller's wait leaves it to the next
 * entry point, and so does a machine config that cannot be read: no
 * dispatcher is started for it and nothing is removed. When nothing is
 * queued and no liveness file exists, two `statSync` calls are the whole
 * cost. Never throws.
 */
export function checkPulseQueue(store: StoreHandle, input: CheckQueueInput): void {
  const files = pulseTriggerFiles(store);
  const queued = (): boolean => {
    try {
      statSync(files.pending);
      return true;
    } catch {
      return false;
    }
  };
  /** A liveness file naming no running dispatcher and a command it left running. */
  const leftCommand = (): boolean => {
    const state = readTriggerState(files.state);
    return (
      state !== null &&
      state.command !== undefined &&
      !dispatcherRuns(state, input.now, input.configPath, input.host)
    );
  };
  try {
    if (!queued()) {
      statSync(files.state);
      const state = readTriggerState(files.state);
      if (state === null || dispatcherRuns(state, input.now, input.configPath, input.host)) return;
      if (state.command === undefined) {
        // A dispatcher that died with nothing queued and no command left
        // running: the file names nothing to serve or to stop.
        const removeIfIdle = (): void => {
          const again = readTriggerState(files.state);
          if (
            again !== null &&
            again.command === undefined &&
            !dispatcherRuns(again, input.now, input.configPath, input.host)
          )
            rmSync(files.state, { force: true });
        };
        if (input.locked) removeIfIdle();
        else withLocalLock(files.lock, removeIfIdle, input.budgetMs);
        return;
      }
    }
    if (dispatcherRuns(readTriggerState(files.state), input.now, input.configPath, input.host))
      return;
    const startUnlessServed = (): void => {
      if (!queued() && !leftCommand()) return;
      const state = readTriggerState(files.state);
      if (dispatcherRuns(state, input.now, input.configPath, input.host)) return;
      // Read here, where a process would start: a dispatcher started for a
      // config that cannot be read would only log the failure and leave.
      if (configuredPulseCommand(input.configPath, input.host).kind === "unreadable") return;
      startDispatcher(store, input.now, input.configPath, state, input.launch, input.host);
    };
    if (input.locked) startUnlessServed();
    else withLocalLock(files.lock, startUnlessServed, input.budgetMs);
  } catch (err) {
    rethrowMissingOperation(err);
    // a busy lock or an unreadable state: the next entry point checks again
  }
}
