/**
 * Adaptive tool-surface profiles (Agent Surface Suite, t_20dcb192), with
 * their windows expanded from the MCP tool registrations.
 *
 * The choice of a profile lies below the entry units
 * (`core/serving/tool-profiles.ts`), where the command line resolves it
 * without loading the registrations; a hard-window profile there names its
 * registered window. This module gives each profile and each resolved
 * surface the window the tool surface serves (`expandToolWindow`): the
 * always-loaded writer set followed by the window's additions.
 *
 * Contract: an unknown profile name FAILS CLOSED. `resolveToolSurface`
 * reports it in `unknownProfile`, and `o2b mcp` refuses to start on it
 * (exit 2, on stdio and HTTP alike) rather than serve the full surface:
 * a typo in a profile meant to narrow an agent's tools must not widen
 * them. Hard-window profiles (`recall`, `minimal`, `working`) always retain the
 * `second_brain_capabilities` diagnostic, which reports every withheld
 * tool with its reason. Schema hydration via `tool_hydrate` stays on the
 * `catalog` and `full` surfaces, where every catalogued tool is actually
 * callable, and on `working`, whose withheld tools a shell can run.
 */

import {
  resolveToolProfile,
  type RuntimeCapabilityWindow,
  TOOL_PROFILES,
  toolProfileNames,
  type ToolScope,
} from "../core/serving/index.ts";
import { expandToolWindow } from "./tools.ts";

export interface ToolSurfaceProfile {
  readonly name: string;
  readonly description: string;
  readonly scope: ToolScope;
  readonly window?: RuntimeCapabilityWindow;
}

/** A window as the tool surface serves it, frozen with its lists. */
function frozenWindow(
  window: RuntimeCapabilityWindow | undefined,
): RuntimeCapabilityWindow | undefined {
  const expanded = expandToolWindow(window);
  if (expanded === undefined) return undefined;
  return Object.freeze({
    ...expanded,
    ...(expanded.allowedTools !== undefined
      ? { allowedTools: Object.freeze([...expanded.allowedTools]) }
      : {}),
  });
}

export const TOOL_SURFACE_PROFILES: Readonly<Record<string, ToolSurfaceProfile>> = Object.freeze(
  Object.fromEntries(
    Object.entries(TOOL_PROFILES).map(([key, profile]) => {
      const window = frozenWindow(profile.window);
      return [
        key,
        Object.freeze({
          name: profile.name,
          description: profile.description,
          scope: profile.scope,
          ...(window !== undefined ? { window } : {}),
        }),
      ];
    }),
  ),
);

export function toolSurfaceProfileNames(): string[] {
  return toolProfileNames();
}

export interface ResolveToolSurfaceOptions {
  /** Profile name from --tool-profile or the mcp_tool_profile key. */
  readonly profileName?: string | null;
  /** Explicit --scope value; wins over the profile's scope. */
  readonly explicitScope?: ToolScope;
  /** Explicit window flags; fields win over the profile's window. */
  readonly explicitWindow?: RuntimeCapabilityWindow;
}

export interface ResolvedToolSurface {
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
 * Resolve the effective surface. An unknown profile is reported through
 * `unknownProfile`, and the caller must refuse it rather than serve the
 * defaults returned beside it.
 */
export function resolveToolSurface(opts: ResolveToolSurfaceOptions): ResolvedToolSurface {
  const resolved = resolveToolProfile(opts);
  const window = expandToolWindow(resolved.window);
  return {
    scope: resolved.scope,
    ...(window !== undefined ? { window } : {}),
    profile: resolved.profile,
    ...(resolved.unknownProfile !== undefined ? { unknownProfile: resolved.unknownProfile } : {}),
  };
}
