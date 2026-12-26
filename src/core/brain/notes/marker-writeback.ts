/**
 * `@o2b set` marker write-back engine (today-operator-surface,
 * t_d7be2a0c).
 *
 * Turns a prose marker like
 *
 *     @o2b set note=[[A Paper]] field=status value=finished
 *
 * into a schema-validated frontmatter attribute mutation on the target
 * note. The engine is deliberately decoupled from the vault walker: it
 * takes the list of source files as input (the CLI verb composes walker
 * + engine), so it never scans the vault itself.
 *
 * Two modes, one shape on output:
 *
 *   - Report mode (`apply: false`) resolves each marker's target and
 *     validates the assignment against the schema pack, writing NOTHING.
 *     It works without the guardrail. Every marker gets a per-marker
 *     report entry carrying the resolved target, field, value, the
 *     prior value, and a validation verdict (or the typed failure with
 *     any candidate paths).
 *
 *   - Apply mode (`apply: true`) requires the `marker_writeback`
 *     guardrail; with the flag off the whole call throws
 *     {@link MarkerWritebackGuardrailError} naming the flag. For each
 *     valid marker it captures the prior value, writes the attribute via
 *     `assignNoteAttribute`, appends one `attribute-write` audit event,
 *     then consumes the applied marker via `rewriteMarkers`. A marker
 *     whose target does not resolve or whose value does not validate is
 *     reported and left UNCONSUMED - per-marker isolation means one bad
 *     marker never aborts the others. Any WRITE error (frontmatter, log,
 *     rewrite) propagates: the engine never silently swallows a failed
 *     mutation.
 *
 * Determinism: files are processed in the given order, markers in
 * document order, and the audit timestamp is injected via `now`. Applied
 * markers are annotated with the `@o2b✓` sentinel that `discoverMarkers`
 * skips, so a second run over the same files applies nothing.
 */

import {
  requirePolicyOperations,
  type PlatformDirsEnv,
  NoteTitleResolutionError,
} from "../../paths/index.ts";
import { readFileSync } from "node:fs";

import {
  assertPageNotLocked,
  isViewPageFile,
  isViewPageText,
  LockedPageError,
  UnreadablePageError,
} from "../../fs-atomic.ts";
import { sanitiseTextField } from "../../redactor.ts";
import { FrontmatterEditError, parseFrontmatter } from "../../vault.ts";
import { appendLogEvent } from "../log.ts";
import { discoverMarkers, type ParsedMarker } from "./inline.ts";
import { rewriteMarkers, type RewriteOp } from "./inline-rewrite.ts";
import { NOTE_WALK_POLICY_MEMBERS } from "./note-walk.ts";
import type { NoteAttributePolicy, NoteWalkPolicy, NotesBindingPort } from "./note-walk.ts";
import type { RuleCallerPort } from "../../rules/index.ts";
import { assertStandingRulesNotTargeted, StandingRulesWriteRefusedError } from "../paths.ts";
import { resolveNoteTarget, resolveVaultNotePath } from "./note-title-resolver.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../paths/index.ts";
import { assertVaultIdentityForWrite } from "../vault-identity.ts";

/** The `marker_writeback` guardrail flag name, surfaced in refusals. */
export const MARKER_WRITEBACK_GUARDRAIL = "marker_writeback";

/** Surface name the governance walls quote in a `refused` row. */
const MARKER_WRITEBACK_SURFACE = "marker write-back";

/**
 * The governance refusal for writing `relPath`, or `null` when the
 * walls admit it: the same walls `assignNoteAttribute` applies, run as a
 * per-marker verdict so a refused target is one `refused` row rather
 * than an exception that aborts every marker after it.
 */
function governanceRefusal(
  vault: string,
  relPath: string,
  configPath: string,
  policy: Pick<NotesBindingPort, "governCallerNamedWritePath" | "GovernedPathWriteRefusedError">,
): string | null {
  try {
    assertStandingRulesNotTargeted(vault, relPath, MARKER_WRITEBACK_SURFACE);
    policy.governCallerNamedWritePath(vault, relPath, MARKER_WRITEBACK_SURFACE, configPath);
    return null;
  } catch (err) {
    if (
      err instanceof policy.GovernedPathWriteRefusedError ||
      err instanceof StandingRulesWriteRefusedError
    ) {
      return err.message;
    }
    throw err;
  }
}

/**
 * Max length for `prior_value` / `new_value` as sanitised onto the
 * `attribute-write` log event body. Mirrors the cap other single-line
 * Brain log fields use (e.g. `appendBrainNote`'s `NOTE_TEXT_MAX_LEN`).
 * The frontmatter attribute values themselves are already validated
 * single-line by `validateAttributeAssignment`; this is a belt-and-
 * braces cap for the log surface only.
 */
const ATTRIBUTE_LOG_VALUE_MAX_LEN = 4096;

/**
 * Stable per-marker verdict. The CLI verb renders these labels, so they
 * are part of the contract and must not drift:
 *
 *   - `would-apply`    - report mode; target resolved and the value
 *                        validated. Nothing was written.
 *   - `applied`        - apply mode; the frontmatter attribute was
 *                        written, the audit event appended, and the
 *                        marker consumed.
 *   - `applied-unconsumed` - apply mode; the frontmatter attribute WAS
 *                        written, but a post-write step failed: the audit
 *                        append threw, the consumption rewrite threw, or the
 *                        rewrite skipped a stale marker. The mutation stands
 *                        while the marker stays live, so a naive retry would
 *                        re-apply. This is surfaced honestly (not as
 *                        `applied`) so the operator can reconcile; the CLI
 *                        renders it and exits non-zero. `error` carries the
 *                        cause.
 *   - `invalid-target` - the `note=` target did not resolve (empty,
 *                        missing, or ambiguous). The marker is left
 *                        unconsumed; `candidates` lists the ambiguous
 *                        matches when the failure was ambiguity.
 *   - `invalid-field`  - the target resolved but the assignment failed
 *                        schema validation (undeclared type/field,
 *                        empty/multi-line/comma value, or an untyped
 *                        note). The marker is left unconsumed.
 *   - `refused`        - the target resolved but a governance wall
 *                        refused it: the operator's standing rules, the
 *                        write binding's own config, Brain machinery or a
 *                        non-note file, or a declared write binding that
 *                        does not admit it. Checked in report mode too, so
 *                        a dry run never promises a write apply refuses.
 *                        The marker is left unconsumed and the run
 *                        continues with the next one.
 */
export type MarkerWritebackStatus =
  | "would-apply"
  | "applied"
  | "applied-unconsumed"
  | "invalid-target"
  | "invalid-field"
  | "refused";

/** One per-marker result row. Frozen. */
export interface MarkerWritebackEntry {
  readonly status: MarkerWritebackStatus;
  /** Vault-relative path of the source file the marker lives in. */
  readonly sourcePath: string;
  /** 1-based line the marker starts on in the source file. */
  readonly sourceLine: number;
  /** Verbatim `note=` target text from the marker. */
  readonly rawTarget: string;
  /** Field being written (normalized when validated, else the raw marker field). */
  readonly field: string;
  /** Value being written (normalized when validated, else the raw marker value). */
  readonly value: string;
  /** Resolved vault-relative target path, or `null` when unresolved. */
  readonly resolvedPath: string | null;
  /** Prior value of the field (`null` when absent or unresolved). */
  readonly priorValue: string | null;
  /** Failure message for `invalid-*`; `null` on success rows. */
  readonly error: string | null;
  /** Typed resolution error code for `invalid-target`; `null` otherwise. */
  readonly errorCode: string | null;
  /** Candidate paths for an ambiguous target; empty otherwise. */
  readonly candidates: ReadonlyArray<string>;
}

/** Frozen envelope returned by {@link applyMarkerWritebacks}. */
export interface MarkerWritebackReport {
  /** Whether this was an apply run. */
  readonly apply: boolean;
  /** Resolved state of the `marker_writeback` guardrail at call time. */
  readonly guardrailEnabled: boolean;
  /** Per-marker rows, in file-then-document order. */
  readonly entries: ReadonlyArray<MarkerWritebackEntry>;
  /** Count of `applied` rows. */
  readonly appliedCount: number;
  /** Count of `would-apply` rows. */
  readonly pendingCount: number;
  /** Count of `invalid-target` + `invalid-field` + `refused` rows. */
  readonly failedCount: number;
  /**
   * Count of `applied-unconsumed` rows: mutations that landed but whose
   * marker was not consumed (audit or rewrite failed / stale-skipped). A
   * non-zero value is an operator hazard the CLI turns into a non-zero exit.
   */
  readonly unconsumedCount: number;
}

export interface MarkerWritebackOptions {
  /**
   * The policy operations the module reads from its caller: the guardrails
   * read, the caller-named write check, the attribute operations with the
   * schema pack, and the note title walk.
   */
  readonly policy: Pick<RuleCallerPort, "loadGuardrailsConfigSafe" | "loadSchemaPack"> &
    Pick<NotesBindingPort, "governCallerNamedWritePath" | "GovernedPathWriteRefusedError"> &
    NoteAttributePolicy &
    NoteWalkPolicy;
  /** The machine config path host or entry code resolved. */
  readonly configPath: string;
  /** Platform directories of the host, for the note title resolution. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** Vault-relative note paths to scan for `set` markers. */
  readonly files: ReadonlyArray<string>;
  /** When `true`, write the mutations; when `false`, produce a dry-run report. */
  readonly apply: boolean;
  /** Agent identity stamped onto each audit event. */
  readonly agent: string;
  /** Injected clock for deterministic audit timestamps. Defaults to `new Date()`. */
  readonly now?: Date;
}

/**
 * Thrown when apply mode is requested but the `marker_writeback`
 * guardrail is off. Mirrors the refusal style of the derived-fact tool:
 * the feature is not enabled, so nothing is written.
 */
export class MarkerWritebackGuardrailError extends Error {
  readonly flag = MARKER_WRITEBACK_GUARDRAIL;

  constructor(message: string) {
    super(message);
    this.name = "MarkerWritebackGuardrailError";
  }
}

/** The operations a marker write-back reads from its policy value. */
const MARKER_WRITEBACK_POLICY_MEMBERS = Object.freeze([
  ...NOTE_WALK_POLICY_MEMBERS,
  "loadGuardrailsConfigSafe",
  "loadSchemaPack",
  "governCallerNamedWritePath",
  "GovernedPathWriteRefusedError",
  "assignNoteAttribute",
  "AttributeVocabularyError",
  "readAttributes",
  "validateAttributeAssignment",
] as const satisfies ReadonlyArray<keyof MarkerWritebackOptions["policy"]>);

interface AppliedMarker {
  readonly originText: string;
  readonly signalId: string;
  /** Index into `entries` of this marker's row, so its status can be
   * downgraded to `applied-unconsumed` if consumption does not confirm. */
  readonly entryIndex: number;
}

/** Why the marker in `file` may not write `resolvedPath`, or `null`: the marker's own page first. */
function markerRefusal(
  vault: string,
  file: string,
  content: string,
  resolvedPath: string,
  opts: MarkerWritebackOptions,
): string | null {
  if (isViewPageText(content)) {
    return `${file} is a page of the human view, written by the view writer only; move the marker to a note`;
  }
  const lockedSource = lockRefusal(resolveVaultNotePath(vault, file), content);
  if (lockedSource !== null) return lockedSource;
  const governed = governanceRefusal(vault, resolvedPath, opts.configPath, opts.policy);
  if (governed !== null) return governed;
  if (isViewPageFile(resolveVaultNotePath(vault, resolvedPath))) {
    return `${resolvedPath} is a page of the human view, written by the view writer only`;
  }
  return lockRefusal(resolveVaultNotePath(vault, resolvedPath));
}

/** The refusal of a page its owner locked, or that cannot be read, or `null`. */
function lockRefusal(path: string, text?: string): string | null {
  try {
    assertPageNotLocked(path, text);
    return null;
  } catch (err) {
    if (err instanceof LockedPageError || err instanceof UnreadablePageError) return err.message;
    throw err;
  }
}

/**
 * Apply (or report on) every `@o2b set` marker found in `opts.files`.
 * See the module header for the mode contract.
 */
export async function applyMarkerWritebacks(
  vault: string,
  opts: MarkerWritebackOptions,
): Promise<MarkerWritebackReport> {
  requirePolicyOperations(opts?.policy, MARKER_WRITEBACK_POLICY_MEMBERS, "applyMarkerWritebacks");
  // Vault-identity write guard (context-integrity-gates, Unit J). Apply
  // mode writes attributes, an audit event, and consumes markers through
  // `rewriteMarkers`, which takes an absolute path and no vault of its
  // own; this is the entry point that has one.
  if (opts.apply) assertVaultIdentityForWrite(vault);
  const guardrailEnabled = opts.policy.loadGuardrailsConfigSafe(
    vault,
    opts.configPath,
  ).marker_writeback;
  if (opts.apply && !guardrailEnabled) {
    throw new MarkerWritebackGuardrailError(
      `marker write-back apply mode is off; enable guardrails.${MARKER_WRITEBACK_GUARDRAIL} in _brain.yaml`,
    );
  }

  const pack = opts.policy.loadSchemaPack(vault);
  const nowIso = (opts.now ?? new Date()).toISOString();
  const entries: MarkerWritebackEntry[] = [];

  for (const file of opts.files) {
    const absSource = resolveVaultNotePath(vault, file, { mustExist: true });
    const content = readFileSync(absSource, "utf8");
    const setMarkers = discoverMarkers(content).filter(
      (marker): marker is ParsedMarker => marker.kind === "set",
    );
    const applied: AppliedMarker[] = [];

    for (const marker of setMarkers) {
      const rawTarget = marker.note ?? "";
      const rawField = marker.field ?? "";
      const rawValue = marker.value ?? "";

      // ---- 1. Resolve the target, fail-closed. -------------------------
      let resolvedPath: string;
      try {
        resolvedPath = resolveNoteTarget(
          vault,
          rawTarget,
          opts.platformDirsEnv,
          opts.configPath,
          opts.policy,
        );
      } catch (err) {
        if (err instanceof NoteTitleResolutionError) {
          entries.push(
            makeEntry({
              status: "invalid-target",
              sourcePath: file,
              sourceLine: marker.originLine,
              rawTarget,
              field: rawField,
              value: rawValue,
              resolvedPath: null,
              priorValue: null,
              error: err.message,
              errorCode: err.code,
              candidates: err.candidates,
            }),
          );
          continue;
        }
        throw err;
      }

      // ---- 1b. Governance walls, in report AND apply mode. -------------
      // Before any read of the target's fields: a refused target is
      // reported, not thrown, so one marker naming Brain machinery, a path
      // outside the declared write binding or a page of the human view
      // cannot abort the markers after it. The last is told by its bytes,
      // so it is asked only of a target the walls let through.
      const refusal = markerRefusal(vault, file, content, resolvedPath, opts);
      if (refusal !== null) {
        entries.push(
          makeEntry({
            status: "refused",
            sourcePath: file,
            sourceLine: marker.originLine,
            rawTarget,
            field: rawField,
            value: rawValue,
            resolvedPath,
            priorValue: null,
            error: refusal,
            errorCode: null,
            candidates: [],
          }),
        );
        continue;
      }

      // ---- 2. Validate the assignment against the schema pack. ---------
      // Read the target's own type; `validateAttributeAssignment` (the
      // shared entry point `assignNoteAttribute` uses) fail-closes on an
      // undeclared type/field or a malformed value. Report mode calls it
      // too so a dry-run verdict is honest.
      const [metadata] = parseFrontmatter(resolveVaultNotePath(vault, resolvedPath));
      const rawType = metadata["type"];
      if (typeof rawType !== "string" || rawType.trim().length === 0) {
        entries.push(
          makeEntry({
            status: "invalid-field",
            sourcePath: file,
            sourceLine: marker.originLine,
            rawTarget,
            field: rawField,
            value: rawValue,
            resolvedPath,
            priorValue: null,
            error: `note declares no type in frontmatter: ${resolvedPath}`,
            errorCode: null,
            candidates: [],
          }),
        );
        continue;
      }

      let normalizedField: string;
      let normalizedValue: string;
      try {
        const assignment = opts.policy.validateAttributeAssignment(
          pack,
          rawType,
          rawField,
          rawValue,
        );
        normalizedField = assignment.field;
        normalizedValue = assignment.value;
      } catch (err) {
        if (err instanceof opts.policy.AttributeVocabularyError) {
          entries.push(
            makeEntry({
              status: "invalid-field",
              sourcePath: file,
              sourceLine: marker.originLine,
              rawTarget,
              field: rawField,
              value: rawValue,
              resolvedPath,
              priorValue: null,
              error: err.message,
              errorCode: null,
              candidates: [],
            }),
          );
          continue;
        }
        throw err;
      }

      const priorValue = opts.policy.readAttributes(metadata)[normalizedField] ?? null;

      // ---- 3. Write. Report mode takes the same path short of the write. -
      // The frontmatter WRITE itself still propagates on failure - a
      // mutation that never landed is a hard error, not a partial state.
      // Three refusals are a verdict instead: a page that cannot be changed
      // safely, one its owner locked, and a governance refusal. The walls ran
      // in step 1b, but the filesystem or the binding can change between that
      // check and this write. Either is a verdict about THIS marker, not a reason to
      // abandon the rest of the run.
      try {
        opts.policy.assignNoteAttribute(
          vault,
          resolvedPath,
          {
            field: normalizedField,
            value: normalizedValue,
            pack,
            ...(opts.apply ? {} : { dryRun: true as const }),
            // The same caller-named write check the attribute write ran before.
            governWritePath: opts.policy.governCallerNamedWritePath,
          },
          opts.configPath,
        );
      } catch (err) {
        if (
          !(err instanceof opts.policy.GovernedPathWriteRefusedError) &&
          !(err instanceof StandingRulesWriteRefusedError) &&
          // A page that cannot be changed safely: the other markers go on.
          !(err instanceof FrontmatterEditError) &&
          !(err instanceof LockedPageError) &&
          !(err instanceof UnreadablePageError)
        ) {
          throw err;
        }
        entries.push(
          makeEntry({
            status: "refused",
            sourcePath: file,
            sourceLine: marker.originLine,
            rawTarget,
            field: normalizedField,
            value: normalizedValue,
            resolvedPath,
            priorValue,
            error: err.message,
            errorCode: null,
            candidates: [],
          }),
        );
        continue;
      }
      // ---- 4. Report mode stops here - nothing was written. ------------
      if (!opts.apply) {
        entries.push(
          makeEntry({
            status: "would-apply",
            sourcePath: file,
            sourceLine: marker.originLine,
            rawTarget,
            field: normalizedField,
            value: normalizedValue,
            resolvedPath,
            priorValue,
            error: null,
            errorCode: null,
            candidates: [],
          }),
        );
        continue;
      }

      // ---- 5. Audit, and mark for consumption. -------------------------
      // Post-write steps are hardened per marker. Once the attribute is on
      // disk, an audit-append failure must NOT throw the whole run: the
      // mutation already stands, so we surface an honest `applied-unconsumed`
      // row (mutation landed, marker still live) and leave the marker
      // unconsumed for the operator to reconcile, rather than either losing
      // the record silently or aborting the remaining markers.
      let auditError: string | null = null;
      try {
        appendLogEvent(
          vault,
          {
            timestamp: nowIso,
            eventType: BRAIN_LOG_EVENT_KIND.attributeWrite,
            agent: opts.agent,
            body: {
              note: resolvedPath,
              field: normalizedField,
              // Sanitised for the LOG surface only (best-effort secret
              // redaction, matching apply-evidence's use of
              // `sanitiseTextField`); the frontmatter mutation above already
              // wrote `normalizedValue` verbatim, so redaction here never
              // touches the actual data write.
              prior_value: sanitiseTextField(priorValue ?? "null", {
                maxLen: ATTRIBUTE_LOG_VALUE_MAX_LEN,
                singleLine: true,
              }),
              new_value: sanitiseTextField(normalizedValue, {
                maxLen: ATTRIBUTE_LOG_VALUE_MAX_LEN,
                singleLine: true,
              }),
              source_path: file,
              source_line: String(marker.originLine),
              agent: opts.agent,
            },
          },
          // Not fail-open: this audit row is what lets the marker be
          // consumed, so a store write that does not land throws and the
          // row reports `applied-unconsumed` (the marker stays for a retry).
        );
      } catch (err) {
        auditError = (err as Error).message ?? String(err);
      }

      if (auditError !== null) {
        entries.push(
          makeEntry({
            status: "applied-unconsumed",
            sourcePath: file,
            sourceLine: marker.originLine,
            rawTarget,
            field: normalizedField,
            value: normalizedValue,
            resolvedPath,
            priorValue,
            error: `attribute written but audit append failed; marker left unconsumed: ${auditError}`,
            errorCode: null,
            candidates: [],
          }),
        );
        // Deliberately NOT added to `applied`, so the consumption rewrite
        // leaves the marker live for a retry.
        continue;
      }

      const entryIndex = entries.length;
      applied.push({ originText: marker.originText, signalId: resolvedPath, entryIndex });
      entries.push(
        makeEntry({
          status: "applied",
          sourcePath: file,
          sourceLine: marker.originLine,
          rawTarget,
          field: normalizedField,
          value: normalizedValue,
          resolvedPath,
          priorValue,
          error: null,
          errorCode: null,
          candidates: [],
        }),
      );
    }

    // ---- 5. Consume exactly the applied markers in this file. ----------
    // Rewrite at the END of this file's own iteration, before any later
    // source file runs. A later source whose `set` marker targets a note
    // processed earlier grows that note's frontmatter by a line, shifting
    // every body-marker line in it; `rewriteMarkers` trusts
    // `op.marker.originLine` verbatim, so deferring this past the later
    // mutation would point the rewrite at a stale line. Consuming now
    // keeps the line live.
    //
    // Re-discover from the freshly-written file so line numbers are
    // correct even when a marker's target was the source file itself (a
    // frontmatter write shifts body lines). Match applied markers to the
    // fresh ones by verbatim text, FIFO, so identical markers pair off
    // deterministically.
    if (opts.apply && applied.length > 0) {
      const fresh = discoverMarkers(readFileSync(absSource, "utf8")).filter(
        (marker): marker is ParsedMarker => marker.kind === "set",
      );
      const queue = [...applied];
      const ops = new Map<RewriteOp, number>();
      const consumedIndices = new Set<number>();
      for (const marker of fresh) {
        const idx = queue.findIndex((entry) => entry.originText === marker.originText);
        if (idx < 0) continue;
        const [match] = queue.splice(idx, 1);
        ops.set({ marker, signalId: match!.signalId }, match!.entryIndex);
      }
      // Sequential by design: this file's markers must be consumed before a
      // later source mutates and line-shifts this note, or the rewrite would
      // land on a stale line.
      let rewriteError: string | null = null;
      try {
        // oxlint-disable-next-line no-await-in-loop
        const consumed = await rewriteMarkers(absSource, [...ops.keys()]);
        for (const op of consumed) consumedIndices.add(ops.get(op)!);
      } catch (err) {
        rewriteError = (err as Error).message ?? String(err);
      }

      // Downgrade any applied marker whose consumption is not confirmed:
      // the rewrite threw (nothing consumed in this file), or the marker was
      // stale-skipped (its text no longer matched a live marker, so no op was
      // emitted or the rewrite left it). The mutation already stands, so the honest status is
      // `applied-unconsumed` - a retry would re-apply otherwise.
      for (const entry of applied) {
        if (rewriteError === null && consumedIndices.has(entry.entryIndex)) continue;
        const reason =
          rewriteError !== null
            ? `attribute written but marker consumption failed; marker left unconsumed: ${rewriteError}`
            : "attribute written but the marker was not found for consumption (source changed); left unconsumed";
        const prior = entries[entry.entryIndex]!;
        entries[entry.entryIndex] = makeEntry({
          ...prior,
          status: "applied-unconsumed",
          error: reason,
        });
      }
    }
  }

  let appliedCount = 0;
  let pendingCount = 0;
  let failedCount = 0;
  let unconsumedCount = 0;
  for (const entry of entries) {
    switch (entry.status) {
      case "applied":
        appliedCount++;
        break;
      case "would-apply":
        pendingCount++;
        break;
      case "applied-unconsumed":
        unconsumedCount++;
        break;
      default:
        // invalid-target, invalid-field, refused
        failedCount++;
    }
  }

  return Object.freeze({
    apply: opts.apply,
    guardrailEnabled,
    entries: Object.freeze(entries),
    appliedCount,
    pendingCount,
    failedCount,
    unconsumedCount,
  });
}

function makeEntry(entry: MarkerWritebackEntry): MarkerWritebackEntry {
  return Object.freeze({ ...entry, candidates: Object.freeze([...entry.candidates]) });
}
