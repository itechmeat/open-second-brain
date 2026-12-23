/**
 * Store requirements: which product version may write which record kind,
 * and which version each device runs.
 *
 *  - `store-requirement` (`settings`, `shared`):
 *    `{ authority: "product", rule, kinds: [<kind>...], min_version,
 *    release, line }`. Written by a release's repair worker (agent
 *    {@link REPAIR_AGENT}) once per rule that declares `requires`, with
 *    `min_version` the rule's `since` and `release` the version that
 *    wrote it. A version older than `min_version` keeps reading, does not
 *    write the named kinds (the append path refuses them,
 *    {@link assertKindsAllowed}), and tells its user to update (the
 *    session start and `o2b brain doctor`).
 *  - The owner's withdrawal, the same kind:
 *    `{ authority: "human", rule, withdrawn: true }`, written by
 *    `o2b brain repair withdraw <rule>` (which the write gate denies to an
 *    agent's shell). It ends every requirement of that rule, whatever its
 *    order, and the release does not publish that rule's requirement again.
 *
 * Who writes one: only the release's own worker (product authority under
 * the repair agent's name) or the owner's command (a withdrawal, human
 * authority). No agent tool writes the kind. A record of any other
 * authority or writer is ignored and reported.
 *
 * Validation, each failure ignored and reported (doctor
 * `store-requirement-ignored`), never read as "gate everything":
 *  - `rule` is a rule id;
 *  - `min_version` and `release` are versions this release can parse, and
 *    `min_version` is not above `release` (a requirement above the
 *    version that wrote it is no requirement a release made);
 *  - every name in `kinds` has the shape of a record kind; a kind this
 *    release does not know stays reserved (it never writes it anyway);
 *  - the kinds of {@link NEVER_GATED_KINDS} (and every record of the
 *    `settings` stream, at the append gate) are never gated: a requirement
 *    naming only those is ignored, one naming some is read without them.
 *
 * Convergence: one requirement per rule. A withdrawal of human authority
 * ends the rule's requirements in any order; otherwise the last valid
 * record of the rule in record order (`compareRecords`, the same total
 * order on every machine) is the rule's requirement. Two machines that
 * hold the same records fold the same requirements.
 *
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
 * (`repairs/requirements.json`) holding the folded requirements, kept
 * current at every start whose `settings` shards changed (also with every
 * repair switched off) and by the worker, never the store. Every version
 * computes its own verdict from the file, so a downgrade keeps the gate.
 */

import { createHash } from "node:crypto";
import { statSync } from "node:fs";

import { compareVersions, parseVersion } from "../text/index.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../version.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import { compareRecords } from "../store-engine/index.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import { listShards } from "../store/shard-list.ts";
import type { StorePartition } from "../store-engine/index.ts";
import type { StoreHandle } from "../store/store-handle.ts";
import { partitionDir } from "../store-engine/index.ts";
import { storeWrite } from "../store/store-write.ts";
import { DEVICE_RELEASE_KIND, REPAIR_AGENT, STORE_REQUIREMENT_KIND } from "./records.ts";
import { PRODUCT_AUTHORITY } from "../store/repair-records.ts";
import { readJsonObject, REQUIREMENTS_FILE, repairsPath } from "../store/device-state-files.ts";
import { writeJsonObject } from "./local-state.ts";
import { blockedFor, NEVER_GATED_KINDS } from "../store/requirement-gate.ts";
export {
  assertKindsAllowed,
  NEVER_GATED_KINDS,
  readBlockedKinds,
  StoreRequirementError,
} from "../store/requirement-gate.ts";

/** One requirement as the store holds it, validated. */
export interface StoreRequirement {
  readonly rule: string;
  readonly kinds: ReadonlyArray<string>;
  readonly minVersion: string;
  /** The version that wrote it. */
  readonly release: string;
  readonly line: string;
}

/** A requirement record the fold did not read, and why. */
export interface IgnoredRequirement {
  readonly rule: string;
  readonly record: string;
  readonly reason: string;
}

/** What the requirement records of a store say. */
export interface RequirementState {
  readonly requirements: ReadonlyArray<StoreRequirement>;
  /** Rules the owner withdrew the requirement of. */
  readonly withdrawn: ReadonlySet<string>;
  readonly ignored: ReadonlyArray<IgnoredRequirement>;
}

const RULE_ID_RE = /^[a-z][a-z0-9-]{1,63}$/;
const KIND_NAME_RE = /^[a-z][a-z0-9-]{0,63}$/;

/** Whether `value` names a rule as a requirement may. */
export function isRequirementRuleId(value: string): boolean {
  return RULE_ID_RE.test(value);
}

/** The requirement state of `records` (the `settings` stream of `shared`). */
export function foldRequirementState(records: Iterable<StoreRecord>): RequirementState {
  const withdrawn = new Set<string>();
  const byRule = new Map<string, StoreRequirement>();
  const ignored: IgnoredRequirement[] = [];
  const ordered = [...records]
    .filter((r) => r.kind === STORE_REQUIREMENT_KIND)
    .toSorted(compareRecords);
  for (const record of ordered) {
    const body = record.body;
    const rawRule = body["rule"];
    const rule = typeof rawRule === "string" ? rawRule : "";
    const ignore = (reason: string): void => {
      ignored.push({ rule, record: record.id, reason });
    };
    if (!RULE_ID_RE.test(rule)) {
      ignore("it names no repair rule");
      continue;
    }
    if (body["withdrawn"] === true) {
      if (body["authority"] === "human") withdrawn.add(rule);
      else ignore("only the owner withdraws a requirement");
      continue;
    }
    if (body["authority"] !== PRODUCT_AUTHORITY) {
      ignore(
        `it carries ${typeof body["authority"] === "string" ? `${body["authority"]} authority` : "no authority"}; only a release writes a requirement`,
      );
      continue;
    }
    if (record.agent !== REPAIR_AGENT) {
      ignore(`it was written by ${record.agent}, not by a release's repair worker`);
      continue;
    }
    const release = body["release"];
    const min = body["min_version"];
    if (typeof release !== "string" || parseVersion(release) === null) {
      ignore("it names no release that wrote it");
      continue;
    }
    if (typeof min !== "string" || parseVersion(min) === null) {
      ignore("its min_version is not a version");
      continue;
    }
    if ((compareVersions(min, release) ?? 1) > 0) {
      ignore(`it asks for ${min}, above the release that wrote it (${release})`);
      continue;
    }
    const kinds = body["kinds"];
    if (
      !Array.isArray(kinds) ||
      kinds.length === 0 ||
      !kinds.every((k) => typeof k === "string" && KIND_NAME_RE.test(k))
    ) {
      ignore("its kinds are not a list of record kinds");
      continue;
    }
    const named = [...new Set(kinds as string[])];
    const gated = named.filter((k) => !NEVER_GATED_KINDS.has(k));
    const never = named.filter((k) => NEVER_GATED_KINDS.has(k));
    if (never.length > 0) {
      ignore(`it names records a machine needs to stay coherent, never gated: ${never.join(", ")}`);
    }
    if (gated.length === 0) continue;
    byRule.set(rule, {
      rule,
      kinds: gated,
      minVersion: min,
      release,
      line: typeof body["line"] === "string" ? body["line"] : "",
    });
  }
  const requirements = [...byRule.values()]
    .filter((r) => !withdrawn.has(r.rule))
    .toSorted((a, b) => (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));
  // A withdrawn rule's records are the owner's settled matter: not reported.
  return { requirements, withdrawn, ignored: ignored.filter((i) => !withdrawn.has(i.rule)) };
}

/** The requirements in force among `records`. */
export function foldRequirements(records: Iterable<StoreRecord>): StoreRequirement[] {
  return [...foldRequirementState(records).requirements];
}

/** The kinds `version` must not write, each with the line to show. */
export function blockedKinds(
  requirements: ReadonlyArray<StoreRequirement>,
  version: string = OPEN_SECOND_BRAIN_VERSION,
): Map<string, string> {
  return blockedFor(requirements, version);
}

/** The body of a requirement record. */
export function requirementBody(input: {
  readonly rule: string;
  readonly kinds: ReadonlyArray<string>;
  readonly minVersion: string;
  readonly line: string;
  readonly release?: string;
}): Record<string, unknown> {
  return {
    authority: PRODUCT_AUTHORITY,
    rule: input.rule,
    kinds: [...input.kinds],
    min_version: input.minVersion,
    release: input.release ?? OPEN_SECOND_BRAIN_VERSION,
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

/** A rule name the withdrawal refuses. */
export class RequirementRuleError extends Error {
  constructor(rule: string) {
    super(`${JSON.stringify(rule)} is not a repair rule id`);
    this.name = "RequirementRuleError";
  }
}

/**
 * The owner's withdrawal of the requirement of `rule`: one record of human
 * authority in `shared`. Returns how many records it wrote (none when the
 * rule is already withdrawn).
 */
export function withdrawRequirement(
  store: StoreHandle,
  rule: string,
  options: { readonly agent: string; readonly configPath?: string },
): number {
  if (!RULE_ID_RE.test(rule)) throw new RequirementRuleError(rule);
  if (foldRequirementState(readRequirementRecords(store.root)).withdrawn.has(rule)) return 0;
  storeWrite(
    () => [
      {
        stream: "settings" as const,
        kind: STORE_REQUIREMENT_KIND,
        agent: options.agent,
        body: { authority: "human", rule, withdrawn: true },
        located: { partition: "shared" as StorePartition, content: true },
      },
    ],
    { store, ...(options.configPath !== undefined ? { configPath: options.configPath } : {}) },
  );
  refreshRequirementsFile(store.deviceStateDir, readRequirementRecords(store.root), {
    stamp: requirementsStamp(store.root),
  });
  return 1;
}

// ----- The device-local file the append path reads ---------------------------------

/**
 * A stamp of the `shared` `settings` shards (names, sizes, modification
 * times): one directory listing and one stat per shard.
 */
export function requirementsStamp(root: string): string {
  const hash = createHash("sha256");
  for (const shard of listShards(partitionDir(root, "shared"), { stream: "settings" }).toSorted(
    (a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0),
  )) {
    try {
      const st = statSync(shard.path);
      hash.update(`${shard.rel}:${st.size}:${Math.trunc(st.mtimeMs)}\n`);
    } catch {
      hash.update(`${shard.rel}:gone\n`);
    }
  }
  return hash.digest("hex").slice(0, 32);
}

/** The stamp the device-local file was written from, or `null`. */
export function keptRequirementsStamp(deviceStateDir: string): string | null {
  const raw = readJsonObject(repairsPath(deviceStateDir, REQUIREMENTS_FILE));
  const stamp = raw?.["settings"];
  return typeof stamp === "string" ? stamp : null;
}

/** The requirements the device-local file reports as ignored. */
export function keptIgnoredRequirements(deviceStateDir: string): IgnoredRequirement[] {
  const raw = readJsonObject(repairsPath(deviceStateDir, REQUIREMENTS_FILE));
  const list = raw?.["ignored"];
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const r = item as Record<string, unknown>;
    return typeof r["rule"] === "string" &&
      typeof r["record"] === "string" &&
      typeof r["reason"] === "string"
      ? [{ rule: r["rule"], record: r["record"], reason: r["reason"] }]
      : [];
  });
}

/**
 * Write the folded requirements for the append path (every version
 * computes its own verdict from them), with the stamp of the shards they
 * were read from. Returns the kinds `version` must not write.
 */
export function refreshRequirementsFile(
  deviceStateDir: string,
  records: Iterable<StoreRecord>,
  options: { readonly version?: string; readonly stamp?: string } = {},
): Map<string, string> {
  const version = options.version ?? OPEN_SECOND_BRAIN_VERSION;
  const state = foldRequirementState(records);
  try {
    writeJsonObject(repairsPath(deviceStateDir, REQUIREMENTS_FILE), {
      version,
      ...(options.stamp !== undefined ? { settings: options.stamp } : {}),
      requirements: state.requirements.map((r) => ({
        rule: r.rule,
        kinds: [...r.kinds],
        minVersion: r.minVersion,
        release: r.release,
        line: r.line,
      })),
      withdrawn: [...state.withdrawn].toSorted(),
      ignored: state.ignored.map((i) => ({ ...i })),
    });
  } catch {
    // the append path keeps the last file it read
  }
  return blockedKinds(state.requirements, version);
}

/**
 * Keep the device-local file current: re-read the requirements when the
 * `shared` `settings` shards changed since the file was written. One
 * directory listing and a stat per shard when nothing changed. Never
 * throws.
 */
export function keepRequirementsCurrent(store: StoreHandle): void {
  try {
    if (!store.partitions.has("shared")) return;
    const stamp = requirementsStamp(store.root);
    if (keptRequirementsStamp(store.deviceStateDir) === stamp) return;
    refreshRequirementsFile(store.deviceStateDir, readRequirementRecords(store.root), { stamp });
  } catch {
    // the next start tries again
  }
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
