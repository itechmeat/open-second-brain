/** Tools registered by the planned module `core/delivery`. */

import { ANALYTICS_TOOLS } from "../../brain/analytics-tools.ts";
import { BRIEF_TOOLS } from "../../brain/brief-tools.ts";
import { CONTEXT_TOOLS } from "../../brain/context-tools.ts";
import { HEALTH_TOOLS } from "../../brain/health-tools.ts";
import { KNOWLEDGE_TOOLS } from "../../brain/knowledge-tools.ts";
import { PACK_TOOLS } from "../../brain/pack-tools.ts";
import { RECALL_TOOLS } from "../../brain/recall-tools.ts";
import { REVIEW_TOOLS } from "../../brain/review-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "brain_stale_scan", from: REVIEW_TOOLS, position: 12, brain: true },
  {
    tool: "brain_pinned_context",
    from: CONTEXT_TOOLS,
    position: 14,
    replaces: true,
    brain: true,
    writer: 5,
  },
  {
    tool: "brain_context",
    from: CONTEXT_TOOLS,
    position: 15,
    replaces: false,
    startsPrograms: true,
    brain: true,
    writer: 2,
  },
  {
    tool: "brain_context_pack",
    from: PACK_TOOLS,
    position: 16,
    brain: true,
    windows: { recall: 3, working: 4 },
  },
  { tool: "brain_context_presets", from: PACK_TOOLS, position: 19, brain: true },
  { tool: "brain_pre_compress_pack", from: PACK_TOOLS, position: 20, brain: true },
  {
    tool: "brain_pre_compact_extract",
    from: PACK_TOOLS,
    position: 21,
    replaces: false,
    brain: true,
  },
  {
    tool: "brain_anticipatory_context",
    from: PACK_TOOLS,
    position: 22,
    replaces: false,
    brain: true,
  },
  { tool: "brain_status", from: HEALTH_TOOLS, position: 36, startsPrograms: true, brain: true },
  {
    tool: "brain_brief",
    from: BRIEF_TOOLS,
    position: 38,
    replaces: false,
    startsPrograms: true,
    brain: true,
    windows: { working: 7 },
  },
  {
    tool: "brain_analytics",
    from: ANALYTICS_TOOLS,
    position: 39,
    replaces: false,
    brain: true,
    windows: { working: 8 },
  },
  { tool: "brain_foresight", from: KNOWLEDGE_TOOLS, position: 42, brain: true },
  {
    tool: "brain_deep_synthesis",
    from: KNOWLEDGE_TOOLS,
    position: 46,
    replaces: true,
    brain: true,
  },
  { tool: "brain_diarize", from: KNOWLEDGE_TOOLS, position: 47, brain: true },
  {
    tool: "brain_context_pack_outcome",
    from: RECALL_TOOLS,
    position: 61,
    replaces: false,
    brain: true,
    windows: { working: 37 },
  },
];
