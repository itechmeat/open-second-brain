/** Tools registered by the planned module `core/graph`. */

import { LANDSCAPE_TOOLS } from "../../brain/landscape-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "brain_mcp_landscape", from: LANDSCAPE_TOOLS, position: 73, brain: true },
];
