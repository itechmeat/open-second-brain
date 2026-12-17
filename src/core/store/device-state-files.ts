/**
 * The pure file-name and JSON helpers of the store's device-local
 * `repairs/` state. Storage reads the requirements file through these;
 * the content repairs keep their existing exports by name.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

export const REPAIRS_DIR = "repairs";
export const REQUIREMENTS_FILE = "requirements.json";

export function repairsDir(deviceStateDir: string): string {
  return join(deviceStateDir, REPAIRS_DIR);
}

export function repairsPath(deviceStateDir: string, file: string): string {
  return join(repairsDir(deviceStateDir), file);
}

/** Read a JSON object, `null` when missing or not an object. */
export function readJsonObject(path: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
