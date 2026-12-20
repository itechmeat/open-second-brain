/**
 * Folding text onto one line, shared by the HTML extraction and the
 * project manifests. Pure; no I/O.
 */

/** C0 control characters, DEL and C1 control characters: what folds a string onto one line. */
// oxlint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL_RUN = /[\u0000-\u001f\u007f-\u009f]+/g;

/** `text` on one line: every run of control characters becomes one space. */
export function oneLine(text: string): string {
  return text.replace(CONTROL_RUN, " ").trim();
}
