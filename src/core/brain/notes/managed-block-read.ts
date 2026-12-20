/**
 * The read side of the marker-fenced managed block
 * (`install/managed-block.ts` holds the editor and its full
 * description): the line split and marker scan, and the two reads.
 * The default markers are the usage pair of
 * `brain/trust/rules-block-id.ts`, re-exported here by name.
 * Pure; no I/O.
 */

import { DEFAULT_BEGIN_MARKER, DEFAULT_END_MARKER } from "../../rules/trust/rules-block-id.ts";

export { DEFAULT_BEGIN_MARKER, DEFAULT_END_MARKER };

export interface BlockOpts {
  readonly beginMarker?: string;
  readonly endMarker?: string;
}

export interface ResolvedOpts {
  readonly begin: string;
  readonly end: string;
}

export function resolve(opts: BlockOpts): ResolvedOpts {
  return {
    begin: opts.beginMarker ?? DEFAULT_BEGIN_MARKER,
    end: opts.endMarker ?? DEFAULT_END_MARKER,
  };
}

export interface LineMatches {
  readonly beginIdxs: number[];
  readonly endIdxs: number[];
}

export function findMarkers(lines: ReadonlyArray<string>, opts: ResolvedOpts): LineMatches {
  const beginIdxs: number[] = [];
  const endIdxs: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === opts.begin) beginIdxs.push(i);
    if (lines[i] === opts.end) endIdxs.push(i);
  }
  return { beginIdxs, endIdxs };
}

export function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  // Normalise CRLF to LF for processing; we'll restore on join.
  const normalised = text.replace(/\r\n/g, "\n");
  const lines = normalised.split("\n");
  // If the source had a trailing newline, the final split entry is an empty
  // string. Drop it; we restore the trailing newline on output.
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function hasManagedBlock(current: string, opts: BlockOpts = {}): boolean {
  const resolved = resolve(opts);
  const lines = splitLines(current);
  const { beginIdxs, endIdxs } = findMarkers(lines, resolved);
  return beginIdxs.length === 1 && endIdxs.length === 1 && endIdxs[0]! > beginIdxs[0]!;
}

export function extractManagedBlock(current: string, opts: BlockOpts = {}): string | null {
  const resolved = resolve(opts);
  const lines = splitLines(current);
  const { beginIdxs, endIdxs } = findMarkers(lines, resolved);
  if (beginIdxs.length !== 1 || endIdxs.length !== 1) return null;
  const begin = beginIdxs[0]!;
  const end = endIdxs[0]!;
  if (end <= begin) return null;
  return lines.slice(begin + 1, end).join("\n");
}
