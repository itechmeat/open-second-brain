/**
 * Capture-boundary matcher (Memory Integrity Suite, t_0532ed5a).
 *
 * The single decision point for what runtime output may become Brain
 * evidence. Both ingestion seams consult it BEFORE any extraction:
 * `session-lifecycle.ts` (live hooks) and `sessions/import.ts`
 * (batch import). The pipeline order is fixed - classify/suppress
 * first, extract second - so suppressed or ignored input can never
 * produce signals, facts, or log entries.
 *
 * Session patterns are anchored globs (`*` any run, `?` one char,
 * everything else literal) matched against the session id and, when
 * known, the transcript path. Message patterns are regexes; an
 * invalid one degrades to a warning and is skipped - a typo in
 * `_brain.yaml` must never take capture down. Everything fails soft
 * to "capture" because losing real evidence is worse than admitting
 * noise the doctor can surface later, with one exception (design D14,
 * fail closed): settings that exist but cannot be read (an `_brain.yaml`
 * that cannot be opened, a shared settings shard of the store that cannot
 * be read or is gone since this machine read it) may hold an exclusion,
 * so the boundary then captures nothing until they read again.
 */

import { pluginConfigData, requirePlatformDirsEnv, type PlatformDirsEnv } from "../paths/index.ts";
import {
  BRAIN_SESSIONS_DEFAULTS,
  BrainSettingsUnreadableError,
  resolveSessions,
} from "../paths/index.ts";
import type { ResolvedBrainSessionsConfig } from "../brain/types.ts";
import type { RulePolicyPort } from "../brain/policy/index.ts";

/** The policy operation the capture boundary reads from its caller. */
export type CaptureBoundaryPolicy = Pick<RulePolicyPort, "loadBrainConfigDetailedAt">;

export type SessionCaptureDecision = "capture" | "ignore" | "stateless";

export interface CaptureBoundary {
  /**
   * Decide what a session may do: `ignore` produces nothing,
   * `stateless` reads but never writes, `capture` is full capture.
   * Ignore outranks stateless when both match.
   */
  sessionDecision(sessionId: string | undefined, transcriptPath?: string): SessionCaptureDecision;
  /** True when the message text must not reach extraction or storage. */
  suppressMessage(text: string): boolean;
  /**
   * The settings cannot be read, so nothing is captured for now. Told apart
   * from a session the settings exclude: that one is never captured, this
   * event can be once the settings read again.
   */
  readonly closed: boolean;
  /** Invalid patterns skipped at compile time (doctor surfaces these). */
  readonly warnings: ReadonlyArray<string>;
  /** The resolved pattern lists, for diagnostics surfaces. */
  readonly policy: ResolvedBrainSessionsConfig;
}

/** Translate one anchored glob (`*`, `?`) to a RegExp. */
function globToRegExp(glob: string): RegExp {
  let out = "^";
  for (const ch of glob) {
    if (ch === "*") out += ".*";
    else if (ch === "?") out += ".";
    else out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(out + "$");
}

function matchesAny(regexps: ReadonlyArray<RegExp>, id?: string, path?: string): boolean {
  return regexps.some(
    (re) => (id !== undefined && re.test(id)) || (path !== undefined && re.test(path)),
  );
}

export function compileCaptureBoundary(policy: ResolvedBrainSessionsConfig): CaptureBoundary {
  const warnings: string[] = [];
  const ignore = policy.ignore_patterns.map(globToRegExp);
  const stateless = policy.stateless_patterns.map(globToRegExp);
  const suppress: RegExp[] = [];
  for (const pattern of policy.ignore_message_patterns) {
    try {
      suppress.push(new RegExp(pattern));
    } catch (err) {
      warnings.push(
        `invalid sessions.ignore_message_patterns regex ${JSON.stringify(pattern)}: ` +
          `${(err as Error).message} - pattern skipped`,
      );
    }
  }

  return Object.freeze({
    sessionDecision(sessionId: string | undefined, transcriptPath?: string) {
      if (matchesAny(ignore, sessionId, transcriptPath)) return "ignore" as const;
      if (matchesAny(stateless, sessionId, transcriptPath)) return "stateless" as const;
      return "capture" as const;
    },
    suppressMessage(text: string) {
      return suppress.some((re) => re.test(text));
    },
    closed: false,
    warnings: Object.freeze(warnings),
    policy,
  });
}

export interface BuildCaptureBoundaryOptions {
  /** The policy operations the module takes from its caller. */
  readonly policy: CaptureBoundaryPolicy;
  /** Platform directories of the host, for the machine-local config read. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** Device-local config override for tests; defaults to the standard chain. */
  readonly localConfigPath?: string;
}

/** Comma-separated machine-local additions from the device config. */
function localAdditions(
  source: PlatformDirsEnv,
  localConfigPath: string | undefined,
  key: string,
): string[] {
  try {
    const data = pluginConfigData(source, localConfigPath);
    const raw = data[key];
    if (!raw) return [];
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  } catch {
    return [];
  }
}

/**
 * The boundary while the settings cannot be read: every session is
 * ignored and every message suppressed, so an exclusion the unreadable
 * settings may hold is never bypassed.
 */
function closedBoundary(reason: string): CaptureBoundary {
  return Object.freeze({
    sessionDecision: () => "ignore" as const,
    suppressMessage: () => true,
    closed: true,
    warnings: Object.freeze([`capture is off: ${reason}`]),
    policy: BRAIN_SESSIONS_DEFAULTS,
  });
}

/**
 * Resolve the effective boundary for a vault: the vault-portable
 * `sessions:` policy unioned with machine-local additions
 * (`sessions_ignore_patterns` / `sessions_stateless_patterns` /
 * `sessions_ignore_message_patterns`, comma-separated, in the
 * device config). Local config can ADD patterns, never remove
 * vault policy. A load failure resolves to capture-everything, except
 * settings that cannot be read, which capture nothing.
 */
export function buildCaptureBoundary(
  vault: string,
  opts: BuildCaptureBoundaryOptions,
  configPath: string,
): CaptureBoundary {
  // Outside the config read's catch: an omitted input is a wiring fault to
  // refuse, never an unreadable local config that drops the exclusions.
  requirePlatformDirsEnv(opts?.platformDirsEnv, "buildCaptureBoundary");
  let vaultPolicy: ResolvedBrainSessionsConfig;
  try {
    vaultPolicy = resolveSessions(opts.policy.loadBrainConfigDetailedAt(vault, configPath).config);
  } catch (err) {
    if (err instanceof BrainSettingsUnreadableError) return closedBoundary(err.message);
    vaultPolicy = BRAIN_SESSIONS_DEFAULTS;
  }
  const merged: ResolvedBrainSessionsConfig = Object.freeze({
    ignore_patterns: Object.freeze([
      ...vaultPolicy.ignore_patterns,
      ...localAdditions(opts.platformDirsEnv, opts.localConfigPath, "sessions_ignore_patterns"),
    ]),
    stateless_patterns: Object.freeze([
      ...vaultPolicy.stateless_patterns,
      ...localAdditions(opts.platformDirsEnv, opts.localConfigPath, "sessions_stateless_patterns"),
    ]),
    ignore_message_patterns: Object.freeze([
      ...vaultPolicy.ignore_message_patterns,
      ...localAdditions(
        opts.platformDirsEnv,
        opts.localConfigPath,
        "sessions_ignore_message_patterns",
      ),
    ]),
  });
  return compileCaptureBoundary(merged);
}
