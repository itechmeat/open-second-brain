/**
 * The append path's side of the store requirements (`requirements.ts`):
 * refuse a record kind a store requirement reserves for a newer version.
 * It reads only the small device-local file `repairs/requirements.json`
 * (one stat per append; the file is read again only when it changed), so
 * the append path never reads the store for it.
 *
 * The file holds the folded requirements themselves, not a verdict for
 * one version: every version computes what it must not write from them,
 * so a file a newer version wrote still gates this one after a downgrade.
 *
 * Some records are never gated, whatever a requirement or the file says:
 * every record of the `settings` stream (settings, the view writer's and
 * the dream owner's claims, requests and releases, device retirements and
 * releases, the requirements and their withdrawals) and the owner's undo
 * of a repair, a topic undo and a compaction: a machine needs them to
 * keep itself and the store coherent, and to undo what went wrong.
 */

import { statSync } from "node:fs";

import { compareVersions } from "../text/index.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../version.ts";
import { readJsonObject, REQUIREMENTS_FILE, repairsPath } from "./device-state-files.ts";

/** The stream whose records a requirement never gates. */
export const NEVER_GATED_STREAM = "settings";

/**
 * The record kinds a requirement never gates, by name (the `settings`
 * stream's kinds this version knows, and the undo and compaction kinds of
 * the other streams). A requirement naming one is read without it.
 */
export const NEVER_GATED_KINDS: ReadonlySet<string> = Object.freeze(
  new Set([
    "store-requirement",
    "device-release",
    "device-retire",
    "repair-undo",
    "undo",
    "compacted",
    "setting-set",
    "setting-unset",
    "setting-entry",
    "view-writer-claim",
    "view-writer-request",
    "view-writer-released",
    "dream-owner-claim",
    "dream-owner-request",
    "dream-owner-released",
    "migration-cohort",
  ]),
);

/** One requirement as the device-local file keeps it. */
export interface KeptRequirement {
  readonly rule: string;
  readonly kinds: ReadonlyArray<string>;
  readonly minVersion: string;
  readonly line: string;
}

/** The requirements the file holds, as written by any version. */
export function readKeptRequirements(deviceStateDir: string): KeptRequirement[] {
  const raw = readJsonObject(repairsPath(deviceStateDir, REQUIREMENTS_FILE));
  const list = raw?.["requirements"];
  if (!Array.isArray(list)) return [];
  const out: KeptRequirement[] = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    const kinds = Array.isArray(r["kinds"])
      ? (r["kinds"] as unknown[]).filter((k): k is string => typeof k === "string")
      : [];
    if (typeof r["minVersion"] !== "string" || kinds.length === 0) continue;
    out.push({
      rule: typeof r["rule"] === "string" ? r["rule"] : "",
      kinds,
      minVersion: r["minVersion"],
      line: typeof r["line"] === "string" ? r["line"] : "",
    });
  }
  return out;
}

/** The kinds `version` must not write under `requirements`, each with the line to show. */
export function blockedFor(
  requirements: ReadonlyArray<KeptRequirement>,
  version: string = OPEN_SECOND_BRAIN_VERSION,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const req of requirements) {
    const order = compareVersions(version, req.minVersion);
    // A version this one cannot compare was refused by the fold; a file
    // edited by hand to hold one gates nothing.
    if (order === null || order >= 0) continue;
    for (const kind of req.kinds) {
      if (NEVER_GATED_KINDS.has(kind) || out.has(kind)) continue;
      out.set(
        kind,
        req.line !== "" ? req.line : `records of ${kind} need Open Second Brain ${req.minVersion}`,
      );
    }
  }
  return out;
}

/** The kinds this version must not write, by the device-local file. */
export function readBlockedKinds(deviceStateDir: string): ReadonlyMap<string, string> {
  return blockedFor(readKeptRequirements(deviceStateDir));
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

/** One record of an append, as the gate reads it. */
export interface GatedInput {
  readonly kind: string;
  readonly stream: string;
}

/**
 * Refuse the append of a kind a store requirement reserves for a newer
 * version (a bare string is a kind outside the `settings` stream). One
 * stat per call; the file is read again only when it changed.
 * A record of the `settings` stream, or of a kind in
 * {@link NEVER_GATED_KINDS}, is never refused.
 */
export function assertKindsAllowed(
  deviceStateDir: string,
  inputs: Iterable<GatedInput | string>,
): void {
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
  for (const input of inputs) {
    const { kind, stream } = typeof input === "string" ? { kind: input, stream: "" } : input;
    if (stream === NEVER_GATED_STREAM || NEVER_GATED_KINDS.has(kind)) continue;
    const line = cached.blocked.get(kind);
    if (line !== undefined) throw new StoreRequirementError(kind, line);
  }
}
