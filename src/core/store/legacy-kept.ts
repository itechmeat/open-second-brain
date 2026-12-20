/**
 * Where a switched machine still keeps a legacy file: the archive its
 * legacy-tree removal moved the tree into, inside this machine's
 * device-local state (`removal.ts`). Storage computes the path in
 * `removal-marker.ts`; this module re-exports it by name so existing
 * callers keep their path.
 */

export { legacyArchivePath } from "./removal-marker.ts";
