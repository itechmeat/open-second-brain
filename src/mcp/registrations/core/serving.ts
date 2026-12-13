/** Tools registered by the planned module `core/serving`. */

import { RECALL_TOOLS } from "../../brain/recall-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "brain_route_metrics", from: RECALL_TOOLS, position: 58, brain: true },
];
