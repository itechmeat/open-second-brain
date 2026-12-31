/** Tools registered by the planned module `core/sources`. */

import { DISTILL_TOOLS } from "../../brain/distill-tools.ts";
import { INGEST_TOOLS } from "../../brain/ingest-tools.ts";
import { NER_TOOLS } from "../../brain/ner-tools.ts";
import { RESEARCH_TOOLS } from "../../brain/research-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "brain_intake_entities", from: NER_TOOLS, position: 75, replaces: true, brain: true },
  {
    tool: "brain_ingest_source",
    from: INGEST_TOOLS,
    position: 76,
    replaces: true,
    brain: true,
    windows: { working: 12 },
  },
  { tool: "brain_search_by_source", from: INGEST_TOOLS, position: 77, brain: true },
  { tool: "brain_delete_by_source", from: INGEST_TOOLS, position: 78, replaces: true, brain: true },
  {
    tool: "brain_ingest_batch_plan",
    from: INGEST_TOOLS,
    position: 79,
    replaces: false,
    brain: true,
  },
  { tool: "brain_distill_source", from: DISTILL_TOOLS, position: 80, replaces: true, brain: true },
  {
    tool: "brain_research_report",
    from: RESEARCH_TOOLS,
    position: 83,
    replaces: true,
    brain: true,
    windows: { working: 14 },
  },
];
