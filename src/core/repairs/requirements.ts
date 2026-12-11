/**
 * Store requirements: which product version may write which record kind,
 * and which version each device runs.
 *
 *  - `store-requirement` (`settings`, `shared`):
 *    `{ authority: "product", rule, kinds: [<kind>...], min_version, line }`.
 *    Written by the newest version that touches a kind, once per rule (a
 *    rule that declares `requires`). Every version from the one that
 *    introduced it reads the requirements at a start: a version older than
 *    `min_version` keeps reading, does not write the named kinds (the
 *    append path refuses them, {@link assertKindsAllowed}), and tells its
 *    user to update (the session start and `o2b brain doctor`). A
 *    requirement this version cannot read (no version it can compare) is
 *    treated as "do not write those kinds".
 *  - `device-release` (`settings`, `shared`):
 *    `{ authority: "product", device, version }`. The version a device
 *    last ran, written once per device per version by the repair worker.
 *    A device that keeps writing records and never reported a version runs
 *    a version from before the requirements; one that reported an older
 *    version than another device runs an older one. The session start says
 *    so once per device and version; `o2b brain doctor` every time.
 *
 * Versions before this mechanism cannot be taught: for them the repair
 * rules repair what they write when it syncs in.
 *
 * The append path reads only a small device-local file
 * (`repairs/requirements.json`), refreshed at a start whose fingerprint
 * changed and by the worker, never the store.
 */

import { statSync } from "node:fs";

import { compareVersions } from "../install/semver.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../version.ts";
import type { StoreRecord } from "../store/envelope.ts";
import { compareRecords } from "../store/envelope.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import { listShards } from "../store/shard-list.ts";
import { partitionDir } from "../store/store-paths.ts";
import { DEVICE_RELEASE_KIND, PRODUCT_AUTHORITY, STORE_REQUIREMENT_KIND } from "./records.ts";
import { REQUIREMENTS_FILE, repairsPath, writeJsonObject } from "./local-state.ts";

export { assertKindsAllowed, readBlockedKinds, StoreRequirementError } from "./requirement-gate.ts";

/** One requirement as the store holds it. */
export interface StoreRequirement {
  readonly rule: string;
  readonly kinds: ReadonlyArray<string>;
  /** `null` when the record names no version this release can compare. */
  readonly minVersion: string | null;
  readonly line: string;
}

/** The requirements among `records` (the `settings` stream of `shared`). */
export function foldRequirements(records: Iterable<StoreRecord>): StoreRequirement[] {
  const out: StoreRequirement[] = [];
  for (const record of [...records].toSorted(compareRecords)) {
    if (record.kind !== STORE_REQUIREMENT_KIND) continue;
    const kinds = record.body["kinds"];
    if (!Array.isArray(kinds)) continue;
    const named = kinds.filter((k): k is string => typeof k === "string" && k !== "");
    if (named.length === 0) continue;
    const min = record.body["min_version"];
    const minVersion =
      typeof min === "string" && compareVersions(min, OPEN_SECOND_BRAIN_VERSION) !== null
        ? min
        : null;
    out.push({
      rule: typeof record.body["rule"] === "string" ? record.body["rule"] : "",
      kinds: named,
      minVersion,
      line: typeof record.body["line"] === "string" ? record.body["line"] : "",
    });
  }
  return out;
}

/** The kinds `version` must not write, each with the line to show. */
export function blockedKinds(
  requirements: ReadonlyArray<StoreRequirement>,
  version: string = OPEN_SECOND_BRAIN_VERSION,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const req of requirements) {
    const older = req.minVersion === null || (compareVersions(version, req.minVersion) ?? -1) < 0;
    if (!older) continue;
    for (const kind of req.kinds) {
      if (!out.has(kind)) {
        out.set(
          kind,
          req.line !== ""
            ? req.line
            : `records of ${kind} need Open Second Brain ${req.minVersion ?? "(a newer version)"}`,
        );
      }
    }
  }
  return out;
}

/** The body of a requirement record. */
export function requirementBody(input: {
  readonly rule: string;
  readonly kinds: ReadonlyArray<string>;
  readonly minVersion: string;
  readonly line: string;
}): Record<string, unknown> {
  return {
    authority: PRODUCT_AUTHORITY,
    rule: input.rule,
    kinds: [...input.kinds],
    min_version: input.minVersion,
    line: input.line,
  };
}

/** The records of the `settings` stream of `shared` this module reads. */
export function readRequirementRecords(root: string): StoreRecord[] {
  try {
    return [
      ...readStreamRecords(
        root,
        "shared",
        { stream: "settings" },
        { keep: (r) => r.kind === STORE_REQUIREMENT_KIND || r.kind === DEVICE_RELEASE_KIND },
      ).records,
    ];
  } catch {
    return [];
  }
}

// ----- The device-local file the append path reads ---------------------------------

/** Write the kinds this version must not write, for the append path. */
export function refreshRequirementsFile(
  deviceStateDir: string,
  records: Iterable<StoreRecord>,
  version: string = OPEN_SECOND_BRAIN_VERSION,
): Map<string, string> {
  const blocked = blockedKinds(foldRequirements(records), version);
  try {
    writeJsonObject(repairsPath(deviceStateDir, REQUIREMENTS_FILE), {
      version,
      blocked: Object.fromEntries([...blocked].toSorted(([a], [b]) => (a < b ? -1 : 1))),
    });
  } catch {
    // the append path keeps the last file it read
  }
  return blocked;
}

// ----- Device releases --------------------------------------------------------------

/** The body of a device release record. */
export function deviceReleaseBody(device: string, version: string): Record<string, unknown> {
  return { authority: PRODUCT_AUTHORITY, device, version };
}

/** The last version each device reported. */
export function deviceReleases(records: Iterable<StoreRecord>): Map<string, string> {
  const out = new Map<string, string>();
  for (const record of [...records].toSorted(compareRecords)) {
    if (record.kind !== DEVICE_RELEASE_KIND) continue;
    const device = record.body["device"];
    const version = record.body["version"];
    if (typeof device === "string" && typeof version === "string") out.set(device, version);
  }
  return out;
}

/** A device that runs an older version than the newest one the store knows. */
export interface OlderDevice {
  readonly device: string;
  /** `null`: it never reported one (a version from before the requirements). */
  readonly version: string | null;
}

/** Days within which a device that wrote a shard counts as in use. */
export const DEVICE_ACTIVE_DAYS = 30;

/**
 * The devices of the store at `root` that wrote to `shared` within
 * {@link DEVICE_ACTIVE_DAYS} days and run an older version than the
 * newest any device reported (or reported none). One directory listing
 * per stream and one stat per shard.
 */
export function olderDevices(
  root: string,
  records: Iterable<StoreRecord>,
  now: number,
  self: string,
): OlderDevice[] {
  const releases = deviceReleases(records);
  if (releases.size === 0) return [];
  let newest: string | null = null;
  for (const v of releases.values()) {
    if (newest === null || (compareVersions(v, newest) ?? 0) > 0) newest = v;
  }
  const active = new Set<string>();
  const since = now - DEVICE_ACTIVE_DAYS * 86_400_000;
  for (const stream of ["events", "log"] as const) {
    for (const shard of listShards(partitionDir(root, "shared"), { stream })) {
      if (active.has(shard.device)) continue;
      try {
        if (statSync(shard.path).mtimeMs >= since) active.add(shard.device);
      } catch {
        // gone: not in use
      }
    }
  }
  const out: OlderDevice[] = [];
  for (const device of [...active].toSorted()) {
    if (device === self) continue;
    const version = releases.get(device) ?? null;
    if (version === null || (newest !== null && (compareVersions(version, newest) ?? 0) < 0)) {
      out.push({ device, version });
    }
  }
  return out;
}
