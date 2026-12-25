/**
 * Atomic in-place annotation of `@o2b` markers with their captured
 * signal id. A marker written in the spelling of a released version
 * (`short-name.ts`) is annotated in the current one, so the rewrite that
 * happens anyway carries the note to the new spelling.
 *
 * Two shapes:
 *
 *   - Inline: replace the sigil with `@o2b✓ [[<sig-id>]]`, keeping the
 *     rest of the line. The leading sentinel `@o2b✓` is what {@link
 *     discoverMarkers} skips on a re-run, providing idempotency.
 *
 *   - Block: flip the opening info-string to `o2b-checked` and insert
 *     `<!-- @o2b✓ [[<sig-id>]] -->` as the new first body line.
 *     The fence body is preserved verbatim so the human-readable
 *     payload stays in the source file (Obsidian renderers don't
 *     interpret HTML comments inside fenced blocks).
 *
 * Concurrency: a `proper-lockfile` lock on the parent directory
 * serialises rewrites. Per-file locks would race against the temp
 * file `atomicWriteFileSync` itself creates next to the target. The read
 * and the write also run under the note's own lock on this device
 * (`withNoteLock`), so a note tool of another process loses nothing to them.
 *
 * Atomicity: writes go through {@link atomicWriteFileSync}, which
 * uses the tmp-file-and-rename pattern. A crash mid-rewrite leaves
 * the previous version intact; the new version becomes visible only
 * after the directory entry is updated.
 */

import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

import { atomicWriteFileSync } from "../../fs-atomic.ts";
import { lockDir } from "../../fs-lock.ts";
import { withNoteLock } from "../../store/local-lock.ts";
import {
  CHECKED_FENCE_INFO,
  discoverMarkers,
  MARKER_SIGIL,
  MARKER_SIGILS,
  type ParsedMarker,
} from "./inline.ts";

/** A leading sigil, in either spelling, followed by white space. */
const SIGIL_RE = new RegExp(`(?:${MARKER_SIGILS.join("|")})(?=\\s)`);

export interface RewriteOp {
  readonly marker: ParsedMarker;
  /** Resulting `sig-<date>-<slug>` (or any other id) to embed. */
  readonly signalId: string;
}

/**
 * Apply every op to the file at `path`. Ops are applied in document
 * order; line-shift from inserting a block-comment is handled by
 * processing the op list in reverse (so earlier line indices stay
 * valid). Answers with the ops it applied: one whose marker moved or changed
 * since it was found is left out, and the marker stays live.
 */
export async function rewriteMarkers(
  path: string,
  ops: ReadonlyArray<RewriteOp>,
): Promise<ReadonlySet<RewriteOp>> {
  if (ops.length === 0) return new Set();

  // proper-lockfile requires the target to exist; locking the parent
  // directory serialises concurrent rewrites of the same file.
  const parent = dirname(path);
  mkdirSync(parent, { recursive: true });

  const release = await lockDir(parent, {
    retries: 30,
    factor: 1.2,
    minTimeoutMs: 30,
    maxTimeoutMs: 500,
    stale: 10_000,
    // A transient fault (an I/O error on the create, or on the look at a
    // refused name) is retried within the same budget; `lockDir` keeps a
    // named fault of the directory immediate.
    retryOnError: () => true,
  });
  try {
    return withNoteLock(path, () => annotate(path, ops));
  } finally {
    await release();
  }
}

/** A marker by its place and its text, whatever the line ends of the note. */
const placeOf = ({ originLine, shape, originText }: ParsedMarker): string =>
  JSON.stringify([originLine, shape, originText.replace(/\r$/gm, "")]);

/** Read the note, annotate each marker of `ops` that still stands, write it. */
function annotate(path: string, ops: ReadonlyArray<RewriteOp>): ReadonlySet<RewriteOp> {
  const original = readFileSync(path, "utf8");
  const lines = original.split("\n");

  // Sort ops descending by originLine so that inserts in block-form
  // ops don't shift the line indices of earlier ops.
  const sorted = [...ops].toSorted((a, b) => b.marker.originLine - a.marker.originLine);
  const applied = new Set<RewriteOp>();

  // Another writer may have moved or changed a marker since it was found: what
  // stands in its place may be one nobody has read yet, so both are left.
  const standing = new Set(discoverMarkers(original).map(placeOf));

  for (const op of sorted) {
    if (!standing.delete(placeOf(op.marker))) continue;
    const idx = op.marker.originLine - 1;
    const line = lines[idx]!;
    applied.add(op);
    if (op.marker.shape === "inline") {
      // Replace the leading sigil with the current one and `✓ [[id]]` —
      // preserve any leading whitespace.
      const replaced = line.replace(SIGIL_RE, `${MARKER_SIGIL}✓ [[${op.signalId}]]`);
      lines[idx] = replaced;
    } else {
      // Block form: idx points at the opening marker fence line. Preserve any
      // leading whitespace before the fence (CommonMark allows up to 3 spaces
      // of indentation on a fence).
      const indent = line.match(/^\s*/)?.[0] ?? "";
      lines[idx] = `${indent}\`\`\`${CHECKED_FENCE_INFO}`;
      // Insert the HTML-comment sentinel as the first body line.
      lines.splice(idx + 1, 0, `<!-- ${MARKER_SIGIL}✓ [[${op.signalId}]] -->`);
    }
  }

  const updated = lines.join("\n");
  if (updated !== original) atomicWriteFileSync(path, updated, { expectBefore: original });
  return applied;
}
