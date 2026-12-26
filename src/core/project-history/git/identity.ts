/**
 * Repo identity for the git history store (Project History Suite,
 * t_c812752c).
 *
 * `repoKey` names the per-repo directory under `Brain/projects/git/` and
 * `Brain/projects/arch/`. The key is human-readable (sanitized basename)
 * yet collision-safe across same-named checkouts (8-hex digest of the
 * absolute path), and stable for a given checkout location - the same
 * properties `profiles.json` keys rely on, applied to project paths.
 *
 * What else the key alone answers stands here too: where the repository's
 * digest page is and whether it is private. The architecture notes ask that
 * without loading the record store.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import { machineStatePath } from "../../state/machine-state.ts";
import { isPrivatePageFile } from "../../store/dual-write-records.ts";
import { isStoreOnly } from "../../store/store-only.ts";

/** The folder of the git stores in the vault, and in the device-local state once switched. */
const GIT_STORE_DIR = ["Brain", "projects", "git"] as const;

/** The digest page at the root of one repository's folder. */
const DIGEST_PAGE = "digest.md";

/** Lowercase, collapse anything outside [a-z0-9] to single hyphens. */
function sanitizeBasename(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "repo" : slug;
}

/** Deterministic per-checkout key: `<sanitized-basename>-<8-hex>`. */
export function repoKey(repoPath: string): string {
  const abs = resolve(repoPath);
  const digest = createHash("sha256").update(abs).digest("hex").slice(0, 8);
  return `${sanitizeBasename(basename(abs))}-${digest}`;
}

/** Device-local directory of the store-only ingest watermarks, one folder per repository. */
export function gitStateLocalDir(vault: string): string {
  return machineStatePath(vault, ...GIT_STORE_DIR);
}

/**
 * Where the digest projection of `key` is written: the repository's
 * store directory under the vault, or the device-local state once
 * switched (no byte under `Brain/`).
 */
export function gitDigestPath(vault: string, key: string): string {
  const root = isStoreOnly({ vault }) ? gitStateLocalDir(vault) : join(vault, ...GIT_STORE_DIR);
  return join(root, key, DIGEST_PAGE);
}

/**
 * Whether the owner marked the digest of `key` private. What the product
 * writes about the commits of such a repository is private as well.
 */
export function gitDigestIsPrivate(vault: string, key: string): boolean {
  const digest = gitDigestPath(vault, key);
  return existsSync(digest) && isPrivatePageFile(digest, vault);
}
