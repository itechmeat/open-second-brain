/** Tools registered by the planned module `core/brain/sessions`. */

import { MEMORY_BRIDGE_TOOLS } from "../../../brain/memory-bridge-tools.ts";
import { RECALL_TOOLS } from "../../../brain/recall-tools.ts";
import { SYNTHESIS_TOOLS } from "../../../brain/synthesis-tools.ts";
import type { ToolRegistration } from "../../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "brain_session_grep", from: RECALL_TOOLS, position: 63, brain: true },
  { tool: "brain_session_describe", from: RECALL_TOOLS, position: 64, brain: true },
  {
    tool: "brain_session_expand",
    from: RECALL_TOOLS,
    position: 65,
    brain: true,
    windows: { working: 10 },
  },
  {
    tool: "brain_session_summary",
    from: SYNTHESIS_TOOLS,
    position: 89,
    replaces: false,
    startsPrograms: true,
    brain: true,
  },
  {
    tool: "brain_session_checkpoint",
    from: SYNTHESIS_TOOLS,
    position: 90,
    replaces: false,
    startsPrograms: true,
    brain: true,
  },
  {
    tool: "brain_memory_bridge",
    from: MEMORY_BRIDGE_TOOLS,
    position: 98,
    replaces: false,
    brain: true,
  },
];
