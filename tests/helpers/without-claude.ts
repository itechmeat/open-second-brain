/**
 * The search path of this process without the folders that hold Claude Code.
 * `o2b doctor --readiness` asks an installed `claude` for its version and its
 * plugins, so a test that runs it for real would start the program of the
 * developer's machine, and its result would depend on what that one answers.
 */

import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

const NAMES = ["claude", "claude.exe", "claude.cmd", "claude.bat"];

export function pathWithoutClaude(): string {
  return (process.env["PATH"] ?? "")
    .split(delimiter)
    .filter((folder) => !NAMES.some((name) => existsSync(join(folder, name))))
    .join(delimiter);
}
