/** Tools registered by the planned module `core/dream`. */

import { DREAM_OWNER_TOOLS } from "../../brain/dream-owner-tool.ts";
import { FEEDBACK_TOOLS } from "../../brain/feedback-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_dream",
    from: FEEDBACK_TOOLS,
    position: 4,
    replaces: true,
    startsPrograms: true,
    brain: true,
    windows: { working: 2 },
  },
  {
    tool: "brain_dream_owner",
    from: DREAM_OWNER_TOOLS,
    position: 109,
    replaces: false,
    brain: true,
    windows: { working: 24 },
  },
];
