/**
 * The choice of a named tool-surface profile (Agent Surface Suite,
 * t_20dcb192), below both entry units: the command line resolves the
 * profile an `o2b mcp` launch names here, without loading the MCP tool
 * registrations.
 *
 * A profile names a curated MCP surface: a ToolScope plus an optional
 * RuntimeCapabilityWindow. Hosts pick one via the `mcp_tool_profile`
 * config key or `o2b mcp --tool-profile <name>` instead of hand-rolling
 * allow/deny flag lists per platform.
 *
 * Contract: an unknown profile name FAILS CLOSED. `resolveToolProfile`
 * reports it in `unknownProfile`, and `o2b mcp` refuses to start on it
 * (exit 2, on stdio and HTTP alike) rather than serve the full surface:
 * a typo in a profile meant to narrow an agent's tools must not widen
 * them. The hard-window profiles (`recall`, `minimal`) name the window
 * the MCP tool registrations define (`registeredWindow`); the tool
 * surface expands it to the always-loaded writer set followed by the
 * window's additions, and always retains the `second_brain_capabilities`
 * diagnostic, which reports every withheld tool with its reason.
 */

import { TOOL_SCOPE, type ToolScope } from "./scopes.ts";
import type { RuntimeCapabilityWindow } from "./serving-types.ts";

export interface ToolProfile {
  readonly name: string;
  readonly description: string;
  readonly scope: ToolScope;
  readonly window?: RuntimeCapabilityWindow;
}

/** The profile that applies when none is named, or the named one is unknown. */
const DEFAULT_PROFILE = "full";

/** The profiles that narrow to a window the tool registrations define. */
const REGISTERED_WINDOW = Object.freeze({
  recall: "recall",
  minimal: "minimal",
} as const);

export const TOOL_PROFILES: Readonly<Record<string, ToolProfile>> = Object.freeze({
  [DEFAULT_PROFILE]: Object.freeze({
    name: DEFAULT_PROFILE,
    description: "Every tool advertised (default).",
    scope: TOOL_SCOPE.full,
  }),
  writer: Object.freeze({
    name: "writer",
    description: "Always-loaded Brain writers plus the context reader.",
    scope: TOOL_SCOPE.writer,
  }),
  catalog: Object.freeze({
    name: "catalog",
    description: "Two-pass surface: compact first pass, schemas via tool_hydrate.",
    scope: TOOL_SCOPE.catalog,
  }),
  recall: Object.freeze({
    name: "recall",
    description: "Memory read/write surface for recall-heavy hosts; no admin tools.",
    scope: TOOL_SCOPE.full,
    window: Object.freeze({ registeredWindow: REGISTERED_WINDOW.recall }),
  }),
  minimal: Object.freeze({
    name: "minimal",
    description: "Floor surface for constrained hosts: writers, context, search.",
    scope: TOOL_SCOPE.full,
    window: Object.freeze({ registeredWindow: REGISTERED_WINDOW.minimal }),
  }),
});

export function toolProfileNames(): string[] {
  return Object.keys(TOOL_PROFILES);
}

export interface ResolveToolProfileOptions {
  /** Profile name from --tool-profile or the mcp_tool_profile key. */
  readonly profileName?: string | null;
  /** Explicit --scope value; wins over the profile's scope. */
  readonly explicitScope?: ToolScope;
  /** Explicit window flags; fields win over the profile's window. */
  readonly explicitWindow?: RuntimeCapabilityWindow;
}

export interface ResolvedToolProfile {
  readonly scope: ToolScope;
  readonly window?: RuntimeCapabilityWindow;
  /** The profile that applied ("full" when none/unknown). */
  readonly profile: string;
  /**
   * Set when the requested profile did not exist. `o2b mcp` refuses to
   * start on it (fail closed); the scope/window fields beside it are the
   * no-profile defaults and must not be served.
   */
  readonly unknownProfile?: string;
}

/**
 * Each explicit field wins over the profile's. A registered window names
 * the allowed tools, so it stays only while no explicit allow list
 * replaces them.
 */
function mergeWindows(
  profile: RuntimeCapabilityWindow | undefined,
  explicit: RuntimeCapabilityWindow | undefined,
): RuntimeCapabilityWindow | undefined {
  if (profile === undefined) return explicit;
  if (explicit === undefined) return profile;
  const allowedTools = explicit.allowedTools ?? profile.allowedTools;
  const disabledTools = explicit.disabledTools ?? profile.disabledTools;
  const maxTools = explicit.maxTools ?? profile.maxTools;
  const registeredWindow = allowedTools === undefined ? profile.registeredWindow : undefined;
  return {
    ...(allowedTools !== undefined ? { allowedTools } : {}),
    ...(registeredWindow !== undefined ? { registeredWindow } : {}),
    ...(disabledTools !== undefined ? { disabledTools } : {}),
    ...(maxTools !== undefined ? { maxTools } : {}),
  };
}

/**
 * Resolve the effective profile. An unknown profile is reported through
 * `unknownProfile`, and the caller must refuse it rather than serve the
 * defaults returned beside it.
 */
export function resolveToolProfile(opts: ResolveToolProfileOptions): ResolvedToolProfile {
  const requested = opts.profileName?.trim() || null;
  if (requested === null) {
    return {
      scope: opts.explicitScope ?? TOOL_SCOPE.full,
      ...(opts.explicitWindow ? { window: opts.explicitWindow } : {}),
      profile: opts.explicitScope ?? TOOL_SCOPE.full,
    };
  }
  // Own names only: an inherited one (`constructor`, `toString`,
  // `__proto__`) is no profile and is refused like any unknown name.
  const profile = Object.hasOwn(TOOL_PROFILES, requested) ? TOOL_PROFILES[requested] : undefined;
  if (profile === undefined) {
    return {
      scope: opts.explicitScope ?? TOOL_SCOPE.full,
      ...(opts.explicitWindow ? { window: opts.explicitWindow } : {}),
      profile: DEFAULT_PROFILE,
      unknownProfile: requested,
    };
  }
  const window = mergeWindows(profile.window, opts.explicitWindow);
  return {
    scope: opts.explicitScope ?? profile.scope,
    ...(window ? { window } : {}),
    profile: profile.name,
  };
}
