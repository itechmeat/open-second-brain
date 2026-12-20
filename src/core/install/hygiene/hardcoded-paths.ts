/**
 * Hardcoded home / absolute path hygiene scanner.
 *
 * O2B is installed across many machines and vault roots. A concrete
 * home path baked into shipped source, docs, generated examples, or a
 * plugin config template leaks the author's host layout and hands the
 * reader a copy-paste command that only works on the author's machine.
 * This module flags those paths deterministically so a CI report (and
 * the `hardcoded-paths.test.ts` gate) can keep them out of the tree.
 *
 * What it flags: a POSIX `/home/<user>/…` or `/Users/<user>/…` prefix,
 * or a Windows `X:\Users\<user>\…` prefix, whose `<user>` segment names
 * a *specific* account rather than a placeholder. Placeholder segments
 * (`user`, `you`, `me`, single/double-letter stand-ins, …) are intended
 * examples and pass. `~`, `$HOME`, `/path/to/…`, and non-home absolute
 * paths (`/usr`, `/etc`, `/tmp`, `#!/usr/bin/env …`) are never flagged.
 *
 * Escape hatch: a line carrying the marker `hygiene:allow-path` (in a
 * comment) suppresses findings on that line, so a genuinely intentional
 * concrete path can be annotated instead of triggering a false positive.
 *
 * Pure and text-based: {@link scanText} takes a string and returns
 * findings; {@link scanFiles} walks a file list. Neither mutates state.
 */

// The detector, its finding shape, the allow marker and the text scan are
// facts the write-path advisory of the notes reads as well; they live in
// `brain/notes/hardcoded-path-scan.ts` and are re-exported here by name.
export {
  HYGIENE_ALLOW_MARKER,
  scanText,
  type HardcodedPathDetector,
  type HardcodedPathFinding,
} from "../../brain/notes/hardcoded-path-scan.ts";
import { scanText, type HardcodedPathFinding } from "../../brain/notes/hardcoded-path-scan.ts";

/**
 * Scan a list of `{ file, content }` pairs. The caller is responsible
 * for reading files and deciding which ones are in scope; this keeps the
 * core pure and trivially testable. Findings preserve input order, then
 * line, then column.
 */
export function scanFiles(
  files: ReadonlyArray<{ readonly file: string; readonly content: string }>,
): HardcodedPathFinding[] {
  const out: HardcodedPathFinding[] = [];
  for (const { file, content } of files) {
    out.push(...scanText(content, file));
  }
  return out;
}

/** One-line human summary of a finding, suitable for a CI report. */
export function formatFinding(f: HardcodedPathFinding): string {
  return `${f.file}:${f.line}:${f.column}: hardcoded home path '${f.match}' (segment '${f.segment}', ${f.detector})`;
}
