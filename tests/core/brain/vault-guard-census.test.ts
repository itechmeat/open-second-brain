/**
 * Unit J - the guard's coverage claim, measured rather than asserted.
 *
 * A docblock once described coverage nobody had counted: roughly two
 * thirds of the write-capable modules under `src/core/brain/` had no
 * guard on any path, including the module behind `brain_create_note`. A
 * prose claim cannot catch that; a census can.
 *
 * This test walks `src/core/`, classifies every module that can put bytes
 * on disk, and compares the unguarded set against an explicit inventory
 * of exclusions - one entry, one reason. Adding a write-capable module
 * without a guard fails here and names the file, so "we forgot" is not a
 * reachable state and the release-note numbers are measured, not
 * estimated.
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const CORE_ROOT = join(REPO_ROOT, "src", "core");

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
      "atomicCopyFileSync",
      "atomicWriteText",
      "atomicCreateFileSyncExclusive",
      "replaceHostFile",
      "withHostCopy",
      "moveAside",
      "writeFrontmatterAtomic",
      "editPageFrontmatter",
      "writeEditedPage",
      "withTempFile",
      "appendAuditRecord",
      "openSync",
      "createWriteStream",
      "writeSync",
      "utimesSync",
      "chmodSync",
      "ensureFolderForOwner",
      "makeFolderForOwner",
      "makeFoldersForOwner",
      "openForOwner",
      "publishText",
      "publishTextMode",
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
  /assertVaultIdentityForWrite|assertManifestWritable|brainDirsForWrite|assertNoteVaultForWrite|assertLaneWrite|assertLifecycleWrite/;

/**
 * Every write-capable module that deliberately carries no guard, with the
 * reason it does not. A module may only be here because asserting would
 * be wrong, never because asserting was inconvenient.
 */
const UNGUARDED_WITH_REASON: Readonly<Record<string, string>> = Object.freeze({
  "src/core/rules/rule-subject-summary.ts":
    "writes no vault file. It keeps the counts of the rule subjects (rules not yet classified, " +
    "rules held back, strikes by agent) in the store's device-local state directory.",
  "src/core/brain/runtime-notices.ts":
    "writes no vault file. It records the day a session start showed the update's one line, " +
    "in the vault's device-local automatic-migration state folder.",
  "src/core/dream/queue/agent-check.ts":
    "writes no vault file. The dream agent check writes a throwaway store and its config " +
    "under the machine's device state directory and removes them by their exact paths.",
  "src/core/dream/queue/agent-executor.ts":
    "writes no vault file. It writes the run's MCP config file and keeps the session's output " +
    "in the store's device-local state directory, never synced and never in a vault.",
  "src/core/dream/queue/agent-verified.ts":
    "writes no vault file. The verified commands and the last run of the dream agent are " +
    "machine state under the device state directory, never synced and never in a vault.",
  "src/core/dream/queue/queue.ts":
    "writes no vault file. Its one direct write is the folder of the queue's lock under the " +
    "store's device-local state directory, never synced and never in a vault; the queue's " +
    "records go to the store through the store appender.",
  "src/core/dream/queue/run-record.ts":
    "writes no vault file. A dream run's record and call log live in the store's device-local " +
    "state directory, mode 0600, never synced and never in a vault.",
  "src/core/dream/trigger/claim.ts":
    "writes no vault file. The dream trigger's claim is a small token file beside the day " +
    "record under the machine's state root, never synced and never in a vault.",
  "src/core/dream/trigger/due.ts":
    "writes no vault file. It creates the folder of the dream worker's log in the store's " +
    "device-local state directory and opens an attempt there, never synced and never in a vault.",
  "src/core/dream/trigger/outcome.ts":
    "writes no vault file. It creates the folder of the dream trigger's claim under the " +
    "machine's state root, where a whole live run holds the claim, never synced and never " +
    "in a vault.",
  "src/core/dream/trigger/record.ts":
    "writes no vault file. The dream day record is machine state under the state root, one " +
    "small file per configured store root, never synced and never in a vault.",
  "src/core/dream/owner/owner.ts":
    "writes no vault file. Its one direct write is the dream owner's claim-seen note " +
    "in the store's device-local state directory, never synced and never in a vault; " +
    "the role's records go through the store appender.",
  "src/core/delivery/digest-brief.ts":
    "writes only the device-local ledger of dream digest deliveries, never vault files; " +
    "the digest itself is read from the completed dream log and workrun.",
  "src/core/brain/doctor/discipline-check.ts":
    "writes only the device-local daily cache of discipline verdicts, never vault files; " +
    "the report is read from the configured vault and its job check is read-only.",
  "src/core/project-history/architect/manifests.ts":
    "never writes. It names `openSync` only to open a project manifest " +
    "read-only (O_RDONLY | O_NOFOLLOW | O_NONBLOCK) through one descriptor so " +
    "the read is bounded; the file lives in the scanned project, outside the vault.",
  "src/core/sources/ingest/source-read.ts":
    "never writes. It names `openSync` only to open a source read-only " +
    "(O_RDONLY | O_NONBLOCK, the shared SOURCE_OPEN_FLAGS) through one " +
    "descriptor so the read is bounded, so there is no write to guard.",
  "src/core/sources/ingest/tail-read.ts":
    "never writes. Its one `openSync` reuses the read-only SOURCE_OPEN_FLAGS " +
    "for the from-offset delta read; the watermark it feeds is written by " +
    "the content manifest's guarded writer, not here.",
  "src/core/audit/dedup-index-cache.ts":
    "machine-local derived cache OUTSIDE the vault (the user cache dir). It " +
    "writes nothing under Brain/, and a refusal would only cost the next " +
    "capture a full walk, so there is no vault identity to assert.",
  "src/core/sources/intake/source-trust.ts":
    "never writes. It names `openSync` only to open a source read-only " +
    "(O_RDONLY | O_NOFOLLOW | O_NONBLOCK) through one descriptor so the read " +
    "is bounded, so there is no write to guard.",
  "src/core/install/init.ts":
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
  "src/core/delivery/inject-failopen.ts":
    "fail-open injection cache. The hook contract is that a degraded injection " +
    "still returns something; a refusal here would turn a cache miss into a " +
    "broken SessionStart.",
  "src/core/delivery/anticipatory-queue.ts":
    "writes only outside the vault (the device-local capture outbox under the store state)",
  "src/core/delivery/anticipatory-prune.ts":
    "retention of a derived cache. Its only caller, `refreshAnticipatoryCache`, " +
    "runs it right after its own guarded write, and a prune refused for want " +
    "of a write intent would only let the cache grow without bound.",
  "src/core/brain/log-append-io.ts":
    "append primitive over a caller-supplied path, the same shape as the lock " +
    "primitives above; its only caller, `appendLogEvent`, resolves the log " +
    "directory through `brainDirsForWrite` before it calls in.",
  "src/core/upkeep/maintenance/lease.ts":
    "lock primitive. The lease file is how concurrent maintenance runs " +
    "serialize; the runs it protects are guarded at their own entry points, " +
    "and refusing to take a lock would strand the holder rather than protect " +
    "anything.",
  "src/core/brain/notes/inline-rewrite.ts":
    "takes an absolute file path and no vault, so there is no identity to " +
    "assert against. Its only caller, `applyMarkerWritebacks`, is guarded.",
  "src/core/brain/notes/pending/settlement.ts":
    "writes no vault file. The small files that name a write an agent staged for review lie in " +
    "the machine's state root, never synced and never in a vault.",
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
  "src/core/install/pretool-host-backup.ts":
    "host-settings backup executor. It writes only beside the caller-named " +
    "host target (its `.o2b-backups` folder under the same host client " +
    "directory, each backup a stamped file inside it, and the ignore marker of that folder), " +
    "outside any vault, " +
    "and its one in-vault artifact - " +
    "the audit receipt - routes through the shared `appendAuditRecord` at " +
    "the caller-supplied audit root. A host settings file has no vault " +
    "identity to assert; the executor is fail-closed on its own terms (a " +
    "failed backup denies the tool call).",
  "src/core/sources/provenance/content-class.ts":
    "the stamp helper composes no path of its own: the absolute page path arrives from " +
    "the caller, its one production call site (the session import loop, " +
    "sessions/import.ts) asserts vault identity ahead of the write, and the helper only " +
    "splices the class line into the frontmatter block the shared parser already delimited.",
  "src/core/claims/schema-mutate-store.ts":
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
  "src/core/brain/sessions/read-lines.ts":
    "never writes. It opens a session transcript read-only to read it on from a place.",
  "src/core/brain/sync-lockfile.ts":
    "lock primitive over a caller-supplied path; the writers that acquire it " +
    "are guarded at their own entry points.",
  "src/core/snapshots/tar-extract.ts":
    "extracts a snapshot's tar stream only into the private temp directory " +
    "its caller made outside the vault; the restore that copies it into " +
    "`Brain/` is guarded.",
  "src/core/snapshots/tar-writer.ts":
    "writes only the snapshot's tar stream into a private temp directory " +
    "outside the vault; `createSnapshot`, its one caller, is guarded.",
  // Modules outside the Brain tree, added when the census moved to src/core.
  "src/core/delivery/agent-context/topic-tail.ts":
    "never writes. It opens the transcript file read-only to find line boundaries and the last stamp; no bytes on disk are changed.",
  "src/core/search/bench/embedding-cache.ts":
    "writes the shared benchmark vector cache in the caller-supplied bench runs directory, a disposable benchmark location outside every vault.",
  "src/core/search/bench/fixture.ts":
    "builds a throwaway benchmark fixture vault under the bench runs directory for one measurement; it never opens the user's configured vault.",
  "src/core/search/bench/guards.ts":
    "checks that the bench runs directory can be created and written before a run; it writes no vault file and no content.",
  "src/core/search/bench/phases.ts":
    "writes benchmark receipts, per-question results and the run report under the bench run directory outside every vault.",
  "src/core/search/bench/run-store.ts":
    "stores benchmark checkpoints and run records under the bench runs directory, a disposable measurement location outside every vault.",
  "src/core/pages/html-state.ts":
    "writes the board HTML page, its stamp and its lock mark in the store's device state directory, never in the vault or the store records.",
  "src/core/pages/opener.ts":
    "never writes a file. Its only write call writes a message to standard output in the launcher script it generates.",
  "src/core/brain/lifecycle/capture-event.ts":
    "makes the folder of one lock, that of the index of transcript paths in the store's device state directory, outside every vault. The capture it wraps asks its own guard.",
  "src/core/board/observed-record.ts":
    "writes and removes the records of observed work in the store's device state directory, outside every vault.",
  "src/core/board/project-resolver.ts":
    "never writes. It opens a project manifest read-only with a size bound to resolve the project a board card names.",
  "src/core/board/quiet-notice-day.ts":
    "records and clears the per-store day marker for the quiet notice in the store's device state directory, outside every vault.",
  "src/core/board/scan-ledger.ts":
    "writes the board scan ledger in the store's device state directory and narrows its permissions; no vault file is touched.",
  "src/core/board/session-paths.ts":
    "writes the session transcript path index in the store's device state directory, outside the vault and the store itself.",
  "src/core/config.ts":
    "writes the machine configuration file and its directory, or the profile file at the config path; no vault path is built or written.",
  "src/core/decision-model/eval/mark.ts":
    "writes and clears evaluation tuning marks in the decision-model state directory, which is device-local and outside every vault.",
  "src/core/decision-model/thresholds.ts":
    "writes the decision threshold table beside the machine configuration file, outside every vault and without building a vault path.",
  "src/core/install/doctor-selftest.ts":
    "writes a throwaway vault, config and store root under a fresh temporary directory and never opens the configured vault.",
  "src/core/doctor.ts":
    "runs a writability probe by creating and removing one transient file at the vault root and removes a config file it created; no Brain content is written.",
  "src/core/fs-atomic.ts":
    "shared atomic write and exclusive-create primitive over a caller-supplied target; it builds no vault path. Its callers that write vault content or records assert the vault identity ahead of the write, including the install manifest, the install lock, the instruction block, the install aider sidecar and every Brain page writer; the bootstrap writers create the tree and its marker, the preview artifact scratch keeps its migration gate, and the CLI Aider wrapper writes only its session sidecar.",
  "src/core/fs-lock.ts":
    "lock primitive over caller-supplied lock names; it creates and removes probe, claim and lock entries and never writes or removes file content.",
  "src/core/fs/fs-identity.ts":
    "creates folders and opens files a caller names, for the owner of the folder they lie in; it builds no vault path. Its callers are the writers of the store and of its machine state, outside the Brain tree.",
  "src/core/fs/regular-file.ts":
    "never writes. It opens regular files read-only with no-follow and non-block flags to read bounded content.",
  "src/core/fs/repository-root.ts":
    "never writes. It reads a bounded pointer file read-only to find the repository root.",
  "src/core/install/installed-version.ts":
    "never writes. It reads the installed version record read-only with no-follow and non-block flags.",
  "src/core/install/rules-block.ts":
    "shared managed-block writer over a caller-named instruction file; it builds no vault path and its only writers that can touch a vault, the installer's instruction block and the lessons verb, assert the vault identity before the write or removal.",
  "src/core/integrity/digest.ts":
    "never writes. It opens a file read-only and reads it in chunks to compute its SHA-256 digest.",
  "src/core/maintenance/dependency-tree.ts":
    "installs the missing packages of this checkout inside the checkout, a claim file and a staging folder included; no vault is reached.",
  "src/core/maintenance/ensure-current.ts":
    "prepares the automatic migration worker log folder in the device-local folder of all stores outside every vault; the worker log writes stay device-local.",
  "src/core/maintenance/o2b-command.ts":
    "opens or truncates the optional stderr log file of a spawned command, a caller-supplied launcher log outside every vault.",
  "src/core/maintenance/self-heal-upgrade-state.ts":
    "records the automatic upgrade failure marker and worker lock in the derived store's machine state and asks the migration gate before writing; no Brain content is written.",
  "src/core/migration-gate.ts":
    "writes and releases the migration gate and progress files in the machine state root outside every vault; it is the gate itself and asks its own refusal rules.",
  "src/core/runtime/run-program.ts":
    "opens the optional child process log file in append mode at a caller-supplied log path outside every vault.",
  "src/core/runtime/process-identity.ts":
    "never writes. It opens the process command file read-only to read the first argument of a recorded server.",
  "src/core/pulse/outdated-marks.ts":
    "writes and removes outdated-server mark files in the store's device state directory, outside every vault.",
  "src/core/pulse/snapshot.ts":
    "writes the pulse snapshot, index, page-pending marker and device hook audit under the store's device state directory, outside every vault.",
  "src/core/pulse/trigger-run.ts":
    "writes the pulse trigger run log and state or pending queue files in the store's device state directory, outside every vault.",
  "src/core/pulse/trigger.ts":
    "writes the pulse trigger liveness, queue and log files in the store's device state directory, outside every vault.",
  "src/core/pulse/wake-signal.ts":
    "opens and writes the pulse wake FIFO byte in the store's device state directory; the pipe is machine-local signalling state outside every vault.",
  "src/core/pages/pulse/watch.ts":
    "writes the pulse watch service state, claim and log files in the store's device state directory, outside every vault.",
  "src/core/pages/pulse/web-port.ts":
    "writes the bound pulse web port and secret files in the store's device state directory, outside every vault.",
  "src/core/pages/pulse/web-wake.ts":
    "creates and removes the pulse wake FIFO pipe in the store's device state directory, outside every vault.",
  "src/core/reliability/audit.ts":
    "append primitive over a caller-supplied audit root; the vault audit callers assert vault identity at entry and the hook audit trail is device-local outside every vault.",
  "src/core/reliability/lock.ts":
    "lock helper over a caller-supplied target path, creating its parent folder and taking a file lock; it writes no vault content by itself.",
  "src/core/repairs/local-state.ts":
    "writes the content repairs journal, backoff and state records in the store's device-local repairs folder, outside every vault.",
  "src/core/repairs/runner.ts":
    "moves conflicting device-local files into the repairs attic and writes repair state and journal records in the device-local repairs folder; store records go through guarded store writes.",
  "src/core/store/index-location.ts":
    "records the last store root read for a vault in the store's device state directory, outside every vault.",
  "src/core/search/brain-store/prefix-hash.ts":
    "never writes. It opens a store shard read-only and samples its head and tail bytes for a prefix hash.",
  "src/core/search/build-progress.ts":
    "writes and clears rebuild progress records and staging-read claims beside the configured search index, machine-local state that lives in device state when a store is in use.",
  "src/core/search/freshen.ts":
    "writes and clears freshen claims, state and pending markers beside the configured search index, machine-local state that lives in device state when a store is in use.",
  "src/core/search/indexer.ts":
    "builds and swaps the derived SQLite search index and removes staging or parked files beside the configured index path, machine state outside the Brain tree.",
  "src/core/search/link-ratchet.ts":
    "copies a subject vault into a temporary work directory under the system temp folder and removes that directory; it writes nothing into the real vault.",
  "src/core/search/parked-set-aside.ts":
    "creates the set-aside folder for parked search index names beside the configured index path, machine state outside the Brain tree when a store is in use.",
  "src/core/search/session-focus.ts":
    "writes and clears the per-session search focus file beside the configured search index, machine-local query state that lives in device state when a store is in use.",
  "src/core/search/store/lifecycle.ts":
    "writes and clears the search index park marker and opens the derived index beside the configured index path, machine state outside the Brain tree.",
  "src/core/search/store/writer-lock.ts":
    "lock primitive over the search index writer lock directory beside the configured index path; it holds no vault content and releases only its own lock.",
  "src/core/serving/shared/address.ts":
    "creates the runtime folder of the shared server outside every vault, and renames and unlinks its address there, its socket or on Windows the file that names its pipe, after proving it is its own; at its start it writes the new one beside it and moves it over what an ended process left.",
  "src/core/serving/shared/lock.ts":
    "lock primitive over a lock file in the serving process runtime folder, opened only to hold an OS lock and never written with content; it also makes and removes an empty file there to ask whether files can be locked.",
  "src/core/serving/shared/win32.ts":
    "calls the Windows functions that lock a file and create the runtime folder of the shared server, outside every vault.",
  "src/core/state/machine-state.ts":
    "writes the backup restored marker and restores backed-up files into the device-local machine state root; it never writes into a vault.",
  "src/core/state/state-moves.ts":
    "moves machine state files between device-local roots with copy verification and conflict keeping, and writes the seeding marker; no vault path is written.",
  "src/core/store/clock-store.ts":
    "replaces the store clock file in the reserved store clock folder and removes its own failed temp file; store machine state is outside the Brain tree.",
  "src/core/store/dual-write.ts":
    "writes the dual write status counter file in the device-local store state directory, outside every vault.",
  "src/core/store-engine/append.ts":
    "appends and syncs store partition records through an opened store file descriptor and flushes the partition directory; store data is outside the Brain tree.",
  "src/core/store-engine/atomic.ts":
    "publishes one device-local store file by temp file and rename and unlinks its own temp on failure; store machine state is outside the Brain tree.",
  "src/core/store-engine/blob-write.ts":
    "publishes content-addressed store blobs through exclusive temp files and removes its own temp or repair file; store data is outside the Brain tree.",
  "src/core/store-engine/clock.ts":
    "replaces the store engine clock file by temp file and rename and unlinks its own failed temp; store machine state is outside the Brain tree.",
  "src/core/store-engine/format.ts":
    "publishes the format document of a store through the shared atomic writer; store data is outside the Brain tree.",
  "src/core/store-engine/identity.ts":
    "writes held-partition markers for a store root in the device-local stores state directory; store data is outside the Brain tree and its identity guards it.",
  "src/core/store-engine/init.ts":
    "initializes store folder marker files and flushes them and their directory; store data is outside the Brain tree and its identity guards it.",
  "src/core/store-engine/resources.ts":
    "publishes the store resource memory file in the store's device-local state through the shared atomic writer; store data is outside the Brain tree.",
  "src/core/store-engine/safe-fs.ts":
    "never writes. It opens regular store files read-only with no-follow and non-block flags for bounded reads.",
  "src/core/store-engine/seen.ts":
    "writes the seen-shard ledger in store device state through the shared atomic writer under a local lock; store data is outside the Brain tree.",
  "src/core/store-engine/write-fs.ts":
    "creates store partition folders and opens store files for append with no-follow flags; store data is outside the Brain tree and its identity guards it.",
  "src/core/store/format-doc.ts":
    "writes the store format document at its store location through the shared atomic writer; store data is outside the Brain tree.",
  "src/core/store/held-ledger.ts":
    "writes and clears held-partition markers in the device-local stores state directory; store machine state is outside every vault.",
  "src/core/store/local-lock.ts":
    "lock primitive over a caller-supplied lock target, writing holder records and sweeping stale lock and temp names in store state.",
  "src/core/store-migration/auto-claimed-writes.ts":
    "records automatic migration state, notices and metrics in the device-local automatic migration folder and store, outside every vault.",
  "src/core/store-migration/auto-probe.ts":
    "never writes. It opens migration journal and probe files read-only to inspect their tails and facts.",
  "src/core/store-migration/auto-removal-notice.ts":
    "keys the automatic legacy removal state and lock in the device-local automatic migration folder; the removal itself runs through the removal module under the gate.",
  "src/core/store-migration/auto-removal.ts":
    "keys the automatic legacy removal state and lock in the device-local automatic migration folder; the removal itself runs through the removal module under the gate.",
  "src/core/store-migration/auto-state.ts":
    "keeps the automatic migration worker lock, state and notice in the device-local automatic migration folder outside every vault.",
  "src/core/store-migration/backup.ts":
    "copies the migration snapshot out of the vault and writes its manifest, unparseable archive and verify scratch in the device-local migration folder; it never writes into the vault.",
  "src/core/runtime/device-config.ts":
    "updates device token copies and the vault token map only during the migration or its rollback under the held migration gate, and writes private config files.",
  "src/core/store-migration/device-evidence.ts":
    "never writes. It opens device evidence files read-only to read their tails and records.",
  "src/core/store-migration/exporters.ts":
    "legacy exporters write the vault pages and log shards of a rollback from the verified store fold while the rollback holds the migration gate.",
  "src/core/store-migration/freeze-carry.ts":
    "carries the freeze marker between the vault and the device-local migration folder only while the migration or its rollback holds the gate.",
  "src/core/store-migration/incremental-reads.ts":
    "writes the incremental read watermark file in the device-local migration folder; no vault path is written.",
  "src/core/store-migration/journal.ts":
    "writes migration state, journal rows and rollback records in the device-local migration folder outside every vault.",
  "src/core/store-migration/lane-id-repair.ts":
    "writes its repaired marker in the store's device-local state folder and updates store records through storeWrite; no vault file is written.",
  "src/core/store-migration/local-state.ts":
    "copies legacy accepted skills into the vault skills folder and device-local surfaces into the migration folder only while the migration gate is held.",
  "src/core/store-migration/relocation-surface.ts":
    "writes the store relocation state record in the device-local folder of all stores while moving a store with its copy verification.",
  "src/core/store-migration/quiesce.ts":
    "creates the migration gate lock folder in the device-local machine state root; no vault file is written.",
  "src/core/store/removal-marker.ts":
    "writes the removal marker in the store's device state directory, outside every vault.",
  "src/core/store-migration/removal.ts":
    "moves the legacy vault roots into the device-local archive and writes its journal only while the removal holds the migration gate.",
  "src/core/store-migration/rollback.ts":
    "restores Brain and legacy pages from the verified migration snapshot and writes its rollback state and journal only while the rollback holds the migration gate.",
  "src/core/store-migration/spill-map.ts":
    "writes and clears the temporary SQLite spill map in the device-local migration folder during a migration pass.",
  "src/core/store-migration/state-migrate.ts":
    "moves the declared state tree file by file with digest verification and writes the migration manifest at the destination; it asks the migration gate before applying.",
  "src/core/store-migration/transition.ts":
    "creates the transition import lock file under the device-local migration folder to serialize late legacy line imports.",
  "src/core/store-migration/transition-watermark.ts":
    "writes the transition throttle and per-file watermark JSON files in the device-local migration folder, outside every vault.",
  "src/core/store-migration/worker-log.ts":
    "writes and trims the automatic migration worker log in the device-local automatic migration folder, outside every vault.",
  "src/core/store/partition-leave.ts":
    "clears the board page, digest cache and session path index in store device state when a private partition leaves; no vault file is written.",
  "src/core/store/prefix-yield.ts":
    "keeps what the checked prefix of each shard yielded for one question, in store device state through the shared atomic writer; no vault file is written.",
  "src/core/store/process-lock.ts":
    "lock primitive over a store process lock file, writing the holder token and removing it on release; store machine state is outside the Brain tree.",
  "src/core/store/safe-fs.ts":
    "creates and opens store partition files and folders with no-follow and exclusive checks; store data is outside the Brain tree.",
  "src/core/store/seen-shards.ts":
    "writes the seen-shards ledger in store device state through the shared atomic writer, outside every vault.",
  "src/core/store/session-paths-clear.ts":
    "clears the session path index in store device state under its lock; no vault file is written.",
  "src/core/store/shard-quarantine-write.ts":
    "rewrites the shard quarantine ledger in the device-local stores state directory through the shared atomic writer under a local lock.",
  "src/core/store/store-identity.ts":
    "writes and repairs store identity binding records in the device-local stores state directory; store data is outside the Brain tree.",
  "src/core/store/store-only.ts":
    "writes the sticky store-only switch marker in the device-local stores state directory and reads the vault Brain folder without writing it.",
  "src/core/store/store-relocation.ts":
    "copies store partitions into the reserved store folder in the vault under copy verification and writes relocation markers and device state; no Brain page is written.",
  "src/core/store/store-write.ts":
    "routes store record writes through the store appender with store identity checks and writes the store write status counter in device state.",
  "src/core/topics/plan-outcome.ts":
    "writes the topic plan outcome record in the store's device state directory, outside every vault.",
  "src/core/topics/writer-state.ts":
    "writes the view writer release claim in the store's device state directory and appends a settings record through the guarded store writer.",
  "src/core/vault.ts":
    "frontmatter writers over a caller-supplied absolute path; it builds no vault path and its vault page callers assert the vault identity ahead of the write, including the tiers restore verb, the lane page writer, the note writer and the admin policy writer.",
  "src/core/vault-adapter/bases.ts":
    "stamps bundled view definition templates into Brain/bases only from the bootstrap that creates the tree and the vault identity marker; gating it on the marker would refuse the bootstrap.",
  "src/core/vault-adapter/vault-binding.ts":
    "writes the vault binding table in the device-local vault adapter state and renames an unreadable table aside; no vault content is written.",
  "src/core/view/default-folder.ts":
    "moves or removes the old default view folder pages outside Brain and writes the default folder notice in device state; view pages are generated and the view folder is refused inside Brain.",
  "src/core/view/page-io.ts":
    "writes, replaces and moves generated view pages in the configured view folder, which is refused inside Brain; the pass writes only while this device holds the view writer role, and the bytes a replacement displaces are captured first, so an edit in them is ingested rather than lost.",
  "src/core/view/page-stats.ts":
    "writes the view page statistics file in the store's device state directory, outside every vault.",
  "src/core/view/pulse-page.ts":
    "writes the generated pulse page in the configured view folder outside Brain while this device holds the view writer role, and writes its failure audit to store device state.",
  "src/core/view/start-pass.ts":
    "writes the time of the last view pass in the store's device state directory, outside every vault.",
  "src/core/view/view-records.ts":
    "writes and clears render intent records and view state in the store's device state directory, outside every vault.",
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
  "src/core/project-history/architect/manifests.ts": "never writes",
  "src/core/sources/ingest/source-read.ts": "never writes",
  "src/core/sources/ingest/tail-read.ts": "never writes",
  "src/core/sources/intake/source-trust.ts": "never writes",
  "src/core/brain/doctor/migration-check.ts": "never writes",
  "src/core/brain/runtime-notices.ts":
    "writes only outside the vault (the device-local automatic-migration state)",
  "src/core/rules/rule-subject-summary.ts":
    "writes only outside the vault (the store's device-local state)",
  "src/core/audit/dedup-index-cache.ts": "writes only outside the vault (the user cache dir)",
  "src/core/dream/owner/owner.ts":
    "writes only outside the vault (the store and its device-local state)",
  "src/core/delivery/digest-brief.ts":
    "writes only outside the vault (device-local delivery ledger)",
  "src/core/brain/doctor/discipline-check.ts":
    "writes only outside the vault (device-local daily verdict cache)",
  "src/core/dream/queue/agent-check.ts": "writes only outside the vault (device state)",
  "src/core/dream/queue/agent-executor.ts": "writes only outside the vault (device state)",
  "src/core/dream/queue/agent-verified.ts": "writes only outside the vault (device state)",
  "src/core/dream/queue/queue.ts":
    "writes only outside the vault (the device-local queue lock and the store's records)",
  "src/core/dream/queue/run-record.ts": "writes only outside the vault (device state)",
  "src/core/dream/trigger/claim.ts": "writes only outside the vault (machine state)",
  "src/core/dream/trigger/due.ts": "writes only outside the vault (device state)",
  "src/core/dream/trigger/outcome.ts": "writes only outside the vault (machine state)",
  "src/core/dream/trigger/record.ts": "writes only outside the vault (machine state)",
  "src/core/install/init.ts": ASKS_THE_GATE,
  "src/core/brain/gitignore-guard.ts":
    "called by the bootstrap, after `bootstrapBrain` asked the gate for the vault",
  "src/core/delivery/inject-failopen.ts": ASKS_THE_GATE,
  "src/core/delivery/anticipatory-queue.ts":
    "writes only outside the vault (device-local capture outbox, no vault path is built)",
  "src/core/delivery/anticipatory-prune.ts":
    "runs only right after its caller's guarded write, which asked the gate",
  "src/core/brain/log-append-io.ts":
    "its only caller resolved the log directory through `brainDirsForWrite`",
  "src/core/upkeep/maintenance/lease.ts": ASKS_THE_GATE,
  "src/core/brain/notes/inline-rewrite.ts": "its only caller, `applyMarkerWritebacks`, is guarded",
  "src/core/brain/notes/pending/settlement.ts": "writes only the machine's state root, no vault",
  "src/core/brain/portability/pointer.ts": "writes outside the vault it names",
  "src/core/brain/portability/profiles.ts": "writes the machine config directory, no vault",
  "src/core/brain/portability/recall-sources.ts": "writes the machine config directory, no vault",
  "src/core/install/pretool-host-backup.ts":
    "writes the backup and its ignore marker beside the host settings file; its audit receipt goes through the shared appender",
  "src/core/sources/provenance/content-class.ts":
    "its one call site asserted the vault identity ahead of the write",
  "src/core/claims/schema-mutate-store.ts": "store-only: writes nothing under the vault",
  "src/core/brain/secrets/crypto.ts": "reached only through the guarded `secrets/store.ts`",
  "src/core/brain/secrets/envelope.ts": "reached only through the guarded `secrets/store.ts`",
  "src/core/brain/secrets/owner-copy.ts":
    "reached only through the guarded `secrets/store.ts` and the store migration's own copy step",
  "src/core/brain/sessions/read-lines.ts": "never writes; its filesystem open is read-only",
  "src/core/brain/sync-lockfile.ts":
    "lock primitive; the writers that take it are guarded, and the guard asks the gate",
  "src/core/snapshots/tar-extract.ts":
    "writes outside the vault only (the restore's temp extraction folder); its caller `snapshot.ts` is guarded, and the guard asks the gate",
  "src/core/snapshots/tar-writer.ts":
    "writes outside the vault only (the snapshot's temp tar stream); its caller `snapshot.ts` is guarded, and the guard asks the gate",
  // Migration gate answers for the modules added when the census moved to src/core.
  "src/core/delivery/agent-context/topic-tail.ts":
    "never writes; its only filesystem call is a read-only open",
  "src/core/search/bench/embedding-cache.ts":
    "writes only the benchmark cache in the bench runs directory, outside the vault",
  "src/core/search/bench/fixture.ts":
    "writes only the disposable fixture vault under the bench runs directory",
  "src/core/search/bench/guards.ts": "writes only the bench runs directory, outside the vault",
  "src/core/search/bench/phases.ts": "writes only benchmark artifacts in the bench runs directory",
  "src/core/search/bench/run-store.ts": "writes only benchmark records in the bench runs directory",
  "src/core/pages/html-state.ts": "writes only store device state outside the vault",
  "src/core/pages/opener.ts": "writes nothing on disk",
  "src/core/brain/lifecycle/capture-event.ts":
    "makes only the folder of a lock in the store device state outside the vault",
  "src/core/board/observed-record.ts": "writes only store device state outside the vault",
  "src/core/board/project-resolver.ts": "never writes; its filesystem open is read-only",
  "src/core/board/quiet-notice-day.ts": "writes only store device state outside the vault",
  "src/core/board/scan-ledger.ts": "writes only store device state outside the vault",
  "src/core/board/session-paths.ts": "writes only store device state outside the vault",
  "src/core/config.ts": "writes only the machine configuration outside the vault",
  "src/core/decision-model/eval/mark.ts": "writes only decision-model state outside the vault",
  "src/core/decision-model/thresholds.ts": "writes only the config directory outside the vault",
  "src/core/install/doctor-selftest.ts": "writes only a temporary directory outside the vault",
  "src/core/doctor.ts": "writes only its transient writability probe and temporary config",
  "src/core/fs-atomic.ts":
    "helper writes caller-supplied targets; its vault content callers assert vault identity, which asks the gate, the preview artifact scratch asks the gate itself and bootstrap passes the bootstrap path",
  "src/core/fs-lock.ts": "lock primitive; its callers guard the guarded work",
  "src/core/fs/fs-identity.ts":
    "helper creates caller-named folders and files; its callers write store data and store machine state outside the Brain tree",
  "src/core/fs/regular-file.ts": "never writes; its opens are read-only",
  "src/core/fs/repository-root.ts": "never writes; its open is read-only",
  "src/core/install/installed-version.ts": "never writes; its open is read-only",
  "src/core/install/rules-block.ts":
    "helper writes caller-named rule files; its vault callers assert vault identity, which asks the gate",
  "src/core/integrity/digest.ts": "never writes; its open is read-only",
  "src/core/maintenance/dependency-tree.ts": "writes only the checkout's own packages, no vault",
  "src/core/maintenance/ensure-current.ts":
    "writes only device-local automatic migration state outside the vault",
  "src/core/maintenance/o2b-command.ts":
    "writes only the launcher stderr log path outside the vault",
  "src/core/maintenance/self-heal-upgrade-state.ts": ASKS_THE_GATE,
  "src/core/migration-gate.ts": ASKS_THE_GATE,
  "src/core/runtime/run-program.ts":
    "writes only the caller-supplied process log outside the vault",
  "src/core/runtime/process-identity.ts": "never writes; its open is read-only",
  "src/core/pulse/outdated-marks.ts": "writes only store device state outside the vault",
  "src/core/pulse/snapshot.ts": "writes only store device state outside the vault",
  "src/core/pulse/trigger-run.ts": "writes only store device state outside the vault",
  "src/core/pulse/trigger.ts": "writes only store device state outside the vault",
  "src/core/pulse/wake-signal.ts": "writes only the wake pipe in store device state",
  "src/core/pages/pulse/watch.ts": "writes only store device state outside the vault",
  "src/core/pages/pulse/web-port.ts": "writes only store device state outside the vault",
  "src/core/pages/pulse/web-wake.ts": "writes only store device state outside the vault",
  "src/core/reliability/audit.ts":
    "helper writes a caller-supplied audit root; vault callers guard the write",
  "src/core/reliability/lock.ts": "lock primitive; its callers guard the guarded work",
  "src/core/repairs/local-state.ts": "writes only device-local repairs state outside the vault",
  "src/core/repairs/runner.ts":
    "writes only device-local repairs state; store records go through storeWrite",
  "src/core/store/index-location.ts": "writes only store device state outside the vault",
  "src/core/search/brain-store/prefix-hash.ts": "never writes; its open is read-only",
  "src/core/search/build-progress.ts": "writes search index machine state outside the Brain tree",
  "src/core/search/freshen.ts": "writes search index machine state outside the Brain tree",
  "src/core/search/indexer.ts": "writes derived search index machine state outside the Brain tree",
  "src/core/search/link-ratchet.ts": "writes only a temporary work directory outside the vault",
  "src/core/search/parked-set-aside.ts": "writes search index machine state outside the Brain tree",
  "src/core/search/session-focus.ts": "writes search index machine state outside the Brain tree",
  "src/core/search/store/lifecycle.ts": "writes search index machine state outside the Brain tree",
  "src/core/search/store/writer-lock.ts": "lock primitive over the search index lock directory",
  "src/core/serving/shared/address.ts":
    "writes only the serving address in the runtime folder outside the vault",
  "src/core/serving/shared/lock.ts": "lock primitive over the serving runtime lock file",
  "src/core/serving/shared/win32.ts":
    "creates and locks only in the serving runtime folder outside the vault",
  "src/core/state/machine-state.ts": "writes only device-local machine state outside the vault",
  "src/core/state/state-moves.ts": "writes only device-local machine state outside the vault",
  "src/core/store/clock-store.ts": "writes store clock state outside the Brain tree",
  "src/core/store/dual-write.ts": "writes only device-local store state outside the vault",
  "src/core/store-engine/append.ts":
    "writes store partition data outside the Brain tree; store identity guards it",
  "src/core/store-engine/atomic.ts": "writes store machine state outside the Brain tree",
  "src/core/store-engine/blob-write.ts":
    "writes store blobs outside the Brain tree; store identity guards it",
  "src/core/store-engine/clock.ts": "writes store clock state outside the Brain tree",
  "src/core/store-engine/format.ts": "writes store format state outside the Brain tree",
  "src/core/store-engine/identity.ts":
    "writes only device-local store identity state outside the vault",
  "src/core/store-engine/init.ts":
    "writes store initialization data outside the Brain tree; store identity guards it",
  "src/core/store-engine/resources.ts":
    "writes store resource machine state outside the Brain tree",
  "src/core/store-engine/safe-fs.ts": "never writes; its open is read-only",
  "src/core/store-engine/seen.ts": "writes store seen state outside the Brain tree",
  "src/core/store-engine/write-fs.ts":
    "writes store partition data outside the Brain tree; store identity guards it",
  "src/core/store/format-doc.ts": "writes store format state outside the Brain tree",
  "src/core/store/held-ledger.ts": "writes only device-local store state outside the vault",
  "src/core/store/local-lock.ts": "lock primitive over a caller-supplied store lock target",
  "src/core/store-migration/auto-claimed-writes.ts":
    "writes only device-local automatic migration state outside the vault",
  "src/core/store-migration/auto-probe.ts": "never writes; its opens are read-only",
  "src/core/store-migration/auto-removal-notice.ts":
    "writes only device-local automatic migration state outside the vault",
  "src/core/store-migration/auto-removal.ts":
    "writes only device-local automatic migration state outside the vault",
  "src/core/store-migration/auto-state.ts":
    "writes only device-local automatic migration state outside the vault",
  "src/core/store-migration/backup.ts":
    "writes only the device-local migration folder outside the vault",
  "src/core/runtime/device-config.ts":
    "runs under the migration gate it holds; its writes are the run's own",
  "src/core/store-migration/device-evidence.ts": "never writes; its opens are read-only",
  "src/core/store-migration/exporters.ts":
    "runs under the migration gate it holds; its writes are the run's own",
  "src/core/store-migration/freeze-carry.ts":
    "runs under the migration gate it holds; its writes are the run's own",
  "src/core/store-migration/incremental-reads.ts":
    "writes only the device-local migration folder outside the vault",
  "src/core/store-migration/journal.ts":
    "writes only the device-local migration folder outside the vault",
  "src/core/store-migration/lane-id-repair.ts":
    "writes only device-local state; store records go through storeWrite",
  "src/core/store-migration/local-state.ts":
    "runs under the migration gate it holds; its writes are the run's own",
  "src/core/store-migration/relocation-surface.ts":
    "writes only device-local relocation state outside the vault",
  "src/core/store-migration/quiesce.ts":
    "writes only the migration gate lock in machine state outside the vault",
  "src/core/store/removal-marker.ts": "writes only store device state outside the vault",
  "src/core/store-migration/removal.ts":
    "runs under the migration gate it holds; its writes are the run's own",
  "src/core/store-migration/rollback.ts":
    "runs under the migration gate it holds; its writes are the run's own",
  "src/core/store-migration/spill-map.ts":
    "writes only the device-local migration folder outside the vault",
  "src/core/store-migration/state-migrate.ts": ASKS_THE_GATE,
  "src/core/store-migration/transition.ts":
    "writes only the device-local migration folder outside the vault",
  "src/core/store-migration/transition-watermark.ts":
    "writes only the device-local migration folder outside the vault",
  "src/core/store-migration/worker-log.ts":
    "writes only device-local automatic migration state outside the vault",
  "src/core/store/partition-leave.ts": "writes only store device state outside the vault",
  "src/core/store/prefix-yield.ts": "writes only store device state outside the vault",
  "src/core/store/process-lock.ts": "lock primitive over a store process lock file",
  "src/core/store/safe-fs.ts": "writes store data outside the Brain tree; store identity guards it",
  "src/core/store/seen-shards.ts": "writes only device-local store state outside the vault",
  "src/core/store/session-paths-clear.ts": "writes only store device state outside the vault",
  "src/core/store/shard-quarantine-write.ts":
    "writes only device-local store state outside the vault",
  "src/core/store/store-identity.ts":
    "writes only device-local store identity state outside the vault",
  "src/core/store/store-only.ts": "writes only device-local store switch state outside the vault",
  "src/core/store/store-relocation.ts":
    "writes store data in the reserved store folder outside Brain",
  "src/core/store/store-write.ts": "writes store records through the identity checked store writer",
  "src/core/topics/plan-outcome.ts": "writes only store device state outside the vault",
  "src/core/topics/writer-state.ts": "writes only store device state outside the vault",
  "src/core/vault.ts":
    "helper writes caller-supplied paths; its vault page callers assert vault identity, which asks the gate",
  "src/core/vault-adapter/bases.ts":
    "bootstrap path called only by brain init; it creates the tree and its marker",
  "src/core/vault-adapter/vault-binding.ts":
    "writes only device-local vault binding state outside the vault",
  "src/core/view/default-folder.ts":
    "writes generated view pages outside Brain and store device state",
  "src/core/view/page-io.ts":
    "writes generated view pages outside Brain; view target is refused inside Brain",
  "src/core/view/page-stats.ts": "writes only store device state outside the vault",
  "src/core/view/pulse-page.ts": "writes generated view page outside Brain and store device state",
  "src/core/view/start-pass.ts": "writes only store device state outside the vault",
  "src/core/view/view-records.ts": "writes only store device state outside the vault",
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
  walk(CORE_ROOT);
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
  test("every write-capable module under src/core is guarded or excluded with a reason", () => {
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
    expect(rows.length).toBeGreaterThan(280);
    expect(rows.filter((row) => row.guarded).length).toBeGreaterThan(125);
  });
});
