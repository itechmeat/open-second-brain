import { contextVault, openRulePolicy } from "../tool-contract.ts";
import {
  WriteRefusedError,
  CreateNoteError,
  CREATE_NOTE_IF_EXISTS,
  type CreateNoteIfExists,
  PENDING_STAGED_DIAGNOSTIC_CODE,
  PendingStageConflictError,
  WRITE_PATH_ADVISORY_KEY,
  MissingOperationError,
} from "../../core/paths/index.ts";
import { defaultConfigPath } from "../../core/config.ts";
/**
 * The note write tools (`brain_create_note`, `brain_update_note`,
 * `brain_append_note`) with the single-write runner, the audit and
 * refresh-claim fields they answer, and the near-duplicate widening the
 * create hint reads. Split from `notes-tools.ts` (task 3.19);
 * registration happens through that module's registry, which preserves
 * the public NOTES_TOOLS surface.
 */

import type { ResolvedSearchConfig } from "../../core/search/index.ts";
import type {
  AppendNoteOperation,
  NotesPartEditGroup,
  UpdateNoteOperation,
  NoteWriteAudit,
  WriteBatchOpResult,
  PostWriteRefreshClaim,
  WritePathAdvisoryField,
} from "../../core/brain/notes/index.ts";
import type { ReadableRef } from "../../core/brain/near-duplicate.ts";
import { nextCommandField } from "../../core/answers/next-step.ts";
import type {
  LintWrittenPagesOptions,
  PageLintField,
  WideningResult,
  UpkeepPageLintGroup,
} from "../../core/upkeep/index.ts";
import { resolveNearDuplicateWriteWideningEnabled } from "../../core/config.ts";
import { ROUTE_STAGE, timeStage, timeStageSync } from "../../core/answers/route-scope.ts";
import { rethrowVaultFrozen } from "../frozen-refusal.ts";
import { rethrowVaultUnreadable } from "../vault-unreachable.ts";
import { MCPError } from "../protocol.ts";
import { INTERNAL_ERROR, INVALID_PARAMS } from "../../core/serving/index.ts";
import type { ServerContext } from "../tool-contract.ts";
import { coerceBoolOptional, coerceStr, coerceStringOptional } from "../coerce.ts";
import { shownAtReach } from "./reach-events.ts";
import { readableAtContextReach } from "./reach-readable.ts";
import {
  ANY_TEMPLATE_VARIABLE_NAME,
  TEMPLATE_MAX_LEN,
  advisoryFields,
  parseExpectedChecksumArg,
  parseFrontmatterArg,
  parseFrontmatterChangesArg,
  parseNoteEditArg,
  rpcCodeFor,
  writeBatchErrorToMcp,
} from "./notes-shared.ts";
import { restrictToOwner, loadPermissionWarnings } from "../../core/runtime/index.ts";
import { processDirsEnv } from "../../core/runtime/index.ts";
import { searchConfigOperations } from "../rule-claims-operations.ts";

/** Starts the detached stale-index refresh through the host launch module. */
async function spawnFreshen(args: string[]): Promise<void> {
  const { openMaintenance } = await import("../../core/maintenance/index.ts");
  const { spawnFreshenChild } = await openMaintenance().programs();
  spawnFreshenChild(args);
}

/**
 * Read the occupied-target policy. An unrecognised value is refused
 * rather than falling back to the default: a caller that asked for a
 * disposition this tool does not have must not be told its write
 * succeeded under a different one.
 */
export function coerceIfExists(args: Record<string, unknown>): CreateNoteIfExists | undefined {
  const raw = coerceStringOptional(args, "if_exists", 16);
  if (raw === undefined) return undefined;
  const match = CREATE_NOTE_IF_EXISTS.find((policy) => policy === raw);
  if (match === undefined) {
    throw new MCPError(
      INVALID_PARAMS,
      `brain_create_note: if_exists must be one of ${CREATE_NOTE_IF_EXISTS.join(", ")}`,
    );
  }
  return match;
}

export async function toolBrainCreateNote(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { permissionWarningSinkFor } = await loadPermissionWarnings();
  const path = coerceStr(args, "path", true)!;
  const content = coerceStr(args, "content", false);
  const frontmatter = parseFrontmatterArg(args["frontmatter"], "brain_create_note");
  const ifExists = coerceIfExists(args);
  const strict = coerceBoolOptional(args, "strict");
  const template = coerceStringOptional(args, "template", TEMPLATE_MAX_LEN);
  const templateVariables = parseFrontmatterArg(
    args["template_variables"],
    "brain_create_note",
    "template_variables",
    ANY_TEMPLATE_VARIABLE_NAME,
  );

  const { createNote } = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .create();
  const searchOperations = await searchConfigOperations(ctx.configPath ?? defaultConfigPath());

  // Loaded before the write: a failed load leaves nothing written.
  const lint = await loadWriteLint();
  const { claimNoteWriteRefresh } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .freshness();
  try {
    const res = createNote(ctx.vault, {
      policy: {
        ...(await openRulePolicy()),
        ...(await (await import("../rule-claims-operations.ts")).noteWriteOperations()),
      },
      // The note-write record names the agent this server runs as, which
      // is the one THIS config declares - not the one a machine-default
      // discovery would find (who-wrote-what, Task A).
      configPath: ctx.configPath ?? defaultConfigPath(),
      platformDirsEnv: processDirsEnv(),
      warn: permissionWarningSinkFor(contextVault(ctx), ctx.configPath),
      path,
      ...(frontmatter !== undefined ? { frontmatter } : {}),
      ...(content !== null && content !== undefined ? { content } : {}),
      ...(ifExists !== undefined ? { ifExists } : {}),
      ...(strict !== undefined ? { strict } : {}),
      ...(template !== undefined ? { template } : {}),
      ...(templateVariables !== undefined ? { templateVariables } : {}),
      ...shownAtReach(ctx),
      // The transport-minted identity wins as the permission subject and
      // the owner gate's resolved identity (write-side-trust, Task 7): a
      // token's create answers for the token's agent.
      ...(ctx.requestIdentity !== undefined ? { subject: ctx.requestIdentity } : {}),
      ...(await (await import("../rule-claims-operations.ts")).stagedWriteInterest(ctx)),
    });
    // `outcome` is the discriminant; `created` is the boolean this tool
    // has always returned and stays in lockstep with it, so a skip can
    // never be read as a create by either field. A skip authored no
    // bytes, so it names no page for the lint. A STAGED create (review
    // gate on) also authored nothing at the target: its receipt carries
    // the pending id and the queue command that publishes it, and names
    // no page for the lint because nothing was published.
    if (res.outcome === "staged") {
      return await noteWriteResult(ctx, lint, [], {
        created: false,
        outcome: "staged",
        staged: true,
        path: res.path,
        pending_id: res.pendingId,
        ...nextCommandField(PENDING_STAGED_DIAGNOSTIC_CODE),
      });
    }
    // An APPLIED create claims the same detached index refresh a
    // lifecycle write claims: the card names created notes among the
    // writes that must resolve without a reindex, and the PR says a
    // create claims. Fire-and-forget, never failing the write it
    // follows; a skip or a staged create authored nothing at the target,
    // so neither claims and neither carries the marker. The claim
    // resolves through the SERVER's own config path - the same file
    // every other search-resolving call in this file reads - so a
    // non-default config's index path and freshen settings are the ones
    // the evidence reads and the child spawns with.
    const claim = res.created
      ? await claimNoteWriteRefresh(
          ctx.vault,
          ctx.protectToOwner,
          processDirsEnv(),
          searchOperations,
          spawnFreshen,
          ctx.configPath ?? defaultConfigPath(),
        )
      : null;
    return await noteWriteResult(ctx, lint, res.created ? [res.path] : [], {
      created: res.created,
      outcome: res.outcome,
      path: res.path,
      // The audit half rides on the receipt for a create and NOT for a
      // skip (who-wrote-what, Task A): a skip authored no bytes, so it
      // has no write to attribute and no null that could be mistaken for
      // a lost one.
      ...(res.outcome === "created" ? { checksum: res.checksum, ...auditFields(res) } : {}),
      ...(claim !== null ? refreshClaimFields(claim) : {}),
    });
  } catch (err) {
    // Almost every CreateNoteError is a client-input fault (bad path,
    // excluded location, an existing target, an invalid document, a
    // malformed template, a destination outside the declared binding);
    // report it with the typed code, its registry spelling and exit, and
    // the validator's fix list when there is one. `config_invalid` is
    // the exception the split in `rpcCodeFor` exists for: no argument
    // the caller could send would succeed. Anything else is a genuine
    // I/O fault.
    if (err instanceof CreateNoteError) {
      throw new MCPError(rpcCodeFor(err.code), `brain_create_note: ${err.message}`, {
        code: err.code,
        ...advisoryFields(err.code),
        ...(err.violations.length > 0 ? { violations: err.violations } : {}),
      });
    }
    // Write-side trust (Task 12): a permissions document rule denied the
    // create. Named code, the rule that decided, and the operator exit.
    if (err instanceof WriteRefusedError) {
      throw new MCPError(INVALID_PARAMS, `brain_create_note: ${err.message}`, {
        code: err.code,
        rule: err.rule,
        agent: err.agent,
        next_command: err.nextCommand,
      });
    }
    // A create retried while its first run is still staged: the queue
    // refuses by name, so the answer names the queue entry holding the
    // target instead of an internal error a caller would retry into.
    if (err instanceof PendingStageConflictError) {
      throw new MCPError(INVALID_PARAMS, `brain_create_note: ${err.message}`, {
        code: err.code,
        existing_id: err.existingId,
        target: err.target,
      });
    }
    rethrowVaultFrozen(err);
    // A vault that is not there, or cannot be examined: the write guard
    // raised it, and it keeps its class, so the refusal is the named
    // `vault_unreadable` it is.
    rethrowVaultUnreadable(err);
    // An answer already shaped for the wire (the `vault_required` refusal
    // of a server with no vault) keeps its code.
    if (err instanceof MCPError) throw err;
    throw new MCPError(INTERNAL_ERROR, err instanceof Error ? err.message : String(err));
  }
}

/**
 * The `content` an update carries, distinguishing ABSENT from EMPTY.
 *
 * {@link coerceStr} collapses `""` and a whitespace-only string to
 * `null`, which every other surface reads as "the caller did not send
 * this argument". On an update that reading is wrong in a way that loses
 * the caller's intent: `{path, frontmatter, content: ""}` asked for the
 * body to be cleared and was answered with `updated: true` over a body
 * left exactly as it was, and `{path, content: ""}` was refused as if no
 * argument had arrived at all. Both are silent about what happened to
 * the request. Reading presence directly lets the empty body reach the
 * kernel, where it is either refused by name or - with `allow_empty` -
 * honoured.
 */
export function updateBodyArgument(args: Record<string, unknown>): string | undefined {
  const raw = args["content"];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") {
    throw new MCPError(INVALID_PARAMS, "brain_update_note: argument 'content' must be a string");
  }
  return raw;
}

/**
 * Update an existing note: merge frontmatter keys and/or replace the
 * body. A single-operation batch over kernel 2 so a mid-write failure
 * leaves the target byte-identical. Requires at least one of frontmatter
 * or content; a missing target is a typed error.
 */
export async function toolBrainUpdateNote(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const path = coerceStr(args, "path", true)!;
  const frontmatter = parseFrontmatterChangesArg(args["frontmatter"], "brain_update_note");
  const content = updateBodyArgument(args);
  const allowEmpty = coerceBoolOptional(args, "allow_empty");
  const edit = parseNoteEditArg(args["edit"], "brain_update_note");
  const checksum = parseExpectedChecksumArg(args["expected_checksum"], "brain_update_note");
  if (frontmatter === undefined && content === undefined && edit === undefined) {
    throw new MCPError(
      INVALID_PARAMS,
      "brain_update_note: provide 'frontmatter', and 'content' or 'edit'",
    );
  }
  const op: UpdateNoteOperation = {
    kind: "update_note",
    path,
    ...(frontmatter !== undefined ? { frontmatter } : {}),
    ...(content !== undefined ? { body: content } : {}),
    ...(edit !== undefined ? { edit } : {}),
    ...(allowEmpty !== undefined ? { allowEmpty } : {}),
    ...(checksum !== undefined ? { expectedChecksum: checksum } : {}),
  };
  const searchOperations = await searchConfigOperations(ctx.configPath ?? defaultConfigPath());
  // Loaded before the write: a failed load leaves nothing written.
  const lint = await loadWriteLint();
  const { claimNoteWriteRefresh } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .freshness();
  const result = await runSingleWrite(ctx, op, "brain_update_note");
  // The flag comes off the kernel result rather than being restated here:
  // one fact, one source. A skipped update wrote no bytes, so it names no
  // page for the lint and carries no audit half - the same shape a
  // skipped create spells.
  //
  // An APPLIED update - a content edit, frontmatter or both - claims the
  // same detached index refresh the lifecycle's writes claim, with the
  // marker on the receipt under the same vocabulary. A byte-identical
  // re-apply wrote nothing, so it claims nothing and carries no marker.
  // The claim resolves through the server's own config path, like every
  // other search-resolving call here.
  const claim = result.updated
    ? await claimNoteWriteRefresh(
        ctx.vault,
        ctx.protectToOwner,
        processDirsEnv(),
        searchOperations,
        spawnFreshen,
        ctx.configPath ?? defaultConfigPath(),
      )
    : null;
  return noteWriteResult(ctx, lint, result.updated ? [result.path] : [], {
    updated: result.updated,
    path: result.path,
    checksum: result.checksum,
    ...(result.updated ? auditFields(result) : {}),
    ...pathAdvisoryFields(result),
    ...(claim !== null ? refreshClaimFields(claim) : {}),
  });
}

/**
 * Append body text to an existing note. A single-operation batch over
 * kernel 2; a missing target is a typed error.
 */
export async function toolBrainAppendNote(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const path = coerceStr(args, "path", true)!;
  const content = coerceStr(args, "content", true)!;
  const checksum = parseExpectedChecksumArg(args["expected_checksum"], "brain_append_note");
  const op: AppendNoteOperation = {
    kind: "append_note",
    path,
    content,
    ...(checksum !== undefined ? { expectedChecksum: checksum } : {}),
  };
  const searchOperations = await searchConfigOperations(ctx.configPath ?? defaultConfigPath());
  // Before the write: a group that cannot be loaded leaves nothing written.
  const lint = await loadWriteLint();
  const { claimNoteWriteRefresh } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .freshness();
  const result = await runSingleWrite(ctx, op, "brain_append_note");
  // Skipped-append receipts follow the skipped-update shape: no bytes
  // landed, so no page to lint and no audit half to mistake.
  //
  // An APPLIED append wrote body bytes, so it is a content edit and
  // claims the same detached index refresh the update claims - the one
  // note-write surface left claiming nothing, and the only one whose
  // receipt contradicted the "a content edit claims" line. The claim
  // resolves through the server's own config path, like every other
  // search-resolving call here.
  const claim = result.appended
    ? await claimNoteWriteRefresh(
        ctx.vault,
        ctx.protectToOwner,
        processDirsEnv(),
        searchOperations,
        spawnFreshen,
        ctx.configPath ?? defaultConfigPath(),
      )
    : null;
  return noteWriteResult(ctx, lint, result.appended ? [result.path] : [], {
    appended: result.appended,
    path: result.path,
    checksum: result.checksum,
    ...(result.appended ? auditFields(result) : {}),
    ...pathAdvisoryFields(result),
    ...(claim !== null ? refreshClaimFields(claim) : {}),
  });
}

/**
 * The `write_id` (and, when it is null, the `audit_reason`) of one note
 * write, as receipt fields.
 *
 * The bytes land before the event is appended, so `write_id: null` is a
 * state the caller has to be able to see: the note exists and nothing
 * attributes it. Both keys are always spelled together - the receipt
 * never carries a bare null - so an agent reading the reply learns which
 * of the two happened rather than inferring it from an absence.
 */
export function auditFields(audit: NoteWriteAudit): Record<string, unknown> {
  return {
    write_id: audit.write_id,
    ...(audit.audit_reason !== undefined ? { audit_reason: audit.audit_reason } : {}),
  };
}

/**
 * The refresh-claim marker a landed create or content edit carries on
 * its receipt, in the same vocabulary the note-lifecycle tool renders:
 * `index_refresh` is `claimed` (a detached run is IN FLIGHT, never
 * landed) or `not_claimed`, and `index_refresh_reason` spells why
 * nothing was started - the freshen machinery's own skip token, or the
 * error it raised. Both keys render together or not at all: a write
 * that authored no bytes claims nothing, and its receipt is
 * byte-identical to the one that shipped before this field existed.
 */
export function refreshClaimFields(claim: PostWriteRefreshClaim): Record<string, unknown> {
  return {
    index_refresh: claim.refresh,
    index_refresh_reason: claim.refreshReason,
  };
}

/**
 * The absolute-path advisory a kernel result computed over the call's
 * authored content, passed through under its own key. Byte-identical-
 * when-absent: a clean write contributes nothing, exactly as the page
 * lint does at the envelope level. The kernel already advises - this
 * only lets the receipt say it.
 */
export function pathAdvisoryFields(result: NoteOpResult): WritePathAdvisoryField {
  const report = result[WRITE_PATH_ADVISORY_KEY];
  return report === undefined ? {} : { [WRITE_PATH_ADVISORY_KEY]: report };
}

/** The kernel results that name a note file: exactly the three note ops. */
export type NoteOpResult = Extract<WriteBatchOpResult, { readonly path: string }>;

/** The single-note operations these two handlers submit. */
export type SingleNoteOperation = UpdateNoteOperation | AppendNoteOperation;

/**
 * What the caller of one request may read and is shown of the notes a batch
 * writes. A note that changed meanwhile is judged anew.
 */
export function callerView(ctx: ServerContext) {
  return {
    readable: readableAtContextReach(ctx),
    readableNow: (rel: string): boolean => readableAtContextReach(ctx)(rel),
    ...shownAtReach(ctx),
  };
}

/** What makes an `edit`; loaded only for a call that holds one. */
export async function partEditorFor(
  operations: ReadonlyArray<object>,
): Promise<Partial<NotesPartEditGroup>> {
  if (!operations.some((op) => "edit" in op)) return {};
  const { editedText } = await (
    await import("../../core/brain/notes/index.ts")
  )
    .openNotes()
    .partEdit();
  return { editedText };
}

/**
 * Run a single-operation write batch and unwrap its one result, mapping
 * a typed {@link WriteBatchError} to a structured INVALID_PARAMS.
 *
 * The result kind is tied to the operation kind, so the caller reads the
 * kernel's own success flag back without restating it. This used to
 * return `path: "path" in only ? only.path : ""` - an unreachable arm
 * that, had it ever been reached, would have reported a successful write
 * at no path at all. A result whose kind does not match the operation is
 * a broken contract between this layer and the kernel, so it is raised as
 * one rather than papered over with an empty string.
 */
export async function runSingleWrite<K extends SingleNoteOperation["kind"]>(
  ctx: ServerContext,
  op: Extract<SingleNoteOperation, { readonly kind: K }>,
  tool: string,
): Promise<Extract<NoteOpResult, { readonly kind: K }>> {
  const { permissionWarningSinkFor } = await loadPermissionWarnings();
  const notes = (await import("../../core/brain/notes/index.ts")).openNotes();
  const { applyWriteBatch } = await notes.batch();
  let batch;
  try {
    // A target the caller may not read at its reach is refused exactly
    // as a missing one. The transport-minted identity rides along as the
    // batch's subject (write-side-trust, Task 7): a token's update or
    // append answers for the token's agent, in the owner gate and the
    // deny-only document consult alike.
    batch = applyWriteBatch(ctx.vault, [op], {
      policy: {
        ...(await openRulePolicy()),
        ...(await (await import("../rule-claims-operations.ts")).noteWriteOperations()),
        ...(await (await import("../rule-claims-operations.ts")).noteBatchOperations()),
      },
      platformDirsEnv: processDirsEnv(),
      warn: permissionWarningSinkFor(contextVault(ctx), ctx.configPath),
      ...callerView(ctx),
      ...(await partEditorFor([op])),
      configPath: ctx.configPath ?? defaultConfigPath(),
      ...(ctx.requestIdentity !== undefined ? { subject: ctx.requestIdentity } : {}),
    });
  } catch (err) {
    throw writeBatchErrorToMcp(err, tool);
  }
  const only = batch.results[0]!;
  if (only.kind !== op.kind) {
    throw new MCPError(
      INTERNAL_ERROR,
      `${tool}: the write kernel returned a '${only.kind}' result for a '${op.kind}' operation`,
    );
  }
  return only as Extract<NoteOpResult, { readonly kind: K }>;
}

/** The page lint of a write receipt, with the operations it reads. */
export interface WriteLint extends Pick<
  UpkeepPageLintGroup,
  "collectWideningCandidates" | "lintWrittenPages" | "pageLintField" | "wideningUnavailable"
> {
  readonly policy: LintWrittenPagesOptions["policy"];
}

/**
 * Load the page lint of a receipt. A handler asks for it before its write,
 * so a load that fails refuses the call and never hides a committed write.
 */
export async function loadWriteLint(): Promise<WriteLint> {
  const { collectWideningCandidates, lintWrittenPages, pageLintField, wideningUnavailable } =
    await (await import("../../core/upkeep/index.ts")).openUpkeep().pageLint();
  const policy = await (await import("../rule-claims-operations.ts")).pageLintOperations();
  return {
    policy,
    collectWideningCandidates,
    lintWrittenPages,
    pageLintField,
    wideningUnavailable,
  };
}

/**
 * The one write-result envelope, adopted by all four note-write tools
 * (evidence-at-the-boundary, task A4).
 *
 * Before this there was no shared envelope at all: four handlers
 * hand-built four shapes, two of them hardcoding a success flag the
 * kernel result already carried. This composes the tool's own receipt
 * with the write-time page lint over exactly the pages the call
 * committed.
 *
 * The lint runs AFTER the commit and reads what is on disk, because the
 * batch kernel wrote the bytes and the handler never composed them. It
 * never gates the write, and it contributes NO key when there is nothing
 * to say - so a receipt for a clean write is byte-identical to the one
 * that shipped before. `pages` empty (a skipped create, a log-only batch)
 * means no bytes were authored, so there is nothing to lint.
 *
 * The lint answers at the caller's reach: a near-duplicate sibling the
 * caller may not read is never named, scored or counted on the receipt, a
 * wikilink to a withheld Brain page reads as broken, and a merge chain
 * ends at its first withheld hop, as they would if the page were absent.
 *
 * With `near_duplicate_write_widening_enabled` on, the near-duplicate hint
 * also compares the pages with keyword-index candidates from other
 * directories ({@link collectWideningCandidates}), and the report states
 * whether that ran. With the key off nothing is opened and the receipt is
 * exactly the one that shipped before.
 *
 * Under an open route scope the lint is timed as the `lint` stage and the
 * widening as `near_duplicate_lookup`, the stage the lint's own
 * near-duplicate scoring also adds to.
 */
export async function noteWriteResult<T extends Record<string, unknown>>(
  ctx: ServerContext,
  lint: WriteLint,
  pages: ReadonlyArray<string>,
  receipt: T,
): Promise<T & PageLintField> {
  if (pages.length === 0) return receipt;
  const readable = readableAtContextReach(ctx);
  const widening = await timeStage(ROUTE_STAGE.nearDuplicateLookup, () =>
    widenNearDuplicates(ctx, lint, pages, readable),
  );
  const { policy, lintWrittenPages, pageLintField } = lint;
  const opts: LintWrittenPagesOptions =
    widening === undefined
      ? { policy, readable }
      : {
          policy,
          readable,
          extraCandidates: widening.candidates,
          widening: widening.status,
          ...(widening.detail !== undefined ? { wideningDetail: widening.detail } : {}),
        };
  const report = timeStageSync(ROUTE_STAGE.lint, () => lintWrittenPages(ctx.vault, pages, opts));
  return { ...receipt, ...pageLintField(report) };
}

/**
 * Keyword-index candidates for the near-duplicate hint, or `undefined`
 * when widening is off. A search config that does not resolve leaves no
 * index to read, which is the same named `index_unavailable` an index
 * that will not open reports, with the failure named in its detail: the
 * write is never failed by its hint.
 */
export async function widenNearDuplicates(
  ctx: ServerContext,
  { wideningUnavailable, collectWideningCandidates }: WriteLint,
  pages: ReadonlyArray<string>,
  readable: ReadableRef,
): Promise<WideningResult | undefined> {
  const configPath = ctx.configPath ?? defaultConfigPath();
  if (!resolveNearDuplicateWriteWideningEnabled(configPath)) return undefined;
  let config: ResolvedSearchConfig;
  try {
    const { resolveSearchConfig } = await (
      await import("../../core/search/index.ts")
    )
      .openSearch()
      .config();
    config = resolveSearchConfig({
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault: ctx.vault,
      configPath,
      searchOperations: await searchConfigOperations(configPath),
    });
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return wideningUnavailable(err);
  }
  return collectWideningCandidates(config, ctx.vault, pages, readable);
}
