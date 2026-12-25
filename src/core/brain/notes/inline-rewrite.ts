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
  isMarkerFenceInfo,
  MARKER_SIGIL,
  MARKER_SIGILS,
  type ParsedMarker,
} from "./inline.ts";

/** A leading sigil, in either spelling, followed by white space. */
const SIGIL_RE = new RegExp(`(?:${MARKER_SIGILS.join("|")})(?=\\s)`);

/** An opening fence line and its info string. */
const FENCE_OPEN_RE = /^\s*```([A-Za-z0-9_-]*)\s*$/;

export interface RewriteOp {
  readonly marker: ParsedMarker;
  /** Resulting `sig-<date>-<slug>` (or any other id) to embed. */
  readonly signalId: string;
}

/**
 * Apply every op to the file at `path`. Ops are applied in document
 * order; line-shift from inserting a block-comment is handled by
 * processing the op list in reverse (so earlier line indices stay
 * valid).
 */
export async function rewriteMarkers(path: string, ops: ReadonlyArray<RewriteOp>): Promise<void> {
  if (ops.length === 0) return;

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
    withNoteLock(path, () => annotate(path, ops));
  } finally {
    await release();
  }
}

const withoutCr = (line: string): string => (line.endsWith("\r") ? line.slice(0, -1) : line);

/** Read the note, annotate each marker of `ops` that still stands, write it. */
function annotate(path: string, ops: ReadonlyArray<RewriteOp>): void {
  const original = readFileSync(path, "utf8");
  const lines = original.split("\n");

  // Sort ops descending by originLine so that inserts in block-form
  // ops don't shift the line indices of earlier ops.
  const sorted = [...ops].toSorted((a, b) => b.marker.originLine - a.marker.originLine);

  for (const op of sorted) {
    const idx = op.marker.originLine - 1;
    if (idx < 0 || idx >= lines.length) {
      // Off-the-end: file changed since the marker was discovered.
      // Skip silently rather than corrupt; the caller's next
      // `discoverMarkers` will re-find the live state.
      continue;
    }
    if (op.marker.shape === "inline") {
      const line = lines[idx]!;
      // Another writer moved the marker since it was discovered: this line may
      // be a marker nobody has read yet.
      if (withoutCr(line) !== withoutCr(op.marker.originText)) continue;
      // Replace the leading sigil with the current one and `✓ [[id]]` —
      // preserve any leading whitespace.
      const replaced = line.replace(SIGIL_RE, `${MARKER_SIGIL}✓ [[${op.signalId}]]`);
      lines[idx] = replaced;
    } else {
      // Block form: idx points at the opening marker fence line. Use an
      // exact-match check so an already-rewritten checked fence
      // fence (from a stale op replay) cannot be re-annotated.
      const fenceLine = lines[idx]!;
      if (!isMarkerFenceInfo(FENCE_OPEN_RE.exec(fenceLine)?.[1] ?? "")) {
        continue;
      }
      // Preserve any leading whitespace before the fence (CommonMark
      // allows up to 3 spaces of indentation on a fence).
      const indent = fenceLine.match(/^\s*/)?.[0] ?? "";
      lines[idx] = `${indent}\`\`\`${CHECKED_FENCE_INFO}`;
      // Insert the HTML-comment sentinel as the first body line.
      lines.splice(idx + 1, 0, `<!-- ${MARKER_SIGIL}✓ [[${op.signalId}]] -->`);
    }
  }

  const updated = lines.join("\n");
  if (updated === original) return; // nothing to do (defensive)
  atomicWriteFileSync(path, updated, { expectBefore: original });
}
