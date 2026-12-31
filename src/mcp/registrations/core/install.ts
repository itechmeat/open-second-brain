/** Tools registered by the planned module `core/install`. */

import { WIRING_TOOLS } from "../../wiring-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "vault_health", position: 119, startsPrograms: true, windows: { working: 29 } },
  { tool: "second_brain_wiring", from: WIRING_TOOLS, position: 127, startsPrograms: true },
];
