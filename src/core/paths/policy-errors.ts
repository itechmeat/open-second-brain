/**
 * Failure and warning vocabulary for `Brain/_brain.yaml`.
 *
 * Kept apart from every validator so the rest of the config layer can
 * raise and collect diagnostics without importing the parsing machinery,
 * and so the rendered message format has exactly one definition. The
 * refusals a permissions document raises on a write live beside them: the
 * write paths raise them and every surface reads them back by class.
 */

import { WRITE_REFUSAL_NEXT_COMMAND } from "../text/index.ts";
import type { PermissionAction, PermissionSubject } from "./permission-resolve.ts";

/**
 * Warnings collected during validation. Forward-compat tolerates unknown
 * top-level keys but surfaces them so a typo doesn't go unnoticed.
 */
export interface BrainConfigLoadWarning {
  readonly path: string;
  readonly message: string;
}

export class BrainConfigError extends Error {
  /**
   * Dotted field path that caused the failure (`dream.candidate_threshold`,
   * `schema_version`, …). `null` for top-level type errors.
   */
  readonly field: string | null;
  readonly source: string | null;

  constructor(message: string, field: string | null, source: string | null) {
    super(
      field
        ? `${source ?? "<config>"}: ${field}: ${message}`
        : `${source ?? "<config>"}: ${message}`,
    );
    this.name = "BrainConfigError";
    this.field = field;
    this.source = source;
  }
}

/**
 * The settings exist but cannot be read: `_brain.yaml` cannot be opened,
 * or a shared `settings` shard of the store cannot be read or has gone
 * since this machine read it. Unlike an absent or invalid file, the
 * values in force are unknown, so a protection that reads a setting (a
 * capture exclusion) fails closed on this error (design D14).
 */
export class BrainSettingsUnreadableError extends BrainConfigError {
  constructor(message: string, source: string | null) {
    super(message, null, source);
    this.name = "BrainSettingsUnreadableError";
  }
}

/**
 * The closed vocabulary of write-side trust refusals (Task 12). Both are
 * registered in the diagnostics registry, so every surface that carries one
 * resolves the same next command; the census pins the trio.
 */
export const WRITE_REFUSAL_CODES = Object.freeze({
  /** A permissions document rule denied the write itself. */
  documentDeny: "write-refused",
  /** `force_confirmed` requires an allow verdict; the document said ask or deny. */
  forceConfirmedRequiresAllow: "force-confirmed-requires-allow",
} as const);

/** Closed union over {@link WRITE_REFUSAL_CODES}. */
export type WriteRefusalCode = (typeof WRITE_REFUSAL_CODES)[keyof typeof WRITE_REFUSAL_CODES];

/** Membership list, in the order the checks are made. */
export const WRITE_REFUSAL_CODE_LIST: ReadonlyArray<WriteRefusalCode> = Object.freeze([
  WRITE_REFUSAL_CODES.documentDeny,
  WRITE_REFUSAL_CODES.forceConfirmedRequiresAllow,
]);

/** Narrow a refusal token read back off a wire or out of an error payload. */
export function isWriteRefusalCode(value: unknown): value is WriteRefusalCode {
  return (
    typeof value === "string" && (WRITE_REFUSAL_CODE_LIST as ReadonlyArray<string>).includes(value)
  );
}

/** The credential path a refused write arrived by. */
export type WriteRefusalVia = PermissionSubject["via"] | "shared-key";

/** The fields a document-deny refusal carries beside its message. */
export interface WriteRefusedFields {
  readonly agent: string;
  readonly via: WriteRefusalVia;
  readonly action: PermissionAction;
  /** The deciding rule: `entry:<id>` | `agent:<name>` | `role:<name>` | `default`. */
  readonly rule: string;
  readonly target: string;
}

/**
 * A permissions document rule DENIED one write (write-side trust,
 * Task 12). Names the principal, the action, the rule that decided and
 * the registered exit, so a refused agent can tell its operator exactly
 * what to review instead of guessing at a policy it cannot read.
 */
export class WriteRefusedError extends Error {
  /** Always {@link WRITE_REFUSAL_CODES.documentDeny}. */
  readonly code: WriteRefusalCode;
  readonly agent: string;
  readonly via: WriteRefusalVia;
  readonly action: PermissionAction;
  readonly rule: string;
  readonly target: string;
  /** The registered exit: the operator command that inspects the policy. */
  readonly nextCommand: string;

  constructor(fields: WriteRefusedFields) {
    super(
      `write refused (${WRITE_REFUSAL_CODES.documentDeny}): agent ` +
        `${JSON.stringify(fields.agent)} (via ${fields.via}) may not ${fields.action} ` +
        `${JSON.stringify(fields.target)} - rule ${fields.rule} denied it. ` +
        `The operator can review the policy: ${WRITE_REFUSAL_NEXT_COMMAND}`,
    );
    this.name = "WriteRefusedError";
    this.code = WRITE_REFUSAL_CODES.documentDeny;
    this.agent = fields.agent;
    this.via = fields.via;
    this.action = fields.action;
    this.rule = fields.rule;
    this.target = fields.target;
    this.nextCommand = WRITE_REFUSAL_NEXT_COMMAND;
  }
}

// ----- Note write refusals -----------------------------------------------

/** One coded violation of a strict document, as a refused note creation lists it. */
export interface NoteDocumentViolation {
  readonly code: string;
  /** What the error is about: a frontmatter key, `body`, `target`, ... */
  readonly path: string;
  readonly message: string;
}

/** Machine-readable reason a `createNote` call was refused. */
export type CreateNoteErrorCode =
  | "invalid_path"
  | "excluded"
  | "exists"
  | "outside_vault"
  | "invalid_document"
  // The caller's frontmatter holds a key that nearly names one by which a
  // page is closed to other readers (`misspelledVisibilityKey`): stored as
  // written, the page would be open while its author believes it closed.
  | "misspelled_visibility_key"
  | "invalid_template"
  // A field only the owner writes, in the file itself.
  | "reserved_frontmatter_key"
  // provenance-at-the-boundary, unit B. The operator's declared
  // boundary over caller-named destinations, kept distinct from
  // `excluded` on purpose: vault scope says a path is not part of the
  // vault at all, the binding says it is a real vault path that this
  // write surface may not author into.
  | "write_binding"
  // The vault's own `Brain/_brain.yaml` exists and does not validate, so
  // neither the vault scope nor the write binding can be determined.
  // Distinct from every other code here because it is NOT about the path
  // the caller named: no argument the caller could send would succeed,
  // and the operator - not the caller - holds the fix.
  | "config_invalid"
  // write-side-trust, Task 13. The caller's frontmatter names an `owner`
  // the owner-write gate refuses: a foreign token under
  // `integrity.owner_scope_writes: fail`, or an `owner_write` verdict the
  // permissions document resolved to deny/ask. Distinct from every other
  // code because it is about the OWNERSHIP CLAIM, not the path - the
  // guard runs before any existence check, so the refusal cannot answer
  // whether the target exists.
  | "owner_write_refused";

export class CreateNoteError extends Error {
  readonly code: CreateNoteErrorCode;
  /**
   * Coded validator violations. Populated only for `invalid_document`,
   * where the caller needs the fix list rather than one sentence; empty
   * for every other code.
   */
  readonly violations: ReadonlyArray<NoteDocumentViolation>;
  constructor(
    code: CreateNoteErrorCode,
    message: string,
    violations: ReadonlyArray<NoteDocumentViolation> = [],
  ) {
    super(message);
    this.name = "CreateNoteError";
    this.code = code;
    this.violations = violations;
  }
}

/** Machine-readable reason a part of a note could not be read. */
export type ReadNoteErrorCode =
  /** No such note, or one the caller may not read: the two answer alike. */
  | "target_missing"
  /** The note is there and its text cannot be read. */
  | "target_unreadable"
  /** The asked line comes after the last one. */
  | "line_past_end"
  /** The note has no such heading. */
  | "section_not_found"
  /** The note has several headings of that name. */
  | "section_ambiguous";

/** A read of a part of a note that has no answer. `details` name what would have one. */
export class ReadNoteError extends Error {
  readonly code: ReadNoteErrorCode;
  readonly details: Readonly<Record<string, unknown>>;
  constructor(
    code: ReadNoteErrorCode,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = "ReadNoteError";
    this.code = code;
    this.details = details;
  }
}

/** How many of several headings of one name a refusal lists. */
const MAX_HEADINGS_NAMED = 10;

/** Why a request that names one section by `name` has none: `found` are the headings it fits, `otherwise` what names a part without a heading. */
export function sectionRefusal(
  name: string,
  found: ReadonlyArray<{ readonly section: string; readonly line: number }>,
  otherwise: string,
): {
  readonly code: "section_not_found" | "section_ambiguous";
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
} {
  if (found.length === 0) {
    const message = `the note has no section ${JSON.stringify(name)}`;
    return { code: "section_not_found", message, details: {} };
  }
  const headings = found.slice(0, MAX_HEADINGS_NAMED);
  return {
    code: "section_ambiguous",
    message:
      `${found.length} sections are named ${JSON.stringify(name)}; ask for one by a longer path, or where it has none ${otherwise}: ` +
      headings.map(({ section, line }) => `${section} (line ${line})`).join(", "),
    details: { headings },
  };
}

/** Machine-readable reason a `noteLifecycle` call was refused. */
export type NoteLifecycleErrorCode =
  /** The source note does not exist. */
  | "source_missing"
  /** A destination is required for this action, or forbidden for it. */
  | "destination_required"
  | "destination_forbidden"
  /** A page or folder that may link to the subject could not be read. */
  | "reference_scan_incomplete"
  /** The destination is already occupied. */
  | "destination_occupied"
  /** Another writer on this machine held the source longer than a write waits for it. */
  | "note_busy"
  /** Source and destination are the same path. */
  | "destination_unchanged"
  /** A move whose destination directory sits inside the source subtree. */
  | "destination_inside_source"
  /** The move set is empty while the source folder is not. */
  | "move_set_empty"
  /** A `rename` that changes the directory, or a `move` that does not. */
  | "wrong_action"
  /** A delete reached the mutating path without an explicit confirmation. */
  | "not_confirmed"
  /** The subject already sits under the archive root. */
  | "already_archived"
  /** `deleteLinked` was passed to an action that removes nothing. */
  | "cascade_forbidden";

export class NoteLifecycleError extends Error {
  readonly code: NoteLifecycleErrorCode;
  /** The note a `note_busy` is about, relative to the vault. */
  readonly path: string | undefined;
  constructor(code: NoteLifecycleErrorCode, message: string, path?: string) {
    super(message);
    this.name = "NoteLifecycleError";
    this.code = code;
    this.path = path;
  }
}

/** Machine-readable reason a template could not be rendered. */
export type NoteTemplateErrorCode = "unbalanced_section" | "section_too_deep" | "invalid_variable";

export class NoteTemplateError extends Error {
  readonly code: NoteTemplateErrorCode;
  constructor(code: NoteTemplateErrorCode, message: string) {
    super(message);
    this.name = "NoteTemplateError";
    this.code = code;
  }
}

/** Machine-readable reason a `resolveNoteTarget` call was refused. */
export type NoteTitleResolutionErrorCode =
  | "empty_target"
  | "path_not_found"
  | "not_found"
  | "ambiguous";

export class NoteTitleResolutionError extends Error {
  readonly code: NoteTitleResolutionErrorCode;
  /** Vault-relative candidate paths, populated only for `ambiguous`. */
  readonly candidates: ReadonlyArray<string>;

  constructor(
    code: NoteTitleResolutionErrorCode,
    message: string,
    candidates: ReadonlyArray<string> = [],
  ) {
    super(message);
    this.name = "NoteTitleResolutionError";
    this.code = code;
    this.candidates = Object.freeze([...candidates]);
  }
}

/**
 * Why a whole revert call is refused, as opposed to one target of it.
 * Each is thrown as a {@link NoteRevertError} carrying the code, so a CLI
 * or MCP surface reports the reason by name rather than by message text.
 */
export const NOTE_REVERT_ERROR = Object.freeze({
  /** No `agent`, `device` or `path`: a time window alone selects the vault. */
  unboundedSelector: "unbounded_selector",
  /** The sealed plan no longer describes the vault. */
  digestMismatch: "digest_mismatch",
  /** Every entry is a refusal; there is nothing an apply could do. */
  nothingToApply: "nothing_to_apply",
} as const);

export type NoteRevertErrorCode = (typeof NOTE_REVERT_ERROR)[keyof typeof NOTE_REVERT_ERROR];

/** A revert refused as a whole, with the code a caller narrows on. */
export class NoteRevertError extends Error {
  readonly code: NoteRevertErrorCode;
  /** The digest the caller supplied, on a `digest_mismatch` only. */
  readonly expected?: string;
  /** The digest the re-plan produced, on a `digest_mismatch` only. */
  readonly actual?: string;

  constructor(
    code: NoteRevertErrorCode,
    message: string,
    digests?: { readonly expected: string; readonly actual: string },
  ) {
    super(message);
    this.name = "NoteRevertError";
    this.code = code;
    if (digests !== undefined) {
      this.expected = digests.expected;
      this.actual = digests.actual;
    }
  }
}

/** Machine-readable reason a `scaffoldStub` call was refused. */
export type ScaffoldStubErrorCode =
  /** The target was empty after unwrapping its brackets. */
  | "empty_target"
  /** The target already resolves to a note, so nothing is missing. */
  | "target_resolves"
  /** The target names more than one existing note. */
  | "target_ambiguous"
  /** A declared source is not an existing Markdown file inside the vault. */
  | "unknown_source";

export class ScaffoldStubError extends Error {
  readonly code: ScaffoldStubErrorCode;
  /** Vault-relative candidate paths, populated only for `target_ambiguous`. */
  readonly candidates: ReadonlyArray<string>;
  constructor(
    code: ScaffoldStubErrorCode,
    message: string,
    candidates: ReadonlyArray<string> = [],
  ) {
    super(message);
    this.name = "ScaffoldStubError";
    this.code = code;
    this.candidates = Object.freeze([...candidates]);
  }
}

/** Machine-readable reason a write batch was refused. */
export type WriteBatchErrorCode =
  | "invalid_operation"
  | "invalid_path"
  | "excluded"
  | "outside_vault"
  | "exists"
  | "target_missing"
  // nothing-writes-silently, unit B. The target exists and the process
  // could not read it (a permission bit, a directory in its place, a
  // transient I/O fault, a file mid-sync). Until this code existed the
  // parser resolved that to `[{}, ""]` and the projection believed it:
  // an update then wrote the caller's body over an empty frontmatter
  // map and reported `updated: true`, and an append wrote just the
  // appended text over a body it never saw. Read failure is now a
  // refusal that names the path and the reason. On Windows it also
  // covers a note carrying the read-only attribute, which the rewrite's
  // rename could not replace (see `refuseReadOnlyAttribute`).
  | "target_unreadable"
  // The note holds other bytes than when this batch read it. A retry reads
  // it again. `operations_written` says how many operations stand.
  | "target_changed"
  // The write names a checksum the note is not at. `checksum` is the one it is
  // at now; `operations_written` stands beside it when the note changed while
  // the write ran.
  | "checksum_mismatch"
  // The owner locked the page (`locked: true` in its front matter).
  | "PAGE_LOCKED"
  // Another writer on this machine held the note longer than a write waits
  // for it. `operations_written` as above.
  | "note_busy"
  // nothing-writes-silently, unit B. The target was read and the
  // frontmatter scanner reported a line it could not express as a
  // key/value pair or a list item, so that line is absent from the parsed
  // map. Both update and append re-serialise that map over the file, so
  // proceeding would delete the line and answer `updated: true` - the
  // same loss `target_unreadable` refuses, on the half of the read the
  // parser DID manage. The operator's way through is to fix the
  // frontmatter the scanner names.
  | "target_frontmatter_lossy"
  // nothing-writes-silently, unit B. The update would replace a body
  // that carries text with a blank one. See
  // `refuseBlankOverwrite`; `allowEmpty` is the way through.
  | "blank_overwrite_refused"
  // An edit names a heading the note has not, or several of that name; its
  // new text does not start with that heading; the text to replace stands
  // another number of times.
  | "section_not_found"
  | "section_ambiguous"
  | "section_heading_missing"
  | "count_mismatch"
  // The new text would replace one that holds a part the owner marked
  // private and that the caller was shown as a placeholder.
  | "private_parts_held"
  // The caller's frontmatter names a key the server owns. `visibility`
  // is the read-boundary token field (private-is-not-a-suggestion), and
  // `origin_channel` is the server-derived transport stamp that creation
  // writes and mutation deliberately never re-stamps. The update merge
  // is `{...existing, ...caller}` - caller wins - so leaving these keys
  // free would let one update demote a private page out of the boundary
  // or forge the creating channel. The operator edits them in the file,
  // where the boundary's authority lives.
  | "reserved_frontmatter_key"
  // As for a create; an update is asked about the keys it sets only.
  | "misspelled_visibility_key"
  | "duplicate_target"
  | "too_many_operations"
  | "preference_not_found"
  // provenance-at-the-boundary, unit B. Propagated from the shared
  // create-note envelope by `envelopeError`, which preserves the
  // envelope's code rather than flattening every refusal into
  // `invalid_operation`. The check runs in the projection phase, so an
  // operation outside the operator's declared binding aborts the whole
  // batch before any commit - including the operations that WERE
  // admitted.
  | "write_binding"
  // provenance-at-the-boundary, unit C. Declared because
  // `envelopeError` preserves whatever code the shared create-note
  // envelope raises, so the two unions have to stay in step. Neither is
  // reachable from a batch today: `create_note` operations expose
  // neither the `strict` validator nor template-mode bodies, and they
  // are not going to. A batch is all-or-nothing, and per-operation
  // authoring modes - above all `if_exists: "skip"` - would make one
  // `applied` count mean two different things in one result list. The
  // batch keeps refusing an occupied target outright.
  | "invalid_document"
  | "invalid_template"
  // The vault's `Brain/_brain.yaml` exists and does not validate, so
  // neither the vault scope nor the write binding can be determined.
  // Propagated from the same envelope: no operation in the batch can be
  // projected, and the operator - not the caller - holds the fix.
  | "config_invalid"
  // write-side-trust, Task 13. An operation's frontmatter names an
  // `owner` the owner-write gate refuses (`integrity.owner_scope_writes`:
  // fail, or a permissions-document `owner_write` verdict of deny/ask) -
  // the same claim the create envelope refuses, carried under the same
  // token so the two note-lane refusals read as one rule. The gate runs
  // before the existing note is read, so the refusal answers the claim
  // and never the question of whether the target exists.
  | "owner_write_refused";

/** An edit of a part of a note that does not fit its text, before a batch names its operation. `details` say what would fit. */
export class NoteEditError extends Error {
  readonly code: WriteBatchErrorCode;
  readonly details: Readonly<Record<string, unknown>>;
  constructor(
    code: WriteBatchErrorCode,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = "NoteEditError";
    this.code = code;
    this.details = details;
  }
}

/**
 * All-or-nothing failure for `applyWriteBatch`. Thrown during the
 * validate/project phase, before any commit, so the vault is guaranteed
 * unchanged. Carries the offending operation `index` (`-1` for
 * batch-level failures) and machine-readable `details` so an MCP layer
 * can surface a structured rejection.
 */
export class WriteBatchError extends Error {
  readonly code: WriteBatchErrorCode;
  readonly index: number;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(
    code: WriteBatchErrorCode,
    index: number,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = "WriteBatchError";
    this.code = code;
    this.index = index;
    this.details = details;
  }
}

/**
 * The MCP-boundary code a staged-target conflict answers under (see
 * {@link PendingStageConflictError}): a write retried while its first run
 * is still pending names the queue entry holding the target, never a
 * generic internal error a caller would retry into the same wall. One
 * spelling here so the tools and the error registry cannot drift.
 */
export const PENDING_STAGE_CONFLICT_CODE = "pending-stage-conflict";

/**
 * The publish target of the new stage is already staged for review under
 * another OPEN queue entry. Named rather than silently replaced: two
 * entries decoding to one target would apply into a conflict (the second
 * apply refuses an occupied target the first created), and two same-day
 * stagings of one path would otherwise overwrite each other's bytes with
 * nothing naming the lost proposal. The refusal names the open entry the
 * operator has to apply or reject first.
 */
export class PendingStageConflictError extends Error {
  /** Always {@link PENDING_STAGE_CONFLICT_CODE}. */
  readonly code: string;
  /** The pending id already holding the target. */
  readonly existingId: string;
  readonly target: string;
  constructor(target: string, existingId: string) {
    super(
      `publish target ${JSON.stringify(target)} is already staged for review as ` +
        `${JSON.stringify(existingId)}; apply or reject that entry before staging ` +
        "new bytes for the same target",
    );
    this.name = "PendingStageConflictError";
    this.code = PENDING_STAGE_CONFLICT_CODE;
    this.existingId = existingId;
    this.target = target;
  }
}

/** The code of {@link PrivatePartsHeldError}, on the wire and in a batch refusal. */
export const PRIVATE_PARTS_HELD_CODE = "private_parts_held";

/** A new text refused because the text it replaces holds a part marked private. */
export class PrivatePartsHeldError extends Error {
  readonly code = PRIVATE_PARTS_HELD_CODE;

  constructor(message: string) {
    super(message);
    this.name = "PrivatePartsHeldError";
  }
}

// ----- Storage capacity ------------------------------------------------------

/**
 * The typed failure vocabulary of the storage lifecycle: the closed code
 * union and the {@link StorageCapacityError} carrier. The table of tool
 * errors reads both while it loads, and every module that raises or catches
 * a capacity condition takes them without the storage modules.
 *
 * Two codes, and the difference is the whole vocabulary:
 *
 *   - `capacity_unmeasurable` - the census could not be taken, so no
 *     capacity question has an answer. Refusal by name is the honest
 *     state: a gate that read an unmeasurable store as "plenty of room"
 *     would be the silent no-op this project forbids.
 *   - `capacity_exhausted` - the store measured past the critical
 *     threshold, and the write that asked is refused before it lands.
 */
export const STORAGE_ERROR_CODES = ["capacity_unmeasurable", "capacity_exhausted"] as const;

export type StorageErrorCode = (typeof STORAGE_ERROR_CODES)[number];

export class StorageCapacityError extends Error {
  readonly code: StorageErrorCode;
  /**
   * The structured fields a refusal envelope carries beside the code,
   * when the thrower has facts to add (the tier reading behind an
   * admission refusal). Still a leaf: no imports, and the registered
   * classification reads the code alone, so these ride only where a
   * caller maps the leaf onto its envelope deliberately.
   */
  readonly details?: Readonly<Record<string, unknown>>;
  constructor(
    code: StorageErrorCode,
    message: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = "StorageCapacityError";
    this.code = code;
    this.details = details;
  }
}
