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

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

import { atomicWriteFileSync } from "../fs-atomic.ts";
import { assertVaultIdentityForWrite } from "../brain/vault-identity.ts";
import { assertStoreContentWrite } from "../store/content-write-gates.ts";
import { installOrigin } from "./origin.ts";
import type { InstallEnv, ManifestEntry } from "./types.ts";
import { machineStatePath } from "../state/machine-state.ts";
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
  const path = manifestPath(vault);
  if (!existsSync(path)) {
    return { schema_version: 1, installs: {} };
  }
  const raw = readFileSync(path, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(
      `install manifest is corrupted JSON: ${path}\n` + `Original error: ${(e as Error).message}`,
      { cause: e },
    );
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`install manifest is not an object: ${path}`);
  }
  const obj = parsed as Record<string, unknown>;
  const sv = obj["schema_version"];
  if (typeof sv !== "number" || !SUPPORTED_SCHEMA_VERSIONS.has(sv)) {
    throw new Error(
      `install manifest schema_version ${sv} not supported (expected one of ${Array.from(SUPPORTED_SCHEMA_VERSIONS).join(", ")}): ${path}`,
    );
  }
  const installs = Object.fromEntries(
    Object.entries((obj["installs"] ?? {}) as Record<string, ManifestEntry>).map(
      ([target, entry]) => [target, entry.origin ? entry : { ...entry, origin: LEGACY_ORIGIN }],
    ),
  );
  return { schema_version: 1, installs };
}

export function recordEntry(env: InstallEnv, entry: ManifestEntry): void {
  const current = readManifest(env.vault);
  const next: Manifest = {
    schema_version: 1,
    installs: {
      ...current.installs,
      [entry.target]: { ...entry, origin: env.origin ?? installOrigin() },
    },
  };
  writeManifest(env.vault, next);
}

/** The vault of an install that names none: a store-only install. */
const NO_VAULT = "";

/**
 * The guard {@link writeManifest} runs, for an adapter to run before its
 * first write to the host's config: a refused vault (frozen, migrating, a
 * swapped identity) then leaves the host config as it was, never changed
 * and unrecorded. A dry run writes nothing and previews. An install that
 * names no vault keeps its manifest in the device-local state, so it is
 * held by the freeze of this machine, read through the no-vault root;
 * resolving the empty path as a vault would judge whatever directory the
 * command runs in.
 */
export function assertManifestWritable(vault: string, opts: { readonly dryRun: boolean }): void {
  if (opts.dryRun) return;
  if (vault === NO_VAULT) assertStoreContentWrite(null);
  else assertVaultIdentityForWrite(vault);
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
