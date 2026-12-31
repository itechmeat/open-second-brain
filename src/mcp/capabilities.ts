import type { RuntimeCapabilityWindow, ToolScope } from "../core/serving/index.ts";
import { RUNTIME_FACTS, TOOL_CEILING_KIND } from "../core/runtime/index.ts";
import type { InstallTargetId } from "../core/paths/index.ts";
import type {
  HostCeilingReport,
  ToolCapabilityEntry,
  ToolCapabilityReport,
  ToolDefinition,
} from "./tool-contract.ts";

export interface RuntimeCapabilityContext {
  readonly scope: ToolScope;
  readonly serverName: string;
  readonly window?: RuntimeCapabilityWindow;
  /**
   * The runtime that launched this server, from `o2b mcp --host-target`
   * in the registration an install adapter generated. Absent whenever
   * the server was started by hand or by a payload written before the
   * flag existed - which is reported as an unchecked ceiling, never as
   * an absent one.
   */
  readonly hostTarget?: InstallTargetId;
}

export interface ToolCapabilityEvaluation {
  readonly tools: ToolDefinition[];
  readonly report: ToolCapabilityReport;
}

/** Why a tool answers the plugin of the host and stands in no list. */
const PLUGIN_ONLY = "served to the plugin of the host alone";
const NOT_ALLOWED = "not allowed by runtime capability window";

export const CAPABILITY_DIAGNOSTIC_TOOL = "second_brain_capabilities";

/**
 * A window that names a registered window and lists no allowed tools
 * reached capability evaluation without the expansion of
 * `evaluateToolSurface`. Evaluated as it stands it would allow every tool,
 * the full surface its profile withholds.
 */
export class UnexpandedToolWindowError extends Error {
  constructor(registeredWindow: string) {
    super(
      `the tool window "${registeredWindow}" reached capability evaluation unexpanded; ` +
        "evaluate it through evaluateToolSurface, which expands it from the tool registrations",
    );
    this.name = "UnexpandedToolWindowError";
  }
}

export function evaluateToolCapabilities(
  candidates: ReadonlyArray<ToolDefinition>,
  context: RuntimeCapabilityContext,
): ToolCapabilityEvaluation {
  const registeredWindow = context.window?.registeredWindow;
  if (registeredWindow !== undefined && context.window?.allowedTools === undefined) {
    throw new UnexpandedToolWindowError(registeredWindow);
  }
  const allowed = nonEmptySet(context.window?.allowedTools);
  const disabled = new Set(context.window?.disabledTools ?? []);
  const unlisted = new Set(context.window?.unlistedTools ?? []);
  const maxTools = context.window?.maxTools;
  const tools: ToolDefinition[] = [];
  const available: ToolCapabilityEntry[] = [];
  const withheld: ToolCapabilityEntry[] = [];
  let countedAvailable = 0;

  for (const tool of candidates) {
    if (tool.name === CAPABILITY_DIAGNOSTIC_TOOL) {
      tools.push(tool);
      available.push({
        name: tool.name,
        reason: "diagnostic tool is always available",
      });
      continue;
    }
    const deniedReason = deniedByWindow(tool.name, allowed, disabled, maxTools, countedAvailable);
    if (deniedReason === NOT_ALLOWED && unlisted.has(tool.name)) {
      tools.push({ ...tool, hidden: true });
      withheld.push({ name: tool.name, reason: PLUGIN_ONLY });
      continue;
    }
    if (deniedReason) {
      withheld.push({ name: tool.name, reason: deniedReason });
      continue;
    }
    countedAvailable += 1;
    tools.push(tool);
    available.push({ name: tool.name, reason: "available" });
  }

  const advertised = tools.filter((tool) => tool.hidden !== true).length;
  const remedy = withheld.length > 0 ? context.window?.withheldRemedy : undefined;
  return {
    tools,
    report: {
      scope: context.scope,
      server_name: context.serverName,
      static_tool_count: candidates.length,
      available_tool_count: available.length,
      advertised_tool_count: advertised,
      host_ceiling: hostCeiling(context.hostTarget, advertised),
      available,
      withheld,
      ...(remedy === undefined ? {} : { withheld_remedy: remedy }),
    },
  };
}

/**
 * Why a server that was never told its host cannot cite a limit.
 *
 * It names the flag rather than shrugging, because the remedy is
 * concrete: re-run `o2b install --target <runtime> --apply` and the
 * generated registration will carry it.
 */
const UNNAMED_HOST_REASON =
  "this server was not told which runtime launched it (no --host-target in its registration), " +
  "so no published per-workspace tool limit can be cited; re-run " +
  "`o2b install --target <runtime> --apply` to regenerate a registration that names the host";

/** The host's published limit, or the stated absence of one. */
function hostCeiling(target: InstallTargetId | undefined, advertised: number): HostCeilingReport {
  if (target === undefined) {
    return {
      target: null,
      kind: TOOL_CEILING_KIND.unknown,
      max_tools: null,
      source: null,
      reason: UNNAMED_HOST_REASON,
      within_ceiling: null,
    };
  }
  const ceiling = RUNTIME_FACTS[target].toolCeiling;
  switch (ceiling.kind) {
    case TOOL_CEILING_KIND.declared:
      return {
        target,
        kind: ceiling.kind,
        max_tools: ceiling.maxTools,
        source: ceiling.source,
        reason: null,
        within_ceiling: advertised <= ceiling.maxTools,
      };
    case TOOL_CEILING_KIND.unbounded:
      return {
        target,
        kind: ceiling.kind,
        max_tools: null,
        source: ceiling.source,
        reason: null,
        within_ceiling: true,
      };
    case TOOL_CEILING_KIND.unknown:
      return {
        target,
        kind: ceiling.kind,
        max_tools: null,
        source: null,
        reason: ceiling.reason,
        within_ceiling: null,
      };
  }
}

function nonEmptySet(values: ReadonlyArray<string> | undefined): ReadonlySet<string> | null {
  if (!values || values.length === 0) return null;
  return new Set(values);
}

function deniedByWindow(
  name: string,
  allowed: ReadonlySet<string> | null,
  disabled: ReadonlySet<string>,
  maxTools: number | undefined,
  countedAvailable: number,
): string | null {
  if (disabled.has(name)) return "disabled by runtime capability window";
  if (allowed !== null && !allowed.has(name)) return NOT_ALLOWED;
  if (maxTools !== undefined && countedAvailable >= maxTools) {
    return "outside runtime capability max tool window";
  }
  return null;
}
