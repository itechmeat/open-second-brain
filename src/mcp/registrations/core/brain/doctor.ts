/** Tools registered by the planned module `core/brain/doctor`. */

import { HEALTH_TOOLS } from "../../../brain/health-tools.ts";
import type { ToolRegistration } from "../../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_doctor",
    from: HEALTH_TOOLS,
    position: 34,
    replaces: true,
    startsPrograms: true,
    brain: true,
    windows: { working: 6 },
  },
  { tool: "brain_health", from: HEALTH_TOOLS, position: 35, startsPrograms: true, brain: true },
];
