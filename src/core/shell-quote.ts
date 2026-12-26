/**
 * The shell quoting of every command this product prints, for the platform
 * this process runs on. The rules themselves take the platform and lie with
 * the plain prose forms (`text/plain-text.ts`).
 */

import { shellWord, vaultCommand, windowsShellWords } from "./text/index.ts";

/** One word for the shell of this platform; on Windows the one PowerShell reads. */
export function platformWord(value: string): string {
  return process.platform === "win32" ? windowsShellWords(value).powershell : shellWord(value);
}

/** The command that connects this machine to the brain store of `vault`, in backticks. */
export function connectStoreCommand(
  vault: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return vaultCommand("init", vault, platform);
}
