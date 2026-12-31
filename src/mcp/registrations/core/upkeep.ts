/** Tools registered by the planned module `core/upkeep`. */

import { ADMIN_TOOLS } from "../../brain/admin-tools.ts";
import { HYGIENE_TOOLS } from "../../brain/hygiene-tools.ts";
import { STORAGE_TOOLS } from "../../brain/storage-tools.ts";
import { WATCHDOG_TOOLS } from "../../watchdog-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_maintenance",
    from: ADMIN_TOOLS,
    position: 54,
    replaces: true,
    startsPrograms: true,
    brain: true,
  },
  {
    tool: "brain_hygiene",
    from: HYGIENE_TOOLS,
    position: 74,
    replaces: true,
    startsPrograms: true,
    brain: true,
    windows: { working: 11 },
  },
  { tool: "brain_storage", from: STORAGE_TOOLS, position: 104, brain: true },
  { tool: "brain_watchdog", from: WATCHDOG_TOOLS, position: 123, replaces: true },
];
