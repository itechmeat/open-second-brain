/**
 * Store-layout facts the attestation manifest and verifier read beside
 * the stores they measure: the git store's file-name grammars and root,
 * the preference-audit grammar, and the two audit directories under
 * `Brain/log/` and the derived store. The facts are pure path and
 * grammar values owned by the subjects that write those stores, and
 * the attestation subject (`core/audit`) sits below every one of them,
 * so the definitions live here and each writing module imports them
 * downward and keeps its own exports by name. Grammar objects are
 * frozen at construction exactly as the donors froze them, so every
 * importer shares the same object.
 */

import { join } from "node:path";

import { jsonlLedgerGrammar, literalBase } from "../../brain/ledger-shards.ts";
import { shardedFileName } from "../../paths/index.ts";
import type { LedgerShardGrammar } from "../../brain/ledger-shards.ts";
import { DERIVED_STORE_DIR } from "../../brain/path-constants.ts";
import { brainDirs, PREF_AUDIT_EXT, PREF_AUDIT_STEM } from "../../brain/paths.ts";
import { WATCHDOG_FALLBACK_AUDIT_DIR } from "../../brain/audit-dirs.ts";

/** The commits ledger's shard stem: `commits[.<deviceId>].jsonl`. */
export const COMMITS_STEM = "commits";

/** The ingest watermark's stem and extension at the store root. */
const STATE_STEM = "state";
const STATE_EXT = "json";

/** The rendered digest's stem and extension at the store root. */
const DIGEST_STEM = "digest";
const DIGEST_EXT = "md";

/** The commits ledger's file-name layout, handed to the shared shard grammar. */
export const COMMITS_GRAMMAR = jsonlLedgerGrammar(COMMITS_STEM);

/**
 * The store directory's complete file-name layout: the commits shards
 * plus the two root files the ingest writer creates beside them, named
 * exactly (the writer never shards them, so a shard-spelled spelling
 * can only be a planted file). The grammars are bound to the same stems
 * the writer's own file names are built from, so the verifier and the
 * writer cannot disagree on what a lawful store entry is.
 */
export const STORE_LAYOUT_GRAMMARS: ReadonlyArray<LedgerShardGrammar> = Object.freeze([
  { base: literalBase(STATE_STEM), extensions: Object.freeze([STATE_EXT]), exact: true },
  { base: literalBase(DIGEST_STEM), extensions: Object.freeze([DIGEST_EXT]), exact: true },
  COMMITS_GRAMMAR,
]);

/** The ingest watermark's file name, shared with the ingest writer. */
export const STATE_FILE_NAME = shardedFileName(STATE_STEM, "", STATE_EXT);

/** The rendered digest's file name, shared with the ingest writer. */
export const DIGEST_FILE_NAME = shardedFileName(DIGEST_STEM, "", DIGEST_EXT);

/** `Brain/projects/git/`: the root that holds one store directory per repository. */
export function gitStoreRootDir(vault: string): string {
  return join(vault, "Brain", "projects", "git");
}

/**
 * The name layout of one preference's shards INSIDE its own directory.
 * The base is the fixed stem, so the directory alone decides which
 * preference a file belongs to and no id can be mistaken for a shard.
 */
export const PREF_AUDIT_GRAMMAR: LedgerShardGrammar = Object.freeze({
  base: literalBase(PREF_AUDIT_STEM),
  extensions: Object.freeze([PREF_AUDIT_EXT]),
});

/**
 * Directory under `Brain/log/` holding the schema-mutation audit shards.
 * The writer and this reader must agree on it, so it is a constant rather
 * than the literal that used to sit at the apply site alone.
 */
export const SCHEMA_MUTATION_AUDIT_DIR = "schema-mutations";

/**
 * Audit-row field naming the records that decided the pack after an
 * apply, each as `<id>:<digest>` of the version the row attests.
 */
export const SCHEMA_DECIDED_RECORDS_FIELD = "decided";

/**
 * The `action` of the row the migration's import writes (task 3.12): it
 * attests the schema records the import wrote, carries no digest, and is
 * never the newest apply.
 */
export const SCHEMA_IMPORT_BASELINE_ACTION = "schema_import_baseline";

/** Absolute path of this vault's schema-mutation audit directory. */
export function schemaMutationAuditDir(vault: string): string {
  return join(brainDirs(vault).log, SCHEMA_MUTATION_AUDIT_DIR);
}

/**
 * Where a watchdog record lands when its `Brain/log/` directory refuses
 * the write: `.open-second-brain/watchdog-audit/`. Exported so the
 * doctor's sync-conflict sweep visits the directory this module writes.
 */
export function watchdogFallbackAuditDir(vault: string): string {
  return join(vault, DERIVED_STORE_DIR, WATCHDOG_FALLBACK_AUDIT_DIR);
}
