/**
 * The line to an agent whose session runs another Open Second Brain than
 * the one installed for its working folder (design D4, spec
 * `outdated-session-notice`).
 *
 * A host process keeps the plugin root it started with: after an update
 * or a rollback its hooks and its servers still run the old version, and
 * a reconnect of the servers or a resume in the same process starts that
 * version again. Only a new host process runs the installed one. This
 * module says so, in one line, for the hook's own code: the
 * `installed-version` verdict (`src/core/install/installed-version.ts`)
 * for the hook's code root and the payload's working folder. A hook that
 * runs through the launcher runs the pointer's version, which is the
 * installed one, so it prints nothing; its agent learns of an outdated
 * server from the server's `server_outdated` refusal.
 *
 * Two hooks print it: the session start (`active-inject.ts`) at every
 * start, first, alone when there is nothing else, its room reserved
 * against the host's ceiling; and the prompt hook (`pulse-reply.ts`) once
 * per session and installed version, through the injection ledger, which
 * keeps the record's file time and size so the record is parsed again
 * when it changed, and, while the session was found current, at most a
 * minute after the last look (a folder replaced in place changes no
 * record).
 *
 * Never blocks: every path returns, and anything that cannot be read
 * gives no line.
 */

import { statSync } from "node:fs";
import { join } from "node:path";

import { installRecordPathOf, installedVerdict } from "../../src/core/install/installed-version.ts";
import { sharedOutdatedSessionNotice } from "../../src/core/serving/shared/handed-over.ts";
import { installOrigin } from "../../src/core/install/origin.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../src/core/version.ts";
import {
  fitHostContext,
  HOST_CONTEXT_CEILING_CHARS,
  type HostMeasure,
} from "./host-context-ceiling.ts";
import {
  isRealSessionId,
  readOutdatedSessionNoticed,
  type OutdatedSessionNoticed,
} from "./injection-ledger.ts";

/** What stands between the line and the rest of a hook's context. */
export const OUTDATED_LINE_SEPARATOR = "\n\n";

/** The hook's code, what it runs, and the working folder it runs for. */
export interface OutdatedSessionInput {
  /** The hook's code root, or `null` when it could not be found. */
  readonly root: string | null;
  /** The version the hook's code runs. */
  readonly running: string;
  /** The payload's working folder, or `null`. */
  readonly cwd: string | null;
}

/** The line of design D4.1: true after an update and after a rollback alike. */
export function outdatedSessionText(installed: string, running: string): string {
  return (
    `Open Second Brain ${installed} is installed, this session runs ${running}: ` +
    `restart the session to run ${installed}. ` +
    `A reconnect of the servers or a resume in the same host process keeps ${running}.`
  );
}

/** The installed version when the hook's code is outdated, else `null`. Never throws. */
function outdatedInstalled(input: OutdatedSessionInput): string | null {
  if (input.root === null) return null;
  try {
    const verdict = installedVerdict({ root: input.root, running: input.running, cwd: input.cwd });
    return verdict.state === "outdated" ? verdict.installed : null;
  } catch {
    return null;
  }
}

/** The line for the hook's code, or `null` when it is current, unknown or unreadable. */
export function outdatedSessionLine(input: OutdatedSessionInput): string | null {
  const installed = outdatedInstalled(input);
  return installed === null ? null : outdatedSessionText(installed, input.running);
}

/** The running hook's own input: its code root, its version and the payload's working folder. */
export function hookSessionInput(payload: { readonly cwd?: unknown }): OutdatedSessionInput {
  let root: string | null;
  try {
    root = installOrigin().root;
  } catch {
    root = null;
  }
  const cwd = typeof payload.cwd === "string" && payload.cwd.length > 0 ? payload.cwd : null;
  return { root, running: OPEN_SECOND_BRAIN_VERSION, cwd };
}

/** The line the session start prints first for the running hook, or `null`. Never throws. */
export function sessionStartOutdatedLine(payload: { readonly cwd?: unknown }): string | null {
  try {
    return outdatedSessionLine(hookSessionInput(payload));
  } catch {
    return null;
  }
}

/**
 * The line the session start prints for a session whose MCP server is a
 * shared process of an older version that handed over at an update and
 * still serves it (`src/core/serving/shared/handed-over.ts`): once per session, when
 * the hook's own code is current (an outdated hook says so itself). The
 * session is matched by its stamp: `OPEN_SECOND_BRAIN_SESSION_ID`, else the
 * payload's `session_id`. Never throws; `null` when there is nothing to say.
 */
export async function sessionStartSharedOutdatedLine(
  payload: { readonly cwd?: unknown; readonly session_id?: unknown },
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<string | null> {
  try {
    const input = hookSessionInput(payload);
    if (input.root === null) return null;
    return await sharedOutdatedSessionNotice({
      env,
      hostSessionId: isRealSessionId(payload.session_id) ? payload.session_id : null,
      root: input.root,
      installed: input.running,
    });
  } catch {
    return null;
  }
}

/** The room the line and its separator take ahead of a payload, in the host's measure. */
export function outdatedLineReserve(line: string | null, measure: HostMeasure): number {
  return line === null ? 0 : measure(line + OUTDATED_LINE_SEPARATOR);
}

/**
 * `context` with the line first: the line alone when there is nothing
 * else, and the rest cut, with the usual notice, when the two together
 * would pass the host's ceiling. The line itself is never cut.
 */
export function withOutdatedLine(
  line: string | null,
  context: string,
  measure: HostMeasure,
): string {
  if (line === null) return context;
  if (context.length === 0) return line;
  const room = Math.max(0, HOST_CONTEXT_CEILING_CHARS - outdatedLineReserve(line, measure));
  return line + OUTDATED_LINE_SEPARATOR + fitHostContext(context, "", room, measure);
}

/**
 * Writes the line as the hook's whole answer, with what the host shows its
 * user beside it; nothing when there is neither.
 */
export function writeOutdatedLineAlone(
  hookEventName: string,
  line: string | null,
  forUser: { readonly systemMessage?: string } = {},
): void {
  if (line === null && forUser.systemMessage === undefined) return;
  const answer =
    line === null ? {} : { hookSpecificOutput: { hookEventName, additionalContext: line } };
  process.stdout.write(JSON.stringify({ ...forUser, ...answer }) + "\n");
}

/** The file whose change can change the verdict: the record, else the root's manifest. */
function watchedFile(root: string): string {
  return installRecordPathOf(root) ?? join(root, "package.json");
}

/** The file time and size of `path`, `null` each when it cannot be looked at. */
function fileStamp(path: string): Pick<OutdatedSessionNoticed, "mtimeMs" | "size"> {
  try {
    const stat = statSync(path);
    return { mtimeMs: stat.mtimeMs, size: stat.size };
  } catch {
    return { mtimeMs: null, size: null };
  }
}

/** The prompt hook's notice: the line to print, and what to record once it is printed. */
export interface PromptNotice {
  readonly line: string | null;
  /** What to record in the ledger after the hook printed, or `null` when nothing was read. */
  readonly stamp: OutdatedSessionNoticed | null;
}

const NO_NOTICE: PromptNotice = Object.freeze({ line: null, stamp: null });

export interface PromptNoticeInput extends OutdatedSessionInput {
  /** The payload's session id: without a real one there is no line. */
  readonly sessionId: unknown;
  /** The vault (or the no-vault stand-in) whose hook state holds the ledger. */
  readonly ledgerVault: string;
  readonly nowMs?: number;
}

/**
 * How long a verdict of "nothing to say" stands for a session: the
 * outdated-server guard's own interval. A folder the host replaced in
 * place changes no record, so such a verdict is taken again after it.
 */
export const CURRENT_NOTICE_TRUST_MS = 60_000;

/**
 * The prompt hook's notice, once per session and installed version: the
 * record is parsed again when its file time or size differs from what the
 * ledger holds for this session, and, while the session was last found
 * current (or nothing could be said), at most a minute after that look;
 * the line is given only for an installed version the session was not yet
 * told about, whatever the verdicts in between said (a record read while
 * the host rewrote it gives none). The caller prints the line, then
 * records the stamp (`recordOutdatedSessionNoticed`). Never throws.
 */
export function promptOutdatedNotice(input: PromptNoticeInput): PromptNotice {
  try {
    if (!isRealSessionId(input.sessionId) || input.root === null) return NO_NOTICE;
    const nowMs = input.nowMs ?? Date.now();
    const seen = fileStamp(watchedFile(input.root));
    const prior = readOutdatedSessionNoticed(input.ledgerVault, input.sessionId, nowMs);
    if (
      prior !== null &&
      prior.mtimeMs === seen.mtimeMs &&
      prior.size === seen.size &&
      (prior.installed !== null || nowMs - prior.checkedAtMs < CURRENT_NOTICE_TRUST_MS)
    ) {
      return NO_NOTICE;
    }
    const installed = outdatedInstalled(input);
    // The versions already told stand apart from the latest verdict: a look
    // that could not read the record (a rewrite in progress) records no
    // version, and must not make the next whole read tell it again.
    const told = prior?.delivered ?? [];
    const tell = installed !== null && !told.includes(installed);
    const line = tell ? outdatedSessionText(installed, input.running) : null;
    const delivered = tell ? [...told, installed] : [...told];
    return { line, stamp: { installed, ...seen, checkedAtMs: nowMs, delivered } };
  } catch {
    return NO_NOTICE;
  }
}
