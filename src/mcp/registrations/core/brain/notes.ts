/** Tools registered by the planned module `core/brain/notes`. */

import { ADMIN_TOOLS } from "../../../brain/admin-tools.ts";
import { CONTEXT_TOOLS } from "../../../brain/context-tools.ts";
import { FEEDBACK_TOOLS } from "../../../brain/feedback-tools.ts";
import { LIFECYCLE_FILE_TOOLS } from "../../../brain/lifecycle-file-tools.ts";
import { NOTES_TOOLS } from "../../../brain/notes-tools.ts";
import { QUERY_TOOLS } from "../../../brain/query-tools.ts";
import { SYNTHESIS_TOOLS } from "../../../brain/synthesis-tools.ts";
import { WRITE_BATCH_TOOLS } from "../../../brain/write-batch-tools.ts";
import type { ToolRegistration } from "../../compose.ts";

export const TOOL_REGISTRATIONS: ReadonlyArray<ToolRegistration> = [
  {
    tool: "brain_note",
    from: FEEDBACK_TOOLS,
    position: 6,
    replaces: false,
    brain: true,
    writer: 4,
  },
  {
    tool: "brain_write_session",
    from: CONTEXT_TOOLS,
    position: 13,
    replaces: true,
    brain: true,
    windows: { working: 3 },
  },
  { tool: "brain_writes", from: QUERY_TOOLS, position: 25, brain: true },
  { tool: "brain_write_destinations", from: QUERY_TOOLS, position: 26, brain: true },
  { tool: "brain_tiers", from: ADMIN_TOOLS, position: 52, replaces: true, brain: true },
  { tool: "brain_create_note", from: NOTES_TOOLS, position: 85, replaces: false, brain: true },
  { tool: "brain_update_note", from: NOTES_TOOLS, position: 86, replaces: true, brain: true },
  {
    tool: "brain_append_note",
    from: NOTES_TOOLS,
    position: 87,
    replaces: false,
    brain: true,
    windows: { working: 15 },
  },
  { tool: "brain_write_batch", from: WRITE_BATCH_TOOLS, position: 88, replaces: true, brain: true },
  {
    tool: "brain_note_history",
    from: SYNTHESIS_TOOLS,
    position: 92,
    startsPrograms: true,
    brain: true,
  },
  {
    tool: "brain_note_lifecycle",
    from: LIFECYCLE_FILE_TOOLS,
    position: 100,
    replaces: true,
    brain: true,
    windows: { working: 17 },
  },
  {
    tool: "brain_scaffold_stub",
    from: LIFECYCLE_FILE_TOOLS,
    position: 101,
    replaces: false,
    brain: true,
    windows: { working: 18 },
  },
  { tool: "brain_read_note", from: NOTES_TOOLS, position: 131, windows: { working: 36 } },
];
