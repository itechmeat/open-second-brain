/**
 * The shape of a resolved `o2b mcp` launch, a leaf both the CLI and the
 * shared MCP process import (the shared process never imports the CLI).
 */

import type { ToolScope } from "../scopes.ts";
import type { RuntimeCapabilityWindow } from "../serving-types.ts";
import type { HarnessId } from "../../rules/index.ts";
import type { InstallTargetId } from "../../paths/index.ts";

/**
 * What `o2b mcp <flags>` asks for, resolved and checked, or the exit code
 * of a refusal (already written through `err`): what `resolveMcpLaunch`
 * (`src/cli/dispatch.ts`) answers.
 *
 * The one reading of the server's flags, shared by `cmdMcp` and the shared
 * MCP process (`src/core/serving/shared/server.ts`), which resolves every
 * connection's launcher argv with it inside that connection's context: a
 * connection gets exactly the scope, tool window, harness and folder a
 * process of its own would have resolved from the same argv and
 * environment, and is refused for the same reasons with the same words.
 * The two runnable answers (`dream`, `probe`) are returned, not run, so a
 * caller that only serves plain stdio can refuse them.
 */
export type McpLaunch =
  | { readonly kind: "dream"; readonly run: () => Promise<number> }
  | { readonly kind: "probe"; readonly run: () => Promise<number> }
  | {
      readonly kind: "serve";
      readonly scope: ToolScope;
      /** Whether the server only reads (`--read-only`, or the variable of the caller). */
      readonly readOnly: boolean;
      readonly serverName: string;
      readonly capabilityWindow: RuntimeCapabilityWindow | undefined;
      readonly hostTarget: InstallTargetId | undefined;
      readonly harness: HarnessId | undefined;
      readonly workspaceDir: string;
      readonly config: string;
      readonly transport: "stdio" | "http";
      readonly host: string;
      readonly port: number;
      readonly apiKey: string | undefined;
      readonly vault: string | null;
      readonly repoRoot: string | null;
    };
