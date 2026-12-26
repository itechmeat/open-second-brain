/** Tools registered by the planned module `core/brain/secrets`. */

import { ADMIN_TOOLS } from "../../../brain/admin-tools.ts";
import type { ToolRegistration } from "../../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_secrets",
    from: ADMIN_TOOLS,
    position: 53,
    replaces: true,
    startsPrograms: true,
    brain: true,
  },
];
