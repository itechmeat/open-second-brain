/**
 * The shared handler of the pulse board (design D8, D9, D12 server
 * half, D15): `pulseRead` and `pulseWrite`, behind the tool
 * `brain_pulse` and the verb `o2b brain pulse`, `pulseSessionEnd`,
 * behind the session-end hook (design D11.2), and
 * `pulseRenumberDisplaced`, the renumbers the watch service appends
 * (design D2, D10.4).
 *
 * A write, in this order:
 *
 *  1. whole-call refusals: `child-session` (the process runs as a child
 *     session), `not-on-store`, `no-group` (an agent with no group);
 *  2. the board lock (`busy` past the store lock wait); inside it, read
 *     `shared/pulse` whole (`incomplete-read` otherwise), raise the
 *     device clock to the newest record read, and fold;
 *  3. the adoption of the 2.2.0 group of the caller's folder when one is
 *     due (design D4.3), then the session's work lines (design D11), then
 *     every change in index order, each against the working copy that
 *     holds the effects of the earlier accepted ones (`outcomes.ts`; a
 *     rename by `rename.ts`); any refusal refuses the whole call;
 *  4. append the records to the store the board was read from
 *     (never to one the configuration names by then; the name of step 5
 *     too): the adoption, the lines, each change's
 *     records (a raise as `pulse-raise` with its token; a project's record
 *     before the first record that names its id; a change that carries
 *     `replaces` carries the predecessors' ids on its own record, design
 *     D9.1), then what the fold shows
 *     as due: a `pulse-renumber` for each displaced item of the write's
 *     projects (design D2), then the `pulse-archive-2` records. A close
 *     that names an answer of the same call is appended after it, in an
 *     append of its own (`append-order.ts`); a partial write reports what to resend.
 *     Records use kinds beside 2.2.0; references name stored or minted ids.
 *     An agent's raise, change, work lines and rename carry the language
 *     tag the write stated (`owner_language`, change
 *     pulse-writing-language), when it is a tag;
 *  5. after them, still under the lock, the relayed display names;
 *  6. the lock is released, the snapshot refreshed, the watch service's
 *     wake channel given one byte (design D13; nothing waits for it, and
 *     with no service it writes nothing), and the answer built from it.
 *
 * No answer names a language: the board has none (change
 * pulse-writing-language). `owner_language` seeds nothing; a value that is
 * no tag is accepted and tags nothing.
 *
 * The owner's mark of a notice as seen (change pulse-notices, design D5)
 * is this write too: `writeBoard`, exported for `seen.ts`, takes the mark
 * as one more input, which `pulseWrite` never sets, so neither the tool
 * nor the verb can carry one. It is planned in step 3, after the changes
 * (`seen-plan.ts`), and a mark that ends nothing writes nothing at all.
 *
 * Nothing else of the store is read, and no record is ever written to
 * `private`: a text that holds a private region is refused before any
 * record is built.
 */

import { join } from "node:path";

import { buildRecord } from "../store/envelope.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import { observeClock } from "../store/clock-store.ts";
import {
  assertStoreNativeWrite,
  assertVaultOfStoreNotStopped,
} from "../store/content-write-gates.ts";
import type { DualWriteContext, DualWriteRecord } from "../store/dual-write.ts";
import { prepareRecords } from "../store-engine/index.ts";
import { parseHlc } from "../store-engine/index.ts";
import { LockBusyError } from "../store-engine/index.ts";
import { withLocalLock, withLockWaitCap } from "../store/local-lock.ts";
import { inspectStore, openStore, type StoreHandle } from "../store/store-open.ts";
import { resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import { activeOperationPrivate } from "../store/operation-scope.ts";
import { storeWrite } from "../store/store-write.ts";
import { newUlid } from "../store/ulid.ts";
import {
  PULSE_ADOPT_KIND,
  PULSE_ARCHIVE_2_KIND,
  PULSE_CHILD_ROLE,
  PULSE_HOOK_LOCK_BUDGET_MS,
  PULSE_LINES_SESSION_KIND,
  PULSE_OUTSIDE_ID,
  PULSE_PROJECT_KIND,
  PULSE_RAISE_KIND,
  PULSE_RENAME_KIND,
  PULSE_RENUMBER_KIND,
  PULSE_SESSION_END_KIND,
  PULSE_STATE_DIR,
  PULSE_STREAM,
  PULSE_TRANSITION_KIND,
  PULSE_WRITE_LOCK,
  SESSION_ROLE_ENV,
  type PulseAction,
  type PulseAuthority,
  type PulseOutcome,
  type PulseRefusalReason,
} from "./constants.ts";
import { appendInOrder } from "./append-order.ts";
import { partialWrite } from "./partial-write.ts";
import { PulseFolder, foldPulse, readPulseRecords, type PulseFold } from "./fold.ts";
import {
  pulseGroupKey,
  pulseKnownIn,
  settledPulseProject,
  type PulseKnownProject,
  type PulseProject,
  type PulseProjectIdentity,
} from "./identity.ts";
import { planChange, planLines } from "./outcomes.ts";
import type { PulseChangeInput, ChangeRefusal, PlannedRecord } from "./change-context.ts";
import {
  compactBoard,
  itemsBySpellings,
  refusedWithFoldListing,
  repliesOf,
  type PulseReply,
  type CompactBoard,
  type CompactItem,
  type FullItem,
  type ItemsBySpellings,
} from "./read.ts";
import type { PulseQuoteOperations } from "./quote-operations.ts";
import { planRename, requirePulseQuoteOperations } from "./rename.ts";
import type { SessionTurnsRead } from "../board/index.ts";
import type { PulseHostFacts } from "./host-facts.ts";
import { planSeen, type PulseSeenMark, type PulseSeenOutcome } from "./seen-plan.ts";
import { replacesHintDue, type ReplacesHintResult } from "./replace-plan.ts";
import { planName } from "./name-change.ts";
import { callerProjectLetters, ownerAdoptCommand } from "./owner-command.ts";
import {
  pulseNamesWriteLocked,
  requirePulseNameSettings,
  type PulseNameContext,
  type PulseNameSettings,
} from "./project-names.ts";
import { pulseProjectNamesOf } from "./project-name-read.ts";
import { parseSpelling } from "./resolver.ts";
import {
  requireMembers,
  requirePulseViewOperations,
  rethrowMissingOperation,
  type PulseViewOperations,
} from "./view-operations.ts";
import { readPulseSnapshot, readSettingsRecords, refreshPulse } from "./snapshot.ts";
import { nextToken, projectIdOf, type ProjectTake } from "./tokens.ts";
import { isLanguageTag } from "./text-shape.ts";
import type { LinesInput } from "./text-shape.ts";
import type { PulseSnapshot, PulseResult } from "./types.ts";
import { pokePulseWake } from "./wake-signal.ts";
import { PULSE_STRINGS } from "./i18n.ts";
import { PULSE_ASK_RULE } from "./ask-rule.ts";

/** Who calls, as the tool or the verb resolved it; never named by the caller. */
export interface PulseCaller {
  /**
   * The caller's project, resolved from its working directory (design
   * D4): a project, `outside` for outside projects, `null` when it knows
   * no working directory.
   */
  readonly project: PulseProject | null;
  /**
   * The group key 2.2.0 gave the caller's working folder (design D4.3,
   * `pulseFolderKeyOf`): an agent's first write after the update adopts
   * the 2.2.0 group of that key into the caller's project. Absent: the
   * project's key, and none for outside projects.
   */
  readonly folderKey?: string | null;
  /**
   * The project the release before change topics-by-project gave the
   * caller's folder, when it differs from `project`
   * (`pulseEarlierProjectOf`): the caller's project is that one while the
   * board holds a project of its key, so upgrading renames and splits no
   * group. Absent or `null`: none.
   */
  readonly earlier?: PulseProjectIdentity | null;
  /** The agent its records carry; absent: the configured agent name. */
  readonly agent?: string;
  /** The session stamp its records carry, `null` for none. */
  readonly session: string | null;
  /** `agent` from the tool, `human` from the verb. */
  readonly authority: PulseAuthority;
  /**
   * The calling session's log as the tool read it before the call
   * (`readCallerTranscript`), where a relayed rename's quote is looked for
   * (design D3); `null` when the host's log cannot be read, absent when it
   * was not read. A relayed rename without it is refused.
   */
  readonly transcript?: SessionTurnsRead | null;
}

export interface PulseCall {
  readonly caller: PulseCaller;
  /** The machine config the store root, the device and the agent name are read from. */
  readonly configPath: string;
  /** The view operations the board refresh renders and refreshes the page through. */
  readonly view: PulseViewOperations;
  /** The settings writes of a relayed display name; required of a write that carries one. */
  readonly settings?: PulseNameSettings;
  /** The check of the owner's words; required of a call whose caller carries a transcript. */
  readonly quotes?: PulseQuoteOperations;
  /**
   * The vault of the caller (`null`: none), against which a relayed
   * display name's privacy verdict is judged (change pulse-project-names,
   * design D4.4); absent: none.
   */
  readonly vault?: string | null;
}

export interface PulseWriteInput {
  readonly lines?: LinesInput;
  readonly changes?: ReadonlyArray<PulseChangeInput>;
  /**
   * The tag of the language the write's texts are in (change
   * pulse-writing-language), optional: an agent's records carry it, and
   * the change command reports it as the `language` of the changes the
   * write makes. Never refused: a value that is no tag such as `en` or
   * `en-GB` is not recorded. It sets nothing else.
   */
  readonly owner_language?: string;
}

export interface PulseReadInput {
  readonly scope?: "project" | "all";
  /** Spellings of items: tokens, 2.2.0 numbers and every former spelling (design D5.3). */
  readonly tokens?: ReadonlyArray<string>;
}

/** A refused call (design D8). */
export interface PulseRefusal {
  readonly status: "refused";
  readonly reason: PulseRefusalReason;
  readonly message: string;
  readonly refusals: ReadonlyArray<ChangeRefusal>;
  /** Exact owner command that resolves the refusal (design D10.2 point 2); absent when none applies. */
  readonly owner_command?: string;
  /**
   * The compact listing of the caller's group as the last refresh built
   * it (change pulse-notices, design D9.1 point 5), so an agent retries a
   * refused write on the current board; absent when the board was not
   * read, when its lock stayed busy or when it could not be read whole.
   */
  readonly board?: CompactBoard;
}

/** A refusal of the board; the name an earlier release gave the shape before the language left it. */
export type PulseBoardRefusal = PulseRefusal;
type Refused = PulseRefusal;

/** A rename of the caller's project the fold did not apply: another rename held first (design D3). */
export interface PulseRenameNotApplied {
  readonly letters: string;
  readonly was: string;
}

export type PulseWriteAnswer =
  | PulseRefusal
  | {
      readonly status: "ok";
      readonly group: string | null;
      /**
       * The display name of `group` (change pulse-project-names, design
       * D6); `null` when none is set, for outside projects and no group.
       */
      readonly project_name: string | null;
      readonly lines: PulseOutcome | null;
      readonly results: ReadonlyArray<PulseResult>;
      readonly partial_write?: string;
      readonly board: CompactBoard;
      readonly replies: ReadonlyArray<PulseReply>;
      readonly open_by_agent: Readonly<Record<string, number>>;
      /**
       * The renames of the caller's project the fold did not apply, so the
       * owner learns that another rename held first (design D3); absent
       * when there are none.
       */
      readonly renames_not_applied?: ReadonlyArray<PulseRenameNotApplied>;
      /**
       * Present when the records were appended but the board could not be
       * folded again after them: the write stands (a retry writes nothing
       * twice), the board, replies and counts are then empty.
       */
      readonly board_error?: string;
      /**
       * Present when a relayed `name` change passed but its settings record
       * could not be appended after the board records (change
       * pulse-project-names, design D8): the board records stand, the name
       * is not set, and the next `name` change sets it.
       */
      readonly name_warning?: string;
      /**
       * Present when the write raised a new notice beside other open
       * notices of the project and no change carried `replaces` (design
       * D9.3 point 4): the fixed sentence that suggests a replacement,
       * paired with up to 10 tokens of those notices (`hint_tokens`).
       * Not stored; it raises no notification.
       */
      readonly hint?: string;
      readonly hint_tokens?: ReadonlyArray<string>;
    };

export interface PulseReadGroup extends CompactBoard {
  readonly project: string;
  /** The project's display name; `null` without one, for a 2.2.0 group and outside projects. */
  readonly project_name: string | null;
  readonly open_by_agent: Readonly<Record<string, number>>;
}

export type PulseReadAnswer =
  | PulseRefusal
  | {
      readonly status: "ok";
      /** The ask rule in one line, for a host without hooks (the pulse ask rule). */
      readonly note: string;
      readonly group: string | null;
      readonly scope: "project" | "all";
      readonly groups: ReadonlyArray<PulseReadGroup>;
      readonly replies: ReadonlyArray<
        PulseReply & { readonly project: string; readonly project_name: string | null }
      >;
      readonly incomplete?: ReadonlyArray<string>;
    }
  | {
      readonly status: "ok";
      /** The ask rule in one line, as on the read of the board. */
      readonly note: string;
      readonly items: ReadonlyArray<FullItem>;
      readonly unknown: ReadonlyArray<string>;
      readonly several: ItemsBySpellings["several"];
      readonly incomplete?: ReadonlyArray<string>;
    };

export type { CompactItem };

const refused = (
  reason: PulseRefusalReason,
  message: string,
  refusals: ReadonlyArray<ChangeRefusal> = [],
): Refused => {
  const ownerCommand = refusals[0]?.owner_command;
  return {
    status: "refused",
    reason,
    message,
    refusals,
    ...(ownerCommand !== undefined ? { owner_command: ownerCommand } : {}),
  };
};

/** The store of this machine, or why the board is not here (design D15). */
export function openPulseStore(
  configPath: string | undefined,
  host: Pick<PulseHostFacts, "deviceId">,
): { readonly store: StoreHandle } | { readonly store: null; readonly cause: string } {
  requireMembers("openPulseStore", host, ["deviceId"]);
  try {
    const { root } = resolveConfiguredStoreRoot(configPath);
    if (inspectStore(root) === null) {
      return {
        store: null,
        cause: `there is no brain store at ${root}; run \`o2b store init\` on one machine`,
      };
    }
    const device = host.deviceId(configPath ?? null);
    if (device === null) {
      return {
        store: null,
        cause:
          "this machine has no device id; set device_id in the machine config or O2B_DEVICE_ID",
      };
    }
    return { store: openStore({ root, device }) };
  } catch (err) {
    rethrowMissingOperation(err);
    return { store: null, cause: err instanceof Error ? err.message : String(err) };
  }
}

const notOnStore = (cause: string): Refused =>
  refused(
    "not-on-store",
    `the pulse board needs the brain store, and this machine is not on it: ${cause}`,
  );

const BUSY_MESSAGE =
  "another process holds the pulse board's lock; retry in a moment, or allow a longer wait " +
  "with OPEN_SECOND_BRAIN_LOCK_WAIT_MS=<milliseconds>";

const PRIVATE_OPERATION_MESSAGE =
  "this write runs inside a private operation, whose records go to the private partition; the " +
  "pulse board is shared and is read from the shared partition only, so nothing was written";

const NO_GROUP_MESSAGE =
  "this session's working directory names no project, so it may read the pulse board but " +
  "not write it";

function incompleteMessage(shards: ReadonlyArray<string>): string {
  return (
    `the pulse board's stream cannot be read whole (${shards.join(", ")}); run ` +
    "`o2b brain doctor` and retry once sync has delivered it"
  );
}

/**
 * The kinds of record an agent's own words make (change
 * pulse-writing-language): a raise, a transition (an edit, a close, a
 * withdrawal, a reopen, a relayed answer), a session's work lines and a
 * rename through the tool. They carry the tag the write stated; what a
 * write owes (an adoption, a project, a renumber, an archive) carries none.
 */
const STATED_KINDS: ReadonlySet<string> = new Set([
  PULSE_RAISE_KIND,
  PULSE_TRANSITION_KIND,
  PULSE_LINES_SESSION_KIND,
  PULSE_RENAME_KIND,
]);

/** Whether the caller of environment `env` runs as a child session (design D12). */
export function isChildSession(env: Readonly<Record<string, string | undefined>>): boolean {
  return env[SESSION_ROLE_ENV] === PULSE_CHILD_ROLE;
}

interface WriteDone {
  readonly partial_write?: string;
  readonly lines: PulseOutcome | null;
  readonly results: ReadonlyArray<PulseResult>;
  readonly notApplied: ReadonlyArray<PulseRenameNotApplied>;
  /** Why a relayed display name could not be set after the board records; `null` when it was, or none was due. */
  readonly nameWarning: string | null;
  /** What the owner's mark did; `null` for a write that carried none. */
  readonly seen: PulseSeenOutcome | null;
  /** The hint to replace (design D9.3 point 4): `null` when the write raises none. */
  readonly hint: ReplacesHintResult | null;
}

/** Refuse a write that relays the owner's word without an operation it is checked or recorded through. */
function requireRelayOperations(operation: string, call: PulseCall, input: PulseWriteInput): void {
  if ((input.changes ?? []).some((change) => change.action === "name"))
    requirePulseNameSettings(operation, call.settings);
  const { transcript } = call.caller;
  if (transcript !== null && transcript !== undefined)
    requirePulseQuoteOperations(operation, call.quotes);
}

/** Write to the board (design D8). No answer names a language. */
export function pulseWrite(call: PulseCall, input: PulseWriteInput): PulseWriteAnswer {
  const { host } = requirePulseViewOperations(call.view, "pulseWrite", {
    host: ["env", "agentName", "deviceId"],
  });
  requireRelayOperations("pulseWrite", call, input);
  const opened = openPulseStore(call.configPath, host);
  const store = opened.store;
  if (isChildSession(host.env())) return refused("child-session", PULSE_STRINGS.childSession);
  if (store === null) return notOnStore(opened.cause);
  const settled = settledCall(call, () => {
    try {
      const refreshed = refreshPulse(store, {
        now: Date.now,
        view: call.view,
        configPath: call.configPath,
      });
      return pulseKnownIn(refreshed.snapshot);
    } catch (err) {
      rethrowMissingOperation(err);
      // The refresh also reads the settings; a stream that cannot be listed
      // must not stop the write, which needs only the pulse records to
      // settle the project. The write commits, and its own refresh after
      // the records landed answers `board_error`, as before.
      return knownInRecords(store);
    }
  });
  // No mark: the tool and the verb never carry the owner's mark of a notice.
  return writeBoard(settled, input, store).answer;
}

/**
 * Whether the pulse records of `store` hold a project of a key (its
 * projects, empty ones included, and the groups of an earlier build), read
 * from the records alone, with no settings; none when they cannot be read.
 */
function knownInRecords(store: StoreHandle): PulseKnownProject {
  try {
    const fold = foldPulse(readPulseRecords(store).records, { now: Date.now() });
    const keys = new Set([...fold.projects.keys(), ...fold.groups.keys()]);
    return (key) => keys.has(key);
  } catch {
    return () => false;
  }
}

/**
 * `call` with its caller's project settled against the board (see
 * {@link PulseCaller.earlier}): `known` is asked only when the caller has
 * an earlier project, so a caller whose folder both rules name alike reads
 * nothing more.
 */
function settledCall(call: PulseCall, known: () => PulseKnownProject): PulseCall {
  const { caller } = call;
  if (caller.earlier === undefined || caller.earlier === null) return call;
  const project = settledPulseProject(caller.project, caller.earlier, known());
  return project === caller.project ? call : { ...call, caller: { ...caller, project } };
}

type PulseWriteDone = Extract<PulseWriteAnswer, { readonly status: "ok" }>;

/** What {@link writeBoard} did. */
export interface PulseBoardWrite {
  /** The answer of the write. */
  readonly answer: PulseWriteDone | PulseBoardRefusal;
  /** What the owner's mark did; `null` for a write that carried none, and for a refused one. */
  readonly seen: PulseSeenOutcome | null;
}

/**
 * A write on the store `store`. `mark` is the owner's mark of a notice as seen (change
 * pulse-notices, design D5): only `pulseMarkSeen` (`seen.ts`) gives one,
 * with human authority; it is planned under the board lock.
 */
export function writeBoard(
  call: PulseCall,
  input: PulseWriteInput,
  store: StoreHandle,
  mark?: PulseSeenMark,
): PulseBoardWrite {
  const { host } = requirePulseViewOperations(call.view, "writeBoard", { host: ["agentName"] });
  requireRelayOperations("writeBoard", call, input);
  const { caller } = call;
  const callerGroup = groupOf(caller);
  const refusedWith = (answer: Refused): PulseBoardWrite => ({ answer, seen: null });
  if (caller.authority === "agent" && callerGroup === null)
    return refusedWith(refused("no-group", NO_GROUP_MESSAGE));
  if (activeOperationPrivate()) return refusedWith(refused("invalid", PRIVATE_OPERATION_MESSAGE));
  const config = call.configPath !== undefined ? { configPath: call.configPath } : {};
  assertStoreNativeWrite(config);
  // The vault the caller serves may be another than the configured one: its stop holds too.
  if (typeof call.vault === "string") assertStoreNativeWrite({ ...config, vault: call.vault });
  const agent = caller.agent ?? host.agentName(call.configPath);
  let done: WriteDone | Refused;
  try {
    done = withLocalLock(join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_WRITE_LOCK), () =>
      writeLocked(store, call, agent, input, mark),
    );
  } catch (err) {
    if (err instanceof LockBusyError) return refusedWith(refused("busy", BUSY_MESSAGE));
    throw err;
  }
  if ("status" in done) return refusedWith(done);
  // The records are committed: whatever the refresh meets, the write
  // answers `ok` with what it recorded, or an agent would retry it.
  let snapshot: PulseSnapshot | null = null;
  let boardError: string | null = null;
  try {
    snapshot = refreshPulse(store, {
      now: Date.now,
      view: call.view,
      configPath: call.configPath,
    }).snapshot;
  } catch (err) {
    boardError =
      "the write is recorded, but the board could not be rebuilt after it " +
      `(${err instanceof Error ? err.message : String(err)}); run \`o2b brain doctor\``;
  }
  // The watch service, when one listens, checks at once (design D13).
  pokePulseWake(store.deviceStateDir);
  const group =
    snapshot === null || callerGroup === null
      ? undefined
      : snapshot.groups.find((g) => g.project === callerGroup);
  const answer: PulseWriteDone = {
    status: "ok",
    group: callerGroup,
    project_name:
      caller.project === null || caller.project === "outside"
        ? null
        : (group?.display_name ?? namesInForce(store, snapshot).get(callerGroup!) ?? null),
    lines: done.lines,
    results: done.results,
    ...(done.partial_write === undefined ? {} : { partial_write: done.partial_write }),
    board: compactBoard(group, caller.session),
    replies: repliesOf(group),
    open_by_agent: group?.open_by_agent ?? {},
    ...(done.hint !== null ? { hint: done.hint.text, hint_tokens: done.hint.tokens } : {}),
    ...(done.notApplied.length > 0 ? { renames_not_applied: done.notApplied } : {}),
    ...(boardError !== null ? { board_error: boardError } : {}),
    ...(done.nameWarning !== null ? { name_warning: done.nameWarning } : {}),
  };
  return { answer, seen: done.seen };
}

/** Steps 2 to 5 of a write, under the board lock. */
function writeLocked(
  store: StoreHandle,
  call: PulseCall,
  agent: string,
  input: PulseWriteInput,
  mark: PulseSeenMark | undefined,
): WriteDone | Refused {
  const read = readPulseRecords(store);
  if (read.unreadable.length > 0)
    return refused("incomplete-read", incompleteMessage(read.unreadable));
  const prepared = prepareRecords(read.records);
  const folder = new PulseFolder();
  for (const record of prepared.records) folder.add(record);
  for (const record of prepared.pending) folder.observe(record);
  const now = Date.now();
  // The tag of the language the agent stated for its texts (change
  // pulse-writing-language): recorded only when it is a tag, so a record
  // an earlier release checks is never refused for it.
  const stated =
    call.caller.authority === "agent" && isLanguageTag(input.owner_language)
      ? input.owner_language
      : null;
  let view = folder.finish(now);
  if (view.newest !== null)
    observeClock(store.deviceStateDir, store.device, parseHlc(view.newest.hlc)!);
  // The board as it was read: a `replaces` names its predecessors there,
  // before the batch's own changes (design D9.1 point 2), and the hint
  // counts the notices open before the batch (design D9.3 point 4).
  const board = view;
  const replaced = new Set<string>();

  // Working records order after every record read, in call order.
  const newestHlc = view.newest === null ? null : parseHlc(view.newest.hlc)!;
  const physical = Math.max(now, newestHlc === null ? 0 : newestHlc.physical + 1);
  let counter = 0;
  const authority = call.caller.authority;
  const working = (planned: PlannedRecord): StoreRecord =>
    buildRecord({
      hlc: { physical, counter: counter++ },
      device: store.device,
      agent,
      kind: planned.kind,
      body: { ...planned.body, authority },
    });
  const mint = (): string => newUlid(now);
  // The id each planned record has in the working copy: a close of this
  // call names the answer of an earlier change by it (`append-order.ts`).
  const workingIds = new Map<PlannedRecord, string>();
  const apply = (records: ReadonlyArray<PlannedRecord>): void => {
    for (const r of records) {
      const built = working(r);
      workingIds.set(r, built.id);
      folder.add(built);
    }
    if (records.length > 0) view = folder.finish(now);
  };

  // What the caller's folder owes before any change is planned (design
  // D4.3): the adoption of the 2.2.0 group of its folder's key, after its
  // project's record when the project has none yet. Applied to the working
  // copy first, so the changes of this call find the adopted items in the
  // caller's group.
  const owed = adoptionDue(view, call.caller, mint);
  if ("refusal" in owed)
    return refusedWithFoldListing(owed.refusal, board, groupOf(call.caller), call.caller.session);
  const adoption = owed.records;
  apply(adoption);

  const refusals: ChangeRefusal[] = [];
  const project = call.caller.project;
  const ctx = () => ({
    view,
    group: groupOf(call.caller),
    authority,
    session: call.caller.session,
    mint,
    board,
    replaced,
  });
  // The session's block names its project by id: the project's record
  // first when it has none yet (design D11.1).
  const linesProject =
    input.lines !== undefined && project !== null ? projectIdOf(view, project, mint) : null;
  const linesRecords: PlannedRecord[] = linesProject === null ? [] : projectRecordOf(linesProject);
  apply(linesRecords);
  const lines = planLines(ctx(), input.lines, linesProject?.projectId ?? null);
  if (lines.refusal !== null) refusals.push(lines.refusal);
  else {
    linesRecords.push(...lines.records);
    apply(lines.records);
  }
  const results: PulseResult[] = [];
  const changeRecords: PlannedRecord[] = [];
  const changeStarts: number[] = [];
  // The items and projects the changes name: their projects are the write's, with the caller's.
  const touched = new Set<string>();
  const renamed = new Set<string>();
  // The display names the relayed `name` changes set after the board
  // records (design D8 of change pulse-project-names): each planned against
  // the name the earlier ones staged, all written in call order, so the
  // last one holds.
  const names = {
    vault: call.vault ?? null,
    configPath: call.configPath,
    agent,
    // Checked at the entry when a change of the call is a name; read by nothing else.
    settings: call.settings!,
  };
  const quotes = call.quotes !== undefined ? { quotes: call.quotes } : {};
  let nameKey: string | null = null;
  // The hint of design D9.3: the first new notice of the batch, and whether
  // any change as sent carried `replaces` (finding 7).
  let firstNewNotice: string | null = null;
  const carriedReplaces = (input.changes ?? []).some((c) => c["replaces"] !== undefined);
  // The names to write after the board records, each with its change's index.
  const nameWrites: Array<{ readonly index: number; readonly name: string }> = [];
  for (const [index, change] of (input.changes ?? []).entries()) {
    changeStarts.push(adoption.length + linesRecords.length + changeRecords.length);
    if (change.action === "name") {
      const staged = nameWrites.at(-1)?.name;
      const plan = planName(
        {
          group: groupOf(call.caller),
          authority,
          transcript: call.caller.transcript ?? null,
          ...quotes,
          store,
          names,
          projectLetters: callerProjectLetters(view, groupOf(call.caller)),
          ...(staged !== undefined ? { staged } : {}),
        },
        change,
        index,
      );
      if (plan.refusal !== null) {
        if (plan.incomplete !== undefined) {
          return refused("incomplete-read", incompleteMessage(plan.incomplete));
        }
        refusals.push(plan.refusal);
        continue;
      }
      if (plan.write !== null) {
        nameKey = plan.write.key;
        nameWrites.push({ index, name: plan.write.name });
      }
      results.push({ index, action: "name", token: null, outcome: plan.outcome });
      continue;
    }
    if (change.action === "rename") {
      // The owner's command, or an agent's rename of its own project: its own, or a relay with the owner's quote.
      const rename = planRename(
        { ...ctx(), transcript: call.caller.transcript ?? null, ...quotes },
        change,
        index,
      );
      if (rename.refusal !== null) {
        refusals.push(rename.refusal);
        continue;
      }
      renamed.add(rename.project);
      changeRecords.push(...rename.records);
      apply(rename.records);
      results.push({
        index,
        action: "rename",
        token: null,
        outcome: rename.outcome,
        letters: rename.letters,
      });
      continue;
    }
    const plan = planChange(ctx(), change, index);
    if (plan.refusal !== null) {
      refusals.push(plan.refusal);
      continue;
    }
    if (plan.item !== undefined) touched.add(plan.item);
    let records = plan.records;
    let number = plan.number;
    let raised: string | null = null;
    if (plan.raises === true && project !== null) {
      // The token, decided from the working copy under the board lock: a
      // second raise of the call sees the first, and the project's record.
      const next = nextToken(view, project, mint);
      number = next.token;
      if (change["kind"] === "notice") raised = next.token;
      records = [
        ...(next.project === null
          ? []
          : [{ kind: PULSE_PROJECT_KIND, body: { ...next.project } } satisfies PlannedRecord]),
        ...records.map((r) =>
          r.kind === PULSE_RAISE_KIND
            ? {
                kind: r.kind,
                body: {
                  item: mint(),
                  project_id: next.projectId,
                  claim: { n: next.n },
                  ...r.body,
                },
              }
            : r,
        ),
      ];
    }
    changeRecords.push(...records);
    apply(records);
    // One record carries a replacement (design D9.1): track the ended
    // predecessors for duplicate-in-batch checks and touched projects.
    if (plan.replaces !== undefined) {
      for (const item of plan.replaces) {
        replaced.add(item.id);
        touched.add(item.id);
      }
    }
    // One that had ended is named once in a batch too; the change does not touch it.
    for (const item of plan.alreadyEnded ?? []) replaced.add(item.id);
    if (raised !== null) firstNewNotice ??= raised;
    // The item's kind and state after the change, from the working copy
    // the change was applied to: the item the plan names, or the one the
    // raise record mints.
    const raiseRecord = records.find((r) => r.kind === PULSE_RAISE_KIND)?.body as
      | { readonly item?: unknown }
      | undefined;
    const itemId = plan.item ?? raiseRecord?.item;
    const folded = typeof itemId === "string" ? view.items.get(itemId) : undefined;
    results.push({
      index,
      action: change.action as PulseAction,
      token: number,
      outcome: plan.outcome,
      ...(folded !== undefined ? { kind: folded.fields.kind, state: folded.state } : {}),
      ...(plan.alreadyEnded !== undefined
        ? { already_ended: plan.alreadyEnded.map((i) => i.number) }
        : {}),
    });
  }
  if (refusals.length > 0) {
    const first = refusals[0]!;
    return refusedWithFoldListing(
      refused(first.reason, first.message, refusals),
      board,
      groupOf(call.caller),
      call.caller.session,
    );
  }

  // The owner's mark of a notice as seen (change pulse-notices, design D5),
  // planned here, under the lock, against the board as it was read: the
  // check of the item's newest change and the append are one step, so a
  // correction an agent wrote before the lock was taken is never ended
  // unread. A mark that ends nothing writes nothing at all, not even what
  // is due.
  let seen: PulseSeenOutcome | null = null;
  if (mark !== undefined) {
    const plan = planSeen(ctx(), mark);
    seen = plan.outcome;
    if (plan.outcome !== "seen") {
      return {
        lines: null,
        results: [],
        notApplied: [],
        nameWarning: null,
        seen,
        hint: null,
      };
    }
    touched.add(plan.item);
    changeRecords.push(...plan.records);
    apply(plan.records);
  }

  // What the working copy shows as due once every change applied: the
  // renumbers of the write's projects, then the archive records, so a
  // checkpoint declared again finds nothing left to write.
  const sentences = PULSE_STRINGS.changeSentence;
  const tail: PlannedRecord[] = renumbersDue(
    () => view,
    writeProjects(view, project, touched, renamed),
    apply,
  );
  // An archive is the kind beside 2.2.0, also for a 2.2.0 item (design D12.1).
  tail.push(
    ...view.dueArchives.map((due): PlannedRecord => ({
      kind: PULSE_ARCHIVE_2_KIND,
      body: {
        item: due.item,
        round: due.round,
        reason: due.reason,
        closes: due.closes,
        text: sentences.archived,
        // The sentence is the product's template (change pulse-spoken-ear).
        fixed: true,
      },
    })),
  );
  const all = [...adoption, ...linesRecords, ...changeRecords, ...tail];
  changeStarts.push(all.length - tail.length);
  const callerGroup = groupOf(call.caller);
  const notApplied =
    callerGroup === null ? [] : (view.projects.get(callerGroup)?.renamesNotApplied ?? []);
  const linesOutcome = lines.refusal === null ? lines.outcome : null;
  // Append to the store read, splitting when a close names this call's answer.
  // A failed later append returns its committed prefix (`append-order.ts`).
  const committed = appendInOrder(
    all,
    all.map((r) => workingIds.get(r) ?? null),
    (part) =>
      storeWrite(
        () =>
          part.map((r): DualWriteRecord => ({
            stream: PULSE_STREAM,
            kind: r.kind,
            agent,
            scope: null,
            topic: null,
            body: {
              ...r.body,
              authority,
              // The tag of the language the agent stated for its texts
              // (change pulse-writing-language), on the records its own
              // words make; never on what is due.
              ...(stated !== null && STATED_KINDS.has(r.kind) ? { owner_language: stated } : {}),
            },
          })),
        storeOf(store, call.configPath),
      ).map((result) => result.record.id),
  );
  if (committed < all.length) return partialWrite(results, changeStarts, committed, linesOutcome);
  // The relayed display names the same way, under the board's write lock held here.
  const named =
    nameKey === null
      ? { warning: null, outcomes: [], refusal: null }
      : appendNames(
          store,
          nameKey,
          nameWrites.map((w) => w.name),
          names,
          committed > 0,
        );
  if (named.refusal !== null) return named.refusal;
  // A name another device set since the plan is answered as it is: already recorded.
  const settled = results.map((result) => {
    const at = nameWrites.findIndex((w) => w.index === result.index);
    const outcome = at === -1 ? undefined : named.outcomes[at];
    return outcome === undefined ? result : { ...result, outcome };
  });
  return {
    lines: linesOutcome,
    results: settled,
    notApplied,
    nameWarning: named.warning,
    seen,
    hint: replacesHintDue(board, view, groupOf(call.caller), firstNewNotice, carriedReplaces),
  };
}

/** The warning of a relayed display name that was not set after the board records. */
const why = (cause: string): string =>
  `the write is recorded, but the display name was not set (${cause}); a later name change sets it`;

/**
 * Append the relayed display names `written` of the project of `key`, in
 * call order (design D8 of change pulse-project-names), after a write's
 * board records, under the board's write lock the caller holds: the
 * outcome of each name (`already_recorded` for one another device set
 * since the plan), and `warning` `null` when they are set, else the
 * warning the answer carries (no outcome then: nothing was written).
 *
 * The warning is for a write whose board records are committed
 * (`boardCommitted`), which must not be sent again. With none committed the
 * call wrote nothing: an error is thrown on, as for a first board append
 * that fails, and a name that no longer passes is a refusal.
 */
function appendNames(
  store: StoreHandle,
  key: string,
  written: ReadonlyArray<string>,
  ctx: PulseNameContext,
  boardCommitted: boolean,
): {
  readonly warning: string | null;
  readonly outcomes: ReadonlyArray<PulseOutcome>;
  readonly refusal: Refused | null;
} {
  try {
    const done = pulseNamesWriteLocked(store, key, written, ctx);
    if (done.kind === "saved" || done.kind === "unchanged")
      return { warning: null, outcomes: done.outcomes, refusal: null };
    if (boardCommitted) return { warning: why(done.kind), outcomes: [], refusal: null };
    const refusal =
      done.kind === "incomplete"
        ? refused("incomplete-read", incompleteMessage(done.shards))
        : refused("invalid", `the display name was not set (${done.kind}); nothing was written`);
    return { warning: null, outcomes: [], refusal };
  } catch (err) {
    if (!boardCommitted) throw err;
    const warning = why(err instanceof Error ? err.message : String(err));
    return { warning, outcomes: [], refusal: null };
  }
}

/**
 * The append context of a board write: the store `store` the board was
 * read from and the write checked against, whatever the configuration
 * names by the time of the append (change pulse-project-names, design D5),
 * and only its `shared` partition, the one the board reads: a record that
 * would go to `private` is refused, never lost (change pulse-renumber-store).
 */
const storeOf = (store: StoreHandle, configPath: string | undefined): DualWriteContext => ({
  store,
  configPath,
  sharedOnly: true,
});

/**
 * The adoption a write owes (design D4.3): an agent's write from a folder
 * whose 2.2.0 key names a group of the board that no adoption binds yet
 * binds it to what the folder resolves to now, a project (after the
 * project's record when it has none) or outside projects. Nothing for the
 * verb, which has no folder, and nothing once an adoption of the key holds.
 *
 * A binding into outside projects while an item raised under 2.2.0 with
 * that key is open or answered, wherever the fold shows it now (its old
 * group, or the project of the same key), is refused instead, the whole
 * call before any record is planned (change pulse-project-names, design
 * D9): the move is one-way, and the owner places the group with
 * `o2b brain pulse adopt`.
 */
function adoptionDue(
  view: PulseFold,
  caller: PulseCaller,
  mint: () => string,
): { readonly records: PlannedRecord[] } | { readonly refusal: Refused } {
  const project = caller.project;
  if (caller.authority !== "agent" || project === null) return { records: [] };
  const key = folderKeyOf(caller);
  if (key === null || !view.legacyKeys.has(key) || view.adoptions.has(key)) return { records: [] };
  if (project === "outside") {
    const live = [...view.items.values()].filter(
      (item) =>
        item.legacyKey === key &&
        !item.archived &&
        (item.state === "open" || item.state === "answered"),
    );
    if (live.length > 0) {
      const answered = live.filter((item) => item.state === "answered").length;
      const cmd = ownerAdoptCommand(key);
      const message = `${PULSE_STRINGS.adoptionRefused(
        key,
        live.length - answered,
        answered,
      )} Owner command: ${cmd}`;
      return {
        refusal: refused("invalid", message, [
          {
            index: null,
            action: null,
            number: null,
            reason: "invalid",
            field: "adoption",
            // The handler cannot know which project the owner will adopt
            // into, so `owner_command` stays unset: a field with that
            // name must be runnable as written, and the line with its
            // placeholders stays in `message` only.
            message,
          },
        ]),
      };
    }
    return { records: [{ kind: PULSE_ADOPT_KIND, body: { old_key: key, outside: true } }] };
  }
  const take = projectIdOf(view, project, mint);
  return {
    records: [
      ...projectRecordOf(take),
      { kind: PULSE_ADOPT_KIND, body: { old_key: key, project_id: take.projectId } },
    ],
  };
}

/** The project record a take mints, or none when the project has one already. */
const projectRecordOf = (take: ProjectTake): PlannedRecord[] =>
  take.project === null ? [] : [{ kind: PULSE_PROJECT_KIND, body: { ...take.project } }];

/**
 * The projects of a write (design D2): the caller's, the project of
 * every item its changes name and every project it renames, by canonical
 * id (`outside` for outside projects). A verb's write has no caller's
 * project: its items and renames name it.
 */
function writeProjects(
  view: PulseFold,
  project: PulseProject | null,
  touched: ReadonlySet<string>,
  renamed: ReadonlySet<string>,
): ReadonlySet<string> {
  const ids = new Set<string>(renamed);
  if (project === "outside") ids.add(PULSE_OUTSIDE_ID);
  else if (project !== null) {
    const known = view.projects.get(project.key);
    if (known !== undefined) ids.add(known.id);
  }
  for (const id of touched) {
    const projectId = view.items.get(id)?.projectId ?? null;
    if (projectId !== null) ids.add(projectId);
  }
  return ids;
}

/**
 * The renumbers a write owes (design D2, the first machine that folds a
 * collision): one `pulse-renumber` for each displaced item of `scope`
 * (the write's projects, or `all` for the watch service), whichever
 * machine raised it, in record order. Each claims the next number of its
 * project from the working copy `current` gives, under the board lock
 * like a raise, and is applied to it before the next is decided, so a
 * second takes the number after the first. An item 2.2.0 numbered that
 * lost its number (design D5) gets a token the same way: of its group's
 * project when the group is adopted into one, else of outside projects
 * (`q`), named by the record's `project_id`; its group is in scope when
 * it is one of the write's projects or a 2.2.0 group no write adopted,
 * which no project's write would ever settle; an archived one waits until
 * it comes back. Never a 2.2.0 record kind:
 * a 2.2.0 number is issued only under a slot claim. A renumber carries no
 * sentence: its fixed one is rendered wherever it is shown (design D15).
 */
function renumbersDue(
  current: () => PulseFold,
  scope: ReadonlySet<string> | "all",
  apply: (records: ReadonlyArray<PlannedRecord>) => void,
): PlannedRecord[] {
  const out: PlannedRecord[] = [];
  // The items of the copy read once: each renumber applied below makes a new copy.
  for (const item of current().items.values()) {
    const legacy = item.form !== "token";
    // An archived item of 2.2.0 is on no page: it gets a token if it comes back.
    if (!item.displaced || (legacy && item.archived)) continue;
    const group = item.projectId;
    const inScope = scope === "all" || (group === null ? legacy : scope.has(group));
    if (!inScope) continue;
    const project = group ?? PULSE_OUTSIDE_ID;
    const n = (current().tokenMax.get(project) ?? 0) + 1;
    const record: PlannedRecord = {
      kind: PULSE_RENUMBER_KIND,
      body: { item: item.id, claim: { n }, ...(legacy ? { project_id: project } : {}) },
    };
    apply([record]);
    out.push(record);
  }
  return out;
}

/**
 * The watch service's renumbers (design D2, D10.4): under the board lock,
 * read `shared/pulse` whole, fold, and append one `pulse-renumber` for
 * each displaced item of the board, whichever machine raised it, by the
 * counter rule of a raise, to `store` itself, whatever store the
 * configuration names by then. It appends no other kind. Returns how many it
 * appended: none when nothing is displaced or a shard cannot be read
 * whole (the next check tries again). `vault` is the vault that belonged to
 * `store` when the caller opened it: its freeze or migration refuses also
 * once the configuration names another store.
 * Throws {@link LockBusyError} when the board lock stays busy past the
 * store lock wait, and what a failed append throws.
 */
export function pulseRenumberDisplaced(
  store: StoreHandle,
  configPath: string | undefined,
  vault: string | null,
  host: Pick<PulseHostFacts, "agentName" | "deviceId">,
): number {
  requireMembers("pulseRenumberDisplaced", host, ["agentName", "deviceId"]);
  const agent = host.agentName(configPath);
  return withLocalLock(join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_WRITE_LOCK), () => {
    const read = readPulseRecords(store);
    if (read.unreadable.length > 0) return 0;
    const prepared = prepareRecords(read.records);
    const folder = new PulseFolder();
    for (const record of prepared.records) folder.add(record);
    for (const record of prepared.pending) folder.observe(record);
    const now = Date.now();
    let view = folder.finish(now);
    // Every displaced item of the board, of a token or of a 2.2.0 number.
    const displaced = [...view.items.values()].some((item) => item.displaced);
    if (!displaced || view.newest === null) return 0;
    const newest = parseHlc(view.newest.hlc)!;
    observeClock(store.deviceStateDir, store.device, newest);
    // Working records order after every record read, as a write's do.
    const physical = Math.max(now, newest.physical + 1);
    let counter = 0;
    const apply = (records: ReadonlyArray<PlannedRecord>): void => {
      for (const r of records) {
        folder.add(
          buildRecord({
            hlc: { physical, counter: counter++ },
            device: store.device,
            agent,
            kind: r.kind,
            body: { ...r.body, authority: "agent" },
          }),
        );
      }
      if (records.length > 0) view = folder.finish(now);
    };
    const tail = renumbersDue(() => view, "all", apply);
    if (tail.length === 0) return 0;
    // The configured vault speaks for the configured store alone: once the
    // configuration names another store, the vault `store` was opened with does.
    const named = openPulseStore(configPath, host).store;
    if (named === null || named.storeId === store.storeId) {
      assertStoreNativeWrite(configPath !== undefined ? { configPath } : {});
    } else if (vault !== null) {
      assertVaultOfStoreNotStopped(store, vault);
    }
    storeWrite(
      () =>
        tail.map((r) => ({
          stream: PULSE_STREAM,
          kind: r.kind,
          agent,
          scope: null,
          topic: null,
          body: { ...r.body, authority: "agent" },
        })),
      // To the store the board was read from, never to one the configuration names by now.
      storeOf(store, configPath),
    );
    return tail.length;
  });
}

/** The caller's group on the folded board, or `null` for none. */
function groupOf(caller: PulseCaller): string | null {
  return caller.project === null ? null : pulseGroupKey(caller.project);
}

/**
 * The key 2.2.0 gave the caller's folder (design D4.3): the one the tool
 * resolved, else the project's key; none for outside projects or no folder.
 */
function folderKeyOf(caller: PulseCaller): string | null {
  if (caller.folderKey !== undefined) return caller.folderKey;
  return caller.project === null || caller.project === "outside" ? null : caller.project.key;
}

/** What the end of a session did (design D11.2): one end record appended, or nothing. */
export type PulseSessionEndOutcome = "recorded" | "nothing";

/**
 * The end of a main session (design D11.2; the session-end hook): one
 * `pulse-session-end` naming the session's project and session stamp, so
 * its block of work lines leaves the board at the next fold. Nothing in a
 * child session, for a caller with no session identity or no working
 * directory, off the store, and for a session with no block of work lines
 * on the board (it holds no block to end). The project's id is read from the snapshot,
 * refreshed within the hooks' lock budget; outside projects has its fixed
 * id. The record claims no number, so it is appended without the board's
 * write lock, to the store the block was read from, after the device
 * clock has seen the newest record the refresh read; a second end record
 * of one session changes nothing. It is
 * the one record a hook writes, and the only kind it writes. After it the
 * watch service's wake channel gets one byte, as after a board write. A
 * store that cannot be read or written throws, for the hook to note in its
 * audit.
 *
 * Every store lock it takes waits at most the hooks' lock budget
 * ({@link PULSE_HOOK_LOCK_BUDGET_MS}): a lock held longer makes it throw,
 * so the end of a session is never delayed, and the block then leaves by
 * the four-hour rule (design D11.2).
 */
export function pulseSessionEnd(call: PulseCall): PulseSessionEndOutcome {
  requirePulseViewOperations(call.view, "pulseSessionEnd", {
    host: ["env", "agentName", "deviceId"],
  });
  return withLockWaitCap(() => sessionEnd(call), PULSE_HOOK_LOCK_BUDGET_MS);
}

/** {@link pulseSessionEnd} within its lock budget. */
function sessionEnd(unsettled: PulseCall): PulseSessionEndOutcome {
  const { host } = unsettled.view;
  if (
    isChildSession(host.env()) ||
    unsettled.caller.session === null ||
    unsettled.caller.project === null
  )
    return "nothing";
  const opened = openPulseStore(unsettled.configPath, host);
  if (opened.store === null) return "nothing";
  const store = opened.store;
  const options = {
    now: Date.now,
    budgetMs: PULSE_HOOK_LOCK_BUDGET_MS,
    view: unsettled.view,
    ...(unsettled.configPath !== undefined ? { configPath: unsettled.configPath } : {}),
  };
  const refreshed = refreshPulse(store, options);
  const snapshot = refreshed.incomplete.length > 0 ? readPulseSnapshot(store) : refreshed.snapshot;
  if (snapshot === null) return "nothing";
  const call = settledCall(unsettled, () => pulseKnownIn(snapshot));
  const { caller } = call;
  if (caller.project === null) return "nothing";
  const group = pulseGroupKey(caller.project);
  const shown = snapshot?.groups.find((g) => g.project === group);
  const projectId = caller.project === "outside" ? PULSE_OUTSIDE_ID : (shown?.id ?? null);
  if (projectId === null || shown === undefined) return "nothing";
  // Only a session with a block of work lines on the board has one to end
  // (design D11.2): one among the blocks the snapshot shows, else, when it
  // counts more, among every live block of the fold.
  const session = caller.session;
  let block = shown.sessions.some((b) => b.session === session);
  if (!block && shown.more_sessions > 0) {
    const fold = refreshed.fold ?? foldPulse(readPulseRecords(store).records, { now: Date.now() });
    block = (fold.groups.get(group)?.sessions ?? []).some((b) => b.session === session);
  }
  if (!block) return "nothing";
  assertStoreNativeWrite(call.configPath !== undefined ? { configPath: call.configPath } : {});
  const newest = refreshed.fold?.newest ?? null;
  if (newest !== null) observeClock(store.deviceStateDir, store.device, parseHlc(newest.hlc)!);
  const agent = caller.agent ?? host.agentName(call.configPath);
  storeWrite(
    () => [
      {
        stream: PULSE_STREAM,
        kind: PULSE_SESSION_END_KIND,
        agent,
        scope: null,
        topic: null,
        body: { project_id: projectId, session: caller.session, agent, authority: "agent" },
      },
    ],
    // To the store the block was read from, never to one the configuration names by now.
    storeOf(store, call.configPath),
  );
  try {
    // The snapshot and the page follow the end at once; the next entry point would too.
    refreshPulse(store, options);
  } catch {
    // the end record stands; the next refresh folds it
  }
  // The watch service, when one listens, checks at once (design D13).
  pokePulseWake(store.deviceStateDir);
  return "recorded";
}

/**
 * The display names in force by project key (change pulse-project-names,
 * design D6): from the `settings` stream read whole, else those the
 * snapshot `shown` carries. Never throws.
 */
function namesInForce(
  store: StoreHandle,
  shown: PulseSnapshot | null,
): ReadonlyMap<string, string> {
  try {
    const records = readSettingsRecords(store);
    if (records !== null) return pulseProjectNamesOf(records);
  } catch {
    // a stream that cannot be listed: the snapshot names them
  }
  const names = new Map<string, string>();
  for (const g of shown?.groups ?? []) {
    if (g.kind === "project" && typeof g.display_name === "string")
      names.set(g.project, g.display_name);
  }
  return names;
}

/**
 * Read the board (design D8). No answer names a language. A read answer
 * carries `note`, the ask rule in one line, a fixed English text (a host
 * without hooks gets the rule from no hook, so the tool's answer repeats
 * it; the pulse ask rule).
 */
export function pulseRead(unsettled: PulseCall, input: PulseReadInput): PulseReadAnswer {
  const { host } = requirePulseViewOperations(unsettled.view, "pulseRead", {
    host: ["deviceId"],
  });
  const opened = openPulseStore(unsettled.configPath, host);
  if (opened.store === null) return notOnStore(opened.cause);
  const store = opened.store;
  if (input.tokens !== undefined) {
    const bad = input.tokens.findIndex((text) => parseSpelling(text) === null);
    if (bad >= 0) {
      const number = input.tokens[bad]!;
      const message = `tokens[${bad}] (${number}) is not an item token such as o2b4, or a number of an earlier version such as 12 or 2.1`;
      return refused("invalid", message, [
        { index: bad, action: null, number, reason: "invalid", field: "tokens", message },
      ]);
    }
  }
  const refreshed = refreshPulse(store, {
    now: Date.now,
    view: unsettled.view,
    ...(unsettled.configPath !== undefined ? { configPath: unsettled.configPath } : {}),
  });
  const call = settledCall(unsettled, () => pulseKnownIn(refreshed.snapshot));
  if (input.tokens !== undefined) {
    // The refresh's own fold when it folded; else one read, whose
    // unreadable shards join `incomplete` too.
    let fold = refreshed.fold;
    let unreadable = refreshed.incomplete;
    if (fold === undefined) {
      const read = readPulseRecords(store);
      fold = foldPulse(read.records, { now: Date.now() });
      unreadable = [...new Set([...unreadable, ...read.unreadable])];
    }
    const incomplete = unreadable.length > 0 ? { incomplete: unreadable } : {};
    const callerGroup = groupOf(call.caller);
    const letters =
      call.caller.authority === "agent" ? callerProjectLetters(fold, callerGroup) : null;
    const moveTarget =
      callerGroup !== null && letters !== null
        ? { group: callerGroup, folderKey: folderKeyOf(call.caller), letters }
        : undefined;
    return {
      status: "ok",
      note: PULSE_ASK_RULE.readNote,
      ...itemsBySpellings(
        fold,
        input.tokens,
        refreshed.snapshot.project_order,
        namesInForce(store, refreshed.snapshot),
        moveTarget,
      ),
      ...incomplete,
    };
  }
  const incomplete = refreshed.incomplete.length > 0 ? { incomplete: refreshed.incomplete } : {};
  const group = groupOf(call.caller);
  const scope = input.scope === "all" || group === null ? "all" : "project";
  // The 2.2.0 group of the caller's folder that no write adopted yet is its
  // own too (design D4.3), as the reply hook and the session block read it.
  const folderKey = folderKeyOf(call.caller);
  const groups = refreshed.snapshot.groups.filter(
    (g) => scope === "all" || g.project === group || (g.kind === "old" && g.project === folderKey),
  );
  return {
    status: "ok",
    note: PULSE_ASK_RULE.readNote,
    group,
    scope,
    groups: groups.map((g) => ({
      project: g.project,
      project_name: g.display_name ?? null,
      ...compactBoard(g, call.caller.session),
      open_by_agent: g.open_by_agent,
    })),
    replies: groups.flatMap((g) =>
      repliesOf(g).map((r) => ({ ...r, project: g.project, project_name: g.display_name ?? null })),
    ),
    ...incomplete,
  };
}
