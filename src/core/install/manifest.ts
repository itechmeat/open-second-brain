/**
 * Sidecar manifest I/O for install adapters.
 *
 * Records exactly what each install wrote to disk, so `uninstall`
 * removes only O2B-owned content and never user-authored config.
 * One file per vault at `<vault>/.open-second-brain/install.lock.json`.
 *
 * Schema (`schema_version: 1`):
 *
 * ```
 * {
 *   "schema_version": 1,
 *   "installs": {
 *     "<target>": { ...ManifestEntry }
 *   }
 * }
 * ```
 *
 * Unknown top-level keys are tolerated (forward-compat). Unknown
 * `schema_version` is a hard error — refuse to read.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { atomicWriteFileSync } from "../fs-atomic.ts";
import { assertVaultIdentityForWrite } from "../brain/vault-identity.ts";
import { assertStoreContentWrite } from "../store/content-write-gates.ts";
import { MissingOperationError } from "../paths/index.ts";
import { installOrigin } from "./origin.ts";
import type { InstallEnv, ManifestEntry, OtherBrain } from "./types.ts";
import { InstallRecordError } from "./types.ts";
import {
  machineStatePath,
  machineStatePathIn,
  pendingStateSources,
} from "../state/machine-state.ts";
import { DERIVED_STORE_DIR, INSTALL_MANIFEST_FILE } from "../brain/path-constants.ts";

const SUPPORTED_SCHEMA_VERSIONS = new Set<number>([1]);
const LEGACY_ORIGIN = { kind: "checkout", root: "unknown", version: "unknown" } as const;

export interface Manifest {
  readonly schema_version: 1;
  readonly installs: Record<string, ManifestEntry>;
}

export function manifestPath(vault: string): string {
  return machineStatePath(vault, DERIVED_STORE_DIR, INSTALL_MANIFEST_FILE);
}

export function readManifest(vault: string): Manifest {
  return readManifestAt(manifestPath(vault));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function readManifestAt(path: string): Manifest {
  if (!existsSync(path)) {
    return { schema_version: 1, installs: {} };
  }
  const unusable = (what: string, cause: unknown): InstallRecordError =>
    new InstallRecordError(`install manifest ${what}: ${path} (${(cause as Error).message})`, {
      cause,
    });
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (e) {
    throw unusable("cannot be read", e);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw unusable("is corrupted JSON", e);
  }
  if (!isRecord(parsed)) throw new InstallRecordError(`install manifest is not an object: ${path}`);
  const obj = parsed;
  const sv = obj["schema_version"];
  if (typeof sv !== "number" || !SUPPORTED_SCHEMA_VERSIONS.has(sv)) {
    throw new InstallRecordError(
      `install manifest schema_version ${sv} not supported (expected one of ${Array.from(SUPPORTED_SCHEMA_VERSIONS).join(", ")}): ${path}`,
    );
  }
  const recorded = obj["installs"] ?? {};
  if (!isRecord(recorded) || !Object.values(recorded).every(isRecord)) {
    throw new InstallRecordError(`install manifest has an invalid "installs" section: ${path}`);
  }
  const installs = Object.fromEntries(
    Object.entries(recorded as Record<string, ManifestEntry>).map(([target, entry]) => [
      target,
      entry.origin ? entry : { ...entry, origin: LEGACY_ORIGIN },
    ]),
  );
  return { schema_version: 1, installs };
}

/**
 * Keep `entry` as the record of its target. A record that says the same
 * already is not written again, whatever hash of the payload it holds
 * beside that when `entry` names none.
 */
export function recordEntry(env: InstallEnv, entry: ManifestEntry): void {
  const current = readManifest(env.vault);
  const before = current.installs[entry.target];
  const next = { ...entry, origin: env.origin ?? installOrigin() };
  // As the file holds it, where a member without a value is not there.
  const same = JSON.stringify({ ...next, payload_hash: next.payload_hash ?? before?.payload_hash });
  if (isDeepStrictEqual(JSON.parse(same), before)) return;
  writeManifest(env.vault, {
    schema_version: 1,
    installs: { ...current.installs, [entry.target]: next },
  });
}

/** The vault of an install that names none: a store-only install. */
const NO_VAULT = "";

/**
 * The guard {@link writeManifest} runs, for an adapter to run before its
 * first write to the host's config: a refused vault (frozen, migrating, a
 * swapped identity) then leaves the host config as it was, never changed
 * and unrecorded. So does a manifest that cannot be read. A dry run writes nothing and previews. An install that
 * names no vault keeps its manifest in the device-local state, so it is
 * held by the freeze of this machine, read through the no-vault root;
 * resolving the empty path as a vault would judge whatever directory the
 * command runs in.
 */
export function assertManifestWritable(vault: string, opts: { readonly dryRun: boolean }): void {
  if (opts.dryRun) return;
  if (vault === NO_VAULT) assertStoreContentWrite(null);
  else assertVaultIdentityForWrite(vault);
  readManifest(vault);
}

export function removeEntry(vault: string, target: string): void {
  const current = readManifest(vault);
  if (!(target in current.installs)) return;
  const installs = { ...current.installs };
  delete installs[target];
  writeManifest(vault, { schema_version: 1, installs });
}

function writeManifest(vault: string, m: Manifest): void {
  assertManifestWritable(vault, { dryRun: false });
  const path = manifestPath(vault);
  // ensureDir is handled by atomicWriteFileSync via mkdirSync — but the
  // helper does not create the parent. Call mkdir explicitly.
  const dir = dirname(path);
  ensureDir(dir);
  const json = JSON.stringify(m, null, 2) + "\n";
  atomicWriteFileSync(path, json);
}

function ensureDir(dir: string): void {
  if (existsSync(dir)) return;
  mkdirSync(dir, { recursive: true });
}

/*
 * Whether what stands of ours in the file of a host was changed by hand
 * since it was written. The `[mcp_servers.*]` tables of Grok Build and of
 * Codex, Grok's hooks and the block of Aider are compared as text, the
 * entries of a JSON file by what they say (`entriesPart` in `json-merge.ts`).
 *
 * The entry keeps a hash of what was written (`written`), so any later
 * change shows. An entry of a version that kept no hash is judged by the
 * content. The time of a file the host writes to as well proves nothing.
 */

/** The hash the manifest keeps of a text as it was written. */
export function writtenHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * The brain `named` in the text of a host, when it is another one than
 * `vault` and holds a record of `target` of its own. A record that cannot
 * be read, or is no regular file, counts as none. It is only looked at:
 * finding the state of another brain must not settle it.
 */
export function otherBrain(
  vault: string,
  target: string,
  named: string | undefined,
): OtherBrain | undefined {
  if (named === undefined || !isAbsolute(named)) return undefined;
  try {
    if (realpathSync.native(named) === realpathSync.native(vault)) return undefined;
    const { root } = pendingStateSources(named).location;
    const path = machineStatePathIn(root, DERIVED_STORE_DIR, INSTALL_MANIFEST_FILE);
    const entry = statSync(path).isFile() ? readManifestAt(path).installs[target] : undefined;
    const whole = typeof entry?.applied_at === "string" && Array.isArray(entry.owned_paths ?? []);
    return whole ? { vault: named, entry } : undefined;
  } catch (exc) {
    if (exc instanceof MissingOperationError) throw exc;
    return undefined;
  }
}

/**
 * The entries of `target` that can have written the text there now: the
 * one of `vault`, and the one of the brain the text names, where another
 * brain was registered after it.
 */
export function writingEntries(
  vault: string,
  target: string,
  named: string | undefined,
): ReadonlyArray<ManifestEntry> {
  const entries = [readManifest(vault).installs[target], otherBrain(vault, target, named)?.entry];
  return entries.filter((entry) => entry !== undefined);
}

export interface WrittenPart {
  /** The name its hash is kept under. */
  readonly name: string;
  /** Our text in the file now, empty when there is none. */
  readonly present: string;
  /** The text this version writes. */
  readonly next: string;
  /** Whether a version that kept no hash can have written `present`. */
  readonly ours: () => boolean;
}

/** Whether `part` was changed by hand since one of `entries` wrote it. */
export function editedByHand(part: WrittenPart, entries: ReadonlyArray<ManifestEntry>): boolean {
  if (part.present === part.next) return false;
  // Taken out, the plain way to turn it off.
  if (part.present === "") return true;
  const hashes = entries.flatMap(({ written }) => written?.[part.name] ?? []);
  return hashes.length > 0 ? !hashes.includes(writtenHash(part.present)) : !part.ours();
}

/**
 * Whether our entries, or our block, in the file of a host were changed by
 * hand. None there at all is no edit: an install begins anew, and an update
 * has left the host alone before it asks.
 */
export function partEdited(
  vault: string,
  target: string,
  named: string | undefined,
  part: WrittenPart,
): boolean {
  return part.present !== "" && editedByHand(part, writingEntries(vault, target, named));
}
