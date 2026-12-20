/**
 * Shared body for appending a `note` event to today's Brain log.
 * Both the MCP `brain_note` tool and the `o2b brain note` CLI verb
 * delegate here so the on-disk shape cannot drift between them.
 * Wrappers translate the thrown `Error` into their protocol's
 * idiom (MCP `INVALID_PARAMS` envelope, CLI exit code).
 */

import { originFields, type RecordOrigin } from "../record-origin.ts";
import { resolve } from "node:path";

import { normalizeAgentArgument } from "../../agent-identity.ts";
import {
  requirePlatformDirsEnv,
  resolveAgentNameWith,
  resolveSharedNamespaceWith,
} from "../../paths/index.ts";
import type { PlatformDirsEnv } from "../../paths/index.ts";
import { vaultRelative } from "../../path-safety.ts";
import { sanitiseTextField } from "../../redactor.ts";

import {
  callerInput,
  opaqueFields,
  operationPrivacy,
  type OperationPrivacy,
  type PrivacyVerdict,
} from "../../store/operation-privacy.ts";
import { withOperationPrivacy } from "../../store/operation-scope.ts";
import { appendLogEvent, logEventPrivacyContent, type AppendLogEventResult } from "../log.ts";
import {
  mirrorNote,
  mirrorReportFields,
  type MirrorOutcome,
} from "../../rules/shared-namespace.ts";
import { isoSecond } from "../time.ts";
import { BRAIN_LOG_EVENT_KIND } from "../types.ts";
import type { WriteSubject } from "../../rules/write-disposition.ts";

const NOTE_TEXT_MAX_LEN = 4096;

export interface AppendBrainNoteInput {
  /** Platform directories of the host, for the agent and shared-namespace reads. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The vault; `null` on a store-only machine with none (design D14). */
  readonly vault: string | null;
  readonly text: string;
  /** Identity override. Resolver default is used when omitted or blank. */
  readonly agent?: string;
  /**
   * The credential-minted subject of the caller, when the transport
   * resolved one. A token's agent is the identity written, as it was
   * minted - a placeholder name such as `codex` included, which `agent`
   * alone would trade for the config identity - the name every other log
   * writer records for the same caller, and it wins over `agent` and over
   * the config resolution. A shared-key subject names nobody of its own:
   * `agent` and the config decide, as for a caller with no subject.
   */
  readonly subject?: WriteSubject;
  /** Wall clock for the event timestamp. Defaults to `new Date()`. */
  readonly now?: Date;
  /** Config path for `resolveAgentName`. Optional. */
  readonly configPath?: string;
  /**
   * The privacy verdict of an enclosing operation (a write batch), which
   * the event's store record inherits. See `AppendLogEventOptions.storePrivate`.
   */
  readonly storePrivate?: PrivacyVerdict;
  /**
   * The project and session the note was written in (`record-origin.ts`),
   * resolved by the caller from launch or host facts, never from a tool
   * argument. Stamped into the event body so topic planning can group it.
   */
  readonly origin?: RecordOrigin;
}

export interface AppendBrainNoteResult {
  /** Canonical ISO-8601 UTC second of the appended event. */
  readonly logged_at: string;
  /**
   * Where the event went: the vault-relative POSIX path of the log day
   * page (`Brain/log/<date>.md`) on an unswitched machine, the store shard
   * (`shared/log/<device>/<YYYY-MM>.jsonl`) on a store-only one.
   */
  readonly log_path: string;
  /** Absolute filesystem path of that file. */
  readonly absolute_log_path: string;
  /** The store record id of the event on a store-only machine; absent otherwise. */
  readonly record_id?: string;
  /** Identity actually written into the log entry. */
  readonly agent: string;
  /**
   * Shared-namespace mirror outcome (t_936a1a61). Present only when
   * the `shared_namespace` config key is set - unconfigured setups
   * keep the previous result shape.
   */
  readonly mirror?: MirrorOutcome;
  /**
   * Why the mirror did not succeed. Present exactly when `mirror` is
   * present and is not `ok`: a fail-soft outcome that carries no diagnosis
   * is a bit the operator cannot act on.
   */
  readonly mirror_reason?: string;
}

function sanitiseNoteText(text: string): string {
  return sanitiseTextField(text, { maxLen: NOTE_TEXT_MAX_LEN, singleLine: true }).trim();
}

/**
 * Fields of a note call's input that are local settings, not text: the
 * vault, the clock, the config path, the caller's credential and an
 * enclosing verdict.
 */
const NOTE_INPUT_OPAQUE: ReadonlySet<string> = opaqueFields(
  "vault",
  "now",
  "configPath",
  "storePrivate",
  "origin",
  "subject",
);

/**
 * The agent a token caller's note is recorded under, as the token was
 * minted; undefined for a caller with no subject or a shared key.
 */
function noteSubjectAgent(input: Pick<AppendBrainNoteInput, "subject">): string | undefined {
  return input.subject?.via === "token" ? input.subject.agent : undefined;
}

/**
 * The privacy verdict of the note event {@link appendBrainNote} would
 * append for `input`: its whole input (the text, raw and as the event
 * carries it, and the agent), judged as the log appender judges the
 * event, plus `inherit` (an enclosing operation). A write batch judges
 * its log lines with it before it commits. The caller's credential stays
 * opaque, but the agent a token names is the agent the event records
 * ({@link noteSubjectAgent}), so it is judged with the event.
 */
export function brainNotePrivacy(
  vault: string | null,
  input: Omit<AppendBrainNoteInput, "vault" | "platformDirsEnv">,
  inherit?: PrivacyVerdict,
): OperationPrivacy {
  const tokenAgent = noteSubjectAgent(input);
  return operationPrivacy(vault, {
    content: [
      logEventPrivacyContent({
        text: sanitiseNoteText(input.text),
        ...(tokenAgent === undefined ? {} : { agent: tokenAgent }),
      }),
      callerInput(input, NOTE_INPUT_OPAQUE),
    ],
    inherit: [inherit],
  });
}

/**
 * Append one `note` event to the Brain log through `appendLogEvent`: the
 * log day files on an unswitched machine, the store only on a store-only
 * one. Throws plain `Error` on empty text
 * — wrappers translate the error to their protocol's idiom.
 */
export function appendBrainNote(input: AppendBrainNoteInput): AppendBrainNoteResult {
  requirePlatformDirsEnv(input?.platformDirsEnv, "appendBrainNote");
  const sanitised = sanitiseNoteText(input.text);
  if (!sanitised) {
    throw new Error("brain_note: text is required");
  }
  // Every store record written from here on (the note event, a mirror
  // copy, anything a writer below appends) carries this call's verdict
  // (`store/operation-scope.ts`).
  // The host's platform directories are a local setting of this call, not
  // note content: they stay out of the judged input.
  const { platformDirsEnv: _host, ...judged } = input;
  const privacy = brainNotePrivacy(input.vault, judged, input.storePrivate);
  return withOperationPrivacy(privacy, () => appendJudgedNote(input, sanitised, privacy));
}

/** The note's log as the result reports it: the store shard, or the day file vault-relative. */
function reportedLogPath(res: AppendLogEventResult, vault: string | null): string {
  if (res.storeShard !== null) return res.storeShard;
  if (vault === null || res.logPath === "") return res.logPath;
  return vaultRelative(res.logPath, vault);
}

function appendJudgedNote(
  input: AppendBrainNoteInput,
  sanitised: string,
  privacy: OperationPrivacy,
): AppendBrainNoteResult {
  // A caller's own `agent` argument is filtered: a placeholder name
  // resolves through the config instead. A credential's agent is not an
  // argument - it is who is calling - and is kept as it was minted.
  const agent =
    noteSubjectAgent(input) ??
    normalizeAgentArgument(input.agent ?? null) ??
    resolveAgentNameWith(input.platformDirsEnv, input.configPath);
  const timestamp = isoSecond(input.now ?? new Date());
  const entry = {
    timestamp,
    eventType: BRAIN_LOG_EVENT_KIND.note,
    body: { text: sanitised, agent, ...originFields(input.origin) },
  } as const;
  // The routing (store-only or not) and the store root follow the same
  // machine config the agent name came from.
  const res = appendLogEvent(input.vault, entry, {
    storePrivate: privacy,
    ...(input.configPath !== undefined ? { configPath: input.configPath } : {}),
  });
  // t_936a1a61: mirror AFTER the primary append succeeded; the mirror
  // is fail-soft and must never alter the primary result. The mirror
  // copies the note into another vault's legacy log: with no vault there
  // is nothing to mirror from, and once the note went to the store a
  // "mirror" would only be a second record in this same store.
  const vault = input.vault;
  const shared =
    vault === null || res.stored === "store"
      ? null
      : resolveSharedNamespaceWith(input.platformDirsEnv, input.configPath ?? null);
  const mirror =
    shared === null || vault === null
      ? undefined
      : mirrorNote(
          shared,
          vault,
          { text: sanitised, agent, ...(input.now ? { now: input.now } : {}) },
          input.configPath,
        );
  return {
    logged_at: timestamp,
    log_path: reportedLogPath(res, vault),
    // A fail-open write that did not land names no file (never the cwd).
    absolute_log_path: res.logPath === "" ? "" : resolve(res.logPath),
    ...(res.recordId !== null ? { record_id: res.recordId } : {}),
    agent,
    ...mirrorReportFields(mirror),
  };
}
