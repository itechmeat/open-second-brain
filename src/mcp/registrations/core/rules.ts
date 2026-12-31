/** Tools registered by the planned module `core/rules`. */

import { EXTRACT_TOOLS } from "../../brain/extract-tools.ts";
import { FEEDBACK_TOOLS } from "../../brain/feedback-tools.ts";
import { LIFECYCLE_TOOLS } from "../../brain/lifecycle-tools.ts";
import { QUERY_TOOLS } from "../../brain/query-tools.ts";
import { REVIEW_TOOLS } from "../../brain/review-tools.ts";
import { RULES_TOOLS } from "../../brain/rules-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_feedback",
    from: FEEDBACK_TOOLS,
    position: 3,
    replaces: false,
    brain: true,
    writer: 3,
  },
  {
    tool: "brain_apply_evidence",
    from: FEEDBACK_TOOLS,
    position: 5,
    replaces: false,
    brain: true,
    writer: 0,
  },
  { tool: "brain_expire", from: FEEDBACK_TOOLS, position: 8, replaces: false, brain: true },
  { tool: "brain_intent_review", from: REVIEW_TOOLS, position: 9, brain: true },
  { tool: "brain_retention", from: REVIEW_TOOLS, position: 10, brain: true },
  { tool: "brain_review_candidates", from: REVIEW_TOOLS, position: 11, brain: true },
  { tool: "brain_audit", from: QUERY_TOOLS, position: 29, brain: true },
  {
    tool: "brain_extract_signals",
    from: EXTRACT_TOOLS,
    position: 81,
    replaces: false,
    brain: true,
    windows: { working: 13 },
  },
  { tool: "brain_lifecycle", from: LIFECYCLE_TOOLS, position: 99, replaces: true, brain: true },
  {
    tool: "brain_rules",
    from: RULES_TOOLS,
    position: 112,
    replaces: false,
    brain: true,
    windows: { working: 26 },
  },
];
