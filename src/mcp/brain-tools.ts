/**
 * The Brain MCP tool surface.
 *
 * The handlers live in per-domain modules under `./brain/` (one module
 * per concern, mirroring the sibling search-tools.ts / schema-tools.ts
 * split). Each planned module registers the tools it owns under
 * `./registrations/`, each with its original table position and its
 * membership of this subset, so `BRAIN_TOOLS` is the members in table
 * order. `tools.ts` and the test suite import `BRAIN_TOOLS` from here, so
 * the registration point is unchanged. The
 * tests/mcp/brain-tools-parity.test.ts guard pins the frozen v1.x
 * tool-name set.
 *
 * Among the members: the task board (change task-board, design D9.1),
 * local reach only; the pulse board (design D8):
 * what the agents report to the owner and need from the owner;
 * and whom each confirmed rule is about (change about-me): the person,
 * a project, the environment.
 */

import { brainTools } from "./registrations/compose.ts";
import { TOOL_OWNERS } from "./registrations/owners.ts";
import type { ToolDefinition } from "./tool-contract.ts";

export { vaultRelativeSafe } from "./brain/shared.ts";

export const BRAIN_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze(
  brainTools(TOOL_OWNERS.flat()),
);
