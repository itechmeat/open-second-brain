/**
 * Unit J - the guard's coverage claim, measured rather than asserted.
 *
 * The first cut of the write guard shipped with a docblock describing
 * coverage nobody had counted: a review found roughly two thirds of the
 * write-capable modules under `src/core/brain/` had no guard on any path,
 * including the module behind `brain_create_note`. A prose claim cannot
 * catch that; a census can.
 *
 * This test walks the tree, classifies every module that can put bytes on
 * disk, and compares the unguarded set against an explicit inventory of
 * exclusions - one entry, one reason. Adding a write-capable module
 * without a guard fails here and names the file, so "we forgot" is not a
 * reachable state and the release-note numbers are measured, not
 * estimated.
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const BRAIN_ROOT = join(REPO_ROOT, "src", "core", "brain");

/**
 * Calls that can create, replace, move, or delete bytes on disk. A module
 * naming any of them is write-capable and owes an answer to the census.
 */
const WRITE_CALL_RE = new RegExp(
  "\\b(?:" +
    [
      "writeFileSync",
      "appendFileSync",
      "mkdirSync",
      "renameSync",
      "rmSync",
      "unlinkSync",
      "rmdirSync",
      "cpSync",
      "copyFileSync",
      "atomicWriteFileSync",
      "atomicWriteText",
      "atomicCreateFileSyncExclusive",
      "writeFrontmatterAtomic",
      "withTempFile",
      "appendAuditRecord",
      "openSync",
      "createWriteStream",
      "writeSync",
      "utimesSync",
      "chmodSync",
    ].join("|") +
    ")\\s*\\(",
);

/**
 * A module is guarded when it names the assertion or one of its wrappers
 * (`assertNoteVaultForWrite` is the vault adapter's note-tool guard;
 * `assertLaneWrite` is the lane page store's, the assertion itself on an
 * unswitched machine and nothing on a store-only one, where no vault file
 * is written; `assertLifecycleWrite` is the single-record lifecycle
 * verbs' (`lifecycle/memory-target.ts`), the same split).
 */
const GUARD_RE =
  /assertVaultIdentityForWrite|brainDirsForWrite|assertNoteVaultForWrite|assertLaneWrite|assertLifecycleWrite/;

/**
 * Every write-capable module that deliberately carries no guard, with the
 * reason it does not. A module may only be here because asserting would
 * be wrong, never because asserting was inconvenient.
 */
const UNGUARDED_WITH_REASON: Readonly<Record<string, string>> = Object.freeze({
  "src/core/brain/rule-subject-summary.ts":
    "writes no vault file. It keeps the counts of the rule subjects (rules not yet classified, " +
    "rules held back, strikes by agent) in the store's device-local state directory.",
  "src/core/brain/runtime-notices.ts":
    "writes no vault file. It records the day a session start showed the update's one line, " +
    "in the vault's device-local automatic-migration state folder.",
  "src/core/brain/dream-queue/agent-check.ts":
    "writes no vault file. The dream agent check writes a throwaway store and its config " +
    "under the machine's device state directory and removes them by their exact paths.",
  "src/core/brain/dream-queue/agent-executor.ts":
    "writes no vault file. It writes the run's MCP config file and keeps the session's output " +
    "in the store's device-local state directory, never synced and never in a vault.",
  "src/core/brain/dream-queue/agent-verified.ts":
    "writes no vault file. The verified commands and the last run of the dream agent are " +
    "machine state under the device state directory, never synced and never in a vault.",
  "src/core/brain/dream-queue/queue.ts":
    "writes no vault file. Its one direct write is the folder of the queue's lock under the " +
    "store's device-local state directory, never synced and never in a vault; the queue's " +
    "records go to the store through the store appender.",
  "src/core/brain/dream-queue/run-record.ts":
    "writes no vault file. A dream run's record and call log live in the store's device-local " +
    "state directory, mode 0600, never synced and never in a vault.",
  "src/core/brain/dream-trigger/claim.ts":
    "writes no vault file. The dream trigger's claim is a small token file beside the day " +
    "record under the machine's state root, never synced and never in a vault.",
  "src/core/brain/dream-trigger/due.ts":
    "writes no vault file. It creates the folder of the dream worker's log in the store's " +
    "device-local state directory and opens an attempt there, never synced and never in a vault.",
  "src/core/brain/dream-trigger/outcome.ts":
    "writes no vault file. It creates the folder of the dream trigger's claim under the " +
    "machine's state root, where a whole live run holds the claim, never synced and never " +
    "in a vault.",
  "src/core/brain/dream-trigger/record.ts":
    "writes no vault file. The dream day record is machine state under the state root, one " +
    "small file per configured store root, never synced and never in a vault.",
  "src/core/brain/dream-owner/owner.ts":
    "writes no vault file. Its one direct write is the dream owner's claim-seen note " +
    "in the store's device-local state directory, never synced and never in a vault; " +
    "the role's records go through the store appender.",
  "src/core/brain/digest-brief.ts":
    "writes only the device-local ledger of dream digest deliveries, never vault files; " +
    "the digest itself is read from the completed dream log and workrun.",
  "src/core/brain/doctor/discipline-check.ts":
    "writes only the device-local daily cache of discipline verdicts, never vault files; " +
    "the report is read from the configured vault and its job check is read-only.",
  "src/core/brain/architect/manifests.ts":
    "never writes. It names `openSync` only to open a project manifest " +
    "read-only (O_RDONLY | O_NOFOLLOW | O_NONBLOCK) through one descriptor so " +
    "the read is bounded; the file lives in the scanned project, outside the vault.",
  "src/core/brain/ingest/source-read.ts":
    "never writes. It names `openSync` only to open a source read-only " +
    "(O_RDONLY | O_NONBLOCK, the shared SOURCE_OPEN_FLAGS) through one " +
    "descriptor so the read is bounded, so there is no write to guard.",
  "src/core/brain/ingest/tail-read.ts":
    "never writes. Its one `openSync` reuses the read-only SOURCE_OPEN_FLAGS " +
    "for the from-offset delta read; the watermark it feeds is written by " +
    "the content manifest's guarded writer, not here.",
  "src/core/brain/dedup-index-cache.ts":
    "machine-local derived cache OUTSIDE the vault (the user cache dir). It " +
    "writes nothing under Brain/, and a refusal would only cost the next " +
    "capture a full walk, so there is no vault identity to assert.",
  "src/core/brain/intake/source-trust.ts":
    "never writes. It names `openSync` only to open a source read-only " +
    "(O_RDONLY | O_NOFOLLOW | O_NONBLOCK) through one descriptor so the read " +
    "is bounded, so there is no write to guard.",
  "src/core/brain/init.ts":
    "bootstrap. This is the path that CREATES the tree and stamps the marker; " +
    "gating it on the marker it is about to write would refuse `o2b brain init` " +
    "on the very root it exists to serve.",
  "src/core/brain/doctor/migration-check.ts":
    'opens files read-only (`openSync(path, "r")`) to read the head of a page in a ' +
    "reappeared legacy tree for its writer; it writes nothing.",
  "src/core/brain/gitignore-guard.ts":
    "bootstrap beside the identity stamp, and outside the guarded tree: it writes " +
    "the vault-root `.gitignore`, not anything under `Brain/`, so there is no " +
    "knowledge-tree identity to assert, and the managed-block merge preserves " +
    "every operator byte outside the block.",
  "src/core/brain/inject-failopen.ts":
    "fail-open injection cache. The hook contract is that a degraded injection " +
    "still returns something; a refusal here would turn a cache miss into a " +
    "broken SessionStart.",
  "src/core/brain/anticipatory-queue.ts":
    "writes only outside the vault (the device-local anticipatory refresh " +
    "queue under the store state, keyed by a hash of the vault path)",
  "src/core/brain/anticipatory-prune.ts":
    "retention of a derived cache. Its only caller, `refreshAnticipatoryCache`, " +
    "runs it right after its own guarded write, and a prune refused for want " +
    "of a write intent would only let the cache grow without bound.",
  "src/core/brain/log-append-io.ts":
    "append primitive over a caller-supplied path, the same shape as the lock " +
    "primitives above; its only caller, `appendLogEvent`, resolves the log " +
    "directory through `brainDirsForWrite` before it calls in.",
  "src/core/brain/maintenance/lease.ts":
    "lock primitive. The lease file is how concurrent maintenance runs " +
    "serialize; the runs it protects are guarded at their own entry points, " +
    "and refusing to take a lock would strand the holder rather than protect " +
    "anything.",
  "src/core/brain/inline-rewrite.ts":
    "takes an absolute file path and no vault, so there is no identity to " +
    "assert against. Its only caller, `applyMarkerWritebacks`, is guarded.",
  "src/core/brain/portability/pointer.ts":
    "writes the project-side pointer that NAMES a vault, outside that vault " +
    "(`assertNotInsideVault`). It cannot be gated on the identity of the store " +
    "it is in the act of selecting.",
  "src/core/brain/portability/profiles.ts":
    "machine-local profile registry under the config directory, not vault " +
    "content. Keyed by `configPath`; no vault is in scope.",
  "src/core/brain/portability/recall-sources.ts":
    "machine-local recall-source registry under the config directory, not " +
    "vault content. Keyed by `configPath`; no vault is in scope.",
  "src/core/brain/pretool-host-backup.ts":
    "host-settings backup executor. It writes only beside the caller-named " +
    "host target (its `.o2b-backups` folder under the same host client " +
    "directory, each backup a stamped file inside it), outside any vault, " +
    "and its one in-vault artifact - " +
    "the audit receipt - routes through the shared `appendAuditRecord` at " +
    "the caller-supplied audit root. A host settings file has no vault " +
    "identity to assert; the executor is fail-closed on its own terms (a " +
    "failed backup denies the tool call).",
  "src/core/brain/provenance/content-class.ts":
    "the stamp helper composes no path of its own: the absolute page path arrives from " +
    "the caller, its one production call site (the session import loop, " +
    "sessions/import.ts) asserts vault identity ahead of the write, and the helper only " +
    "splices the class line into the frontmatter block the shared parser already delimited.",
  "src/core/brain/schema-mutate-store.ts":
    "the store-only half of the schema lane writes nothing under the vault: its one " +
    "file is the device-local lock in the store's state directory, the pack becomes " +
    "shared settings records through `storeWrite`, which checks the store identity, " +
    "and the audit row goes to the store ledger through the shared `appendAuditRecord`.",
  "src/core/brain/secrets/crypto.ts":
    "takes a keyfile path, not a vault. The three public entry points in " +
    "`secrets/store.ts` that reach it are guarded ahead of their first byte.",
  "src/core/brain/secrets/envelope.ts":
    "takes a keyfile path, not a vault, like its sibling `crypto.ts`. The " +
    "vault-level entry points in `secrets/store.ts` that reach it (the " +
    "wrap-on-first-unlock and the lock) are guarded ahead of their first " +
    "byte, and the holder lookups write nothing at all.",
  "src/core/brain/secrets/owner-copy.ts":
    "copies a custody file into the machine store with owner-only modes. It takes " +
    "the vault identity directory from its caller, and the guarded vault-level " +
    "entry points in `secrets/store.ts` that reach it assert the identity ahead " +
    "of the first copy.",
  "src/core/brain/sync-lockfile.ts":
    "lock primitive over a caller-supplied path; the writers that acquire it " +
    "are guarded at their own entry points.",
  "src/core/brain/tar-extract.ts":
    "extracts a snapshot's tar stream only into the private temp directory " +
    "its caller made outside the vault; the restore that copies it into " +
    "`Brain/` is guarded.",
  "src/core/brain/tar-writer.ts":
    "writes only the snapshot's tar stream into a private temp directory " +
    "outside the vault; `createSnapshot`, its one caller, is guarded.",
});

/**
 * The migration gate is asked by the guard every module above skips, so an
 * unguarded module that writes into the vault asks the gate itself
 * (`assertNoMigrationInProgress`, or `migrationGateRefuses` for a reader
 * that skips its write), or says why the gate does not concern it. The
 * runtime census of writers is `tests/core/architecture/migration-gate-census*`.
 */
const ASKS_THE_GATE = "asks the migration gate itself";

const MIGRATION_GATE_FOR_UNGUARDED: Readonly<Record<string, string>> = Object.freeze({
  "src/core/brain/architect/manifests.ts": "never writes",
  "src/core/brain/ingest/source-read.ts": "never writes",
  "src/core/brain/ingest/tail-read.ts": "never writes",
  "src/core/brain/intake/source-trust.ts": "never writes",
  "src/core/brain/doctor/migration-check.ts": "never writes",
  "src/core/brain/runtime-notices.ts":
    "writes only outside the vault (the device-local automatic-migration state)",
  "src/core/brain/rule-subject-summary.ts":
    "writes only outside the vault (the store's device-local state)",
  "src/core/brain/dedup-index-cache.ts": "writes only outside the vault (the user cache dir)",
  "src/core/brain/dream-owner/owner.ts":
    "writes only outside the vault (the store and its device-local state)",
  "src/core/brain/digest-brief.ts": "writes only outside the vault (device-local delivery ledger)",
  "src/core/brain/doctor/discipline-check.ts":
    "writes only outside the vault (device-local daily verdict cache)",
  "src/core/brain/dream-queue/agent-check.ts": "writes only outside the vault (device state)",
  "src/core/brain/dream-queue/agent-executor.ts": "writes only outside the vault (device state)",
  "src/core/brain/dream-queue/agent-verified.ts": "writes only outside the vault (device state)",
  "src/core/brain/dream-queue/queue.ts":
    "writes only outside the vault (the device-local queue lock and the store's records)",
  "src/core/brain/dream-queue/run-record.ts": "writes only outside the vault (device state)",
  "src/core/brain/dream-trigger/claim.ts": "writes only outside the vault (machine state)",
  "src/core/brain/dream-trigger/due.ts": "writes only outside the vault (device state)",
  "src/core/brain/dream-trigger/outcome.ts": "writes only outside the vault (machine state)",
  "src/core/brain/dream-trigger/record.ts": "writes only outside the vault (machine state)",
  "src/core/brain/init.ts": ASKS_THE_GATE,
  "src/core/brain/gitignore-guard.ts":
    "called by the bootstrap, after `bootstrapBrain` asked the gate for the vault",
  "src/core/brain/inject-failopen.ts": ASKS_THE_GATE,
  "src/core/brain/anticipatory-queue.ts":
    "writes only outside the vault (device-local queue, no vault path is built)",
  "src/core/brain/anticipatory-prune.ts":
    "runs only right after its caller's guarded write, which asked the gate",
  "src/core/brain/log-append-io.ts":
    "its only caller resolved the log directory through `brainDirsForWrite`",
  "src/core/brain/maintenance/lease.ts": ASKS_THE_GATE,
  "src/core/brain/inline-rewrite.ts": "its only caller, `applyMarkerWritebacks`, is guarded",
  "src/core/brain/portability/pointer.ts": "writes outside the vault it names",
  "src/core/brain/portability/profiles.ts": "writes the machine config directory, no vault",
  "src/core/brain/portability/recall-sources.ts": "writes the machine config directory, no vault",
  "src/core/brain/pretool-host-backup.ts":
    "writes beside the host settings file; its audit receipt goes through the shared appender",
  "src/core/brain/provenance/content-class.ts":
    "its one call site asserted the vault identity ahead of the write",
  "src/core/brain/schema-mutate-store.ts": "store-only: writes nothing under the vault",
  "src/core/brain/secrets/crypto.ts": "reached only through the guarded `secrets/store.ts`",
  "src/core/brain/secrets/envelope.ts": "reached only through the guarded `secrets/store.ts`",
  "src/core/brain/secrets/owner-copy.ts":
    "reached only through the guarded `secrets/store.ts` and the store migration's own copy step",
  "src/core/brain/sync-lockfile.ts":
    "lock primitive; the writers that take it are guarded, and the guard asks the gate",
  "src/core/brain/tar-extract.ts":
    "writes outside the vault only (the restore's temp extraction folder); its caller `snapshot.ts` is guarded, and the guard asks the gate",
  "src/core/brain/tar-writer.ts":
    "writes outside the vault only (the snapshot's temp tar stream); its caller `snapshot.ts` is guarded, and the guard asks the gate",
});

const GATE_RE = /assertNoMigrationInProgress|migrationGateRefuses/;

interface CensusRow {
  readonly path: string;
  readonly guarded: boolean;
}

function census(): CensusRow[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.name.endsWith(".ts")) files.push(abs);
    }
  };
  walk(BRAIN_ROOT);
  files.sort();

  const rows: CensusRow[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (!WRITE_CALL_RE.test(text)) continue;
    rows.push({
      path: relative(REPO_ROOT, file).split("\\").join("/"),
      guarded: GUARD_RE.test(text),
    });
  }
  return rows;
}

describe("vault write-guard census", () => {
  test("every write-capable Brain module is guarded or excluded with a reason", () => {
    const rows = census();
    const unguarded = rows.filter((row) => !row.guarded).map((row) => row.path);
    const excluded = Object.keys(UNGUARDED_WITH_REASON).toSorted();

    // Named first so the failure message is the file list, not a count.
    expect(unguarded.toSorted()).toEqual(excluded);
  });

  test("no exclusion outlives the module it excuses", () => {
    const paths = new Set(census().map((row) => row.path));
    for (const excluded of Object.keys(UNGUARDED_WITH_REASON)) {
      expect(paths.has(excluded)).toBe(true);
    }
  });

  test("every unguarded module asks the migration gate or says why it need not", () => {
    expect(Object.keys(MIGRATION_GATE_FOR_UNGUARDED).toSorted()).toEqual(
      Object.keys(UNGUARDED_WITH_REASON).toSorted(),
    );
    const claimed = Object.entries(MIGRATION_GATE_FOR_UNGUARDED).filter(
      ([, answer]) => answer === ASKS_THE_GATE,
    );
    const notAsking = claimed
      .filter(([path]) => !GATE_RE.test(readFileSync(join(REPO_ROOT, path), "utf8")))
      .map(([path]) => path);
    expect(notAsking).toEqual([]);
    expect(claimed.length).toBeGreaterThan(0);
  });

  test("the census is not vacuous", () => {
    const rows = census();
    // A regex that stopped matching would report a clean sweep over an
    // empty set. Pin the shape of the measurement, not just its verdict.
    expect(rows.length).toBeGreaterThan(90);
    expect(rows.filter((row) => row.guarded).length).toBeGreaterThan(90);
  });
});
