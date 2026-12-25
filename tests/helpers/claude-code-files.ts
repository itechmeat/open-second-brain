/**
 * Keeps the instruction files of the machine out of a test of what Claude
 * Code reads. The audit walks every folder above the vault, and the
 * temporary folder of a test may lie below a home folder that has files of
 * its own.
 */

import { dirname, join, sep } from "node:path";

import { CLAUDE_CODE_MEMORY_FILES } from "../../src/core/paths/index.ts";

/**
 * Patterns for the setting `claudeMdExcludes` that cover every instruction
 * file above `root`, the real path of the folder that is the test's own.
 */
export function instructionFilesAbove(root: string): string[] {
  const patterns: string[] = [];
  for (let folder = dirname(root); folder !== dirname(folder); folder = dirname(folder)) {
    for (const name of CLAUDE_CODE_MEMORY_FILES) {
      patterns.push(join(folder, name).replaceAll(sep, "/"));
    }
  }
  return patterns;
}
