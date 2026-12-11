/**
 * The append path's side of the store requirements (`requirements.ts`):
 * refuse a record kind a store requirement reserves for a newer version.
 * It reads only the small device-local file `repairs/requirements.json`
 * (one stat per append; the file is read again only when it changed), so
 * the append path never reads the store for it.
 */

import { statSync } from "node:fs";

import { OPEN_SECOND_BRAIN_VERSION } from "../version.ts";
import { readJsonObject, REQUIREMENTS_FILE, repairsPath } from "./local-state.ts";

/** The blocked kinds the file names for this version, empty when it names another. */
export function readBlockedKinds(deviceStateDir: string): ReadonlyMap<string, string> {
  const raw = readJsonObject(repairsPath(deviceStateDir, REQUIREMENTS_FILE));
  if (raw === null || raw["version"] !== OPEN_SECOND_BRAIN_VERSION) return new Map();
  const blocked = raw["blocked"];
  if (typeof blocked !== "object" || blocked === null) return new Map();
  return new Map(
    Object.entries(blocked as Record<string, unknown>).filter(
      (e): e is [string, string] => typeof e[1] === "string",
    ),
  );
}

/** A write of a kind a store requirement reserves for a newer version. */
export class StoreRequirementError extends Error {
  readonly kind: string;
  constructor(kind: string, line: string) {
    super(
      `this version of Open Second Brain (${OPEN_SECOND_BRAIN_VERSION}) must not write ${kind} ` +
        `records to this store: ${line}. Update Open Second Brain on this machine; nothing was written`,
    );
    this.name = "StoreRequirementError";
    this.kind = kind;
  }
}

const memo = new Map<string, { stamp: string; blocked: ReadonlyMap<string, string> }>();

/**
 * Refuse the append of a kind a store requirement reserves for a newer
 * version. One stat per call; the file is read again only when it changed.
 */
export function assertKindsAllowed(deviceStateDir: string, kinds: Iterable<string>): void {
  const path = repairsPath(deviceStateDir, REQUIREMENTS_FILE);
  let stamp: string;
  try {
    const st = statSync(path);
    stamp = `${st.size}:${st.mtimeMs}`;
  } catch {
    return; // no requirement this machine knows of
  }
  let cached = memo.get(path);
  if (cached === undefined || cached.stamp !== stamp) {
    cached = { stamp, blocked: readBlockedKinds(deviceStateDir) };
    memo.set(path, cached);
  }
  if (cached.blocked.size === 0) return;
  for (const kind of kinds) {
    const line = cached.blocked.get(kind);
    if (line !== undefined) throw new StoreRequirementError(kind, line);
  }
}
