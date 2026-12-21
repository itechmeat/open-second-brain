/**
 * Marker-fenced managed block editor for text-format configs.
 *
 * Used by Aider (managed block inside YAML) and any text-fallback
 * adapter. Mirrors the convention already in `o2b brain protect`:
 * a block fenced by `# >>> open-second-brain managed >>>` /
 * `# <<< open-second-brain managed <<<` is the unit of overwrite;
 * everything outside is preserved byte-for-byte.
 *
 * Markers are parametrised so different adapters can use different
 * comment styles if needed (e.g. `// >>>` for JS-style configs).
 */

// The markers and the read side of the block are facts the writeback
// contract of the notes reads as well; they live in
// `brain/notes/managed-block-read.ts` and are re-exported here by name.
export { DEFAULT_BEGIN_MARKER, DEFAULT_END_MARKER } from "../paths/index.ts";
export {
  extractManagedBlock,
  hasManagedBlock,
  type BlockOpts,
} from "../brain/notes/managed-block-read.ts";
import {
  findMarkers,
  resolve,
  splitLines,
  type BlockOpts,
  type LineMatches,
} from "../brain/notes/managed-block-read.ts";

export class ManagedBlockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManagedBlockError";
  }
}

function validateMarkers(matches: LineMatches): void {
  const { beginIdxs, endIdxs } = matches;
  if (beginIdxs.length > 1) {
    throw new ManagedBlockError("multiple begin markers found; refusing to overwrite");
  }
  if (endIdxs.length > 1) {
    throw new ManagedBlockError("multiple end markers found; refusing to overwrite");
  }
  if (beginIdxs.length === 1 && endIdxs.length === 0) {
    throw new ManagedBlockError("begin marker without matching end; refusing to overwrite");
  }
  if (beginIdxs.length === 0 && endIdxs.length === 1) {
    throw new ManagedBlockError("end marker without matching begin; refusing to overwrite");
  }
  if (beginIdxs.length === 1 && endIdxs.length === 1 && endIdxs[0]! < beginIdxs[0]!) {
    throw new ManagedBlockError("end marker appears before begin marker; refusing to overwrite");
  }
}

interface LineEnding {
  readonly newline: string;
  readonly trailing: boolean;
}

function detectLineEnding(text: string): LineEnding {
  const trailing = text.length > 0 && (text.endsWith("\n") || text.endsWith("\r\n"));
  if (text.includes("\r\n")) return { newline: "\r\n", trailing };
  return { newline: "\n", trailing };
}

function join(lines: ReadonlyArray<string>, ending: LineEnding): string {
  return lines.join(ending.newline) + (ending.trailing ? ending.newline : "");
}

/**
 * Insert or replace the managed block. Idempotent: re-applying with
 * the same body yields byte-equal output.
 */
export function insertManagedBlock(current: string, body: string, opts: BlockOpts = {}): string {
  const resolved = resolve(opts);
  const ending = detectLineEnding(current);
  const lines = splitLines(current);
  const matches = findMarkers(lines, resolved);
  validateMarkers(matches);

  // Normalise the body lines so the output is deterministic.
  const bodyLines = splitLines(body);

  let nextLines: string[];
  if (matches.beginIdxs.length === 1 && matches.endIdxs.length === 1) {
    nextLines = [
      ...lines.slice(0, matches.beginIdxs[0]!),
      resolved.begin,
      ...bodyLines,
      resolved.end,
      ...lines.slice(matches.endIdxs[0]! + 1),
    ];
  } else {
    // Append; ensure one blank line separating user content from our block
    // when the prior content didn't already end empty.
    const sep = lines.length > 0 && lines[lines.length - 1] !== "" ? [""] : [];
    nextLines = [...lines, ...sep, resolved.begin, ...bodyLines, resolved.end];
  }

  return join(nextLines, { newline: ending.newline, trailing: true });
}

/**
 * Remove the managed block (and its markers). Collapses surrounding
 * blank lines so the file doesn't grow vertical whitespace on repeat
 * install/uninstall cycles.
 */
export function removeManagedBlock(current: string, opts: BlockOpts = {}): string {
  const resolved = resolve(opts);
  const ending = detectLineEnding(current);
  const lines = splitLines(current);
  const matches = findMarkers(lines, resolved);
  if (matches.beginIdxs.length === 0 && matches.endIdxs.length === 0) {
    return current;
  }
  validateMarkers(matches);

  const begin = matches.beginIdxs[0]!;
  const end = matches.endIdxs[0]!;
  const before = lines.slice(0, begin);
  const after = lines.slice(end + 1);

  // Collapse blank-line padding: trailing blanks on `before` + leading
  // blanks on `after` collapse to one separator (or nothing if either
  // side is empty).
  while (before.length > 0 && before[before.length - 1] === "") before.pop();
  while (after.length > 0 && after[0] === "") after.shift();

  let nextLines: string[];
  if (before.length === 0 && after.length === 0) {
    nextLines = [];
  } else if (before.length === 0) {
    nextLines = after;
  } else if (after.length === 0) {
    nextLines = before;
  } else {
    nextLines = [...before, "", ...after];
  }

  return join(nextLines, { newline: ending.newline, trailing: ending.trailing });
}
