/** Tools registered by the planned module `core/search`. */

import { CHANGES_TOOLS } from "../../brain/changes-tools.ts";
import { QUERY_TOOLS } from "../../brain/query-tools.ts";
import { RECALL_TOOLS } from "../../brain/recall-tools.ts";
import { SEARCH_TOOLS } from "../../search-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "brain_query", from: QUERY_TOOLS, position: 23, brain: true, windows: { working: 5 } },
  { tool: "brain_benchmark", from: RECALL_TOOLS, position: 55, brain: true },
  { tool: "brain_tune", from: RECALL_TOOLS, position: 56, replaces: true, brain: true },
  { tool: "brain_recall_telemetry", from: RECALL_TOOLS, position: 57, brain: true },
  { tool: "brain_retrieval_plan", from: RECALL_TOOLS, position: 59, brain: true },
  { tool: "brain_knowledge_gaps", from: RECALL_TOOLS, position: 62, brain: true },
  {
    tool: "brain_changes",
    from: CHANGES_TOOLS,
    position: 106,
    brain: true,
    windows: { working: 21 },
  },
  {
    tool: "brain_recall_feedback",
    from: SEARCH_TOOLS,
    position: 113,
    replaces: false,
    windows: { recall: 2 },
  },
  {
    tool: "brain_recall_gate",
    from: SEARCH_TOOLS,
    position: 114,
    windows: { recall: 1, working: 27 },
  },
  {
    tool: "brain_search",
    from: SEARCH_TOOLS,
    position: 115,
    replaces: false,
    windows: { recall: 0, minimal: 0, working: 28 },
  },
  { tool: "brain_search_expand", from: SEARCH_TOOLS, position: 116 },
  { tool: "brain_eval", from: SEARCH_TOOLS, position: 117 },
  { tool: "brain_file_context", from: SEARCH_TOOLS, position: 118 },
  { tool: "brain_search_fields", from: SEARCH_TOOLS, position: 129 },
];
