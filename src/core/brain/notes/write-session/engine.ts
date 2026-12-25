/**
 * Write-session engine (Agent Write Contract Suite, t_bc36a8a2).
 *
 * The lifecycle the calling agent drives:
 *
 *   open  -> `needs-llm-step` envelope (prompt + schema hints +
 *            collision metadata when the target is occupied)
 *   submit-> `done` (validated, committed atomically)
 *          | `needs-correction` (machine-readable errors + compact
 *            correction prompt; session state preserved)
 *          | `needs-review` (validated, parked for operator approve)
 *          | `failed` (retry cap exhausted - terminal)
 *   approve / abandon -> operator-side terminal transitions.
 *
 * Hard rules, enforced here and only here:
 *   - O2B never generates content; every artifact byte comes from the
 *     caller. Fail-closed: nothing lands unless validation is clean.
 *   - `create` intent NEVER overwrites; `overwrite` replaces;
 *     `merge` appends a session-stamped delimited section - existing
 *     bytes are preserved verbatim in both non-destructive modes.
 *   - Every terminal transition appends exactly one `write-session`
 *     audit event through the existing log chokepoint.
 */

import { join } from "node:path";

import { FileAlreadyExistsError } from "../../../fs-atomic.ts";
import { ensureInsideVault, realVaultRelative } from "../../../path-safety.ts";
import type { NotesBindingPort } from "../note-walk.ts";
import type { RuleCallerPort } from "../../../rules/index.ts";
import {
  requireDeviceIdReader,
  requirePolicyOperations,
  type DeviceIdReader,
} from "../../../paths/index.ts";
import { assertStandingRulesNotTargeted } from "../../paths.ts";
import { appendLogEvent } from "../../log.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../../paths/index.ts";
import { createWriteSession, readWriteSession, saveWriteSession } from "./store.ts";
import { heldPanelDefaultNameAtReach } from "./panel-target.ts";
import {
  assertUnsettledFileAtReach,
  buildCorrectionPrompt,
  inspectExistingTarget,
  sessionTargetAt,
  storeTargetRefusal,
  validateArtifact,
  validateTargetPath,
  WRITE_SESSION_LANES_REL,
  writeSessionLaneRefusal,
} from "./validate.ts";
import {
  isTerminalWriteSessionStatus,
  type ExistingTargetInfo,
  type WriteSessionEnvelope,
  type WriteSessionError,
  type WriteSessionIntent,
  type WriteSessionRecord,
} from "./types.ts";
import { parseFrontmatterText } from "../../../vault.ts";
import { BRAIN_SOURCE_KIND } from "../../path-constants.ts";
import { assertVaultIdentityForWrite } from "../../vault-identity.ts";
import { heldInStore } from "../../../store/lane-entry-store.ts";
import { withLaneLock, writeLaneText } from "../../../store/lane-pages.ts";
import {
  KEEP_PRIVATE_PART,
  assertKeepsPrivateParts,
  assertLaneWriteAtReach,
  LaneEntryWithheldError,
} from "../../../store/lane-reach-guard.ts";

export const DEFAULT_RETRY_CAP = 3;
export const DEFAULT_TTL_MS = 24 * 3600 * 1000;

/**
 * Why a request named a session that cannot take it, for the two refusals
 * a caller can act on without reading prose: the id names no session, or
 * the session already ended. Every other request failure carries none.
 */
export type WriteSessionRequestReason = "unknown-session" | "terminal-session";

export interface WriteSessionRequestErrorOptions {
  readonly reason?: WriteSessionRequestReason;
}

/** Structured request failure - carries the machine-readable errors. */
export class WriteSessionRequestError extends Error {
  readonly errors: ReadonlyArray<WriteSessionError>;
  readonly reason?: WriteSessionRequestReason;

  constructor(
    message: string,
    errors: ReadonlyArray<WriteSessionError> = [],
    options: WriteSessionRequestErrorOptions = {},
  ) {
    super(message);
    this.name = "WriteSessionRequestError";
    this.errors = errors;
    if (options.reason !== undefined) this.reason = options.reason;
  }
}

export interface OpenArtifactSessionInput {
  readonly agent: string;
  /** Reads this machine's device id, for the name of a session kept in the store. */
  readonly readDeviceId: DeviceIdReader;
  readonly targetPath: string;
  /** Operator/agent-supplied generation instruction; a default is built. */
  readonly prompt?: string;
  readonly schemaType?: string | null;
  readonly intent?: WriteSessionIntent;
  readonly requireReview?: boolean;
  readonly retryCap?: number;
  readonly ttlMs?: number;
  /** Whether the caller may read a vault-relative page; absent, it may read every page. */
  readonly readable?: (rel: string) => boolean;
  /** ISO timestamp; fixtures pass a constant for determinism. */
  readonly now?: string;
}

/**
 * Whether a page is at the target of a session that its caller may not read:
 * the envelope would describe it, and a commit would replace it.
 */
export function sessionTargetWithheld(
  vault: string,
  targetPath: string,
  readable: ((rel: string) => boolean) | undefined,
): boolean {
  if (readable === undefined || readable(targetPath)) return false;
  return sessionTargetAt(vault, join(vault, targetPath)).kind !== "free";
}

/**
 * Refuse such a target with the fixed answer. Asked once the target passed
 * its own rules, so a session cannot be used to ask about any other page.
 */
export function assertSessionTargetReadable(
  vault: string,
  targetPath: string,
  readable: ((rel: string) => boolean) | undefined,
): void {
  if (sessionTargetWithheld(vault, targetPath, readable)) throw new LaneEntryWithheldError();
}

/** Open an artifact session; throws {@link WriteSessionRequestError} on a bad target. */
export function openArtifactSession(
  vault: string,
  input: OpenArtifactSessionInput,
): WriteSessionEnvelope {
  requireDeviceIdReader(input?.readDeviceId, "openArtifactSession");
  assertTargetAccepted(vault, input.targetPath);
  // Below local reach a session is never opened on a target the store
  // holds in `private`: refused with the fixed answer before it exists.
  assertLaneWriteAtReach(vault, [join(vault, input.targetPath)]);
  assertSessionTargetReadable(vault, input.targetPath, input.readable);
  if (input.intent === "overwrite") {
    assertKeepsPrivateParts(sessionTargetAt(vault, join(vault, input.targetPath)).read() ?? "", "");
  }
  const now = resolveNow(input.now);
  const schemaType = input.schemaType?.trim() || null;
  const expiresAt = new Date(Date.parse(now) + normalizeTtlMs(input.ttlMs)).toISOString();
  const retryCap = normalizeRetryCap(input.retryCap);
  const record = createWriteSession(vault, now, input.readDeviceId, (id) =>
    Object.freeze({
      id,
      kind: "artifact" as const,
      status: "needs-llm-step" as const,
      step: "artifact",
      agent: input.agent.trim() || "unknown",
      createdAt: now,
      updatedAt: now,
      expiresAt,
      attempts: 0,
      retryCap,
      targetPath: input.targetPath,
      intent: input.intent ?? ("create" as const),
      requireReview: input.requireReview === true,
      prompt: input.prompt?.trim() || buildArtifactPrompt(input.targetPath, schemaType),
      schemaType,
      topic: null,
      personas: [],
      responses: {},
      pendingArtifact: null,
      lastErrors: [],
      failReason: null,
    }),
  );
  return sessionEnvelope(record, inspectExistingTarget(vault, record.targetPath));
}

export interface SubmitToSessionInput {
  readonly sessionId: string;
  readonly artifact: string;
  readonly now?: string;
  /** The schema pack read and the write binding the submit reads from its caller. */
  readonly policy: SessionSubmitPolicy;
}

/** A text about to be written that calls itself a source page: what it is of, and where it goes. */
export interface SourcePageClaim {
  /** The `source_path` as the text spells it. */
  readonly sourcePath: string;
  /** Vault-relative path the text is written to. */
  readonly targetPath: string;
  /** The vault-relative lanes a session writes to, where a page of the source may stand. */
  readonly lanes: ReadonlyArray<string>;
}

/** The path of a page the source already has besides the target, or null when the text may be written. */
export type SourcePageLookup = (vault: string, claim: SourcePageClaim) => string | null;

/** The write binding check and the lookup of a source page a session commit reads from its caller. */
export type SessionBindingPolicy = Pick<NotesBindingPort, "checkWriteBinding"> & {
  readonly primarySourcePage: SourcePageLookup;
};

/** The schema pack read an artifact validation takes from its caller. */
export type SessionSchemaPolicy = Pick<RuleCallerPort, "loadSchemaPack">;

/** What the submit of an artifact session reads from its caller: its vocabulary and its write binding. */
export type SessionSubmitPolicy = SessionBindingPolicy & SessionSchemaPolicy;

/** The operations a session commit reads from its policy value. */
const SESSION_POLICY_MEMBERS = Object.freeze([
  "checkWriteBinding",
  "primarySourcePage",
] as const satisfies ReadonlyArray<keyof SessionBindingPolicy>);

/**
 * Refuse, before any read or write, a call whose policy value lacks an
 * operation the commit reads: a missing or partial value fails here,
 * naming the member, never later inside the commit's governance checks.
 */
export function requireSessionBindingPolicy(policy: unknown, consumer: string): void {
  requirePolicyOperations(policy, SESSION_POLICY_MEMBERS, consumer);
}

/** The operations the submit of an artifact session reads from its policy value. */
const SESSION_SUBMIT_POLICY_MEMBERS = Object.freeze([
  ...SESSION_POLICY_MEMBERS,
  "loadSchemaPack",
] as const satisfies ReadonlyArray<keyof SessionSubmitPolicy>);

/** Refuse, before any read or write, a submit whose policy value lacks an operation it reads. */
export function requireSessionSubmitPolicy(policy: unknown, consumer: string): void {
  requirePolicyOperations(policy, SESSION_SUBMIT_POLICY_MEMBERS, consumer);
}

/**
 * Submit the current step's text. Artifact sessions validate + commit;
 * panel sessions are routed by the caller through the panel module
 * (which reuses {@link acceptArtifactSubmission} semantics per step).
 */
export function submitToSession(
  vault: string,
  input: SubmitToSessionInput,
  configPath: string,
): WriteSessionEnvelope {
  requireSessionSubmitPolicy(input.policy, "submitToSession");
  const now = resolveNow(input.now);
  const session = loadLiveSession(vault, input.sessionId, now);
  if (session.kind !== "artifact") {
    throw new WriteSessionRequestError(
      `session ${session.id} is a '${session.kind}' session - submit through its kind-specific surface`,
    );
  }

  // Below local reach a target the store holds in `private` (it may have
  // become one since the open) refuses with the fixed answer before any
  // record of this submit - a failed attempt or the parked step - is saved.
  assertLaneWriteAtReach(vault, [join(vault, session.targetPath)]);
  assertUnsettledFileAtReach(vault, join(vault, session.targetPath));

  // Collision guard runs at COMMIT time, not just open time: the target
  // may have appeared between open and submit (another device, another
  // agent). `create` intent treats an occupied target as an error.
  const errors: WriteSessionError[] = [
    ...validateArtifactForSession(vault, session, input.artifact, input.policy),
  ];
  if (errors.length === 0) {
    const text = textForTarget(vault, session, input.artifact);
    const second = secondSourcePage(vault, session, text, input.policy);
    if (second !== null) errors.push(second);
  }
  if (session.intent === "create" && inspectExistingTarget(vault, session.targetPath) !== null) {
    errors.push(targetExists(session.targetPath));
  }

  if (errors.length > 0) {
    return recordFailedAttempt(vault, session, errors, now);
  }
  if (session.requireReview) {
    const parked: WriteSessionRecord = Object.freeze({
      ...session,
      status: "needs-review" as const,
      updatedAt: now,
      pendingArtifact: input.artifact,
      lastErrors: [],
      prompt: "Awaiting operator review - no further generation needed.",
    });
    saveWriteSession(vault, parked);
    return sessionEnvelope(parked);
  }
  return commitArtifact(vault, session, input.artifact, now, configPath, input.policy);
}

export interface SessionOpInput {
  readonly sessionId: string;
  readonly now?: string;
}

export interface ApproveSessionInput extends SessionOpInput {
  /** The write binding the commit reads from its caller. */
  readonly policy: SessionBindingPolicy;
}

/** Operator-side approval of a `needs-review` session. */
export function approveSession(
  vault: string,
  input: ApproveSessionInput,
  configPath: string,
): WriteSessionEnvelope {
  requireSessionBindingPolicy(input.policy, "approveSession");
  const now = resolveNow(input.now);
  const session = loadLiveSession(vault, input.sessionId, now);
  if (session.status !== "needs-review" || session.pendingArtifact === null) {
    throw new WriteSessionRequestError(
      `session ${session.id} is not awaiting review (status: ${session.status})`,
    );
  }
  return commitArtifact(vault, session, session.pendingArtifact, now, configPath, input.policy);
}

/** Terminal abandon; safe on any non-terminal session. */
export function abandonSession(vault: string, input: SessionOpInput): WriteSessionEnvelope {
  const now = resolveNow(input.now);
  const session = loadLiveSession(vault, input.sessionId, now);
  const abandoned: WriteSessionRecord = Object.freeze({
    ...session,
    status: "failed" as const,
    updatedAt: now,
    failReason: "abandoned",
    pendingArtifact: null,
  });
  saveWriteSession(vault, abandoned);
  auditTerminal(vault, abandoned, now);
  return sessionEnvelope(abandoned);
}

/** Envelope view of a session record (status/list surfaces). */
export function sessionEnvelope(
  session: WriteSessionRecord,
  existing: ExistingTargetInfo | null = null,
): WriteSessionEnvelope {
  return Object.freeze({
    status: session.status,
    session_id: session.id,
    kind: session.kind,
    step: session.step,
    prompt: session.prompt,
    schema_hints: buildSchemaHints(session),
    errors: session.lastErrors,
    attempts_left: Math.max(0, session.retryCap - session.attempts),
    expires_at: session.expiresAt,
    target_path: session.targetPath,
    existing,
  });
}

// ----- Shared internals (panel module reuses these) -------------------------

/** Refuse, before a session exists, a target no commit of it could write. */
export function assertTargetAccepted(vault: string, targetPath: string): void {
  const errors = validateTargetPath(targetPath);
  const unnamed = errors.length > 0 ? null : storeTargetRefusal(vault, targetPath);
  const all = unnamed === null ? errors : Object.freeze([unnamed]);
  if (all.length > 0) {
    throw new WriteSessionRequestError(`target rejected: ${all[0]!.message}`, all);
  }
}

export function resolveNow(now: string | undefined): string {
  if (now === undefined) return new Date().toISOString();
  const ts = Date.parse(now);
  if (Number.isNaN(ts)) {
    throw new WriteSessionRequestError(`invalid 'now' timestamp: ${now}`);
  }
  return new Date(ts).toISOString();
}

/** TTL must be a positive integer; reject before any date arithmetic. */
function normalizeTtlMs(ttlMs: number | undefined): number {
  if (ttlMs === undefined) return DEFAULT_TTL_MS;
  if (!Number.isFinite(ttlMs) || !Number.isInteger(ttlMs) || ttlMs < 1) {
    throw new WriteSessionRequestError(`ttlMs must be a positive integer, got: ${ttlMs}`);
  }
  return ttlMs;
}

function normalizeRetryCap(cap: number | undefined): number {
  if (cap === undefined) return DEFAULT_RETRY_CAP;
  if (!Number.isInteger(cap) || cap < 1 || cap > 20) {
    throw new WriteSessionRequestError(`retry cap must be an integer in [1, 20], got: ${cap}`);
  }
  return cap;
}

/**
 * Load a session that can still accept operations. An expired-on-read
 * session is persisted as failed (the lazy-TTL transform becomes
 * durable the moment anyone touches the session) and then refused.
 */
export function loadLiveSession(vault: string, id: string, now: string): WriteSessionRecord {
  const probe = readWriteSession(vault, id, now);
  if (probe.error !== null) {
    throw new WriteSessionRequestError(probe.error);
  }
  if (probe.session === null) {
    throw new WriteSessionRequestError(`unknown write-session: ${id}`, [], {
      reason: "unknown-session",
    });
  }
  const session = probe.session;
  if (isTerminalWriteSessionStatus(session.status)) {
    if (probe.expiredOnRead) {
      // The TTL transform fired on THIS read (disk record was still
      // non-terminal): make the expiry durable + audited exactly once.
      // A record already terminal on disk skips both.
      saveWriteSession(vault, session);
      auditTerminal(vault, session, now);
    }
    throw new WriteSessionRequestError(
      `write-session ${id} is terminal (${session.status}${
        session.failReason ? `/${session.failReason}` : ""
      })`,
      [],
      { reason: "terminal-session" },
    );
  }
  return session;
}

function validateArtifactForSession(
  vault: string,
  session: WriteSessionRecord,
  artifact: string,
  policy: SessionSchemaPolicy,
): ReadonlyArray<WriteSessionError> {
  return validateArtifact(artifact, {
    schemaType: session.schemaType,
    vocabulary: policy.loadSchemaPack(vault).vocabulary,
  });
}

/** Failed attempt bookkeeping shared by artifact and panel steps. */
export function recordFailedAttempt(
  vault: string,
  session: WriteSessionRecord,
  errors: ReadonlyArray<WriteSessionError>,
  now: string,
): WriteSessionEnvelope {
  const attempts = session.attempts + 1;
  const kept = Object.freeze(errors.map(withoutForeignPage));
  if (attempts >= session.retryCap) {
    const failed: WriteSessionRecord = Object.freeze({
      ...session,
      status: "failed" as const,
      attempts,
      updatedAt: now,
      lastErrors: kept,
      failReason: "retry-cap",
      pendingArtifact: null,
    });
    saveWriteSession(vault, failed);
    auditTerminal(vault, failed, now);
    return sessionEnvelope({ ...failed, lastErrors: errors });
  }
  const corrected: WriteSessionRecord = Object.freeze({
    ...session,
    status: "needs-correction" as const,
    attempts,
    updatedAt: now,
    lastErrors: kept,
    prompt: buildCorrectionPrompt(kept),
  });
  saveWriteSession(vault, corrected);
  // The caller is told what it may know; the record holds no more than any reader may.
  return sessionEnvelope({
    ...corrected,
    lastErrors: errors,
    prompt: buildCorrectionPrompt(errors),
  });
}

/** The refusal of a `create` whose target is taken. */
function targetExists(targetPath: string): WriteSessionError {
  return Object.freeze({
    code: "target-exists",
    path: "target",
    message:
      `${targetPath} already exists; reopen the session with overwrite or merge intent ` +
      "(or abandon)",
  });
}

/** A refusal that leaves the session as it is, so the same submit can be sent again. */
function targetUnsettled(targetPath: string): WriteSessionRequestError {
  const message =
    `a file lies at ${targetPath} that may be the only copy of its text: the brain store has not ` +
    "certainly taken it in, or the file or a part of the store cannot be read; nothing was " +
    "written. Run `o2b brain migrate-store`, which takes the file in or names what is in the " +
    "way, and submit again";
  return new WriteSessionRequestError(message, [
    Object.freeze({ code: "target-unsettled", path: "target", message }),
  ]);
}

/** Validated commit + terminal bookkeeping (artifact and panel share it). */
export function commitArtifact(
  vault: string,
  session: WriteSessionRecord,
  artifact: string,
  now: string,
  configPath: string,
  policy: SessionBindingPolicy,
): WriteSessionEnvelope {
  requireSessionBindingPolicy(policy, "commitArtifact");
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertVaultIdentityForWrite(vault);

  // Last-line-of-defense containment: `validateTargetPath` runs at open
  // time and is purely lexical (it rejects `..`/backslashes/NUL but is
  // blind to symlinked ancestors), and the persisted session record is
  // decoupled from that check. Re-resolve at the write chokepoint so a
  // target that lands outside the vault - e.g. `Brain/<symlink>/x.md`
  // whose ancestor links out - is rejected before any mkdir/read/write.
  const absolute = ensureInsideVault(join(vault, session.targetPath), vault);
  assertCommitTargetGoverned(vault, session.targetPath, configPath, policy);
  // Below local reach a target the store holds in `private` (or any lane
  // target while the store cannot be read whole) is refused with the
  // fixed answer, again at commit: it may have become one since the open.
  assertLaneWriteAtReach(vault, [absolute]);
  // Last-line-of-defense collision guard: submit-time checks cannot
  // cover the window between a needs-review park and the operator's
  // approve - if the target appeared meanwhile, `create` must still
  // refuse to overwrite at the write chokepoint itself.
  // A panel's same-topic panel of the day under its other default name
  // holds the day as well, after an operator's review too.
  const heldPanel =
    session.kind === "panel" && session.intent === "create"
      ? heldPanelDefaultNameAtReach(vault, session.topic, session.targetPath)
      : null;
  if (heldPanel !== null) {
    return recordFailedAttempt(
      vault,
      session,
      [
        Object.freeze({
          code: "target-exists",
          path: "target",
          message: `${heldPanel} already exists; abandon and reopen with --target`,
        }),
      ],
      now,
    );
  }
  // Read, joined and written in one turn, so of two sessions on one target the
  // second sees what the first committed. Two targets have a lock each: two
  // first pages of one source at the same moment both pass. The hygiene scan
  // reports them when both lie in the folder of the source pages and the
  // source is a file of the vault.
  const commit = (): WriteSessionError | null => {
    const target = sessionTargetAt(vault, absolute);
    assertUnsettledFileAtReach(vault, absolute, target);
    if (target.kind === "unsettled") throw targetUnsettled(session.targetPath);
    const held = target.read();
    if (session.intent === "create" && held !== null) return targetExists(session.targetPath);
    const text = textAfterCommit(session, held, artifact);
    // Asked again on the text that is written: the source may have got its page
    // while the session waited for an approval.
    const second = secondSourcePage(vault, session, text, policy);
    if (second !== null) return second;
    if (session.intent !== "merge" || held === null) {
      assertKeepsPrivateParts(held ?? "", text, KEEP_PRIVATE_PART.write);
    }
    // Through the page store of the lanes: the page is an entry of the store
    // where this machine keeps its pages there, and a file elsewhere, so the
    // lists and the search that read the lane find it on both.
    writeLaneText(vault, absolute, text, { exclusive: session.intent === "create" });
    return null;
  };
  let refusal: WriteSessionError | null;
  try {
    refusal = heldInStore(vault, absolute) ? withLaneLock(vault, absolute, commit) : commit();
  } catch (exc) {
    if (session.intent !== "create" || !(exc instanceof FileAlreadyExistsError)) throw exc;
    // Another writer took the target since the check above.
    refusal = targetExists(session.targetPath);
  }
  if (refusal !== null) return recordFailedAttempt(vault, session, [refusal], now);
  const done: WriteSessionRecord = Object.freeze({
    ...session,
    status: "done" as const,
    updatedAt: now,
    pendingArtifact: null,
    lastErrors: [],
    prompt: "Committed - no further generation needed.",
  });
  saveWriteSession(vault, done);
  auditTerminal(vault, done, now);
  return sessionEnvelope(done);
}

// ----- One page per source ---------------------------------------------------

/** The text a commit leaves at its target: the artifact, below what a merge finds there. */
function textAfterCommit(
  session: Pick<WriteSessionRecord, "id" | "intent">,
  held: string | null,
  artifact: string,
): string {
  const body = artifact.endsWith("\n") ? artifact : `${artifact}\n`;
  if (session.intent !== "merge" || held === null) return body;
  return `${held.replace(/\s+$/u, "")}\n\n<!-- o2b:ws-merge ${session.id} -->\n\n${body}`;
}

/** {@link textAfterCommit} on what stands at the target now; only a merge reads it. */
function textForTarget(vault: string, session: WriteSessionRecord, artifact: string): string {
  const held =
    session.intent === "merge"
      ? sessionTargetAt(vault, join(vault, session.targetPath)).read()
      : null;
  return textAfterCommit(session, held, artifact);
}

/**
 * The source a text is a source page of, as its frontmatter spells it, or null
 * when it is no such page or states no source another page could share.
 */
function claimedSource(text: string): string | null {
  let meta: Readonly<Record<string, unknown>>;
  try {
    [meta] = parseFrontmatterText(text);
  } catch {
    // Broken frontmatter has its own error, and no reader takes such a page for one.
    return null;
  }
  const source = meta["source_path"];
  if (meta["kind"] !== BRAIN_SOURCE_KIND || typeof source !== "string") return null;
  return source.trim() === "" ? null : source;
}

/** The code of {@link secondSourcePage}. */
const SOURCE_HAS_PAGE = "source-has-page";

/**
 * The refusal as the record of the session keeps it. The page it names was
 * chosen for the caller that got the refusal; whoever reads the session later
 * may not be allowed to read that page.
 */
function withoutForeignPage(error: WriteSessionError): WriteSessionError {
  if (error.code !== SOURCE_HAS_PAGE) return error;
  return Object.freeze({
    ...error,
    message:
      "the source of this text already has a page: " +
      "cite the source from a page of another kind, or open a session on the page it has",
  });
}

/**
 * The refusal of a text that would be one more source page of a source that
 * has one, or null. Both ways on are named.
 */
function secondSourcePage(
  vault: string,
  session: WriteSessionRecord,
  text: string,
  policy: SessionBindingPolicy,
): WriteSessionError | null {
  const sourcePath = claimedSource(text);
  if (sourcePath === null) return null;
  const page = policy.primarySourcePage(vault, {
    sourcePath,
    targetPath: session.targetPath,
    lanes: WRITE_SESSION_LANES_REL,
  });
  if (page === null) return null;
  const ways = `cite the source from a page of another kind, or open a session on ${page}`;
  return Object.freeze({
    code: SOURCE_HAS_PAGE,
    path: "source_path",
    message:
      session.status === "needs-review"
        ? `the source ${sourcePath} has a page by now, ${page}; nothing was written: ${ways}`
        : `the source ${sourcePath} already has a page, ${page}: ${ways}`,
  });
}

export interface SessionTextInput {
  readonly sessionId: string;
  /** The text about to be submitted; without one, the text that waits for approval is meant. */
  readonly artifact?: string;
  readonly now?: string;
}

/**
 * Whether the submit or the approval a caller is about to ask for would leave a
 * source page. The session functions are synchronous, so a caller asks this
 * first and loads the lookup only when it is needed; for every other text it
 * hands in {@link noSourcePageNamed}. A panel commits its own note, never one.
 */
export function sessionNamesSourcePage(vault: string, input: SessionTextInput): boolean {
  const { session } = readWriteSession(vault, input.sessionId, resolveNow(input.now));
  const artifact = input.artifact ?? session?.pendingArtifact ?? null;
  if (session === null || session.kind !== "artifact" || artifact === null) return false;
  return claimedSource(textForTarget(vault, session, artifact)) !== null;
}

/**
 * The lookup of a caller that saw no source page. It is reached only when the
 * session or its target changed after the caller looked.
 */
export function noSourcePageNamed(): never {
  const message =
    "the text of this session became a source page while the call was being prepared; " +
    "nothing was written; send the call again";
  throw new WriteSessionRequestError(message, [
    Object.freeze({ code: "source-page-unasked", path: "kind", message }),
  ]);
}

/**
 * The governance walls a commit re-runs at the write chokepoint, on top of
 * containment. The open-time lane check reads the path as spelled; a
 * symlinked folder can still carry the bytes somewhere else under
 * `Brain/`, and the session record outlives the check. So: the standing
 * rules file is refused by identity (a symlink to it is the same file),
 * the real landing path must sit in a write-session lane too, and the
 * operator's write binding must admit it. A landing path that cannot be
 * resolved (a file used as a folder, a symlink loop, an unreadable
 * folder) is refused rather than guessed at.
 */
function assertCommitTargetGoverned(
  vault: string,
  targetPath: string,
  configPath: string,
  policy: SessionBindingPolicy,
): void {
  assertStandingRulesNotTargeted(vault, targetPath, "brain_write_session");
  let landsAt: string | null;
  try {
    landsAt = realVaultRelative(vault, targetPath);
  } catch (exc) {
    const code = (exc as NodeJS.ErrnoException)?.code ?? "unknown";
    const error = Object.freeze({
      code: "target-unresolvable",
      path: "target",
      message: `${targetPath} cannot be resolved on disk (${code}); nothing was written`,
    });
    throw new WriteSessionRequestError(error.message, [error]);
  }
  if (landsAt === null) {
    const error = Object.freeze({
      code: "target-outside-brain",
      path: "target",
      message: `${targetPath} resolves outside the vault; nothing was written`,
    });
    throw new WriteSessionRequestError(error.message, [error]);
  }
  const landedRefusal = writeSessionLaneRefusal(landsAt);
  if (landedRefusal !== null) {
    const error = Object.freeze({
      ...landedRefusal,
      message:
        landsAt === targetPath
          ? landedRefusal.message
          : `${targetPath} resolves to ${landsAt}: ${landedRefusal.message}`,
    });
    throw new WriteSessionRequestError(error.message, [error]);
  }
  // A session opened before the pages moved into the store may name a path
  // no entry of it can have.
  const unnamed = storeTargetRefusal(vault, targetPath);
  if (unnamed !== null) throw new WriteSessionRequestError(unnamed.message, [unnamed]);
  const bindingRefusal = policy.checkWriteBinding(vault, targetPath, configPath);
  if (bindingRefusal !== null) {
    const error = Object.freeze({
      code: bindingRefusal.code,
      path: "target",
      message: bindingRefusal.message,
    });
    throw new WriteSessionRequestError(error.message, [error]);
  }
}

function buildArtifactPrompt(targetPath: string, schemaType: string | null): string {
  const schemaLine = schemaType ? ` The frontmatter must declare \`type: ${schemaType}\`.` : "";
  return (
    `Produce the complete markdown artifact for ${targetPath}. ` +
    "Start with a YAML frontmatter block (at minimum a `kind` key), follow with a heading and the body." +
    schemaLine +
    " Submit the full file content - it is validated before anything is written."
  );
}

function buildSchemaHints(session: WriteSessionRecord): ReadonlyArray<string> {
  const hints = [
    "frontmatter: required YAML block with at least one key",
    "format: UTF-8 markdown, no raw control characters",
  ];
  if (session.schemaType) hints.push(`type: ${session.schemaType} (frontmatter 'type' key)`);
  return Object.freeze(hints);
}

/** One audit row per terminal transition through the log chokepoint. */
export function auditTerminal(vault: string, session: WriteSessionRecord, now: string): void {
  appendLogEvent(vault, {
    timestamp: now.replace(/\.\d{3}Z$/u, "Z"),
    eventType: BRAIN_LOG_EVENT_KIND.writeSession,
    agent: session.agent,
    body: {
      session_id: session.id,
      kind: session.kind,
      status: session.status,
      target: session.targetPath,
      attempts: String(session.attempts),
      review: session.requireReview ? "required" : "not-required",
      ...(session.failReason ? { reason: session.failReason } : {}),
    },
  });
}
