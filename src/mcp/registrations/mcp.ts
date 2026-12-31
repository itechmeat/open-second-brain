/** Tools registered by the planned module `mcp`. */

import { buildHydrateTool, TOOL_HYDRATE_NAME } from "../hydrate-tool.ts";
import type { ToolRegistration } from "./compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "second_brain_capabilities", position: 0 },
  { tool: "brain_artifact_get", position: 120, windows: { recall: 4, working: 30 } },
  { tool: TOOL_HYDRATE_NAME, build: buildHydrateTool, position: 128, windows: { working: 35 } },
];
