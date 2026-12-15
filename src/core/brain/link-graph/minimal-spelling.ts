/**
 * The minimal-spelling chooser for inbound wikilink retargets.
 *
 * The chooser is a pure fact of the notes module, an earlier module the link
 * graph may import; this module re-exports it by name so existing callers
 * and tests keep their path.
 */

export { minimalSpellingFor } from "../notes/minimal-spelling.ts";
