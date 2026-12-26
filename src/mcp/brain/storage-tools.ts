import { defaultConfigPath } from "../../core/config.ts";
import { readerRequestRuns } from "../../core/paths/index.ts";
/**
 * `brain_storage`: the storage report as a tool. The report itself - one
 * measured-or-refused answer shared with `o2b brain storage` - is built by
 * `../../core/brain/storage/report.ts`; this surface only renders it.
 */

import type { ServerContext, ToolDefinition } from "../tool-contract.ts";
import { contextReach } from "../tool-contract.ts";
import { coerceFormat } from "../coerce.ts";
import { processDirsEnv } from "../../core/runtime/index.ts";
import { MCP_PREVIEW_BUDGET } from "../preview-budget.ts";

async function toolBrainStorage(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const format = coerceFormat(args);
  const { openPolicy } = await import("../../core/brain/policy/index.ts");
  const settings = await openPolicy({ vault: null, configPath: "unused" }).groups("upkeepSettings");
  const { buildStorageReport } = await (
    await import("../../core/upkeep/index.ts")
  )
    .openUpkeep()
    .storage();
  const report = buildStorageReport(
    {
      vault: ctx.vault,
      reach: contextReach(ctx),
      policy: settings,
      platformDirsEnv: processDirsEnv(),
      ...(readerRequestRuns() ? { unrecorded: true } : {}),
    },
    ctx.configPath ?? defaultConfigPath(),
  );
  return { format, ...report };
}

export const STORAGE_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: "brain_storage",
    kind: "read",
    description:
      "Storage report: per-surface byte census (measured or refused by name), the growth forecast against the cap with its tier, and the usage sample this invocation records. Below local reach the census is not taken: measured: false, reason named. Read-only over vault content; appends one usage sample.",
    inputSchema: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: ["markdown", "json"],
          description:
            "Output format hint. Structured result is identical; caller decides rendering.",
        },
      },
      additionalProperties: false,
    },
    previewBudget: MCP_PREVIEW_BUDGET,
    handler: toolBrainStorage,
  },
]);
