/** Tools registered by the planned module `core/audit`. */

import { ATTEST_TOOLS } from "../../brain/attest-tools.ts";
import { FEEDBACK_TOOLS } from "../../brain/feedback-tools.ts";
import { GENERATION_TOOLS } from "../../brain/generation-tools.ts";
import { PACK_TOOLS } from "../../brain/pack-tools.ts";
import { QUERY_TOOLS } from "../../brain/query-tools.ts";
import { RECALL_TOOLS } from "../../brain/recall-tools.ts";
import { RECEIPT_TOOLS } from "../../brain/receipt-tools.ts";
import { SYNTHESIS_TOOLS } from "../../brain/synthesis-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "brain_observed_use", from: FEEDBACK_TOOLS, position: 7, replaces: false, brain: true },
  { tool: "brain_context_receipts", from: PACK_TOOLS, position: 17, brain: true },
  { tool: "brain_event_trace", from: PACK_TOOLS, position: 18, brain: true },
  { tool: "brain_agent_query", from: QUERY_TOOLS, position: 24, brain: true },
  { tool: "brain_agent_diff", from: QUERY_TOOLS, position: 27, brain: true },
  { tool: "brain_attestations", from: ATTEST_TOOLS, position: 37, brain: true },
  { tool: "brain_token_impact", from: RECALL_TOOLS, position: 60, replaces: false, brain: true },
  { tool: "brain_idea_lineage", from: SYNTHESIS_TOOLS, position: 91, brain: true },
  {
    tool: "brain_generation_reports",
    from: GENERATION_TOOLS,
    position: 93,
    replaces: false,
    brain: true,
  },
  { tool: "brain_receipts", from: RECEIPT_TOOLS, position: 105, replaces: true, brain: true },
];
