/** Tools registered by the planned module `core/board`. */

import { BOARD_TOOLS } from "../../brain/board-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_board",
    from: BOARD_TOOLS,
    position: 110,
    replaces: false,
    startsPrograms: true,
    brain: true,
    windows: { working: 25 },
  },
];
