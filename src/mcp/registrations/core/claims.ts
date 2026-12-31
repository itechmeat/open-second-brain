/** Tools registered by the planned module `core/claims`. */

import { ADMIN_TOOLS } from "../../brain/admin-tools.ts";
import { DERIVE_TOOLS } from "../../brain/derive-tools.ts";
import { DESIGN_NOTE_TOOLS } from "../../brain/design-note-tools.ts";
import { ENTITY_TOOLS } from "../../brain/entity-tools.ts";
import { KNOWLEDGE_TOOLS } from "../../brain/knowledge-tools.ts";
import { TENSION_TOOLS } from "../../brain/tension-tools.ts";
import { SCHEMA_TOOLS } from "../../schema-tools.ts";
import type { ToolRegistration } from "../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  { tool: "brain_entity", from: ENTITY_TOOLS, position: 32, brain: true },
  { tool: "brain_claims", from: KNOWLEDGE_TOOLS, position: 40, replaces: false, brain: true },
  { tool: "brain_truth", from: KNOWLEDGE_TOOLS, position: 49, replaces: false, brain: true },
  { tool: "brain_dead_ends", from: KNOWLEDGE_TOOLS, position: 50, replaces: false, brain: true },
  {
    tool: "brain_labels",
    from: ADMIN_TOOLS,
    position: 51,
    replaces: true,
    brain: true,
    windows: { working: 9 },
  },
  {
    tool: "brain_design_note",
    from: DESIGN_NOTE_TOOLS,
    position: 82,
    replaces: false,
    brain: true,
  },
  { tool: "brain_derive_fact", from: DERIVE_TOOLS, position: 84, replaces: false, brain: true },
  {
    tool: "brain_tension",
    from: TENSION_TOOLS,
    position: 103,
    replaces: true,
    brain: true,
    windows: { working: 20 },
  },
  { tool: "schema_inspect", from: SCHEMA_TOOLS, position: 121, windows: { working: 31 } },
  {
    tool: "schema_apply_mutations",
    from: SCHEMA_TOOLS,
    position: 122,
    replaces: true,
    windows: { working: 32 },
  },
];
