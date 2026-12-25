/** Tools registered by the planned module `core/project-history`. */

import { KNOWLEDGE_TOOLS } from "../../brain/knowledge-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_codegraph_report",
    from: KNOWLEDGE_TOOLS,
    position: 41,
    startsPrograms: true,
    brain: true,
  },
];
