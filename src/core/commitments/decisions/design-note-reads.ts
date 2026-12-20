/**
 * The decision and link-candidate reads a design note is planned with
 * (`DesignNoteReads` of `../design-note.ts`): the decision store's list and
 * matcher of `record.ts`, and the link-candidate manifest of
 * `../notes/link-candidates.ts` with its schema hint. The design note is an
 * earlier module than both, so the commands that plan a note (the command
 * line verb and the MCP tool) supply this one value.
 */

import type { DesignNoteReads } from "../../claims/design-note.ts";
import {
  buildLinkCandidateManifest,
  linkCandidateSchemaHint,
} from "../../brain/notes/link-candidates.ts";
import { findSimilarDecisions, listDecisions } from "./record.ts";

export const DESIGN_NOTE_READS: DesignNoteReads = Object.freeze({
  listDecisions,
  findSimilarDecisions,
  linkCandidates: (vault: string, opts: Parameters<DesignNoteReads["linkCandidates"]>[1]) => {
    const manifest = buildLinkCandidateManifest(vault, opts);
    return { manifest, schemaHint: linkCandidateSchemaHint(manifest) };
  },
});
