/** Tools registered by the planned module `core/runtime`. */

import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "second_brain_status", position: 1, windows: { working: 0 } },
];
