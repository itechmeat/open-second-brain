/** Tools registered by the planned module `core/brain/link-graph`. */

import { KNOWLEDGE_TOOLS } from "../../../brain/knowledge-tools.ts";
import { QUERY_TOOLS } from "../../../brain/query-tools.ts";
import type { ToolRegistration } from "../../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "brain_backlinks", from: QUERY_TOOLS, position: 28, brain: true },
  { tool: "brain_unlinked_mentions", from: QUERY_TOOLS, position: 31, brain: true },
  { tool: "brain_bridges", from: KNOWLEDGE_TOOLS, position: 43, replaces: false, brain: true },
  { tool: "brain_clusters", from: KNOWLEDGE_TOOLS, position: 44, replaces: true, brain: true },
  { tool: "brain_moc_audit", from: KNOWLEDGE_TOOLS, position: 45, brain: true },
  { tool: "brain_note_links", from: KNOWLEDGE_TOOLS, position: 130 },
];
