/** Tools registered by the planned module `core/brain/policy`. */

import { SETTINGS_TOOLS } from "../../../brain/settings-tools.ts";
import type { ToolRegistration } from "../../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_settings",
    from: SETTINGS_TOOLS,
    position: 108,
    replaces: true,
    brain: true,
    windows: { working: 23 },
  },
];
