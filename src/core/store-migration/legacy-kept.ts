/**
 * Where a switched machine still keeps a legacy file: the archive its
 * legacy-tree removal moved the tree into, inside this machine's
 * device-local state (`removal.ts`). The fact lives in the rules module
 * (`brain/gates/legacy-archive.ts`); this module re-exports it by name so
 * existing callers keep their path.
 */

export { legacyArchivePath } from "../brain/gates/legacy-archive.ts";
