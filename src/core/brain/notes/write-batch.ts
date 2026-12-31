/**
 * Kernel 2: atomic multi-operation write core.
 *
 * Generalises the validate-project-commit shape of
 * {@link applyPinnedOperations} (pinned-project.ts) into a core that executes an
 * ordered list of typed write operations all-or-nothing. Every operation
 * is validated and projected against the current disk state in memory
 * FIRST; only if every operation passes does the core commit them, in
 * order. The first invalid operation aborts with a typed
 * {@link WriteBatchError} that names the offending operation index, and
 * no disk write happens - so a later invalid operation never lets an
 * earlier one land.
 *
 * The core takes typed operations only; MCP layers map their request
 * params onto these types (no MCP shapes leak in here). The note write
 * operations reuse the exact create-note safety envelope
 * ({@link resolveNoteTarget}) and the atomic-write pipeline, so a
 * single-operation update or append that fails mid-write leaves its
 * target byte-identical.
 *
 * Atomicity model: this is validate-all-then-commit, matching the pinned
 * batch. Full multi-file rollback of a fault that strikes DURING the
 * commit phase (e.g. ENOSPC after the first of several files is written)
 * is not attempted - the guarantee is that a detectable-invalid operation
 * aborts the batch before ANY write. Each individual file write is atomic
 * (temp file + rename), so no single target is ever left half-written.
 */

import type { RecordOrigin } from "../record-origin.ts";
import {
  type PlatformDirsEnv,
  requirePlatformDirsEnv,
  requirePolicyOperations,
  REVIEW_LANE,
  CreateNoteError,
  NOTE_WRITE_OP,
  type NoteWriteOp,
  MAX_BATCH_OPERATIONS,
  WRITE_BATCH_RECEIPT_STATUS,
  NoteEditError,
  PRIVATE_PARTS_HELD_CODE,
  WriteBatchError,
  type WriteBatchErrorCode,
  type WriteBatchReceiptStatus,
} from "../../paths/index.ts";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import type { FrontmatterMap } from "../../text/index.ts";
import {
  atomicWriteFileSync,
  FileDriftError,
  fileMatchesExpected,
  isLockedPage,
  LockedPageError,
} from "../../fs-atomic.ts";
import {
  LOCKED_FIELD,
  NOTE_OWNER_FRONTMATTER_KEY,
  NOTE_WRITE_POLICY_MEMBERS,
  createNote,
  lockFieldRefusal,
  logWatchedNoteOwnerWrite,
  noteOwnerGateVerdict,
  resolveNoteTarget,
} from "./create-note.ts";
import { refuseBlankOverwrite } from "./blank-overwrite-guard.ts";
import type { editedText, NoteEdit } from "./section-edit.ts";
import { recordNoteWrite, storeBeforeImage } from "./write-record.ts";
import {
  editNoteBody,
  editNoteText,
  type FrontmatterChanges,
  FrontmatterEditError,
  misspelledKeyOfBody,
  pageChecksum,
  parseFrontmatterText,
  parseFrontmatterTextWithNotices,
  readPageForEdit,
  withLineEndsOf,
} from "../../vault.ts";
import { REDACTION_PLACEHOLDER } from "../../redactor.ts";
import {
  hasPrivacyDenyMarker,
  misspelledVisibilityKey,
  PRIVACY_MARKER_KEYS,
} from "../../paths/index.ts";
import { normToken } from "../../paths/index.ts";
import { DEGRADATION_CODE } from "../../integrity/index.ts";
import { writePathAdvisoryField, type WritePathAdvisoryField } from "./write-path-advisory.ts";
import type { AppendApplyEvidenceInput, AppendApplyEvidenceOptions } from "../../rules/index.ts";
import { appendBrainNote, type AppendBrainNoteInput } from "./note.ts";
import { isEntryLogged } from "../log.ts";
import { ORIGIN_CHANNEL, ORIGIN_CHANNEL_FIELD, originChannelStamp } from "../../origin-channel.ts";
import { CONTENT_CLASS_FIELD } from "../../origin-channel.ts";
import { preferencePath, validateSlug } from "../paths.ts";
import type { WriteSubject } from "../../rules/index.ts";
import { assertVaultIdentityForWrite } from "../vault-identity.ts";
import { VaultUnexaminableError } from "../../fs/index.ts";
import { writeBatchPrivacy } from "./write-batch-privacy.ts";
import type { NoteBatchPolicy, NoteTargetPolicy } from "./note-walk.ts";
import { refusedByBusyLock, withNoteLock } from "../../store/local-lock.ts";
import type { OperationPrivacy } from "../../store/operation-privacy.ts";
import { withOperationPrivacy } from "../../store/operation-scope.ts";
import { KEEP_PRIVATE_PART, privatePartsRefusal } from "../../store/lane-reach-guard.ts";
import { BRAIN_APPLY_RESULT } from "../types.ts";
import { ROUTE_STAGE, timeStageSync } from "../../answers/route-scope.ts";
import type { StagedWritePort } from "./pending/settlement.ts";
import {
  computePayloadHash,
  IdempotencyPayloadMismatchError,
  batchReceiptPlace,
  lookupKey,
  REMEMBER_KEY_STATUS,
  rememberKey,
  type RememberKeyStatus,
  type ReceiptPlace,
} from "../idempotency-ledger.ts";

export {
  MAX_BATCH_OPERATIONS,
  WRITE_BATCH_RECEIPT_STATUS,
  WriteBatchError,
} from "../../paths/index.ts";

/** The run memo the note target resolver takes: one per batch, owned by the batch. */
type PolicyReadMemo = NonNullable<Parameters<typeof resolveNoteTarget>[5]>;

/**
 * The idempotency-ledger key space of write-batch request IDs. Request IDs
 * come from a different client vocabulary than the `idempotency_key` of
 * brain_feedback and apply-evidence, so they live in their own namespace:
 * the same string supplied to both tools never collides.
 */
const WRITE_BATCH_KEY_NAMESPACE = "write_batch";

/**
 * Create a new vault note. Refuses to clobber an existing file. Maps to
 * the {@link createNote} core writer.
 */
export interface CreateNoteOperation {
  readonly kind: "create_note";
  readonly path: string;
  readonly frontmatter?: FrontmatterMap;
  readonly content?: string;
}

/**
 * Update an EXISTING note: merge `frontmatter` keys into the current
 * frontmatter and/or change the body, whole with `body` or a part of it
 * with `edit`. At least one of them must be present, and not both changes
 * of the body.
 */
export interface UpdateNoteOperation {
  readonly kind: "update_note";
  readonly path: string;
  /** Fields to set; `null` removes one. */
  readonly frontmatter?: FrontmatterChanges;
  readonly body?: string;
  readonly edit?: NoteEdit;
  /**
   * Permit `body` to be blank, clearing the note's contents. Default
   * false: see {@link refuseBlankOverwrite}, which exists because an
   * accidentally-empty body is byte-identical to a deliberate clear.
   */
  readonly allowEmpty?: boolean;
  /** As in {@link AppendNoteOperation}. */
  readonly expectedChecksum?: string;
}

/** Append `content` to the body of an EXISTING note. */
export interface AppendNoteOperation {
  readonly kind: "append_note";
  readonly path: string;
  readonly content: string;
  /**
   * The checksum the caller read the note at. The write is refused as
   * `checksum_mismatch` when the note is not at it, up to the last comparison
   * before its replacement.
   */
  readonly expectedChecksum?: string;
}

/**
 * Record one apply-evidence event against a preference. Maps to the
 * `appendApplyEvidence` core writer of the policy value; the kernel only pre-validates
 * so an invalid op aborts the batch before any commit.
 */
export interface ApplyEvidenceOperation {
  readonly kind: "apply_evidence";
  readonly input: AppendApplyEvidenceInput;
  /** The batch supplies the host's platform directories to every operation. */
  readonly options?: Omit<AppendApplyEvidenceOptions, "platformDirsEnv">;
}

/**
 * Append one narrative note line to today's Brain log. Maps to the
 * {@link appendBrainNote} core writer. `vault` is supplied by the batch.
 */
export interface AppendLogLineOperation {
  readonly kind: "append_log_line";
  readonly input: Omit<AppendBrainNoteInput, "vault" | "platformDirsEnv">;
}

/** Typed operation the write-batch core understands. */
export type WriteOperation =
  | CreateNoteOperation
  | UpdateNoteOperation
  | AppendNoteOperation
  | ApplyEvidenceOperation
  | AppendLogLineOperation;

/**
 * The audit half every note-write result carries (who-wrote-what, Task A).
 *
 * `write_id` names the `note-write` event that attributes the write; it is
 * null when the bytes landed and the event could not be appended, and in
 * that case - and only that case - `audit_reason` says why. The two travel
 * together so a caller can never read an unrecorded write as a recorded
 * one.
 */
export interface NoteWriteAudit {
  readonly write_id: string | null;
  readonly audit_reason?: string;
}

/**
 * The advisory half every note-write result MAY carry (p4
 * silent-failure-hardening, Task 3): the absolute home paths the call's
 * authored content embeds. Byte-identical-when-absent - the key is simply
 * not there for a clean write - and never a refusal: the write lands and
 * the receipt says what it embeds. Log-line and evidence ops author no
 * note content and never carry it.
 */
export type NoteWriteAdvisory = WritePathAdvisoryField;

/**
 * The checksum of the note as the caller is shown it after the write, or as it
 * stands when there was nothing to write. Absent from the kept answer of a
 * repeated request, which another caller may ask for.
 */
export interface NoteWriteChecksum {
  readonly checksum?: string;
}

/**
 * Per-operation outcome, discriminated by `kind`.
 *
 * The update and append arms split on their flag so a caller cannot read
 * a write that did not happen as one that did: `updated: true` /
 * `appended: true` always carry the audit half (an id, or null plus the
 * reason there is none), while the `false` arms carry no audit fields at
 * all - a skipped write stored no before-image and recorded no event, so
 * there is no null that could be mistaken for a lost one, the same shape
 * the create skip spells. Both arms carry the advisory: the caller
 * authored that content either way.
 *
 * The create arm splits the same way since the review gate (write-side
 * trust, Task 9): `created: true` published; `created: false` with
 * `staged: true` staged the exact bytes into the review queue under
 * `pending_id` - a staged create never touches the real path, which is
 * why the validate-all-then-commit kernel is untouched by it.
 */
export type WriteBatchOpResult =
  | ({
      readonly kind: "create_note";
      readonly path: string;
      readonly created: true;
    } & NoteWriteAudit &
      NoteWriteChecksum &
      NoteWriteAdvisory)
  | ({
      readonly kind: "create_note";
      readonly path: string;
      /** The create was staged for review, not published. */
      readonly created: false;
      readonly staged: true;
      /** Id of the pending queue entry holding the staged bytes. */
      readonly pending_id: string;
    } & NoteWriteAdvisory)
  | ({
      readonly kind: "update_note";
      readonly path: string;
      readonly updated: true;
    } & NoteWriteAudit &
      NoteWriteChecksum &
      NoteWriteAdvisory)
  | ({
      readonly kind: "update_note";
      readonly path: string;
      /** The target already held these bytes; nothing was written. */
      readonly updated: false;
    } & NoteWriteChecksum &
      NoteWriteAdvisory)
  | ({
      readonly kind: "append_note";
      readonly path: string;
      readonly appended: true;
    } & NoteWriteAudit &
      NoteWriteChecksum &
      NoteWriteAdvisory)
  | ({
      readonly kind: "append_note";
      readonly path: string;
      /** The target already held the would-be result; nothing was written. */
      readonly appended: false;
    } & NoteWriteChecksum &
      NoteWriteAdvisory)
  | { readonly kind: "apply_evidence"; readonly logged_at: string; readonly log_path: string }
  | { readonly kind: "append_log_line"; readonly logged_at: string; readonly log_path: string };

export interface WriteBatchResult {
  /** Number of operations committed (== operations.length on success). */
  readonly applied: number;
  /** One result per operation, in input order. */
  readonly results: ReadonlyArray<WriteBatchOpResult>;
  /** Terminal success marker: the batch committed, do not re-call. */
  readonly done: true;
  /**
   * Present exactly when the caller supplied a request ID (see
   * {@link ReceiptedWriteBatchResult}); {@link WRITE_BATCH_RECEIPT_STATUS}
   * names what each status means.
   */
  readonly receipt?: WriteBatchReceipt;
}

/** The request-receipt block a caller-supplied request ID adds to a result. */
export interface WriteBatchReceipt {
  readonly requestId: string;
  readonly status: WriteBatchReceiptStatus;
}

/** A batch result for a call that supplied a request ID: the receipt is always there. */
export type ReceiptedWriteBatchResult = WriteBatchResult & { readonly receipt: WriteBatchReceipt };

/** A validated operation paired with the closure that commits it. */
interface PlannedOperation {
  /** Throws when the target changed since it was read; asked for all before the first commit. */
  readonly check?: () => void;
  readonly commit: () => WriteBatchOpResult;
}

/** The operations a batch reads from its policy value. */
const NOTE_BATCH_POLICY_MEMBERS = Object.freeze([
  ...NOTE_WRITE_POLICY_MEMBERS,
  "applyEvidencePrivacy",
  "appendApplyEvidence",
  "isApplyEvidenceTargetPresent",
  "refuseDocumentDeny",
] as const satisfies ReadonlyArray<keyof NoteBatchPolicy>);

/** Facts the kernel needs that are not part of any single operation. */
export interface ApplyWriteBatchOptions {
  /** The policy operations the module reads from its caller. */
  readonly policy: NoteBatchPolicy;
  /** Platform directories of the host, for the create, signal and review reads. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The warning sink of the caller for the permissions document read. */
  readonly warn?: ((path: string, field: string, message: string) => void) | undefined;
  /**
   * The project and session the batch's log lines were written in
   * (`record-origin.ts`), from the caller's launch facts; an operation's
   * own `origin` is ignored.
   */
  readonly origin?: RecordOrigin;
  /**
   * Config file that names the writing agent, for the note-write record
   * (who-wrote-what, Task A). Absent falls back to the shared discovery;
   * a caller that knows which config it runs under passes it so the
   * record names the agent the caller is.
   */
  readonly configPath: string;
  /**
   * The credential-minted subject of the caller (write-side-trust, Task
   * 7), when the transport resolved one. It WINS over the config
   * resolution in every gate the batch consults: the owner-write gate's
   * resolved identity, the review disposition's subject on a staged
   * create, and the deny-only document consult every mutation runs
   * (write-side trust: a denied agent cannot rewrite or append to a note
   * by updating what an allowed create once published). Absent (stdio,
   * the CLI) keeps the config-derived subject.
   */
  readonly subject?: WriteSubject;
  /**
   * Client-supplied request ID (t_b34439d9). Supplied, the batch consults
   * the idempotency ledger BEFORE any validation or write: the same ID with
   * the same semantic payload returns the retained original receipt marked
   * `duplicate`; the same ID with a different payload throws the ledger's
   * own {@link IdempotencyPayloadMismatchError}; an unseen ID proceeds and
   * records the receipt after the commit - the sequencing
   * {@link import('./signal.ts').writeSignal} already ships. A concurrent
   * record of the same ID found only after the commit becomes a receipt
   * status on the committed result (see {@link WRITE_BATCH_RECEIPT_STATUS}).
   * Absent, behavior is byte-identical. Validation of the ID itself is the
   * ledger's (non-empty, bounded length), so an invalid ID surfaces the
   * ledger's named {@link import('./idempotency-ledger.ts').IdempotencyKeyError}
   * before any write.
   */
  readonly requestId?: string;
  /**
   * May the caller read the existing note at this vault-relative path?
   * An update or append whose target it may not read is refused as
   * `target_missing`, the refusal a path with no note gets, before the
   * note is read or any other check runs on it. Absent, every existing
   * note is a target (the CLI, which reads the vault directly).
   */
  readonly readable?: (rel: string) => boolean;
  /**
   * {@link readable} asked anew, of a note that changed while the batch ran: an
   * answer kept from before may be wrong by then. Without it no checksum of
   * such a note is given to a caller that has a `readable`.
   */
  readonly readableNow?: (rel: string) => boolean;
  /**
   * What the caller is shown of a page, line by line; absent where it is shown
   * everything. An edit of a part is refused where the body it is shown is not
   * the one that is stored, so no answer tells what the difference holds, and a
   * checksum is that of the shown text.
   */
  readonly shown?: ((page: string) => string) | undefined;
  /** What makes an `edit`, from the door's `partEdit` group; a batch without one needs none. */
  readonly editedText?: typeof editedText | undefined;
  /** Hears of each create the review gate staged (`pending/settlement.ts`). */
  readonly onStaged?: StagedWritePort | undefined;
}

/**
 * Apply an ordered batch of write operations atomically. Validates and
 * projects every operation in memory first; only if all pass does it
 * commit them in order. The first invalid operation throws
 * {@link WriteBatchError} naming its index, before any disk write.
 */
export function applyWriteBatch(
  vault: string,
  operations: ReadonlyArray<WriteOperation>,
  opts: ApplyWriteBatchOptions & { readonly requestId: string },
): ReceiptedWriteBatchResult;
export function applyWriteBatch(
  vault: string,
  operations: ReadonlyArray<WriteOperation>,
  opts: ApplyWriteBatchOptions,
): WriteBatchResult;
export function applyWriteBatch(
  vault: string,
  operations: ReadonlyArray<WriteOperation>,
  opts: ApplyWriteBatchOptions,
): WriteBatchResult {
  requirePlatformDirsEnv(opts?.platformDirsEnv, "applyWriteBatch");
  requirePolicyOperations(opts?.policy, NOTE_BATCH_POLICY_MEMBERS, "applyWriteBatch");
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertVaultIdentityForWrite(vault);
  // The batch's shape is checked first: the request-ID consult hashes the
  // operations, and a non-array must surface as the named batch error, not
  // as whatever the hashing throws.
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new WriteBatchError("invalid_operation", -1, "operations must be a non-empty array");
  }
  if (operations.length > MAX_BATCH_OPERATIONS) {
    throw new WriteBatchError(
      "too_many_operations",
      -1,
      `a batch may contain at most ${MAX_BATCH_OPERATIONS} operations, got ${operations.length}`,
      { max: MAX_BATCH_OPERATIONS, count: operations.length },
    );
  }
  // The request-ID consult sits before any per-operation validation: a
  // duplicate must never re-validate (the original already passed) and an
  // invalid ID must surface before anything is written.
  const requestId = opts.requestId;
  const place = requestId === undefined ? {} : batchReceiptPlace(opts.configPath);
  const idempotency =
    requestId === undefined
      ? undefined
      : consultBatchKey(vault, requestId, operations, opts.origin, place);
  if (idempotency?.retained !== undefined) return idempotency.retained;

  // A note target may appear at most once per batch: projecting each note
  // op against the pre-batch disk state means a second op on the same file
  // would silently clobber the first at commit time. Refuse it loudly.
  const noteTargets = new Set<string>();
  // One privacy verdict for every store record the batch writes (its log
  // events, note-write events, evidence records, inner receipts and its
  // request receipt),
  // judged from the operations only when the first record is written,
  // after every operation validated (`write-batch-privacy.ts`).
  const memo: PolicyReadMemo = {};
  const privacy = writeBatchPrivacy(
    vault,
    operations,
    requestId,
    opts.readable,
    opts.platformDirsEnv,
    opts.configPath,
    opts.policy,
    memo,
  );
  // Every store record written from here on, by the batch or by any
  // writer it calls (a note's owner-write decision row included), carries
  // this verdict (`operation-scope.ts`).
  return withOperationPrivacy(privacy, () => {
    const planned: PlannedOperation[] = operations.map((operation, index) =>
      projectOperation(vault, operation, index, noteTargets, opts, privacy, memo),
    );

    // The commit of a lone operation makes the same check.
    if (planned.length > 1) for (const operation of planned) operation.check?.();
    const results = planned.map(({ commit }, index) => committing(index, planned.length, commit));
    const result: WriteBatchResult = { applied: operations.length, results, done: true };
    if (idempotency !== undefined && requestId !== undefined) {
      // Record AFTER the commit so a sequential retry dedupes against a
      // durable receipt. `rememberKey` re-checks under its shard lock; the
      // residual crash window between commit and record is the one the
      // ledger documents for every writer that follows this pattern.
      const stored: Readonly<Record<string, unknown>> = {
        applied: result.applied,
        results: result.results.map((opResult) => storedOpResult(vault, opResult)),
        done: result.done,
      };
      // The receipt's coordinates do not say what the batch touched, so the
      // batch hands the ledger its own verdict for the store copy.
      const remembered = rememberKey(
        vault,
        {
          key: requestId,
          namespace: WRITE_BATCH_KEY_NAMESPACE,
          contentHash: idempotency.contentHash,
          ref: stored,
          private: privacy,
        },
        place,
      );
      // The unlocked consult above can miss a concurrent call's record; the
      // locked re-check's verdict is acted on, never dropped. Either way this
      // call's writes have landed, so the verdict is a receipt status on the
      // committed result, never an error that would read as "nothing
      // written" and invite a second application under a fresh ID.
      return { ...result, receipt: { requestId, status: RECEIPT_STATUS_FOR[remembered.status] } };
    }
    return result;
  });
}

/** The receipt status of a committed batch, by the locked re-check's verdict. */
const RECEIPT_STATUS_FOR: Readonly<Record<RememberKeyStatus, WriteBatchReceiptStatus>> =
  Object.freeze({
    [REMEMBER_KEY_STATUS.inserted]: WRITE_BATCH_RECEIPT_STATUS.applied,
    [REMEMBER_KEY_STATUS.duplicate_match]: WRITE_BATCH_RECEIPT_STATUS.concurrent_duplicate,
    [REMEMBER_KEY_STATUS.payload_mismatch]: WRITE_BATCH_RECEIPT_STATUS.payload_conflict,
  });

/**
 * One op result as the durable receipt stores it. The ledger is vault
 * content that syncs to every device, so a log path is stored
 * vault-relative - the form apply-evidence keeps for its own receipt -
 * and never as this machine's absolute path. Note results already name
 * vault-relative paths; the checksum is left out, because the caller that
 * repeats the request may be shown less of the note.
 */
function storedOpResult(vault: string, opResult: WriteBatchOpResult): WriteBatchOpResult {
  if ("checksum" in opResult) {
    const { checksum: _forThisCaller, ...kept } = opResult;
    return kept;
  }
  if (opResult.kind !== "apply_evidence") return opResult;
  return { ...opResult, log_path: relative(vault, opResult.log_path) };
}

/** Inverse of {@link storedOpResult}: the log path rebuilt under the vault serving the retry. */
function retainedOpResult(vault: string, opResult: WriteBatchOpResult): WriteBatchOpResult {
  if (opResult.kind !== "apply_evidence") return opResult;
  return { ...opResult, log_path: join(vault, opResult.log_path) };
}

/**
 * The pre-write consult for a caller-supplied request ID. Returns the hash
 * the batch must record after a successful commit; when the ID is already
 * in the ledger, `retained` carries the outcome instead - the stored
 * receipt marked `duplicate` for a matching payload, or nothing after the
 * mismatch error propagates.
 */
function consultBatchKey(
  vault: string,
  requestId: string,
  operations: ReadonlyArray<WriteOperation>,
  origin: RecordOrigin | undefined,
  place: ReceiptPlace,
): { readonly contentHash: string; readonly retained?: ReceiptedWriteBatchResult } {
  // The batch's project is stored on its log lines, so a retry from another
  // project is a different write (a payload mismatch), as for a signal. A
  // batch with no log line stores no project, and an absent project adds
  // nothing to the hash: a batch recorded before records carried a project
  // dedupes a retry from a directory that names none.
  const stampsProject = operations.some((op) => op?.kind === "append_log_line");
  const contentHash = computePayloadHash({
    operations: [...operations],
    project: stampsProject ? origin?.project : undefined,
  });
  const existing = lookupKey(vault, requestId, WRITE_BATCH_KEY_NAMESPACE, place);
  if (existing === null) return { contentHash };
  if (existing.contentHash !== contentHash) {
    throw new IdempotencyPayloadMismatchError(requestId, existing.contentHash, contentHash);
  }
  const ref = existing.ref as WriteBatchResult | undefined;
  if (
    ref === undefined ||
    typeof ref !== "object" ||
    ref.applied === undefined ||
    !Array.isArray(ref.results) ||
    ref.done !== true
  ) {
    // The ledger cannot answer for a key whose stored receipt is not a
    // batch receipt. Refusing by name beats inventing an empty result that
    // would tell the caller the batch applied when nothing did.
    throw new WriteBatchError(
      "invalid_operation",
      -1,
      `request id '${requestId}' is already recorded without a readable write-batch receipt`,
    );
  }
  return {
    contentHash,
    retained: {
      ...ref,
      results: ref.results.map((opResult) => retainedOpResult(vault, opResult)),
      receipt: { requestId, status: WRITE_BATCH_RECEIPT_STATUS.duplicate },
    },
  };
}

function projectOperation(
  vault: string,
  operation: WriteOperation,
  index: number,
  noteTargets: Set<string>,
  opts: ApplyWriteBatchOptions,
  privacy: OperationPrivacy,
  memo: PolicyReadMemo,
): PlannedOperation {
  const kind = (operation as { readonly kind?: unknown } | null | undefined)?.kind;
  switch (kind) {
    case "create_note":
      return projectCreateNote(
        vault,
        operation as CreateNoteOperation,
        index,
        noteTargets,
        opts,
        privacy,
        memo,
      );
    case "update_note":
      return projectUpdateNote(
        vault,
        operation as UpdateNoteOperation,
        index,
        noteTargets,
        opts,
        privacy,
        memo,
      );
    case "append_note":
      return projectAppendNote(
        vault,
        operation as AppendNoteOperation,
        index,
        noteTargets,
        opts,
        privacy,
        memo,
      );
    case "apply_evidence":
      return projectApplyEvidence(
        vault,
        operation as ApplyEvidenceOperation,
        index,
        opts.readable,
        privacy,
        opts.platformDirsEnv,
        opts.policy,
      );
    case "append_log_line":
      return projectAppendLogLine(
        vault,
        operation as AppendLogLineOperation,
        index,
        privacy,
        opts.origin,
        opts.subject,
        opts.platformDirsEnv,
      );
    default:
      throw new WriteBatchError(
        "invalid_operation",
        index,
        `operation ${index}: unknown kind '${String(kind)}'`,
      );
  }
}

/**
 * Translate a {@link CreateNoteError} from the shared safety envelope
 * into an index-bearing {@link WriteBatchError}, preserving the code.
 */
function envelopeError(err: unknown, index: number): WriteBatchError {
  if (err instanceof CreateNoteError) {
    return new WriteBatchError(err.code, index, `operation ${index}: ${err.message}`);
  }
  // A vault that is gone (or cannot be examined) is not a fault of THIS
  // operation: it is the machine's state, and it answers with its own
  // named refusal (`vault_unreadable`) rather than as a bad operation.
  if (err instanceof VaultUnexaminableError) throw err;
  return new WriteBatchError(
    "invalid_operation",
    index,
    `operation ${index}: ${err instanceof Error ? err.message : String(err)}`,
  );
}

/**
 * Reserve a note target for this batch, refusing a duplicate. Returns the
 * resolved target so callers project against it.
 */
function reserveNoteTarget(
  vault: string,
  path: string,
  index: number,
  noteTargets: Set<string>,
  platformDirsEnv: PlatformDirsEnv,
  configPath: string,
  policy: NoteTargetPolicy,
  memo?: PolicyReadMemo,
): NoteTarget {
  let target;
  try {
    target = resolveNoteTarget(vault, path, platformDirsEnv, configPath, policy, memo);
  } catch (err) {
    throw envelopeError(err, index);
  }
  if (noteTargets.has(target.abs)) {
    throw new WriteBatchError(
      "duplicate_target",
      index,
      `operation ${index}: note ${target.relPath} is already targeted earlier in this batch`,
      { path: target.relPath },
    );
  }
  noteTargets.add(target.abs);
  return target;
}

function projectCreateNote(
  vault: string,
  op: CreateNoteOperation,
  index: number,
  noteTargets: Set<string>,
  opts: ApplyWriteBatchOptions,
  privacy: OperationPrivacy,
  memo: PolicyReadMemo,
): PlannedOperation {
  const target = reserveNoteTarget(
    vault,
    op.path,
    index,
    noteTargets,
    opts.platformDirsEnv,
    opts.configPath,
    opts.policy,
    memo,
  );
  refuseMisspelledKey(op.kind, index, target.relPath, {
    fields: op.frontmatter ?? {},
    text: op.content ?? "",
  });
  // The owner gate at PROJECTION (write-side-trust, Task 13): a
  // foreign-owner create is refused before ANY operation commits, which
  // is the all-or-nothing contract the kernel sells. The create writer
  // consults the same gate again at commit - that arm covers the
  // single-note callers, and this one exists so a batch never leaves
  // earlier operations committed behind a refused claim.
  const ownerGate = noteOwnerGateVerdict(
    vault,
    op.frontmatter,
    opts.configPath,
    opts.platformDirsEnv,
    opts.policy,
    opts.subject,
    opts.warn,
  );
  if (ownerGate.refused) {
    throw new WriteBatchError(
      "owner_write_refused",
      index,
      `operation ${index}: create_note at ${target.relPath}: ${ownerGate.reason}`,
    );
  }
  // The same all-or-nothing reason: the create writer asks again at commit.
  const lockRefusal = lockFieldRefusal(op.frontmatter ?? {});
  if (lockRefusal !== null) {
    throw new WriteBatchError(
      "reserved_frontmatter_key",
      index,
      `operation ${index}: create_note at ${target.relPath}: ${lockRefusal}`,
      { path: target.relPath },
    );
  }
  // Pre-check existence so a clobber aborts the batch before any commit.
  // The commit still goes through the exclusive create-note writer, whose
  // link(2) exclusivity closes the residual TOCTOU race race-free.
  if (existsSync(target.abs)) {
    throw new WriteBatchError(
      "exists",
      index,
      `operation ${index}: note already exists: ${target.relPath}`,
      { path: target.relPath },
    );
  }
  return {
    commit: () => {
      try {
        const res = createNote(
          vault,
          {
            configPath: opts.configPath,
            path: op.path,
            ...(op.frontmatter !== undefined ? { frontmatter: op.frontmatter } : {}),
            ...(op.content !== undefined ? { content: op.content } : {}),
            ...(opts.subject !== undefined ? { subject: opts.subject } : {}),
            platformDirsEnv: opts.platformDirsEnv,
            policy: opts.policy,
            storePrivate: privacy,
            shown: opts.shown,
            warn: opts.warn,
            onStaged: opts.onStaged,
          },
          memo,
        );
        if (res.outcome === "staged") {
          // The review gate staged the create (write-side trust, Task 9).
          // No bytes exist at the target, so there is no audit half and
          // no page to lint - the pending id is the receipt.
          return {
            kind: "create_note",
            path: res.path,
            created: false,
            staged: true,
            pending_id: res.pendingId,
            ...writePathAdvisoryField(op.content, res.path),
          };
        }
        if (res.outcome !== "created") {
          // Unreachable by construction: the batch exposes none of the
          // authoring modes, so `ifExists` is never sent and an occupied
          // target is a refusal rather than a skip. Named rather than
          // cast, because a cast would report `created: true` for a call
          // that created nothing.
          throw new WriteBatchError(
            "exists",
            index,
            `operation ${index}: note already exists: ${res.path}`,
            { path: res.path },
          );
        }
        // The create writer records its own event, so the batch carries
        // its receipt through rather than appending a second one. The
        // advisory was computed in the projection from the authored
        // content; it advises, it never refuses.
        return {
          kind: "create_note",
          path: res.path,
          created: true,
          checksum: res.checksum,
          write_id: res.write_id,
          ...(res.audit_reason !== undefined ? { audit_reason: res.audit_reason } : {}),
          ...writePathAdvisoryField(op.content, res.path),
        };
      } catch (err) {
        throw envelopeError(err, index);
      }
    },
  };
}

/**
 * Frontmatter keys a caller-named UPDATE may not set, whatever the value.
 * They are read as boundary state, not note content: `visibility` carries
 * the page's read-scope tokens (the reserved `private` among them), and
 * `origin_channel` and `content_class` are the server-derived stamps the
 * process that writes the page owns - a caller never names them. The one
 * rewrite a mutation does make is {@link mutationChannelStamp}: a writer
 * whose own channel differs may not keep an inherited `cli` stamp, since
 * the delivery side reads that stamp as operator-authorship of whatever
 * text the mutation left. Keys are matched through {@link normToken}, so a
 * capitalised spelling (`Visibility:`) meets the same refusal as the
 * lower-case one.
 */
const RESERVED_UPDATE_FRONTMATTER_KEYS: ReadonlySet<string> = new Set([
  "visibility",
  LOCKED_FIELD,
  ORIGIN_CHANNEL_FIELD,
  CONTENT_CLASS_FIELD,
]);

/**
 * The channel correction a note MUTATION commits under, as the frontmatter
 * keys to merge on top of the caller's map (empty when none apply).
 *
 * A note keeps the `origin_channel` its creation wrote - a stamp describes
 * the process that put the record there, and mutation never rewrites it.
 * The one exception is the stamp a mutation inherits but its own process
 * did not earn: a page stamped `cli` reads at delivery as operator-
 * authored plain text, so when the writer is not the CLI lane - an MCP
 * tool call, an import replay, an unclaimed embedded process - leaving
 * that stamp in place would deliver the mutation's own words under a
 * provenance they do not have. In that one case the stamp is rewritten to
 * {@link originChannelStamp}, the current process's own answer; a page
 * with no stamp stays unstamped (backfill is refused by the stamp
 * doctrine), and a CLI-lane mutation keeps the page exactly as it reads.
 */
function mutationChannelStamp(existing: FrontmatterMap): FrontmatterMap {
  const current = originChannelStamp();
  if (current === ORIGIN_CHANNEL.cli) return {};
  if (existing[ORIGIN_CHANNEL_FIELD] !== ORIGIN_CHANNEL.cli) return {};
  return { [ORIGIN_CHANNEL_FIELD]: current };
}

/**
 * The informal privacy marker keys (`access`, `confidentiality`,
 * `sensitivity`). Unlike {@link RESERVED_UPDATE_FRONTMATTER_KEYS} these are
 * boundary state one layer over: the read roots resolve a deny value under
 * any of them to the same reserved remote-deny token
 * (`paths/privacy-markers.ts`). A caller-named update may rewrite a
 * marker's VALUE freely while the note's deny status stands still - an
 * `access: read-only`, or a move from `access: public` to `access: team`,
 * changes nothing the read roots act on - but a merge that would CLEAR the
 * note's deny value (a merged `access: ""`) or FORGE one is refused, in
 * the visibility posture: edit the note directly.
 *
 * Creation needs no refusal - the server stamps are merged last there and
 * a caller-named class is dropped outright, and a marker a caller authors
 * at creation is the caller stating the claim about their own new note -
 * but the update merge inverts the order, so the guard lives at the merge.
 */
const PRIVACY_MARKER_UPDATE_KEYS: ReadonlySet<string> = new Set(PRIVACY_MARKER_KEYS);

/**
 * The keys an update never removes: they say who may read or write the note.
 * The value of an owner or a marker may change, within the rules above, but a
 * field that is gone says nothing any more.
 */
const KEPT_FRONTMATTER_KEYS: ReadonlySet<string> = new Set([
  ...RESERVED_UPDATE_FRONTMATTER_KEYS,
  ...PRIVACY_MARKER_UPDATE_KEYS,
  NOTE_OWNER_FRONTMATTER_KEY,
]);

/**
 * The first key of `frontmatter` whose normalised spelling is in
 * `reserved`, or `null`. Keys are compared through {@link normToken} - the
 * same NFC + trim + lower-case normalisation the visibility layer gives a
 * token - so a spelling the parser keeps distinct (`Access:`, `VISIBILITY:`)
 * cannot slip a boundary claim past a guard that reads the lower-case form.
 */
function reservedFrontmatterKey(
  frontmatter: FrontmatterChanges | undefined,
  reserved: ReadonlySet<string>,
): string | null {
  if (frontmatter === undefined) return null;
  for (const key of Object.keys(frontmatter)) {
    if (reserved.has(normToken(key))) return key;
  }
  return null;
}

/** What an operation brings to a page: the fields it sets and the text it is judged by. */
interface BroughtText {
  readonly fields?: FrontmatterMap;
  readonly text: string;
  /** The text of the page before a part of it was edited: what it holds is not of this call. */
  readonly before?: string;
}

/** Refuse an operation whose keys, or a head in its text, nearly close the page (`misspelledVisibilityKey`). */
function refuseMisspelledKey(
  kind: "create_note" | "update_note" | "append_note",
  index: number,
  path: string,
  { fields = {}, text, before }: BroughtText,
): void {
  const inFields = misspelledVisibilityKey(fields);
  const inText = misspelledKeyOfBody(text);
  const held = before !== undefined && misspelledKeyOfBody(before)?.key === inText?.key;
  const found = inFields ?? (held ? null : inText);
  if (found === null) return;
  // An update may not set the right key either.
  const remedy =
    kind === "update_note" && inFields !== null
      ? " An update cannot set it; edit the note directly"
      : "";
  throw new WriteBatchError(
    "misspelled_visibility_key",
    index,
    `operation ${index}: ${kind} at ${path}: ${found.message}${remedy}`,
    { path, key: found.key },
  );
}

/** The fields `changes` sets, without the ones it removes. */
function fieldsSet(changes: FrontmatterChanges | undefined): FrontmatterMap {
  return Object.fromEntries(
    Object.entries(changes ?? {}).flatMap(([key, value]) =>
      value === null || value === undefined ? [] : [[key, value]],
    ),
  );
}

function projectUpdateNote(
  vault: string,
  op: UpdateNoteOperation,
  index: number,
  noteTargets: Set<string>,
  opts: ApplyWriteBatchOptions,
  privacy: OperationPrivacy,
  memo: PolicyReadMemo,
): PlannedOperation {
  const bodyChanges = [op.body, op.edit].filter((change) => change !== undefined).length;
  if (bodyChanges === 2 || (bodyChanges === 0 && op.frontmatter === undefined)) {
    throw new WriteBatchError(
      "invalid_operation",
      index,
      `operation ${index}: update_note takes 'frontmatter', and a whole new body or an 'edit' of a ` +
        "part of it, not both",
    );
  }
  const target = reserveNoteTarget(
    vault,
    op.path,
    index,
    noteTargets,
    opts.platformDirsEnv,
    opts.configPath,
    opts.policy,
    memo,
  );
  // The document-deny consult rides the same seam ahead of the
  // existing-note read (write-side trust): the review boundary is ENTRY,
  // so an admitted note is never re-staged, but a caller the document
  // denies cannot rewrite it either - mutation is not a door around the
  // rule that refused the create. An ask and an allow change nothing
  // here: no row, no stage, the update proceeds exactly as before.
  opts.policy.refuseDocumentDeny(
    vault,
    REVIEW_LANE.notes,
    opts.platformDirsEnv,
    opts.policy,
    opts.subject,
    {
      target: target.relPath,
      // The no-subject fallback answers for the principal THIS config
      // declares - the same one the owner gate below resolves against.
      ...(opts.configPath !== undefined ? { configPath: opts.configPath } : {}),
      warn: opts.warn,
    },
  );
  // The owner gate rides the update seam AHEAD of the existing-note read
  // (write-side-trust, Task 13): a caller-named `owner:` the gate refuses
  // is refused with the same error whether the target exists or not, so
  // probing foreign owners learns nothing about which paths are real.
  // Under the gate's `off` mode the predicate refuses nothing and the
  // update writes exactly as it did before this wave - which is why
  // `owner` is gated here rather than joining the unconditionally
  // reserved keys above. The warn row, when the verdict says to watch,
  // is logged at the COMMIT below and only when the rewrite lands:
  // projection must stay row-free so a later operation's refusal never
  // leaves a row for a write that never happened, and a byte-identical
  // skip is such a write too.
  const setFields = fieldsSet(op.frontmatter);
  const ownerGate = noteOwnerGateVerdict(
    vault,
    setFields,
    opts.configPath,
    opts.platformDirsEnv,
    opts.policy,
    opts.subject,
    opts.warn,
  );
  if (ownerGate.refused) {
    throw new WriteBatchError(
      "owner_write_refused",
      index,
      `operation ${index}: update_note at ${target.relPath}: ${ownerGate.reason}`,
    );
  }
  const state = readExistingNote(target, index, op.expectedChecksum, opts);
  const page =
    op.edit === undefined
      ? state.raw
      : partEdited(state.raw, op.edit, op.allowEmpty === true, target.relPath, index, opts);
  let newBody: string | undefined;
  if (op.body !== undefined) newBody = withLineEndsOf(state.raw, op.body);
  else if (op.edit !== undefined) newBody = parseFrontmatterText(page)[1];
  // The one seam the blank-overwrite guard is wired at - it covers both
  // callers, `brain_update_note` and `brain_write_batch`'s update op,
  // because both project through here.
  if (
    newBody !== undefined &&
    refuseBlankOverwrite({
      existingBody: state.body,
      nextBody: newBody,
      allowEmpty: op.allowEmpty === true,
    })
  ) {
    throw new WriteBatchError(
      "blank_overwrite_refused",
      index,
      `operation ${index}: refusing to replace the body of ${target.relPath} with an empty ` +
        "one; pass allow_empty to clear the note deliberately",
      { path: target.relPath },
    );
  }
  // A caller that was shown a placeholder never writes over the private part
  // it stands for: neither the body nor a frontmatter value that holds one.
  const replaced: Array<readonly [string, string]> = Object.entries(op.frontmatter ?? {}).map(
    ([key, value]) => [JSON.stringify(state.frontmatter[key]) ?? "", JSON.stringify(value) ?? ""],
  );
  if (newBody !== undefined) replaced.push([state.body, newBody]);
  for (const [held, next] of replaced) {
    const lost =
      privatePartsRefusal(held, next, KEEP_PRIVATE_PART.write) ??
      (sendsCredentialMark(held, next, opts.shown) ? CREDENTIAL_MARK_SENT : null);
    if (lost === null) continue;
    throw new WriteBatchError(
      PRIVATE_PARTS_HELD_CODE,
      index,
      `operation ${index}: update_note at ${target.relPath}: ${lost}`,
      { path: target.relPath },
    );
  }
  // The reserved-key guard rides the same seam: the merge below lets the
  // caller's map win over the file's, so a boundary key arriving here
  // would silently rewrite it. The unconditional keys refuse on presence
  // alone; a marker key refuses only when the merge would change the
  // note's deny status (a marker the note's deny status does not move -
  // `access: read-only`, or `access: public` becoming `access: team` -
  // writes exactly as any other content key does).
  const removed = Object.fromEntries(
    Object.entries(op.frontmatter ?? {}).filter(
      ([, value]) => value === null || value === undefined,
    ),
  );
  for (const [what, key] of [
    ["set", reservedFrontmatterKey(setFields, RESERVED_UPDATE_FRONTMATTER_KEYS)],
    ["removed", reservedFrontmatterKey(removed, KEPT_FRONTMATTER_KEYS)],
  ] as const) {
    if (key === null) continue;
    throw new WriteBatchError(
      "reserved_frontmatter_key",
      index,
      `operation ${index}: frontmatter key "${key}" is reserved and cannot be ${what} ` +
        `through an update of ${target.relPath}; edit the note directly`,
      { path: target.relPath, key },
    );
  }
  refuseMisspelledKey(op.kind, index, target.relPath, {
    fields: setFields,
    text: newBody ?? "",
    ...(op.edit === undefined ? {} : { before: state.body }),
  });
  const markerKey = reservedFrontmatterKey(setFields, PRIVACY_MARKER_UPDATE_KEYS);
  if (markerKey !== null) {
    const merged: FrontmatterMap = { ...state.frontmatter, ...setFields };
    if (hasPrivacyDenyMarker(merged) !== hasPrivacyDenyMarker(state.frontmatter)) {
      throw new WriteBatchError(
        "reserved_frontmatter_key",
        index,
        `operation ${index}: frontmatter key "${markerKey}" would change whether ` +
          `${target.relPath} denies a remote read (a deny value under access / ` +
          "confidentiality / sensitivity is boundary state); edit the note directly",
        { path: target.relPath, key: markerKey },
      );
    }
  }
  // The caller's map wins over the file's; the mutation's own channel
  // correction wins over both (see {@link mutationChannelStamp}).
  const frontmatter = { ...op.frontmatter, ...mutationChannelStamp(state.frontmatter) };
  const contents = editing(target.relPath, index, () =>
    editNoteText(page, frontmatter, op.edit === undefined ? newBody : undefined),
  );
  const rewrite = { before: state.raw, contents, named: op.expectedChecksum };
  const checksum = checksumShown(contents, opts);
  return {
    check: unchangedSince(target, index, rewrite, opts),
    commit: () => {
      const audit = commitNoteRewrite(
        vault,
        target,
        index,
        rewrite,
        NOTE_WRITE_OP.update,
        opts,
        privacy,
      );
      // The warn row the projection's verdict asked for, logged only when
      // the write actually commits - never during projection, where a
      // later operation could still abort the batch, and never for a
      // byte-identical skip, which is a write that did not happen and so
      // owes no ledger row.
      if (audit.wrote && ownerGate.watch) {
        logWatchedNoteOwnerWrite(
          vault,
          target.relPath,
          ownerGate.named,
          ownerGate.resolvedIdentity,
          opts.policy,
          opts.subject?.via ?? "config",
        );
      }
      // The flag is the write's own verdict, not a hardcoded success: a
      // byte-identical re-apply skipped the write and says so, carrying
      // no audit half because nothing was recorded.
      if (audit.wrote) {
        const { write_id, audit_reason } = audit;
        return {
          kind: "update_note",
          path: target.relPath,
          updated: true,
          checksum,
          write_id,
          ...(audit_reason !== undefined ? { audit_reason } : {}),
          // The caller's authored body, not the note's whole content: a
          // path already on disk was not this call's authorship.
          ...writePathAdvisoryField(op.body ?? op.edit?.text, target.relPath),
        };
      }
      return {
        kind: "update_note",
        path: target.relPath,
        updated: false,
        checksum,
        ...writePathAdvisoryField(op.body ?? op.edit?.text, target.relPath),
      };
    },
  };
}

function projectAppendNote(
  vault: string,
  op: AppendNoteOperation,
  index: number,
  noteTargets: Set<string>,
  opts: ApplyWriteBatchOptions,
  privacy: OperationPrivacy,
  memo: PolicyReadMemo,
): PlannedOperation {
  if (typeof op.content !== "string" || op.content.trim().length === 0) {
    throw new WriteBatchError(
      "invalid_operation",
      index,
      `operation ${index}: append_note requires non-empty 'content'`,
    );
  }
  const target = reserveNoteTarget(
    vault,
    op.path,
    index,
    noteTargets,
    opts.platformDirsEnv,
    opts.configPath,
    opts.policy,
    memo,
  );
  // The same deny-only consult the update runs (write-side trust): an
  // append mutates an admitted note, so the document's deny refuses it,
  // while an ask and an allow leave the append exactly as it was.
  opts.policy.refuseDocumentDeny(
    vault,
    REVIEW_LANE.notes,
    opts.platformDirsEnv,
    opts.policy,
    opts.subject,
    {
      target: target.relPath,
      // The no-subject fallback answers for the principal THIS config
      // declares, like the update's consult above.
      ...(opts.configPath !== undefined ? { configPath: opts.configPath } : {}),
      warn: opts.warn,
    },
  );
  const state = readExistingNote(target, index, op.expectedChecksum, opts);
  const appended = withLineEndsOf(state.raw, op.content.trim());
  // The text of a note without one begins the page, as the body of a create does.
  if (state.body.trim() === "") {
    refuseMisspelledKey(op.kind, index, target.relPath, { text: appended });
  }
  // The appended text is this process's authorship, so the same channel
  // correction the update arm applies holds here ({@link mutationChannelStamp}).
  const contents = editing(target.relPath, index, () => {
    const stamped = editNoteText(state.raw, mutationChannelStamp(state.frontmatter));
    // A note without text gets it as a new body: one blank line below its block.
    if (state.body === "") return editNoteText(stamped, {}, appended);
    return editNoteBody(stamped, (text) => textBelow(state.raw, text, appended));
  });
  const rewrite = { before: state.raw, contents, named: op.expectedChecksum };
  const checksum = checksumShown(contents, opts);
  return {
    check: unchangedSince(target, index, rewrite, opts),
    commit: () => {
      const audit = commitNoteRewrite(
        vault,
        target,
        index,
        rewrite,
        NOTE_WRITE_OP.append,
        opts,
        privacy,
      );
      // Honest for the same reason the update's flag is: a rewrite whose
      // bytes already sit on disk (a hand-edited note that already
      // contains the would-be result) wrote nothing and says so, with no
      // audit half because nothing was recorded.
      if (audit.wrote) {
        const { write_id, audit_reason } = audit;
        return {
          kind: "append_note",
          path: target.relPath,
          appended: true,
          checksum,
          write_id,
          ...(audit_reason !== undefined ? { audit_reason } : {}),
          // The appended text is the call's authorship; the body it
          // joined is not.
          ...writePathAdvisoryField(op.content, target.relPath),
        };
      }
      return {
        kind: "append_note",
        path: target.relPath,
        appended: false,
        checksum,
        ...writePathAdvisoryField(op.content, target.relPath),
      };
    },
  };
}

/**
 * What one note rewrite actually did: either it wrote, and carries the
 * audit half (`write_id`, plus `audit_reason` exactly when that id is
 * null), or it skipped a byte-identical target and carries nothing. The
 * split - rather than a boolean beside optional fields - is what keeps a
 * skipped write from ever spelling a null write_id that a caller could
 * mistake for a lost record.
 */
type CommittedNoteRewrite = ({ readonly wrote: true } & NoteWriteAudit) | { readonly wrote: false };

/**
 * Run the commit of operation `index`. A failure says what stands: the
 * operations before it are written and no receipt of the batch is kept, so
 * the whole batch sent again, under the same request id too, would write
 * them twice. A log line whose entry stands, without its day page, is
 * written too.
 */
function committing<T>(index: number, total: number, commit: () => T): T {
  try {
    return commit();
  } catch (err) {
    const next = isEntryLogged(err) ? index + 1 : index;
    const which = next === index ? "before it" : `up to index ${index}`;
    const rest = next === total ? "repeat none of them" : `repeat only those from index ${next} on`;
    const written = next === 0 ? "" : `; the operations ${which} are written: ${rest}`;
    if (err instanceof WriteBatchError) {
      const details = { ...err.details, operations_written: index };
      throw new WriteBatchError(err.code, err.index, err.message + written, details);
    }
    // Any other error keeps its type: the surfaces map some of them by it.
    if (err instanceof Error) err.message += written;
    throw err;
  }
}

/** A rewrite of a note, with the checksum its caller named, if any. */
interface NoteRewrite {
  /** The text of the note as the batch read it. */
  readonly before: string;
  readonly contents: string;
  readonly named: string | undefined;
}

/** The checksum of `text` as the caller is shown it. */
function checksumShown(text: string, { shown }: Pick<ApplyWriteBatchOptions, "shown">): string {
  return pageChecksum(shown === undefined ? text : shown(text));
}

/**
 * Refuse a rewrite whose note changed since it was read. A caller that named a
 * checksum is told how the note stands now, which is read again for it: gone,
 * withheld, locked, or at another checksum. Where it would be told the one it
 * named, because only a part it is not shown changed, it is told as much as a
 * caller that named none.
 */
function throwNoteChanged(
  target: NoteTarget,
  index: number,
  named: string | undefined,
  opts: ApplyWriteBatchOptions,
): never {
  if (named !== undefined && (opts.readable === undefined || opts.readableNow !== undefined)) {
    try {
      readNoteText(target, index, named, { ...opts, readable: opts.readableNow });
    } catch (err) {
      if (!(err instanceof WriteBatchError)) throw err;
      const details = { ...err.details, operations_written: 0 };
      throw new WriteBatchError(err.code, err.index, err.message, details);
    }
  }
  const reason = "the note changed while this write was being prepared";
  throw new WriteBatchError(
    "target_changed",
    index,
    `operation ${index}: note ${target.relPath} was left as it is: ${reason}`,
    { path: target.relPath, reason, operations_written: 0 },
  );
}

/**
 * Run `step` on the note while its other writers on this device wait
 * (`withNoteLock`). A note that stays held is refused, and `step` never
 * ran. A batch holds one note at a time, so two batches over the same notes
 * never wait for each other.
 */
function holdingNote<T>(target: NoteTarget, index: number, step: () => T): T {
  try {
    return withNoteLock(target.abs, step);
  } catch (err) {
    if (!refusedByBusyLock(err)) throw err;
    const reason = "another writer holds the note";
    throw new WriteBatchError(
      "note_busy",
      index,
      `operation ${index}: note ${target.relPath} was left as it is: ${reason}; try again ` +
        "shortly (one that was killed holds it for a minute)",
      { path: target.relPath, reason, operations_written: 0 },
    );
  }
}

/**
 * The {@link PlannedOperation.check} of a rewrite. It takes the note's lock,
 * so a batch with a note another writer holds is refused before its first
 * write.
 */
function unchangedSince(
  target: NoteTarget,
  index: number,
  { before, contents, named }: NoteRewrite,
  opts: ApplyWriteBatchOptions,
): () => void {
  return () => {
    if (before === contents) return;
    holdingNote(target, index, () => {
      if (fileMatchesExpected(target.abs, before)) return;
      if (named === undefined && fileMatchesExpected(target.abs, contents)) return;
      throwNoteChanged(target, index, named, opts);
    });
  };
}

/**
 * Commit one note rewrite and attribute it: for a rewrite that changes
 * the bytes, keep the bytes it replaces, write, and record the event.
 *
 * A byte-identical re-apply leaves the target untouched - no temp file, no
 * rename, no mtime bump for the recency and validity consumers to misread -
 * and the returned verdict is the one source of truth for what happened. A
 * skipped write stores no before-image (the prior bytes are still the bytes
 * on disk; an image would claim a replace that never occurred) and records
 * no note-write event (no audit line exists for a write that did not
 * happen).
 *
 * The order is the design's: image, then write, then record. Whether an
 * image is owed is decided up front (`before !== contents`), so the image
 * lands BEFORE the rename and a crash or a failed store never leaves the
 * prior bytes replaced without their copy - a retry would otherwise see
 * the new bytes, skip as unchanged and never reach the ledger. The store
 * is content-addressed and idempotent, so an image stored for a write
 * that is then skipped (the target changed underneath to the new bytes)
 * is harmless.
 */
function commitNoteRewrite(
  vault: string,
  target: NoteTarget,
  index: number,
  { before, contents, named }: NoteRewrite,
  op: NoteWriteOp,
  opts: ApplyWriteBatchOptions,
  privacy: OperationPrivacy,
): CommittedNoteRewrite {
  if (before === contents) return { wrote: false };
  const wrote = holdingNote(target, index, () => {
    storeBeforeImage(vault, before);
    mkdirSync(dirname(target.abs), { recursive: true });
    try {
      return atomicWriteFileSync(target.abs, contents, { expectBefore: before });
    } catch (err) {
      // Locked by its owner since the batch read it: it changed as well.
      if (!(err instanceof FileDriftError || err instanceof LockedPageError)) throw err;
      // Another writer brought the very same bytes: nothing is left to do,
      // unless the caller named the state it writes over.
      if (named === undefined && fileMatchesExpected(target.abs, contents)) return false;
      return throwNoteChanged(target, index, named, opts);
    }
  });
  if (!wrote) return { wrote: false };
  const audit = timeStageSync(ROUTE_STAGE.writeReceipt, () =>
    recordNoteWrite(vault, {
      op,
      target: target.relPath,
      before: { bytes: before },
      after: { bytes: contents },
      platformDirsEnv: opts.platformDirsEnv,
      ...(opts.configPath !== undefined ? { configPath: opts.configPath } : {}),
      storePrivate: privacy,
    }),
  );
  return { wrote: true, ...audit };
}

/** Accepted apply-evidence result values, for phase-1 validation. */
const APPLY_RESULTS: ReadonlySet<string> = new Set([
  BRAIN_APPLY_RESULT.applied,
  BRAIN_APPLY_RESULT.violated,
  BRAIN_APPLY_RESULT.outdated,
]);

/**
 * Project an apply_evidence operation. Pre-validates the required fields,
 * the result enum, and the target preference's existence so an invalid
 * op aborts the batch before any commit. The commit delegates to the
 * `appendApplyEvidence` core writer of the policy value, which re-validates and renders
 * the log event - the kernel does not reimplement it.
 */
function projectApplyEvidence(
  vault: string,
  op: ApplyEvidenceOperation,
  index: number,
  readable: ((rel: string) => boolean) | undefined,
  privacy: OperationPrivacy,
  platformDirsEnv: PlatformDirsEnv,
  policy: Pick<NoteBatchPolicy, "appendApplyEvidence" | "isApplyEvidenceTargetPresent">,
): PlannedOperation {
  const input = op.input;
  if (input === null || typeof input !== "object") {
    throw new WriteBatchError(
      "invalid_operation",
      index,
      `operation ${index}: missing evidence input`,
    );
  }
  const prefId = typeof input.pref_id === "string" ? input.pref_id.trim() : "";
  if (prefId === "") {
    throw new WriteBatchError(
      "invalid_operation",
      index,
      `operation ${index}: apply_evidence requires pref_id`,
    );
  }
  if (typeof input.artifact !== "string" || input.artifact.trim() === "") {
    throw new WriteBatchError(
      "invalid_operation",
      index,
      `operation ${index}: apply_evidence requires artifact`,
    );
  }
  if (typeof input.agent !== "string" || input.agent.trim() === "") {
    throw new WriteBatchError(
      "invalid_operation",
      index,
      `operation ${index}: apply_evidence requires agent`,
    );
  }
  if (!APPLY_RESULTS.has(input.result)) {
    throw new WriteBatchError(
      "invalid_operation",
      index,
      `operation ${index}: apply_evidence result must be applied, violated, or outdated`,
    );
  }
  // Existence pre-check mirrors appendApplyEvidence's own resolution so a
  // missing preference aborts the whole batch before any write happens. A
  // preference the caller may not read is answered as a missing one.
  const slug = prefId.startsWith("pref-") ? prefId.slice("pref-".length) : prefId;
  try {
    validateSlug(slug);
  } catch (err) {
    throw new WriteBatchError(
      "invalid_operation",
      index,
      `operation ${index}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!policy.isApplyEvidenceTargetPresent(vault, preferencePath(vault, slug), readable)) {
    throw new WriteBatchError(
      "preference_not_found",
      index,
      `operation ${index}: preference not found: pref-${slug}`,
      { pref_id: `pref-${slug}` },
    );
  }
  return {
    commit: () => {
      const res = policy.appendApplyEvidence(vault, input, {
        ...op.options,
        platformDirsEnv,
        ...(readable !== undefined ? { readable } : {}),
        storePrivate: privacy,
      });
      return { kind: "apply_evidence", logged_at: res.logged_at, log_path: res.log_path };
    },
  };
}

/**
 * Project an append_log_line operation. Pre-validates that the text is a
 * non-empty string; the commit delegates to the {@link appendBrainNote}
 * core writer, which also takes the batch's subject: a credential's
 * agent is the line's identity as it was minted.
 */
function projectAppendLogLine(
  vault: string,
  op: AppendLogLineOperation,
  index: number,
  privacy: OperationPrivacy,
  origin: RecordOrigin | undefined,
  subject: WriteSubject | undefined,
  platformDirsEnv: PlatformDirsEnv,
): PlannedOperation {
  const input = op.input;
  if (
    input === null ||
    typeof input !== "object" ||
    typeof input.text !== "string" ||
    input.text.trim() === ""
  ) {
    throw new WriteBatchError(
      "invalid_operation",
      index,
      `operation ${index}: append_log_line requires non-empty text`,
    );
  }
  return {
    commit: () => {
      // The origin is the batch's (the server's launch facts), never one an
      // operation names; the subject is the batch's for the same reason.
      const { origin: _named, ...named } = input;
      const res = appendBrainNote({
        vault,
        platformDirsEnv,
        ...named,
        storePrivate: privacy,
        ...(origin !== undefined ? { origin } : {}),
        ...(subject !== undefined ? { subject } : {}),
      });
      return { kind: "append_log_line", logged_at: res.logged_at, log_path: res.log_path };
    },
  };
}

/** A note a batch writes: its vault-relative path, and where it is. */
interface NoteTarget {
  readonly relPath: string;
  readonly abs: string;
}

interface ExistingNote {
  readonly frontmatter: FrontmatterMap;
  readonly body: string;
  /**
   * The target's bytes exactly as they sit on disk (who-wrote-what,
   * Task A).
   *
   * Not `formatFrontmatter(frontmatter, body)`: the before-image and the
   * `hash_before` have to describe what a revert would put BACK, and a
   * re-serialisation of the parsed halves is what this build would have
   * written, not what the previous writer did. Key order, spacing and a
   * hand-edited block all survive here and would not survive there.
   */
  readonly raw: string;
}

/** Attribution for the frontmatter notices this reader inspects. */
const READ_EXISTING_NOTE_SITE = "brain.write-batch.read-existing-note";

/**
 * Windows arm of the permission refusal. Windows has no POSIX mode bits:
 * `chmod` and Explorer's "Read-only" box both set the one read-only
 * attribute, which Node reports as a mode without any write bit. Such a
 * note stays readable, so the unreadable-file notice never fires, but
 * the commit's atomic rename onto it then fails with a raw `EPERM` after
 * the before-image is already stored. Checking here keeps the POSIX
 * contract on both hosts: a note the process cannot rewrite for a
 * permission reason is refused as `target_unreadable` - the code the
 * POSIX `EACCES` read already produces, and an operator fault either way
 * - in the projection, before any commit. POSIX needs no arm: a 0444
 * file in a writable directory is legitimately replaced by the rename.
 */
function refuseReadOnlyAttribute(abs: string, relPath: string, index: number): void {
  if (process.platform !== "win32") return;
  let mode: number;
  try {
    mode = statSync(abs).mode;
  } catch {
    // The parse that follows names a stat/read failure itself.
    return;
  }
  if ((mode & 0o222) !== 0) return;
  const reason = "the file has the Windows read-only attribute";
  throw new WriteBatchError(
    "target_unreadable",
    index,
    `operation ${index}: note ${relPath} cannot be rewritten (${reason}); ` +
      "clear the attribute to let this write replace it",
    { path: relPath, reason },
  );
}

/**
 * `text` of the page `raw` with `added` below it. Every byte of `text` stays;
 * one blank line stands between the two, and the last line ends as it did.
 */
function textBelow(raw: string, text: string, added: string): string {
  const eol = withLineEndsOf(raw, "\n");
  const ends = text.slice(text.trimEnd().length).split("\n").length - 1;
  // Spaces on a last line without an end would indent what is added.
  const least = /\n[^\S\n]+$/.test(text) ? 1 : 0;
  return text + eol.repeat(Math.max(least, 2 - ends)) + added + (ends > 0 ? eol : "");
}

/** How often the mark of a hidden credential stands in `text`. */
function marksIn(text: string): number {
  return text.split(REDACTION_PLACEHOLDER).length - 1;
}

/**
 * Whether `next` holds a mark where `held` holds a credential the caller, who
 * reads through `shown`, is not shown. How many marks each of them holds does
 * not tell: one that stood there may be shown as part of the hidden value.
 */
function sendsCredentialMark(
  held: string,
  next: string,
  shown: ApplyWriteBatchOptions["shown"],
): boolean {
  const sent = marksIn(next);
  if (shown === undefined || sent === 0) return false;
  // A mark that stands alone as a value is shown in quotes: nothing is hidden there.
  const bare = (text: string): string =>
    text.replaceAll(`"${REDACTION_PLACEHOLDER}"`, REDACTION_PLACEHOLDER);
  return sent > marksIn(held) || bare(shown(held)) !== bare(held);
}

const CREDENTIAL_MARK_SENT =
  "the new text holds the mark that stands for a credential this caller is not shown, and would " +
  "replace the credential with it; nothing was written. Leave the mark out, or edit the page on " +
  "the machine that keeps it";

/** The page `raw` with `edit` made in the text below its front matter. */
function partEdited(
  raw: string,
  edit: NoteEdit,
  allowEmpty: boolean,
  relPath: string,
  index: number,
  { shown, editedText: make }: ApplyWriteBatchOptions,
): string {
  if (make === undefined) throw new TypeError("an edit of a part of a note needs `editedText`");
  const refused = (
    code: WriteBatchErrorCode,
    reason: string,
    details: Readonly<Record<string, unknown>> = {},
  ): WriteBatchError =>
    new WriteBatchError(code, index, `operation ${index}: update_note at ${relPath}: ${reason}`, {
      path: relPath,
      ...details,
    });
  const change = (text: string): string => {
    const count = text.split("\n").length;
    // Asked before a heading is looked up or a place is counted: the answer is
    // the same whatever the edit names.
    const seen = shown?.(raw)
      .replace(/^\uFEFF/, "")
      .split("\n")
      .slice(-count)
      .join("\n");
    if (seen !== undefined && text !== "" && seen !== text) {
      throw refused(
        PRIVATE_PARTS_HELD_CODE,
        "this caller is not shown the whole text of the page, so no part of it can be edited " +
          "from here; nothing was written. Text can still be added with brain_append_note",
      );
    }
    const sent = { ...edit, text: withLineEndsOf(raw, edit.text) };
    return make(
      text,
      sent.mode === "replace_text" ? { ...sent, find: withLineEndsOf(raw, sent.find) } : sent,
      { eol: withLineEndsOf(raw, "\n"), firstLine: raw.split("\n").length - count + 1, allowEmpty },
    );
  };
  try {
    return editing(relPath, index, () => editNoteBody(raw, change));
  } catch (err) {
    if (!(err instanceof NoteEditError)) throw err;
    throw refused(err.code, err.message, err.details);
  }
}

/** Run an edit of the note at `relPath`; one that would lose something is refused by name. */
function editing(relPath: string, index: number, edit: () => string): string {
  try {
    return edit();
  } catch (err) {
    if (!(err instanceof FrontmatterEditError)) throw err;
    throw new WriteBatchError(
      "target_frontmatter_lossy",
      index,
      `operation ${index}: note ${relPath} was left as it is: ${err.message}`,
      { path: relPath, reason: err.message },
    );
  }
}

/**
 * Read and parse an existing note, or throw a typed error naming which
 * of the two ways it was unavailable. update and append only touch
 * notes that already exist.
 *
 * An UNREADABLE file raises rather than resolving to an empty note. The
 * two-tuple `parseFrontmatter` reports a read failure as `[{}, ""]` -
 * correct for the fail-soft walkers it was written for, and fatal here,
 * because this result is the base of a read-modify-write: an update
 * would write the caller's body under an empty frontmatter map and an
 * append would write its text over a body nobody read, both reporting
 * success. The projection runs before any commit, so raising leaves the
 * file byte-identical.
 *
 * A DROPPED frontmatter line raises for the same reason. The parse
 * succeeded, and the scanner reported by name a line it could not
 * express, so the note this write would answer about is not the note the
 * reserved-key checks saw.
 * Both notices come off the same parse, and both mean the same thing:
 * part of the content this write would replace is unknown to it.
 */
function readExistingNote(
  target: NoteTarget,
  index: number,
  named: string | undefined,
  opts: ApplyWriteBatchOptions,
): ExistingNote {
  const { abs, relPath } = target;
  const raw = readNoteText(target, index, named, opts);
  const [frontmatter, body, notices] = parseFrontmatterTextWithNotices(raw, {
    site: READ_EXISTING_NOTE_SITE,
    path: abs,
  });
  const dropped = notices.filter((n) => n.code === DEGRADATION_CODE.frontmatterLineDropped);
  if (dropped.length > 0) {
    const reason = dropped.map((n) => n.detail).join("; ");
    throw new WriteBatchError(
      "target_frontmatter_lossy",
      index,
      `operation ${index}: note ${relPath} has frontmatter this build cannot round-trip ` +
        `(${reason}), and rewriting it would delete those lines`,
      { path: relPath, reason },
    );
  }
  return { frontmatter: { ...frontmatter }, body, raw };
}

/**
 * The text of an existing note, asked in this order: the caller may read it, it
 * is there and can be read, its owner did not lock it, and it is at the checksum
 * the caller named, if any.
 */
function readNoteText(
  target: NoteTarget,
  index: number,
  named: string | undefined,
  { readable, shown }: Pick<ApplyWriteBatchOptions, "readable" | "shown">,
): string {
  const { abs, relPath } = target;
  // A note the caller may not read is answered as a missing one, asked
  // first so no later check (read-only attribute, parse, reserved key)
  // can tell the two apart.
  if (readable?.(relPath) === false || !existsSync(abs)) {
    throw new WriteBatchError(
      "target_missing",
      index,
      `operation ${index}: note does not exist: ${relPath}`,
      { path: relPath },
    );
  }
  refuseReadOnlyAttribute(abs, relPath, index);
  let raw: string;
  try {
    raw = readPageForEdit(abs);
  } catch (err) {
    if (!(err instanceof FrontmatterEditError)) throw err;
    throw new WriteBatchError(
      "target_unreadable",
      index,
      `operation ${index}: note ${relPath} exists but could not be read ` +
        `(${err.message}), so the content this write would replace is unknown`,
      { path: relPath, reason: err.message },
    );
  }
  if (isLockedPage(abs, raw)) {
    const { code, message } = new LockedPageError(abs);
    throw new WriteBatchError(code, index, `operation ${index}: ${message}`, { path: relPath });
  }
  if (named === undefined) return raw;
  const checksum = checksumShown(raw, { shown });
  if (named !== checksum) {
    throw new WriteBatchError(
      "checksum_mismatch",
      index,
      `operation ${index}: note ${relPath} was left as it is: it is at checksum ${checksum}, not at ` +
        `${named}, so it changed since it was read there; read it again and decide anew`,
      { path: relPath, checksum },
    );
  }
  return raw;
}
