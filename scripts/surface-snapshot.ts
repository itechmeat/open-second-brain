/**
 * The comparison behind every surface snapshot script
 * (`scripts/cli-surface.ts`, `scripts/mcp-surface.ts`).
 *
 * A snapshot is a repository-relative path and a renderer. The write form
 * rewrites the files that are missing or differ; the check form is the SAME
 * comparison with writing disabled, so what the test detects and what the
 * write form records can never diverge. Files are compared as bytes, the
 * UTF-8 encoding of the rendered text; nothing is decoded to decide it.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository root: the parent of this script's directory. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const CHECK_FLAG = "--check";

/** Exit code of an entry called with an argument it does not know. */
export const USAGE_EXIT_CODE = 2;

/** How a side with no line at the reported position is printed. */
export const END_OF_FILE = "<end of file>";

/** How a final line feed the other side lacks is printed. */
export const FINAL_LINE_FEED = "<final line feed>";

export interface SurfaceSnapshot {
  /** Relative to the repository root, with forward slashes on every platform. */
  readonly path: string;
  readonly render: () => string;
}

export interface SurfaceSnapshotRunOptions {
  readonly root: string;
  readonly check: boolean;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly snapshots: ReadonlyArray<SurfaceSnapshot>;
  /** The line the check form prints after the files when any differs. */
  readonly differsHint: string;
}

/** The closing line of a failed check: what differs and how to record an intended change. */
export function differsHint(surface: string, updateCommand: string): string {
  return `The ${surface} differs from its snapshot. If the change is intended, run: ${updateCommand} and commit the snapshot files.`;
}

/** Fatal: a byte sequence that is not UTF-8 throws. The BOM is kept, so decoding is one to one. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const ENCODER = new TextEncoder();

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return Buffer.compare(left, right) === 0;
}

function decodeStrict(bytes: Uint8Array): string | null {
  try {
    return STRICT_UTF8.decode(bytes);
  } catch {
    return null;
  }
}

interface LineDifference {
  readonly line: number;
  readonly recorded: string;
  readonly rendered: string;
}

function linesOf(text: string): string[] {
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

/**
 * The first line at which two different texts differ. Lines are cut after
 * at most one final line feed is removed; when every line is equal the
 * texts differ in that line feed alone, reported after the last line.
 */
function firstDifference(recorded: string, rendered: string): LineDifference {
  const left = linesOf(recorded);
  const right = linesOf(rendered);
  const count = Math.max(left.length, right.length);
  for (let index = 0; index < count; index += 1) {
    if (left[index] !== right[index]) {
      return {
        line: index + 1,
        recorded: left[index] ?? END_OF_FILE,
        rendered: right[index] ?? END_OF_FILE,
      };
    }
  }
  const recordedEndsWithLineFeed = recorded.endsWith("\n");
  if (recordedEndsWithLineFeed === rendered.endsWith("\n")) {
    throw new Error("surface snapshot: texts with different bytes compared as equal lines");
  }
  return {
    line: left.length + 1,
    recorded: recordedEndsWithLineFeed ? FINAL_LINE_FEED : END_OF_FILE,
    rendered: recordedEndsWithLineFeed ? END_OF_FILE : FINAL_LINE_FEED,
  };
}

/** The diagnostic of one file that is not the same, without its trailing line feed. */
function diagnose(path: string, file: string, rendered: string): string {
  if (!existsSync(file)) return `${path}: missing`;
  const recorded = decodeStrict(readFileSync(file));
  if (recorded === null) return `${path}: not valid UTF-8`;
  const difference = firstDifference(recorded, rendered);
  return [
    `${path}: differs at line ${difference.line}`,
    `  recorded: ${difference.recorded}`,
    `  rendered: ${difference.rendered}`,
  ].join("\n");
}

/**
 * Render every snapshot once and compare it with its file under
 * `options.root`. Write form: rewrite what is missing or differs, return 0.
 * Check form: write nothing, report each file that is not the same and
 * return 1 when any is not.
 */
export function runSurfaceSnapshots(options: SurfaceSnapshotRunOptions): number {
  let differing = 0;
  for (const snapshot of options.snapshots) {
    const rendered = snapshot.render();
    const bytes = ENCODER.encode(rendered);
    const file = join(options.root, ...snapshot.path.split("/"));
    if (existsSync(file) && sameBytes(readFileSync(file), bytes)) {
      if (!options.check) options.stdout(`unchanged ${snapshot.path}\n`);
      continue;
    }
    if (options.check) {
      differing += 1;
      options.stderr(`${diagnose(snapshot.path, file, rendered)}\n`);
      continue;
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    options.stdout(`wrote ${snapshot.path}\n`);
  }
  if (differing === 0) return 0;
  options.stderr(`${options.differsHint}\n`);
  return 1;
}

/**
 * The entry of a snapshot script: `--check` selects the check form, any
 * other argument prints the usage line and returns the usage exit code.
 */
export function surfaceSnapshotMain(
  args: ReadonlyArray<string>,
  updateCommand: string,
  run: (check: boolean) => number,
): number {
  if (args.some((arg) => arg !== CHECK_FLAG)) {
    process.stderr.write(`usage: ${updateCommand} [${CHECK_FLAG}]\n`);
    return USAGE_EXIT_CODE;
  }
  return run(args.includes(CHECK_FLAG));
}

/** The process sinks an entry hands to its run function. */
export const PROCESS_SINKS = {
  stdout: (text: string): void => {
    process.stdout.write(text);
  },
  stderr: (text: string): void => {
    process.stderr.write(text);
  },
} as const;
