/** Tools registered by the planned module `core/brain/portability`. */

import { ENTITY_TOOLS } from "../../../brain/entity-tools.ts";
import { QUERY_TOOLS } from "../../../brain/query-tools.ts";
import type { ToolRegistration } from "../../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "brain_sources", from: QUERY_TOOLS, position: 30, brain: true },
  { tool: "brain_switch_vault", from: ENTITY_TOOLS, position: 33, replaces: true, brain: true },
];
