import { defaultConfigPath } from "../../core/config.ts";
/**
 * `brain_changes`: the change probe over the brain store (design D5, task
 * 1.9). One builder serves both front doors, this tool and
 * `o2b brain changes --since <watermark>`:
 * `../../core/search/brain-store/changes-probe.ts`; see
 * `../../core/search/brain-store/changes.ts` for the watermark contract.
 *
 * It is a cheap poll for agents and hooks: an index query after catch-up,
 * returning record ids only, never bodies. Below local reach it answers
 * nothing, by name: brain store records reach local callers only, the
 * same rule search applies to them (`isPathReadableAtReach`).
 */

import { CHANGES_DEFAULT_LIMIT, CHANGES_MAX_LIMIT } from "../../core/search/brain-store/changes.ts";
import { SearchError } from "../../core/search/types.ts";
import { coerceInt, coerceStr } from "../coerce.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import {
  contextReach,
  contextVault,
  type ServerContext,
  type ToolDefinition,
} from "../tool-contract.ts";
import { restrictToOwner } from "../../core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../core/runtime/platform-dirs.ts";
import { searchConfigOperations } from "../rule-claims-operations.ts";

async function toolBrainChanges(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const since = coerceStr(args, "since", false) ?? undefined;
  const limit = coerceInt(args, "limit", CHANGES_DEFAULT_LIMIT, 1, CHANGES_MAX_LIMIT);
  try {
    const { buildBrainChanges } = await import("../../core/search/brain-store/changes-probe.ts");
    const view = await buildBrainChanges({
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      vault: contextVault(ctx),
      reach: contextReach(ctx),
      configPath: ctx.configPath ?? defaultConfigPath(),
      ...(since !== undefined ? { since } : {}),
      limit,
      searchOperations: await searchConfigOperations(ctx.configPath ?? defaultConfigPath()),
    });
    return { ...view };
  } catch (e) {
    if (e instanceof SearchError && e.code === "INVALID_INPUT") {
      throw new MCPError(INVALID_PARAMS, `brain_changes: ${e.message}`);
    }
    throw e;
  }
}

export const CHANGES_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: "brain_changes",
    kind: "read",
    description:
      "Change probe over the brain store: record ids new since a watermark, grouped by partition, stream, scope and topic, with the watermark to pass next. An index query after catch-up; ids only, no bodies. Local reach only.",
    inputSchema: {
      type: "object",
      properties: {
        since: {
          type: "string",
          maxLength: 64,
          description:
            "Watermark from an earlier brain_changes answer. Absent starts from the first record; one from a replaced index starts over with reset: true.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: CHANGES_MAX_LIMIT,
          description: `Most record ids to return (default ${CHANGES_DEFAULT_LIMIT}). A cut page sets truncated: true; pass its watermark to read on.`,
        },
      },
      additionalProperties: false,
    },
    // No previewBudget: the answer is ids only, bounded by `limit`, and
    // it declares its own cut (`truncated` plus the watermark to pass
    // next). A head preview would drop the watermark, which sorts last.
    handler: toolBrainChanges,
  },
]);
