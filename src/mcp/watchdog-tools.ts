import { defaultConfigPath } from "../core/config.ts";
import { coerceBool, coerceInt, coerceStr } from "./coerce.ts";
import { contextReach, type ToolDefinition } from "./tool-contract.ts";
import { TRANSPORT_REACH } from "../core/paths/index.ts";
import { processDirsEnv } from "../core/runtime/index.ts";

export const WATCHDOG_TOOLS: ReadonlyArray<ToolDefinition> = [
  {
    name: "brain_watchdog",
    kind: "write",
    description:
      "Probe Brain health and return safe recovery recommendations. Read-only unless remediate=true, which only creates missing Brain directories.",
    inputSchema: {
      type: "object",
      properties: {
        remediate: {
          type: "boolean",
          description: "Apply safe remediations such as missing directory creation.",
        },
        dry_run: {
          type: "boolean",
          description: "Preview remediation without applying it.",
        },
        restore: {
          type: "string",
          description: "Snapshot run id to check restore readiness for.",
        },
        force_restore: {
          type: "boolean",
          description: "Allow restore recommendation to be emitted.",
        },
        attempt: {
          type: "integer",
          description: "Retry attempt for exponential backoff metadata.",
        },
      },
      additionalProperties: false,
    },
    handler: async (ctx, args) => {
      const { openPolicy } = await import("../core/brain/policy/index.ts");
      const settings = await openPolicy({ vault: null, configPath: "unused" }).groups(
        "upkeepSettings",
      );
      return (
        await (await import("../core/upkeep/index.ts")).openUpkeep().watchdog()
      ).runBrainWatchdog(ctx.vault, ctx.configPath ?? defaultConfigPath(), {
        policy: settings,
        platformDirsEnv: processDirsEnv(),
        remediate: coerceBool(args, "remediate"),
        dryRun: coerceBool(args, "dry_run"),
        restoreRunId: coerceStr(args, "restore", false) ?? undefined,
        forceRestore: coerceBool(args, "force_restore"),
        attempt: coerceInt(args, "attempt", 0, 0, 32),
        withholdsPrivate: contextReach(ctx) !== TRANSPORT_REACH.local,
      });
    },
  },
];
