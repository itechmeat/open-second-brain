/** Tools registered by the planned module `core/surface`. */

import { PROCEDURE_TOOLS } from "../../brain/procedure-tools.ts";
import { SKILL_TOOLS } from "../../skill-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_skill_proposals",
    from: PROCEDURE_TOOLS,
    position: 68,
    replaces: true,
    brain: true,
  },
  { tool: "brain_skill_rewrite_status", from: PROCEDURE_TOOLS, position: 69, brain: true },
  {
    tool: "brain_procedural_memory",
    from: PROCEDURE_TOOLS,
    position: 70,
    replaces: false,
    brain: true,
  },
  {
    tool: "brain_procedural_graph",
    from: PROCEDURE_TOOLS,
    position: 72,
    replaces: false,
    brain: true,
  },
  { tool: "list_skills", from: SKILL_TOOLS, position: 124 },
  { tool: "get_skill", from: SKILL_TOOLS, position: 125, windows: { working: 33 } },
  { tool: "skills_attach", from: SKILL_TOOLS, position: 126, windows: { working: 34 } },
];
