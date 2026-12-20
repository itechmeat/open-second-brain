/**
 * Live context-pack stamp tokens and the stamp builder. The vocabulary and
 * the refusal comparison stay in `brain/pack-stamp.ts`, an earlier module
 * this search file imports downward; the search reads run here so the
 * portability module keeps no search or configuration edge.
 */

import { createHash } from "node:crypto";
import { statSync } from "node:fs";

import { resolveDefaultConfigPath, type PlatformDirsEnv } from "../paths/index.ts";
import type { StampTokens } from "../integrity/index.ts";
import { vaultRelative } from "../path-safety.ts";
import { resolveSearchConfig } from "./search-config.ts";
import { peekCorpusGenerationSync } from "./store.ts";
import { brainConfigPath, brainDirs } from "../brain/paths.ts";
import { loadIntegrityConfigSafe } from "../brain/policy/config-exports.ts";
import { brainSettingsFromStore } from "../brain/policy/load.ts";
import { readBrainSettingsFromStore } from "../brain/policy/settings-source.ts";
import type { MemoryPage } from "../rules/memory-pages.ts";
import { listPreferenceFiles } from "../rules/preferences-collect.ts";
import { formatFrontmatter } from "../vault.ts";
import type { OwnerProtection } from "../brain/secrets/owner-protection.ts";
import {
  CORPUS_GENERATION_UNREADABLE,
  PACK_STAMP_FIELD,
  type ContextPackStamp,
} from "../brain/pack-stamp.ts";

const DIGEST_FIELD_SEP = "\0";
const UNSTATTABLE = "-1";
const BRAIN_TREE_DIGEST_CHARS = 16;

/**
 * Digest over the Brain files a pack walks: `collectCandidates` reads
 * the preferences and retired directories, and this reuses the very same
 * listing helper, so the digest can never cover a different file set
 * than the pack does.
 *
 * Lines are sorted before hashing because `readdirSync` order is not
 * guaranteed stable across filesystems, and an unstable digest would
 * invalidate every cache entry at random.
 */
function brainTreeToken(vault: string, configPath: string): string {
  const dirs = brainDirs(vault);
  const lines: string[] = [];
  for (const dir of [dirs.preferences, dirs.retired]) {
    for (const file of listPreferenceFiles(dir)) {
      lines.push(file.page === undefined ? digestLine(vault, file.path) : storedLine(file.page));
    }
  }
  // The config the pack reads. Always digested, present or not: an
  // ABSENT config is a state, and creating one must move the token.
  lines.push(
    brainSettingsFromStore(vault, configPath)
      ? storeSettingsLine(configPath)
      : digestLine(vault, brainConfigPath(vault)),
  );
  lines.sort();
  return createHash("sha256")
    .update(lines.join("\n"))
    .digest("hex")
    .slice(0, BRAIN_TREE_DIGEST_CHARS);
}

/**
 * The line for the settings of a vault switched to the store: a digest
 * of the settings in force (the folded records and the device keys), so a
 * setting changed in the store moves the token as an edited `_brain.yaml`
 * does. Settings that cannot be read are a state of their own.
 */
function storeSettingsLine(configPath: string): string {
  let digest = UNSTATTABLE;
  try {
    digest = createHash("sha256")
      .update(JSON.stringify(readBrainSettingsFromStore({ configPath }).config))
      .digest("hex");
  } catch {
    /* recorded as UNSTATTABLE above - a state, not an omission */
  }
  return ["brain-settings", digest].join(DIGEST_FIELD_SEP);
}

/**
 * One digested line for a page the store's fold rebuilt (a store-only
 * machine, task 2.10): there is no file to stat, so the line carries the
 * page's content digest, which moves whenever a record changes it.
 */
function storedLine(page: MemoryPage): string {
  const [meta, body] = page.read();
  const content = createHash("sha256").update(formatFrontmatter(meta, body)).digest("hex");
  return [page.rel, "stored", content].join(DIGEST_FIELD_SEP);
}

/**
 * One digested line: vault-relative path, mtime, size. A path that
 * cannot be stat'ed - absent, or unreadable - records {@link UNSTATTABLE}
 * for both, which is a value and not an omission, so the file appearing
 * or disappearing moves the digest.
 */
function digestLine(vault: string, path: string): string {
  let mtime = UNSTATTABLE;
  let size = UNSTATTABLE;
  try {
    const stat = statSync(path);
    mtime = String(Math.trunc(stat.mtimeMs));
    size = String(stat.size);
  } catch {
    /* recorded as UNSTATTABLE above - a state, not an omission */
  }
  return [vaultRelative(path, vault), mtime, size].join(DIGEST_FIELD_SEP);
}

export interface PackStampSourceOptions {
  readonly protectToOwner: OwnerProtection;
  readonly platformDirsEnv: PlatformDirsEnv;
  /**
   * Config file to resolve the index location and the settings through.
   * Defaults to the config path the required platform directories name;
   * passed explicitly by callers that have one, and by tests.
   */
  readonly configPath?: string;
}

/** The config path this stamp resolves from the supplied host input. */
function packConfigPath(opts: PackStampSourceOptions): string {
  return opts.configPath ?? resolveDefaultConfigPath(opts.platformDirsEnv);
}

/**
 * Index path as the search layer itself resolves it, so the stamp
 * observes the database `search()` would read.
 *
 * This goes through `resolveSearchConfig`, not the env variable alone.
 * The env-only form missed the config-file `search_db_path` key, so on a
 * vault configured that way the stamp peeked at a database that was not
 * there: `corpus_generation` read `null` on both the stamping and the
 * validating side, "two unrecorded sides are not a finding" applied, and
 * half the pack stamp was permanently inert while claiming otherwise.
 */
function packIndexPath(
  vault: string,
  configPath: string,
  protectToOwner: OwnerProtection,
  platformDirsEnv: PlatformDirsEnv,
): string {
  return resolveSearchConfig({
    vault,
    configPath,
    protectToOwner,
    platformDirsEnv,
  }).dbPath;
}

/** The live tokens for `vault`, right now. */
export function packStampTokens(vault: string, opts: PackStampSourceOptions): StampTokens {
  const configPath = packConfigPath(opts);
  const peek = peekCorpusGenerationSync(
    packIndexPath(vault, configPath, opts.protectToOwner, opts.platformDirsEnv),
  );
  const corpusGeneration =
    peek.kind === "read"
      ? peek.value
      : peek.kind === "unreadable"
        ? CORPUS_GENERATION_UNREADABLE
        : null;
  return Object.freeze({
    [PACK_STAMP_FIELD.corpusGeneration]: corpusGeneration,
    [PACK_STAMP_FIELD.brainTree]: brainTreeToken(vault, configPath),
  });
}

/**
 * Stamp a pack built at `now`, with the validity window from
 * `integrity.pack_validity_seconds`.
 *
 * The config load is the SAFE form for the same reason every other
 * delivery-path read uses it: a pack must keep working on a vault that
 * has never run `o2b brain init`, and an unreadable config is not a
 * reason to change what the pack returns.
 */
export function buildPackStamp(
  vault: string,
  now: Date,
  opts: PackStampSourceOptions,
): ContextPackStamp {
  const validitySeconds = loadIntegrityConfigSafe(
    vault,
    packConfigPath(opts),
  ).pack_validity_seconds;
  return Object.freeze({
    tokens: packStampTokens(vault, opts),
    generatedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + validitySeconds * 1_000).toISOString(),
  });
}
