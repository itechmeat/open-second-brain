/** Tools registered by the planned module `core/commitments`. */

import { CALENDAR_TOOLS } from "../../brain/calendar-tools.ts";
import { DECISIONS_TOOLS } from "../../brain/decisions-tools.ts";
import { KNOWLEDGE_TOOLS } from "../../brain/knowledge-tools.ts";
import { PLEDGE_TOOLS } from "../../brain/pledge-tools.ts";
import { PROCEDURE_TOOLS } from "../../brain/procedure-tools.ts";
import { WORKSPACE_TOOLS } from "../../brain/workspace-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_idea_discovery",
    from: KNOWLEDGE_TOOLS,
    position: 48,
    replaces: true,
    brain: true,
  },
  { tool: "brain_intention", from: WORKSPACE_TOOLS, position: 66, replaces: true, brain: true },
  {
    tool: "brain_trigger",
    from: WORKSPACE_TOOLS,
    position: 67,
    replaces: true,
    startsPrograms: true,
    brain: true,
  },
  { tool: "brain_recurrence", from: PROCEDURE_TOOLS, position: 71, replaces: true, brain: true },
  {
    tool: "brain_obligation",
    from: CALENDAR_TOOLS,
    position: 94,
    replaces: true,
    brain: true,
    windows: { working: 16 },
  },
  { tool: "brain_agenda", from: CALENDAR_TOOLS, position: 95, brain: true },
  { tool: "brain_pledge", from: PLEDGE_TOOLS, position: 96, replaces: false, brain: true },
  { tool: "brain_intake_pledges", from: PLEDGE_TOOLS, position: 97, replaces: true, brain: true },
  {
    tool: "brain_decision",
    from: DECISIONS_TOOLS,
    position: 102,
    replaces: true,
    brain: true,
    windows: { working: 19 },
  },
];
