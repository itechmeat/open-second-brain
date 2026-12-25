/** Tools registered by the planned module `core/pulse`. */

import { PULSE_TOOLS } from "../../brain/pulse-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_pulse",
    from: PULSE_TOOLS,
    position: 111,
    replaces: true,
    startsPrograms: true,
    brain: true,
    writer: 1,
  },
];
