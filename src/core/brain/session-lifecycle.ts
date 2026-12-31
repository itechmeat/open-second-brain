/**
 * The session lifecycle capture: what a Claude Code, Codex, Grok or
 * OpenCode hook's session event writes to the vault (the log event, the
 * audit row, the signals of feedback markers and facts, the replayed
 * `brain_feedback` calls, the handoff note) and the boundaries it keeps
 * (ignored, stateless and suppressed sessions, dream sessions).
 *
 * The transcript path a hook was handed is kept per session in the
 * device-local index of the configured store's board
 * (`../board/session-paths.ts`, change session-log-profiles, design D5),
 * once the capture wrote: only for an event that may write and is not a
 * dry run, only an absolute path, only on a machine whose configured store
 * holds the private partition, and never as a store record. The step is
 * fail-soft: a store that cannot be opened (a lost partition) or a file
 * that cannot be written costs the capture nothing.
 *
 * An event with an id (`eventId`) is one the outbox keeps until it is
 * stored: a refused write of any part is then told in the result, no
 * lifecycle line is written after it, and the event is captured again
 * (`./lifecycle/capture-event.ts`).
 */

import { stripSignInSecretsIn } from "../redactor.ts";
import type { PackStampReads, SearchConfigOperations } from "../search/index.ts";
import { isDreamSessionTranscript, minedPrompt, minedWords } from "./sessions/dream-transcript.ts";
import { existsSync } from "node:fs";
import type { GoneProject } from "./project-identity.ts";
import { eventOriginFields, recordOriginOf, writerOrigin } from "./record-origin.ts";
import { basename, isAbsolute, join } from "node:path";

import { delegatedAgentName } from "../paths/index.ts";
import { appendAuditRecord } from "../reliability/audit.ts";
import { appendLogEvent, isEntryLogged } from "./log.ts";
import { SESSION_LIFECYCLE_AUDIT_DIR } from "./audit-dirs.ts";
import { brainDirsForWrite } from "./paths.ts";
import { buildCaptureBoundary } from "../rules/capture-boundary.ts";
import type { SessionCaptureDecision } from "../rules/index.ts";
import { extractFacts, routeExtractedFacts } from "../claims/fact-extract.ts";
import { emitIngestDedupReport } from "../audit/dedup-telemetry.ts";
import { computeDedupHash, type DedupIndexEntry } from "./dedup-hash.ts";
import { buildDedupIndex, loadDedupIndex } from "../audit/dedup-index-cache.ts";
import type { EventCapture } from "./lifecycle/capture-event.ts";
import type { Safeguard } from "./policy/index.ts";
import type { NotesMarkersGroup } from "./notes/index.ts";
import { FACT_ROUTE_HOST, writeSignal } from "../rules/signal.ts";
import { isoDate, isoSecond } from "../paths/index.ts";
import { BRAIN_LOG_EVENT_KIND } from "../paths/index.ts";
import { BRAIN_SIGNAL_SOURCE_TYPE } from "./types.ts";
import {
  callerLinkConfigPaths,
  discoverConfig,
  resolveSessionHandoff,
  VIEW_TARGET_HOST,
} from "../config.ts";
import type { HandoffNoteResult, WriteHandoffNoteInput } from "../delivery/handoff.ts";
import { detectAdapterFromHead, getAdapter } from "./sessions/registry.ts";
import { readSessionDetectHead } from "../paths/index.ts";
import type { SessionTurn } from "../paths/index.ts";
import {
  lineageGapSessionIds,
  readLineageLedger,
  recordLineageObservation,
} from "../audit/lineage/ledger.ts";
import { resolveSessionLineageDetailed } from "../audit/lineage/resolve.ts";
import {
  recordWorkIdentityMarker,
  resolveWorkIdentity,
  WORK_IDENTITY_SOURCE,
} from "../audit/lineage/identity.ts";
import {
  checkoutStateOf,
  readGitWorkspaceIdentity,
  type GitWorkspaceIdentity,
} from "../project-history/git/reader.ts";
import { type DegradationNotice, formatDegradationNotice } from "../integrity/index.ts";
import { isCompressionEvidenceEvent, type SessionLineage } from "../audit/lineage/types.ts";
import type { OwnerProtection } from "../paths/index.ts";
import {
  requirePolicyOperations,
  requireDeviceIdReader,
  type DeviceIdReader,
  type PlatformDirsEnv,
  MissingOperationError,
  REMOTE_DENY_VISIBILITY_TOKEN,
  withConfigFile,
  beginsWithDreamSessionLine,
  BrainSettingsUnreadableError,
  insideDreamSession,
} from "../paths/index.ts";

/** The marker operations of the notes module a capture reads from its caller. */
export type CaptureMarkersPort = Pick<
  NotesMarkersGroup,
  "discoverMarkersDetailed" | "isFeedbackMarker"
>;

/** The policy and marker operations a capture reads from its caller. */
export type SessionCapturePolicy = import("../brain/policy/index.ts").RulePolicyPort &
  CaptureMarkersPort;

export interface CaptureSessionLifecycleOptions {
  /** The operations the module reads from its caller. */
  readonly policy: SessionCapturePolicy;
  readonly agent: string;
  /**
   * Config file and environment the write-approval toggle resolves
   * against on a fact write. Required: this module resolves no config
   * location and reads no process state for them.
   */
  readonly configPath: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The setting and rule page reads the anticipatory cache stamps its bundle with. */
  readonly stampReads: PackStampReads;
  readonly protectToOwner: OwnerProtection;
  /** What a resolution of the search configuration takes from its caller. */
  readonly searchOperations: SearchConfigOperations;
  readonly platformDirsEnv: PlatformDirsEnv;
  /** Reads this machine's device id, forwarded to the signal writer. */
  readonly readDeviceId: DeviceIdReader;
  /** The warning sink of the caller for the permissions document read. */
  readonly warn?: ((path: string, field: string, message: string) => void) | undefined;
  readonly now?: Date;
  readonly dryRun?: boolean;
  /**
   * Cooperative deadline for the dedup index walk, the one step whose cost
   * grows with the vault. A hook passes its process ceiling here so a walk
   * that would outlast the host's timeout stops at a file boundary.
   */
  readonly safeguard?: Safeguard;
  /**
   * Told of each signal (a marker, a replayed `brain_feedback`, an
   * extracted fact) whose write was refused, a busy lock or a store
   * failure: the capture then counts it in the audit row
   * (`writes_refused`), does not count the signal as created, and goes on
   * to the rest of the event (the lifecycle log, the audit). The session
   * capture hook passes the fail-open write counter here. Absent, a
   * refused marker write throws out of the capture as before.
   */
  readonly onWriteRefused?: (error: unknown) => void;
  /**
   * The id of the event in the outbox, which captures it again until it is
   * stored (`./lifecycle/capture-event.ts`). With it the lifecycle line
   * carries the id, an event that is recorded already is not recorded
   * twice, every part tells a refused write, and the result says `refused`,
   * `line` and `resumed`. Absent, for a caller that captures an event once,
   * nothing of that happens and the options below but `suppressed` mean
   * nothing.
   */
  readonly eventId?: string;
  /** For an end: a later event of the session waits that is no end. */
  readonly resumed?: boolean;
  /** For an end: the size of the transcript when it fired, when it had one. */
  readonly transcriptBytes?: number;
  /** For an end: the times (ms) of the session's waiting events that are no end. */
  readonly othersAt?: ReadonlyArray<number>;
  /** Half of the outbox or more is taken: a vault that is not the bound one fails the event. */
  readonly crowded?: boolean;
  /**
   * What the boundary said of the message when it was received. The text of
   * an entry may be shorter than the message, so it is not judged again.
   */
  readonly suppressed?: boolean;
  /** The project of the payload's folder when the event happened, for a folder that is gone since. */
  readonly goneProject?: GoneProject;
}

export interface CaptureSessionLifecycleResult {
  readonly event: string;
  readonly session_id?: string;
  /**
   * Host-assigned id of the delegated sub-agent this event closed. Present
   * only on `SubagentStop`, so a flat session's result shape is unchanged.
   */
  readonly agent_id?: string;
  readonly signals_created: number;
  readonly signals_deduped: number;
  readonly tool_replays: number;
  /**
   * Tool calls this event declined to replay because the host reported
   * them as failed. Absent when nothing was declined, so a run with
   * nothing to report keeps its previous shape and a real zero stays
   * distinguishable from a silent skip.
   */
  readonly tool_calls_failed?: number;
  readonly malformed: number;
  /** Capture-boundary verdict for this event (Memory Integrity Suite). */
  readonly boundary_decision: SessionCaptureDecision;
  /** Messages whose text was suppressed before any extraction. */
  readonly suppressed_messages: number;
  readonly facts_extracted: number;
  readonly facts_deduped: number;
  /**
   * Where the audit row landed: the week shard, or the store ledger's
   * name once switched. Absent when a fail-open store write did not land.
   */
  readonly audit_path?: string;
  readonly log_path?: string;
  /**
   * True when the host marked this SessionEnd as interrupted
   * (SIGHUP/SIGTERM/force-quit/restart-drain). Absent for a clean close so
   * the pre-interrupt result shape stays byte-identical (t_c181f92b).
   */
  readonly interrupted?: boolean;
  /**
   * Whether the pre-restart transcript could be consumed on an interrupted
   * close. Absent unless `interrupted` is set; `false` when the transcript
   * was missing/unreadable/empty rather than silently coerced to a clean close.
   */
  readonly transcript_consumed?: boolean;
  /** True when a SessionEnd event cleared that session's bound focus. */
  readonly focus_cleared?: boolean;
  /** Path of the handoff note a SessionEnd event produced (gated). */
  readonly handoff_path?: string;
  /**
   * Session lineage when the session is part of a compression chain
   * (continuity-hygiene-freshness suite). Absent for flat sessions so
   * the pre-lineage result shape stays byte-identical.
   */
  readonly lineage?: SessionLineage;
  /**
   * Only for an event with an id: at least one part was refused for a cause
   * that passes, so the event is to be captured again. The line is then
   * missing, unless the transcript path was the part refused: it is kept
   * after the line.
   */
  readonly refused?: boolean;
  /** Only for an event with an id: whether this capture wrote its lifecycle line. */
  readonly line?: "written" | "none";
  /**
   * Why nothing was written of an event with an id: its own line stands
   * (`event`), or it is the second firing of an end that is recorded
   * (`end`).
   */
  readonly recorded?: "event" | "end";
  /** Only for an event with an id: the session, or another of its launcher's name, runs again. */
  readonly resumed?: boolean;
}

interface NormalizedPayload {
  readonly event: string;
  readonly sessionId?: string;
  readonly transcriptPath?: string;
  readonly promptText?: string;
  readonly toolName?: string;
  readonly toolInput?: unknown;
  /**
   * What the host reported the tool call returned. Declared on the hook
   * payload since the grok adapter landed and lifted past here until
   * v1.49.0, which meant a `brain_feedback` call the host REFUSED was
   * still replayed into a signal - a record for a write that never
   * happened. Read only through {@link isToolResponseError}; the response
   * body itself never reaches disk.
   */
  readonly toolResponse?: unknown;
  readonly cwd?: string;
  /** What names the project in place of {@link cwd}, whose folder is gone. */
  readonly goneProject?: GoneProject;
  /**
   * Host-assigned id of the sub-agent an event belongs to. A compaction fires
   * `SubagentStop` too, for the agent that wrote the summary, with an id no
   * start announced: a count of ends must match them with the starts it saw.
   * Its sibling `agent_transcript_path` is deliberately NOT lifted: it is
   * a machine-local host path, this vault syncs between devices, and the
   * sub-agent's turns reach memory through `o2b brain import-session`,
   * which reads the sidechain flag and the id off the transcript itself.
   */
  readonly agentId?: string;
  readonly parentSessionId?: string;
  readonly rootSessionId?: string;
  readonly compressionDepth?: number;
  /** SessionStart discriminator (`startup|resume|clear|compact`). */
  readonly sessionStartSource?: string;
  /** Declared work id the host named (`work_id`), if any. Unit 9. */
  readonly workId?: string;
  /** Declared lane the host named (`lane_id`), if any. Unit 9. */
  readonly laneId?: string;
  /**
   * Host flag: this SessionEnd was an interrupted close
   * (SIGHUP/SIGTERM/force-quit/restart-drain). Absent by default; only
   * `true` is honoured so an omitted field is byte-identical (t_c181f92b).
   */
  readonly interrupted?: boolean;
  readonly malformed: number;
}

/**
 * Whether a hook payload's tool is `brain_feedback`: the bare name, or
 * the name a host gives an MCP tool by prefixing its server
 * (`mcp__<server>__brain_feedback` in Claude Code and Codex,
 * `<server>__brain_feedback` in Grok). A payload from a real host carries
 * the prefixed name, so a bare comparison never replayed a live call.
 */
export function isBrainFeedbackToolName(name: string | undefined): boolean {
  return (
    name !== undefined &&
    (name === BRAIN_FEEDBACK_TOOL || name.endsWith(`__${BRAIN_FEEDBACK_TOOL}`))
  );
}

const BRAIN_FEEDBACK_TOOL = "brain_feedback";

/**
 * The ambient guardrails of `vault` as the fact router takes them, read
 * through the settings group of a policy handle opened at this point
 * (`loadGuardrailsConfigSafe`: the defaults when the settings file is
 * absent, the named error when it cannot be read).
 */
async function ambientGuardrails(
  vault: string,
  configPath: string,
): Promise<{ readonly ambientWriteback: boolean; readonly ambientTtlDays: number }> {
  const { openPolicy } = await import("./policy/index.ts");
  const policy = openPolicy({ vault, configPath });
  try {
    const guardrails = (await policy.settings()).loadGuardrailsConfigSafe(vault, configPath);
    return {
      ambientWriteback: guardrails.ambient_writeback,
      ambientTtlDays: guardrails.ambient_ttl_days,
    };
  } finally {
    policy.close();
  }
}

/**
 * Whether capturing this event may need the signal dedup index - the
 * one step whose cost grows with the vault: a read and a frontmatter
 * parse of every `Brain/inbox/sig-*.md` and `processed/sig-*.md`. On a
 * WSL 9p mount of a Windows drive with ~4k signals that walk measured
 * 9-12 s, past the 10 s host timeout, and it is synchronous, so the
 * in-process ceiling timer cannot interrupt it either.
 *
 * Deliberately an OVER-approximation, pure and cheap (no I/O): a prompt
 * that carries a feedback marker or any extractable fact (a URL, an
 * e-mail, a unit-bound quantity such as `80%`), a replayed
 * `brain_feedback` call, and an interrupted SessionEnd (whose transcript
 * is re-extracted). The capture boundary may still suppress the text
 * later; deferring an event that turns out to write nothing costs only
 * a background process.
 */
export function lifecycleEventNeedsDedup(payload: unknown, markers: CaptureMarkersPort): boolean {
  requirePolicyOperations(markers, CAPTURE_MARKER_MEMBERS, "lifecycleEventNeedsDedup");
  const normalized = normalizePayload(payload);
  if (isBrainFeedbackToolName(normalized.toolName)) return true;
  if (normalized.event === "SessionEnd" && normalized.interrupted === true) return true;
  const text = normalized.promptText;
  if (text === undefined) return false;
  if (markers.discoverMarkersDetailed(text).markers.some(markers.isFeedbackMarker)) return true;
  return extractFacts(text).length > 0;
}

/** The members the marker scan of an event reads. */
const CAPTURE_MARKER_MEMBERS = Object.freeze([
  "discoverMarkersDetailed",
  "isFeedbackMarker",
] as const satisfies ReadonlyArray<keyof CaptureMarkersPort>);

/** The members a capture reads in its boundary, through the signal writer and for its markers. */
const CAPTURE_POLICY_MEMBERS = Object.freeze([
  ...CAPTURE_MARKER_MEMBERS,
  "loadBrainConfigDetailedAt",
  "loadPermissionsDocumentFor",
  "resolveWriteApprovalLane",
  "appendDecisionLedger",
] as const satisfies ReadonlyArray<keyof SessionCapturePolicy>);

export async function captureSessionLifecycleEvent(
  vault: string,
  payload: unknown,
  opts: CaptureSessionLifecycleOptions,
): Promise<CaptureSessionLifecycleResult> {
  // The capture steps below are fail-soft: a missing operation refuses the call instead.
  requirePolicyOperations(opts?.policy, CAPTURE_POLICY_MEMBERS, "captureSessionLifecycleEvent");
  requireDeviceIdReader(opts.readDeviceId, "captureSessionLifecycleEvent");
  // Every step, also after an await, follows the given configuration.
  return await withConfigFile(opts.configPath, async () => {
    const { eventId } = opts;
    if (eventId === undefined || opts.dryRun === true) return captureEvent(vault, payload, opts);
    const now = opts.now ?? new Date();
    const normalized = normalizePayload(payload);
    const options = { ...opts, eventId, now };
    const { captureNamedEvent } = await import("./lifecycle/capture-event.ts");
    return await captureNamedEvent({
      vault,
      sessionId: normalized.sessionId,
      writerSession: writerOrigin({ env: opts.env }).writerSession,
      now,
      options,
      nothing: nothingCaptured(normalized, "capture"),
      capture: (event) => captureEvent(vault, payload, options, event),
      recordPath: (event) => recordTranscriptPath(vault, normalized, now, opts.configPath, event),
    });
  });
}

/** The result of an event of which nothing was written. */
function nothingCaptured(
  normalized: NormalizedPayload,
  decision: SessionCaptureDecision,
): CaptureSessionLifecycleResult {
  return {
    event: normalized.event,
    ...(normalized.sessionId ? { session_id: normalized.sessionId } : {}),
    signals_created: 0,
    signals_deduped: 0,
    tool_replays: 0,
    malformed: normalized.malformed,
    boundary_decision: decision,
    suppressed_messages: 0,
    facts_extracted: 0,
    facts_deduped: 0,
  };
}

async function captureEvent(
  vault: string,
  payload: unknown,
  opts: CaptureSessionLifecycleOptions,
  event?: EventCapture,
): Promise<CaptureSessionLifecycleResult> {
  const {
    PACK_STAMP_READ_MEMBERS,
    SEARCH_CONFIG_MEMBERS,
    resolveSearchConfig,
    sessionFocusPath,
    clearSessionFocus,
  } = await (
    await import("../search/index.ts")
  )
    .openSearch()
    .groups("config", "focus", "packStamp");
  requirePolicyOperations(opts.stampReads, PACK_STAMP_READ_MEMBERS, "captureSessionLifecycleEvent");
  requirePolicyOperations(
    opts.searchOperations,
    SEARCH_CONFIG_MEMBERS.always,
    "captureSessionLifecycleEvent",
  );
  const now = opts.now ?? new Date();
  const { goneProject } = opts;
  const normalized = { ...normalizePayload(payload), ...(goneProject ? { goneProject } : {}) };
  // The dedup index is a walk of every `Brain/inbox/sig-*.md` (a read and
  // a frontmatter parse per file). On a vault with thousands of signals
  // behind a slow filesystem (WSL's 9p mount of a Windows drive) that walk
  // alone outlasted the UserPromptSubmit hook's host timeout, and it ran
  // for every prompt although almost none carries a marker or a fact.
  // So it is built on first USE - when there is a signal to dedup - and
  // shared by every capture in this event after that. An event that may
  // need it (see `lifecycleEventNeedsDedup`) loads it up front with
  // parallel I/O below; the synchronous build here is the fallback for
  // anything that approximation missed.
  const dedupOpts = opts.safeguard !== undefined ? { safeguard: opts.safeguard } : {};
  let dedup: Map<string, DedupIndexEntry> | undefined;
  const ensureDedup: DedupSource = () => {
    dedup ??= buildDedupIndex(vault, dedupOpts);
    return dedup;
  };
  // Signal writes refused on a fail-open caller (`onWriteRefused`), kept
  // out of `counters` so the audit row's shape changes only when there is
  // one to report.
  const refused = { writes: 0 };
  const onRefused =
    opts.onWriteRefused === undefined && event === undefined
      ? undefined
      : (err: unknown): void => {
          refused.writes++;
          event?.tell(err);
          try {
            opts.onWriteRefused?.(err);
          } catch {
            // the count is diagnostics
          }
        };
  const counters = {
    signals_created: 0,
    signals_deduped: 0,
    tool_replays: 0,
    malformed: normalized.malformed,
    suppressed_messages: 0,
    facts_extracted: 0,
    facts_deduped: 0,
  };

  // Capture boundary (Memory Integrity Suite): classify FIRST, before
  // any extraction. Ignored sessions produce nothing but the audit
  // row; stateless sessions read but never write; suppressed message
  // text never reaches marker or fact extraction.
  // A dream session records nothing (design D2 of `dream-launched-agent`):
  // the marker of the process, or a session whose first user message is
  // the session line. Nothing at all is written, not even the audit row.
  if (
    insideDreamSession(process.env) ||
    beginsWithDreamSessionLine(normalized.promptText) ||
    (await isDreamSessionTranscript(normalized.transcriptPath))
  ) {
    return nothingCaptured(normalized, "ignore");
  }
  const boundary = buildCaptureBoundary(
    vault,
    { platformDirsEnv: opts.platformDirsEnv, policy: opts.policy },
    opts.configPath,
  );
  // Not the person's exclusion: the event waits until the settings can be read.
  if (event !== undefined && boundary.closed) {
    event.tell(new BrainSettingsUnreadableError(boundary.warnings.join("; "), null));
    return nothingCaptured(normalized, "ignore");
  }
  const decision = boundary.sessionDecision(normalized.sessionId, normalized.transcriptPath);
  const mayWrite = decision === "capture";
  if ((mayWrite || opts.dryRun === true) && lifecycleEventNeedsDedup(payload, opts.policy)) {
    dedup = await loadDedupIndex(vault, dedupOpts);
  }

  // Delegation boundary (t_0c6f31ee): an event of a sub-agent carries its
  // parent's session id - so without a distinct identity here the dispatched
  // worker's observation reads as the orchestrator's own and the roster cannot
  // tell them apart. An event that names none resolves to `opts.agent`.
  const capturingAgent =
    normalized.agentId !== undefined
      ? delegatedAgentName(opts.agent, normalized.agentId)
      : opts.agent;
  const closed = (): boolean => event?.closed() === true;
  const captureOpts: SignalCaptureOptions = {
    ...opts,
    stopped: closed,
    agent: capturingAgent,
    ...(onRefused === undefined ? {} : { onWriteRefused: onRefused }),
  };

  // Session lineage (continuity-hygiene-freshness): resolve BEFORE
  // recording this session's own ledger observation - the crutch
  // treats prior unlinked history as proof of a parallel session.
  // Read-only resolution runs for every session; the ledger only
  // grows for captured, non-dry runs. Fail-soft throughout.
  let lineage: SessionLineage | undefined;
  /** Continuations that were available and REFUSED. */
  const lineageNotices: DegradationNotice[] = [];
  /**
   * Observations that were made and NOT APPENDED. Kept apart from the
   * abstentions above because they are opposite findings: one says the
   * resolver declined to link, the other says the history the resolver
   * will read next time is missing a line.
   */
  const lineageDrops: DegradationNotice[] = [];
  /** The working state this event was observed in; the handoff records it. */
  let workspace: GitWorkspaceIdentity | null = null;
  if (normalized.sessionId !== undefined) {
    try {
      // Unit C: probe the working state ONCE per lifecycle event, at
      // the capture boundary, so the resolver below stays a pure
      // function of its inputs. Two bounded git invocations; a
      // directory outside any repository attests nothing and costs one
      // failed spawn.
      workspace = normalized.cwd !== undefined ? readGitWorkspaceIdentity(normalized.cwd) : null;
      // Unit 9: source the DECLARED work identity here for the same
      // reason the git probe lives here - resolution stays a pure
      // function of its inputs. Absent when nothing declares one, which
      // leaves every rung below exactly as it was.
      const identity = resolveWorkIdentity({
        vault,
        readConfigData: () => discoverConfig(opts.configPath).data,
        ...(normalized.workId !== undefined ? { payloadWorkId: normalized.workId } : {}),
        ...(normalized.laneId !== undefined ? { payloadLaneId: normalized.laneId } : {}),
        ...(normalized.cwd !== undefined ? { worktree: normalized.cwd } : {}),
        // The same clock the resolver below runs on: the marker rung is
        // the one rung with a freshness bound, and it must age against
        // this event's instant, not against a second reading of the wall
        // clock.
        nowMs: now.getTime(),
      });
      const resolution = resolveSessionLineageDetailed(
        {
          sessionId: normalized.sessionId,
          ...(normalized.parentSessionId !== undefined
            ? { parentSessionId: normalized.parentSessionId }
            : {}),
          ...(normalized.rootSessionId !== undefined
            ? { rootSessionId: normalized.rootSessionId }
            : {}),
          ...(normalized.compressionDepth !== undefined
            ? { compressionDepth: normalized.compressionDepth }
            : {}),
          ...(normalized.cwd !== undefined ? { cwd: normalized.cwd } : {}),
          ...(workspace !== null ? { workspace } : {}),
          ...(identity?.workId !== undefined ? { workId: identity.workId } : {}),
          ...(identity?.laneId !== undefined ? { laneId: identity.laneId } : {}),
        },
        {
          ledger: readLineageLedger(vault, { configPath: opts.configPath }),
          // Unit C / block C: a session whose observation the writer
          // lock refused has history the ledger cannot show. Without
          // this the crutch reads it as brand new and stitches it onto
          // an unrelated parallel session in the same directory.
          gapSessionIds: lineageGapSessionIds(vault, { configPath: opts.configPath }),
          nowMs: now.getTime(),
          notices: lineageNotices,
        },
      );
      lineage = resolution.lineage;
      if (mayWrite && !opts.dryRun) {
        // The return value carries a NAMED gap when the observation was
        // not appended. Discarding it - which this call site did, as a
        // bare statement - restored the silent failure the widened
        // return type exists to remove: the same audit record that
        // reports a refused continuation can report a lost observation,
        // and the two are the same class of finding.
        const recorded = recordLineageObservation(
          vault,
          {
            sessionId: normalized.sessionId,
            at: now.toISOString(),
            ...(normalized.cwd !== undefined ? { cwd: normalized.cwd } : {}),
            event: normalized.event,
            ...(isCompressionEvidenceEvent(normalized.event, normalized.sessionStartSource)
              ? { compressionEvidence: true }
              : {}),
            ...(lineage.source !== "flat" ? { lineage } : {}),
            ...(workspace !== null ? { workspace } : {}),
            ...(identity?.workId !== undefined ? { workId: identity.workId } : {}),
            ...(identity?.laneId !== undefined ? { laneId: identity.laneId } : {}),
          },
          { configPath: opts.configPath },
        );
        if (recorded.notice !== undefined) lineageDrops.push(recorded.notice);
        recordWorktreeIdentityMarker(vault, normalized.cwd, identity, now.getTime());
      }
    } catch {
      lineage = undefined; // lineage is an enhancement, never a blocker
    }
  }
  const chainLineage = lineage !== undefined && lineage.source !== "flat" ? lineage : undefined;

  let promptText = normalized.promptText;
  const suppressed =
    opts.suppressed ?? (promptText !== undefined && boundary.suppressMessage(promptText));
  if (mayWrite && suppressed) {
    counters.suppressed_messages++;
    promptText = undefined;
  }
  // The boundary judged the prompt as it was received; what is kept from it
  // is the person's words, without the blocks of the host and without secrets.
  if (promptText !== undefined) promptText = minedPrompt(promptText) ?? undefined;

  if (mayWrite && promptText !== undefined) {
    captureMarkers(vault, normalized, promptText, captureOpts, now, ensureDedup, counters);
    // Fact extraction runs strictly AFTER the boundary: only captured,
    // unsuppressed user text reaches the pattern table.
    const facts = extractFacts(promptText);
    if (facts.length > 0 && !closed()) {
      const routed = routeExtractedFacts(
        vault,
        {
          ...(await ambientGuardrails(vault, opts.configPath)),
          host: FACT_ROUTE_HOST,
          readDeviceId: opts.readDeviceId,
          platformDirsEnv: opts.platformDirsEnv,
          policy: opts.policy,
          warn: opts.warn,
          facts,
          agent: capturingAgent,
          now,
          sessionRef: sessionReference(normalized),
          dedup: ensureDedup(),
          configPath: opts.configPath,
          env: opts.env,
          ...(opts.dryRun ? { dryRun: true } : {}),
          ...(onRefused === undefined ? {} : { onWriteRefused: onRefused }),
          ...(event === undefined ? {} : { onLogRefused: event.tell }),
          stopped: closed,
        },
        opts.configPath,
      );
      counters.facts_extracted += routed.created;
      counters.facts_deduped += routed.deduped;
    }
  }

  // A call the host reported as FAILED is not replayed: `brain_feedback`
  // refused to write, and replaying its input would mint the very record
  // the tool declined to create. The decline is counted rather than
  // swallowed, so a run that dropped something says so.
  let toolCallsFailed = 0;
  if (mayWrite && isBrainFeedbackToolName(normalized.toolName)) {
    // Only a replayed call reads its response, so no other event loads the reader.
    const { isToolResponseError } = await import("./tool-outcome.ts");
    if (isToolResponseError(normalized.toolResponse)) {
      toolCallsFailed++;
    } else {
      await captureToolFeedback(vault, normalized, captureOpts, now, ensureDedup, counters);
    }
  }

  // Session-scoped focus lifecycle (Agent Surface Suite, t_5b478e47):
  // a finished session's bound focus must not leak into the next one.
  // Deliberately NOT gated on the capture boundary (unlike the handoff
  // below): removing the session's own steering state is cleanup, not
  // memory capture, so it applies even for stateless sessions.
  // Fail-soft - focus cleanup can never block lifecycle capture. A session
  // that was resumed keeps it until its next end.
  let focusCleared = false;
  if (
    normalized.event === "SessionEnd" &&
    normalized.sessionId !== undefined &&
    !opts.dryRun &&
    event?.resumed !== true &&
    !closed()
  ) {
    try {
      const searchConfig = resolveSearchConfig({
        configPath: opts.configPath,
        vault,
        protectToOwner: opts.protectToOwner,
        searchOperations: opts.searchOperations,
        platformDirsEnv: opts.platformDirsEnv,
      });
      // Clear by file presence, not by activity: an already-expired
      // focus file is still stale state worth removing.
      if (existsSync(sessionFocusPath(searchConfig, normalized.sessionId))) {
        clearSessionFocus(searchConfig, normalized.sessionId);
        focusCleared = true;
      }
    } catch (e) {
      if (e instanceof MissingOperationError) throw e;
      // Lifecycle capture must survive a broken search config.
      event?.tell(e);
    }
  }

  // Interrupted-session capture (t_c181f92b): when the host flushes an
  // in-flight transcript on SIGHUP/SIGTERM/force-quit/restart-drain and fires
  // SessionEnd with interrupted=true, the in-flight user turns may never have
  // reached per-turn capture. Consume the persisted pre-restart transcript so
  // those turns reach the SAME marker/fact extraction as a live prompt. Only
  // user-authored turns are extracted (matching the fact-extract carve-out -
  // bare assistant output is never auto-captured). Double-counting on resume
  // is prevented by the existing content-keyed dedupe seams (signal
  // dedup_hash + fact dedup index), so re-reading the same turns on a later
  // close suppresses them. Honest: when the transcript cannot be consumed,
  // transcript_consumed is recorded false rather than coerced to a clean
  // close. Fail-soft - a bad transcript never blocks lifecycle capture.
  let transcriptConsumed: boolean | undefined;
  if (
    normalized.event === "SessionEnd" &&
    normalized.interrupted === true &&
    mayWrite &&
    !opts.dryRun
  ) {
    transcriptConsumed = false;
    if (normalized.transcriptPath !== undefined) {
      try {
        const turns = await readTranscriptTurns(normalized.transcriptPath);
        for (const turn of turns) {
          if (closed()) break;
          if (turn.role !== "user" || turn.text === undefined) continue;
          if (boundary.suppressMessage(turn.text)) {
            counters.suppressed_messages++;
            continue;
          }
          const kept = minedWords(turn);
          if (kept === null) continue;
          captureMarkers(vault, normalized, kept, captureOpts, now, ensureDedup, counters);
          if (closed()) break;
          const facts = extractFacts(kept);
          if (facts.length === 0) continue;
          const routed = routeExtractedFacts(
            vault,
            {
              ...(await ambientGuardrails(vault, opts.configPath)),
              host: FACT_ROUTE_HOST,
              readDeviceId: opts.readDeviceId,
              platformDirsEnv: opts.platformDirsEnv,
              warn: opts.warn,
              policy: opts.policy,
              facts,
              agent: capturingAgent,
              now,
              sessionRef: sessionReference(normalized),
              dedup: ensureDedup(),
              configPath: opts.configPath,
              env: opts.env,
              ...(onRefused === undefined ? {} : { onWriteRefused: onRefused }),
              ...(event === undefined ? {} : { onLogRefused: event.tell }),
              stopped: closed,
            },
            opts.configPath,
          );
          counters.facts_extracted += routed.created;
          counters.facts_deduped += routed.deduped;
        }
        transcriptConsumed = turns.length > 0;
      } catch (e) {
        // A malformed/unreadable transcript is surfaced honestly (false),
        // never raised into the host.
        event?.tell(e);
        transcriptConsumed = false;
      }
    }
  }

  // Handoff note on SessionEnd (Agent Surface Suite, t_28afa4d2):
  // gated by the session_handoff config key (default off) and the
  // capture boundary; reads the recorded transcript through the
  // session adapters. Fail-soft like the rest of lifecycle capture.
  let handoffPath: string | undefined;
  if (
    normalized.event === "SessionEnd" &&
    normalized.transcriptPath !== undefined &&
    mayWrite &&
    !opts.dryRun &&
    !closed() &&
    resolveSessionHandoff()
  ) {
    try {
      const { project } = recordOriginOf(
        normalized.goneProject ?? normalized.cwd,
        vault,
        null,
        callerLinkConfigPaths(),
      );
      const written = await writeHandoffNoteFromTranscript(vault, normalized, capturingAgent, now, {
        ...(project !== undefined ? { project } : {}),
        workspace: checkoutStateOf(workspace, {
          project: project ?? null,
          device: opts.readDeviceId(),
        }),
      });
      handoffPath = written?.path;
    } catch (e) {
      // A malformed transcript never blocks lifecycle capture.
      event?.tell(e);
    }
  }

  // The line below says that all of the event is stored, and the rows beside
  // it only explain: after a refusal none is written, and the repeat of the
  // event writes them once.
  if (event?.held() === true) return nothingCaptured(normalized, decision);

  // Anticipatory context cache (continuity-hygiene-freshness,
  // t_4cee9df5): piggyback on events that already fire - no daemon, no
  // watcher. TTL debounce lives inside the refresh; suppressed prompt
  // text never reaches the cache (promptText is already cleared above).
  if (
    mayWrite &&
    !opts.dryRun &&
    normalized.sessionId !== undefined &&
    (normalized.event === "UserPromptSubmit" || normalized.event === "PostToolUse")
  ) {
    try {
      const { refreshAnticipatoryCache } = await import("../delivery/anticipatory-cache.ts");
      await refreshAnticipatoryCache(
        vault,
        {
          sessionId: normalized.sessionId,
          ...(promptText !== undefined ? { signalText: promptText } : {}),
          now,
          // The time of an event that waited is in the past for the cache.
          ...(event === undefined ? {} : { queued: true as const }),
          stampReads: opts.stampReads,
          searchOperations: opts.searchOperations,
          protectToOwner: opts.protectToOwner,
          platformDirsEnv: opts.platformDirsEnv,
        },
        opts.configPath,
      );
    } catch (e) {
      if (e instanceof MissingOperationError) throw e;
      // The cache is an enhancement, never a capture blocker.
    }
  }

  let logPath: string | undefined;
  if (mayWrite && !opts.dryRun) {
    logPath = appendLifecycleLog(vault, normalized, capturingAgent, now, counters, opts, event);
    if (event?.held() === true) return nothingCaptured(normalized, decision);
    // Dedup observability (Unit F): persist the exact-hash drop counts
    // this event produced, keyed by the session being re-ingested.
    // Signals and facts are one count - both are items this event tried
    // to ingest and dropped on a sha-256 collision.
    emitIngestDedupReport(vault, {
      surface: "session_lifecycle",
      sources: [
        {
          ref: normalized.sessionId ?? UNKNOWN_SESSION_REF,
          exactDeduped: counters.signals_deduped + counters.facts_deduped,
        },
      ],
      createdAt: now.toISOString(),
    });
  }

  const auditPath = appendAuditRecord(
    join(brainDirsForWrite(vault).log, SESSION_LIFECYCLE_AUDIT_DIR),
    {
      timestamp: now.toISOString(),
      actor: capturingAgent,
      action: "session_lifecycle_capture",
      target: "Brain/session-lifecycle",
      ok: true,
      details: {
        event: normalized.event,
        ...(normalized.sessionId ? { session_id: normalized.sessionId } : {}),
        ...(normalized.agentId ? { agent_id: normalized.agentId } : {}),
        ...(toolCallsFailed > 0 ? { tool_calls_failed: toolCallsFailed } : {}),
        ...(refused.writes > 0 ? { writes_refused: refused.writes } : {}),
        dry_run: opts.dryRun === true,
        boundary_decision: decision,
        ...(normalized.interrupted === true ? { interrupted: true } : {}),
        ...(transcriptConsumed !== undefined ? { transcript_consumed: transcriptConsumed } : {}),
        ...(chainLineage !== undefined
          ? {
              lineage_root: chainLineage.rootId,
              ...(chainLineage.parentId !== null ? { lineage_parent: chainLineage.parentId } : {}),
              lineage_depth: chainLineage.depth,
              lineage_source: chainLineage.source,
            }
          : {}),
        // Unit C: a continuation that was AVAILABLE and refused. Absent
        // on the ordinary flat path, so a session with nothing to link to
        // keeps its previous audit shape exactly.
        ...(lineageNotices.length > 0
          ? { lineage_abstained: lineageNotices.map(formatDegradationNotice) }
          : {}),
        // Block C: the observation this event tried to record and could
        // not. Absent on every successful append, so the ordinary audit
        // shape is unchanged.
        ...(lineageDrops.length > 0
          ? { lineage_dropped: lineageDrops.map(formatDegradationNotice) }
          : {}),
        ...counters,
      },
    },
    vault,
    // A hook path: a store-only failure is counted device-locally and the
    // capture goes on (design D14 item 1).
    { failOpen: true },
  );

  // After the session's lifecycle record above, which the dream asks for
  // before it offers an entry (review round 2, finding 11).
  if (mayWrite && !opts.dryRun) {
    await recordTranscriptPath(vault, normalized, now, opts.configPath, event);
  }

  return {
    event: normalized.event,
    ...(normalized.sessionId ? { session_id: normalized.sessionId } : {}),
    ...(normalized.agentId ? { agent_id: normalized.agentId } : {}),
    signals_created: counters.signals_created,
    signals_deduped: counters.signals_deduped,
    tool_replays: counters.tool_replays,
    ...(toolCallsFailed > 0 ? { tool_calls_failed: toolCallsFailed } : {}),
    malformed: counters.malformed,
    boundary_decision: decision,
    suppressed_messages: counters.suppressed_messages,
    facts_extracted: counters.facts_extracted,
    facts_deduped: counters.facts_deduped,
    ...(auditPath !== "" ? { audit_path: auditPath } : {}),
    ...(logPath ? { log_path: logPath } : {}),
    ...(normalized.interrupted === true ? { interrupted: true } : {}),
    ...(transcriptConsumed !== undefined ? { transcript_consumed: transcriptConsumed } : {}),
    ...(focusCleared ? { focus_cleared: true } : {}),
    ...(handoffPath !== undefined ? { handoff_path: handoffPath } : {}),
    ...(chainLineage !== undefined ? { lineage: chainLineage } : {}),
  };
}

/**
 * Keep the transcript path the hook was handed (change session-log-profiles,
 * design D5): per session, in the device-local index of the configured
 * store's board, so a log no declared root covers is still found by the
 * dream. A cache the hooks learn again, and fail-soft: a store that cannot be
 * opened, a lock that is busy, a board lost in between or a write past its
 * one deadline costs the capture nothing; an event with an id is captured
 * again for it. The board is loaded here, since many events name no
 * transcript.
 */
async function recordTranscriptPath(
  vault: string,
  { sessionId, transcriptPath }: NormalizedPayload,
  now: Date,
  configPath: string,
  event: EventCapture | undefined,
): Promise<void> {
  if (sessionId === undefined || transcriptPath === undefined || !isAbsolute(transcriptPath)) {
    return;
  }
  try {
    const { boardStoreLook } = await import("../maintenance/board-store.ts");
    const { boardHeld, boardStillHeld, configuredBoardStore } = await import("../board/read.ts");
    const { readSessionPaths, recordSessionTranscriptPath } =
      await import("../board/session-paths.ts");
    const store = configuredBoardStore(boardStoreLook(configPath));
    if (store === null || !boardHeld(store)) return;
    const home = { storeId: store.storeId, storeRoot: store.root, vault, view: VIEW_TARGET_HOST };
    // Under the index's lock the board is asked again before the rename,
    // from the disk (the handle above names the partitions it was made
    // with, and a leave or a loss may have run since); the lock's wait, its
    // holder record and the publication share one short deadline, past which
    // the write is skipped: a hook never waits for it (review round 1,
    // finding 3; round 2, finding 15).
    const record = (): boolean =>
      recordSessionTranscriptPath(home, sessionId, transcriptPath, now, {
        held: () => boardStillHeld(store),
      });
    if (event === undefined) {
      record();
    } else {
      const stands = (): boolean =>
        readSessionPaths(home).sessions[sessionId]?.path === transcriptPath;
      event.keepPath(home, record, stands);
    }
  } catch (err) {
    // Never a capture blocker: the index is a cache.
    event?.tell(err);
  }
}

/**
 * Persist a live declaration as this worktree's marker (Unit 9), so the
 * next session here resolves the same work item even when its host says
 * nothing. Only a declaration that came from the payload or the
 * environment is written: re-writing what the marker itself supplied
 * would be a read echoed back as a write.
 *
 * Fail-soft in its own right, like the anticipatory cache below it - the
 * marker is a convenience for a LATER session, and a state directory
 * that cannot be written must not cost this one its capture.
 *
 * Skipping the marker-sourced case is also what gives the marker rung's
 * freshness bound its meaning: the recorded instant is the last time
 * something ACTUALLY declared this identity, so an inherited one cannot
 * keep refreshing itself and stay live forever.
 */
function recordWorktreeIdentityMarker(
  vault: string,
  worktree: string | undefined,
  identity: ReturnType<typeof resolveWorkIdentity>,
  nowMs: number,
): void {
  if (worktree === undefined || identity === null) return;
  if (identity.source === WORK_IDENTITY_SOURCE.marker) return;
  try {
    recordWorkIdentityMarker(vault, worktree, identity, { nowMs });
  } catch {
    // The marker is an enhancement, never a capture blocker.
  }
}

/** A turn as the handoff note quotes it: a user turn with the person's words only. */
function asMined(turn: SessionTurn): SessionTurn {
  if (turn.role !== "user" || turn.text === undefined) return turn;
  const { text: _received, ...rest } = turn;
  const words = minedWords(turn);
  return words === null ? rest : { ...rest, text: words };
}

/**
 * Read the recorded transcript via the session adapters and write a
 * handoff note. Trust model: `transcript_path` is produced by the host
 * runtime itself (Claude Code / Hermes hand their own transcript path
 * to their own hook); it is not user-typed input, which is why no
 * inside-vault check applies - transcripts live in host directories.
 */
async function writeHandoffNoteFromTranscript(
  vault: string,
  normalized: NormalizedPayload,
  agent: string,
  now: Date,
  place: Pick<WriteHandoffNoteInput, "project" | "workspace">,
): Promise<HandoffNoteResult | null> {
  const path = normalized.transcriptPath!;
  const turns = await readTranscriptTurns(path);
  if (turns.length === 0) return null;
  const { writeHandoffNote } = await import("../delivery/handoff.ts");
  return writeHandoffNote(vault, {
    turns: turns.map(asMined),
    sessionId: normalized.sessionId ?? basename(path),
    agent,
    now,
    sourcePaths: [path],
    ...place,
  });
}

/**
 * Read a recorded transcript through the session adapters. Returns an empty
 * array (never throws) when the path is missing, unrecognised, or empty - the
 * callers treat "no turns" as "nothing to consume". Trust model matches
 * {@link writeHandoffNoteFromTranscript}: the path is host-produced, not
 * user-typed, so no inside-vault check applies.
 */
async function readTranscriptTurns(path: string): Promise<SessionTurn[]> {
  try {
    if (!existsSync(path)) return [];
    const adapter = detectAdapterFromHead(readSessionDetectHead(path));
    if (adapter === null) return [];
    const turns: SessionTurn[] = [];
    for await (const turn of adapter.iterate(path)) turns.push(turn);
    return turns;
  } catch {
    return [];
  }
}

/**
 * Whether a person typed a request in the transcript at `path`; the reading
 * stops at the first one. `false` for a transcript that is gone, and for a
 * host whose transcripts do not say who wrote a prompt. A first line no
 * adapter knows is read as Claude Code's, whose files begin in many ways.
 */
export async function holdsTypedRequest(path: string): Promise<boolean> {
  if (!existsSync(path)) return false;
  const adapter = detectAdapterFromHead(readSessionDetectHead(path));
  if (adapter !== null && adapter.readOn === undefined) return false;
  const turns = (adapter ?? getAdapter("claude")).iterate(path);
  for await (const turn of turns) if (turn.typed === true) return true;
  return false;
}

/** Whether a capture reads `payload` as the end of a session. */
export function isSessionEndPayload(payload: unknown): boolean {
  return normalizePayload(payload).event === "SessionEnd";
}

function normalizePayload(payload: unknown): NormalizedPayload {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    return { event: "unknown", malformed: 1 };
  }
  const record = payload as Record<string, unknown>;
  const event =
    readNonEmptyString(record["hook_event_name"]) ??
    readNonEmptyString(record["event"]) ??
    "unknown";
  const sessionId = readNonEmptyString(record["session_id"]);
  const transcriptPath = readNonEmptyString(record["transcript_path"]);
  const cwd = readNonEmptyString(record["cwd"]);
  const parentSessionId = readNonEmptyString(record["parent_session_id"]);
  const rootSessionId = readNonEmptyString(record["root_session_id"]);
  const compressionDepthRaw = record["compression_depth"];
  const compressionDepth =
    typeof compressionDepthRaw === "number" &&
    Number.isInteger(compressionDepthRaw) &&
    compressionDepthRaw >= 0
      ? compressionDepthRaw
      : undefined;
  const sessionStartSource = readNonEmptyString(record["source"]);
  const workId = readNonEmptyString(record["work_id"]);
  const laneId = readNonEmptyString(record["lane_id"]);
  const agentId = readNonEmptyString(record["agent_id"]);
  return {
    event,
    ...(sessionId ? { sessionId } : {}),
    ...(agentId ? { agentId } : {}),
    ...(transcriptPath ? { transcriptPath } : {}),
    ...(cwd ? { cwd } : {}),
    ...(parentSessionId ? { parentSessionId } : {}),
    ...(rootSessionId ? { rootSessionId } : {}),
    ...(compressionDepth !== undefined ? { compressionDepth } : {}),
    ...(sessionStartSource ? { sessionStartSource } : {}),
    ...(workId ? { workId } : {}),
    ...(laneId ? { laneId } : {}),
    ...(record["interrupted"] === true ? { interrupted: true } : {}),
    ...(extractPromptText(record) ? { promptText: extractPromptText(record)! } : {}),
    ...(readNonEmptyString(record["tool_name"])
      ? { toolName: readNonEmptyString(record["tool_name"])! }
      : {}),
    ...("tool_input" in record ? { toolInput: record["tool_input"] } : {}),
    ...("tool_response" in record ? { toolResponse: record["tool_response"] } : {}),
    malformed: 0,
  };
}

function extractPromptText(record: Record<string, unknown>): string | undefined {
  const direct = readNonEmptyString(record["prompt"]);
  if (direct) return direct;
  const message = record["message"];
  if (typeof message === "string" && message.trim().length > 0) return message;
  if (message !== null && typeof message === "object") {
    const content = (message as Record<string, unknown>)["content"];
    if (typeof content === "string" && content.trim().length > 0) return content;
  }
  return undefined;
}

function captureMarkers(
  vault: string,
  payload: NormalizedPayload,
  text: string,
  opts: SignalCaptureOptions,
  now: Date,
  dedup: DedupSource,
  counters: MutableCounters,
): void {
  const discovery = opts.policy.discoverMarkersDetailed(text);
  counters.malformed += discovery.malformed;
  for (const marker of discovery.markers) {
    // Feedback markers only: loop / set markers are never turned into
    // signals here (loops live-derive, set markers apply via write-back).
    if (!opts.policy.isFeedbackMarker(marker)) continue;
    const dedupHash = computeDedupHash({
      topic: marker.topic,
      signal: marker.signal,
      principle: marker.principle,
      ...(marker.scope ? { scope: marker.scope } : {}),
    });
    emitSignal(vault, payload, opts, now, dedup, counters, {
      topic: marker.topic,
      signal: marker.signal,
      principle: marker.principle,
      ...(marker.scope ? { scope: marker.scope } : {}),
      agent: marker.agent ?? opts.agent,
      ...(marker.note ? { raw: marker.note } : {}),
      ...(marker.inPrivateRegion === true ? { visibility: [REMOTE_DENY_VISIBILITY_TOKEN] } : {}),
      dedupHash,
    });
  }
}

async function captureToolFeedback(
  vault: string,
  payload: NormalizedPayload,
  opts: SignalCaptureOptions,
  now: Date,
  dedup: DedupSource,
  counters: MutableCounters,
): Promise<void> {
  const { validateBrainFeedbackInput } = await import("./sessions/validate-feedback.ts");
  const validated = await validateBrainFeedbackInput(stripSignInSecretsIn(payload.toolInput));
  if (!validated.ok) {
    counters.malformed++;
    return;
  }
  counters.tool_replays++;
  const input = validated.value;
  const dedupHash = computeDedupHash({
    topic: input.topic,
    signal: input.signal,
    principle: input.principle,
    ...(input.scope ? { scope: input.scope } : {}),
  });
  emitSignal(vault, payload, opts, now, dedup, counters, {
    topic: input.topic,
    signal: input.signal,
    principle: input.principle,
    ...(input.scope ? { scope: input.scope } : {}),
    agent: input.agent ?? opts.agent,
    ...(input.raw ? { raw: input.raw } : {}),
    dedupHash,
  });
}

/** What the signals of one event are captured with; `stopped` ends their writes ({@link EventCapture.closed}). */
type SignalCaptureOptions = CaptureSessionLifecycleOptions & { readonly stopped: () => boolean };

/** The event's shared dedup index, built on first call (see `ensureDedup`). */
type DedupSource = () => Map<string, DedupIndexEntry>;

interface SignalPayload {
  readonly topic: string;
  readonly signal: "positive" | "negative";
  readonly principle: string;
  readonly scope?: string;
  readonly agent: string;
  readonly raw?: string;
  readonly visibility?: ReadonlyArray<string>;
  readonly dedupHash: string;
}

interface MutableCounters {
  signals_created: number;
  signals_deduped: number;
  tool_replays: number;
  malformed: number;
  suppressed_messages: number;
  facts_extracted: number;
  facts_deduped: number;
}

function emitSignal(
  vault: string,
  payload: NormalizedPayload,
  opts: SignalCaptureOptions,
  now: Date,
  dedup: DedupSource,
  counters: MutableCounters,
  signal: SignalPayload,
): void {
  const index = dedup();
  // The dedup index is vault-wide and its hash leaves the project out, on
  // purpose: an identical observation (topic, sign, principle, scope)
  // captured again in another linked project is not new information for
  // the preference it feeds, and a second signal would count it twice and
  // inflate that preference's confidence. The first project to capture it
  // keeps it; another project's topic planning does not see the repeat.
  if (index.has(signal.dedupHash)) {
    counters.signals_deduped++;
    return;
  }
  if (opts.dryRun || opts.stopped()) return;
  const sessionRef = sessionReference(payload);
  let result: ReturnType<typeof writeSignal>;
  try {
    result = writeSignalFor(
      vault,
      payload,
      now,
      signal,
      sessionRef,
      opts.platformDirsEnv,
      opts.readDeviceId,
      opts.warn,
      opts.policy,
    );
  } catch (err) {
    // A fail-open caller (the hook) counts the refused write and the
    // capture goes on; the signal is not created. Anyone else gets the
    // error, as before.
    if (opts.onWriteRefused === undefined) throw err;
    opts.onWriteRefused(err);
    return;
  }
  index.set(signal.dedupHash, { id: result.id, path: result.path });
  counters.signals_created++;
}

/** The one signal write of {@link emitSignal}. */
function writeSignalFor(
  vault: string,
  payload: NormalizedPayload,
  now: Date,
  signal: SignalPayload,
  sessionRef: string,
  platformDirsEnv: PlatformDirsEnv,
  readDeviceId: DeviceIdReader,
  warn: ((path: string, field: string, message: string) => void) | undefined,
  policy: import("../brain/policy/index.ts").RulePolicyPort,
): ReturnType<typeof writeSignal> {
  return writeSignal(
    vault,
    {
      topic: signal.topic,
      signal: signal.signal,
      agent: signal.agent,
      principle: signal.principle,
      created_at: isoSecond(now),
      date: isoDate(now),
      slug: signal.topic,
      ...(signal.scope ? { scope: signal.scope } : {}),
      ...(signal.visibility ? { visibility: signal.visibility } : {}),
      source: [`[[${sessionRef}]]`],
      source_type: BRAIN_SIGNAL_SOURCE_TYPE.session,
      dedup_hash: signal.dedupHash,
      session_ref: sessionRef,
      ...(signal.raw ? { raw: signal.raw } : {}),
      // The host's facts: the session's working directory and its id
      // (`record-origin.ts`); a payload without them stamps neither.
      origin: recordOriginOf(
        payload.goneProject ?? payload.cwd,
        vault,
        payload.sessionId,
        callerLinkConfigPaths(),
      ),
    },
    { platformDirsEnv, readDeviceId, warn, policy },
  );
}

function appendLifecycleLog(
  vault: string,
  payload: NormalizedPayload,
  agent: string,
  now: Date,
  counters: MutableCounters,
  { env, eventId, transcriptBytes }: CaptureSessionLifecycleOptions,
  event: EventCapture | undefined,
): string | undefined {
  const entry = {
    timestamp: isoSecond(now),
    eventType: BRAIN_LOG_EVENT_KIND.sessionLifecycle,
    body: {
      agent,
      event: payload.event,
      ...(payload.sessionId ? { session_id: payload.sessionId } : {}),
      ...(event !== undefined && eventId !== undefined ? { event_id: eventId } : {}),
      ...(event !== undefined && payload.event === "SessionEnd" && transcriptBytes !== undefined
        ? { transcript_bytes: String(transcriptBytes) }
        : {}),
      // Where the launcher names the session, its notes carry that stamp
      // and not one of the host's id: the event carries it as well.
      ...eventOriginFields(writerOrigin({ env })),
      signals_created: String(counters.signals_created),
      signals_deduped: String(counters.signals_deduped),
      tool_replays: String(counters.tool_replays),
      malformed: String(counters.malformed),
      suppressed_messages: String(counters.suppressed_messages),
      facts_extracted: String(counters.facts_extracted),
      facts_deduped: String(counters.facts_deduped),
    },
  };
  // A hook path: a store-only failure is counted device-locally and the
  // capture goes on (design D14 item 1).
  if (event === undefined) return appendLogEvent(vault, entry, { failOpen: true }).logPath;
  try {
    const { logPath } = appendLogEvent(vault, entry);
    event.lineWritten();
    return logPath;
  } catch (err) {
    // The entry stands and only its day page lacks it: the line is written.
    if (isEntryLogged(err)) event.lineWritten();
    else if (!event.tell(err)) throw err;
    return undefined;
  }
}

/** Stand-in session identity when the host payload carries none. */
const UNKNOWN_SESSION_REF = "unknown";

function sessionReference(payload: NormalizedPayload): string {
  return `session:${payload.sessionId ?? UNKNOWN_SESSION_REF}#${payload.event}`;
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}
