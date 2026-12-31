/** Tools registered by the planned module `core/topics`. */

import { TOPIC_TOOLS } from "../../brain/topic-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_topic",
    from: TOPIC_TOOLS,
    position: 107,
    replaces: false,
    brain: true,
    windows: { working: 22 },
  },
];
