/**
 * The declared recovery story of every destructive site under
 * `src/core/` that does not route through the snapshot gate (R1b).
 *
 * `snapshot-gate.ts` promises that no destructive brain mutation runs
 * without a recovery point on disk first, and it is reached by two
 * modules. That is not a bug in the gate; it is what happens to any
 * mechanism that has to be called by hand. Fixing the call sites fixes
 * the call sites. What makes the NEXT unprotected removal impossible to
 * add silently is this file plus
 * `tests/core/architecture/destructive-site-census.test.ts`: the census
 * sweeps the tree for removal calls and requires each site it finds to
 * be routed through the gate or to appear below.
 *
 * ## What an entry is
 *
 * Facts, not conclusions. Each entry states the calls the site makes,
 * what those calls put at risk (in the regions a snapshot archive is
 * defined over), and whether anything archived them first. The verdict
 * is DERIVED from those facts by the same pure classifier the gate uses,
 * so the registry and the gate cannot come to different conclusions
 * about the same shape of risk.
 *
 * The `reason` is what the facts alone do not say: for most of these
 * sites it is the argument that the removal is safe by CONSTRUCTION -
 * the destination landed and was re-confirmed before the source went, or
 * the removed file's whole content was its existence, or a producer will
 * emit it again on the next run. Those are real recovery stories; they
 * are just not archives.
 *
 * ## What this module is not
 *
 * It imports nothing but the verdict vocabularies. A registry that must
 * know about the modules it names is exactly where an import cycle
 * appears, and a cycle here would be paid for by every module in the
 * tree - so the sites are named by PATH, as strings, and the census is
 * what proves those strings still resolve to real files.
 */

import {
  classifyRecoverability,
  type RecoverabilityFacts,
  type RecoverabilityVerdict,
} from "../../paths/index.ts";

/**
 * The calls that put existing bytes beyond reach: removal and
 * displacement, in both the sync and the promise spelling. An atomic
 * overwrite is deliberately absent - see the census header for the
 * measurement behind that narrowing.
 */
export const REMOVAL_CALLS: ReadonlyArray<string> = Object.freeze([
  // `node:fs`
  "rmSync",
  "unlinkSync",
  "renameSync",
  "rmdirSync",
  // `node:fs/promises` twins. Nothing in `src/core/` imports them today;
  // they are here so the FIRST one is reported rather than admitted. The
  // import gate in the census is what keeps a local helper named `rm` or
  // `rename` from being miscounted as one of these.
  "rm",
  "unlink",
  "rename",
  "rmdir",
]);

/**
 * What the census records when a module reaches an fs namespace through
 * a COMPUTED member - `fs[call](path)`. Which call that is is a runtime
 * fact, so the site is reported under this token rather than resolved to
 * a name the census would be guessing at.
 *
 * Not a `node:fs` name, and deliberately unspellable as one: a site that
 * needs it has to declare it, and the declaration is where the module
 * says which calls that expression can actually reach.
 */
export const FS_UNRESOLVED_CALL = "fs[]";

/**
 * Shortest reason the census accepts. Set where a real argument fits and
 * a placeholder does not: "cleanup" and "not needed" are both under it.
 */
export const DESTRUCTIVE_SITE_MIN_REASON_LENGTH = 60;

/** One site's declaration. */
export interface DestructiveSiteDeclaration {
  /** The removal calls this module makes directly, sorted. */
  readonly calls: ReadonlyArray<string>;
  /** What is at risk, and whether anything archived it first. */
  readonly recovery: RecoverabilityFacts;
  /** What the facts alone do not say. Never empty, never shared. */
  readonly reason: string;
}

/** No archive behind it, and the bytes are inside the Brain tree. */
const UNARCHIVED_BRAIN: RecoverabilityFacts = Object.freeze({
  recoveryPoint: false,
  blastRadius: Object.freeze({ brainTopLevel: true }),
});

/** No archive behind it, and the bytes are outside the Brain tree. */
const UNARCHIVED_OUTSIDE: RecoverabilityFacts = Object.freeze({
  recoveryPoint: false,
  blastRadius: Object.freeze({ outsideBrainRoot: true }),
});

/** No archive behind it, and the bytes are inside the Brain tree and outside it. */
const UNARCHIVED_BRAIN_AND_OUTSIDE: RecoverabilityFacts = Object.freeze({
  recoveryPoint: false,
  blastRadius: Object.freeze({ brainTopLevel: true, outsideBrainRoot: true }),
});

/** No archive behind it, and the bytes are the derived SQLite store. */
const UNARCHIVED_DERIVED_STORE: RecoverabilityFacts = Object.freeze({
  recoveryPoint: false,
  blastRadius: Object.freeze({ derivedStore: true }),
});

/**
 * No archive behind it, and the bytes are in an entry no archive has
 * ever contained: `Brain/.snapshots` or `Brain/.artifacts`.
 */
const UNARCHIVED_EXCLUDED: RecoverabilityFacts = Object.freeze({
  recoveryPoint: false,
  blastRadius: Object.freeze({ snapshotExcludedEntries: true }),
});

/**
 * No archive behind it, and no bytes reachable at all: the call removes
 * a directory entry that is empty by construction the moment it runs.
 */
const EMPTY_SHELL_ONLY: RecoverabilityFacts = Object.freeze({
  recoveryPoint: false,
  blastRadius: Object.freeze({}),
});

/**
 * Every destructive site under `src/core/` that is not routed
 * through the destructive gate, with the argument for why the removal
 * is accounted for anyway.
 *
 * Paths are repo-relative and POSIX-separated, matching the census's own
 * enumeration.
 */
export const DESTRUCTIVE_SITES: Readonly<Record<string, DestructiveSiteDeclaration>> =
  Object.freeze({
    // --- Moves whose destination is proved before the source goes -------
    "src/core/brain/notes/pending/pending-lanes.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "the multi-lane queue's apply and reject, generalized from the A3 applier: " +
        "apply exclusive-creates the decoded publish target and throws on an occupied " +
        "name BEFORE the staged copy is unlinked, so the document exists twice at that " +
        "instant and never zero times; reject writes the retire-shaped render through " +
        "`writeFrontmatterAtomic` and refuses an occupied retired name before the " +
        "staged copy goes, preserving every original field beside the retire stamps.",
    },
    "src/core/rules/preference.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "the retire re-renders into `retired/` through `writeFrontmatterAtomic` and " +
        "then re-confirms the destination with `existsSync`, throwing if it is absent, " +
        "before unlinking. Worth naming precisely: it RE-RENDERS rather than copies, so " +
        "the record survives and the original prose does not.",
    },
    "src/core/rules/signal-retire.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "the signal twin of the preference retire - shared-writer write, existence " +
        "re-confirmed with a throw on absence, then the source unlinked - and the one " +
        "of the pair that copies rather than re-renders, so no prose is lost.",
    },

    // --- Archival moves: the bytes change location, not existence -------
    "src/core/sources/capture/capture-note.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "moves a staged capture into `processed/`. The `rmSync` is the source half of " +
        "the cross-device fallback and runs only after `atomicWriteText` has written " +
        "the archived copy from bytes already read into memory.",
    },
    "src/core/dream/dream-apply.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "moves each consumed signal from `inbox/` into its processed location, and removes the " +
        "empty page that claimed a free inbox name when the rename onto it fails. Both run " +
        "inside the dream pass, whose pre-run archive covers the whole Brain tree - coverage " +
        "this entry cannot claim itself, because the archive belongs to the caller and this " +
        "module is reachable from tests without one.",
    },
    "src/core/commitments/intentions.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "archives an active intention into `history/` under a name a collision loop has " +
        "already proved free, so an existing history entry can never be renamed over. " +
        "The `rmSync` is the cross-device fallback's source half.",
    },
    "src/core/brain/recompile.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "moves an orphaned GENERATED page into the cleanup directory under a suffixed " +
        "free name. The page is reproducible from its inputs by definition, and the " +
        "move is what lets an operator see what was orphaned rather than guess. Across " +
        "volumes the move is a copy, then the source's removal.",
    },

    // --- Files whose whole content is their existence --------------------
    "src/core/commitments/exact-state.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "clears one aspect's exact-state file. Absence IS the cleared state, so the " +
        "removal is the state transition rather than a loss of one.",
    },
    "src/core/dream/trigger/claim.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "removes the dream trigger's claim, a token file beside the day record in the machine's " +
        "state directory, when its worker recorded the outcome or the check found the worker " +
        "lost. Absence IS the state 'no worker claimed', and nothing in a vault or a store is " +
        "touched.",
    },
    "src/core/dream/trigger/record.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "removes the dream day record an install of 2.0.5 or earlier wrote under the old key, " +
        "in the machine's state directory, only after its content was written under the right " +
        "key (or a record already stood there). The content moves, it is not lost, and nothing " +
        "in a vault or a store is touched.",
    },
    "src/core/dream/queue/run-record.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "removes a dream run's record and call log in the store's device-local state when the " +
        "run ends or expired. A run record is a credential for one session; its absence is the " +
        "state 'no live run', and nothing in a vault or a store is touched.",
    },
    "src/core/dream/queue/agent-executor.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "removes the MCP config file it wrote for one dream session and renames that session's " +
        "output log to the last-session log, both in the store's device-local state; nothing " +
        "in a vault or a store is touched.",
    },
    "src/core/dream/queue/agent-check.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "removes the throwaway store and its device state that one dream agent check created " +
        "under the machine's device state directory, by their exact paths; nothing the user " +
        "wrote is in them.",
    },
    "src/core/surface/skill-accept-journal.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "clears a skill accept journal and its prior-content copy, device-local repair " +
        "markers whose absence is the state 'no accept outstanding'; the transaction they " +
        "recorded is resolved before they go.",
    },
    "src/core/brain/checkpoint-store.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "clears one checkpoint - an ingest plan's or a session import's - once that run " +
        "reached its terminal state. A checkpoint exists to let an interrupted run resume; " +
        "after the run is done there is nothing it could resume into.",
    },
    "src/core/audit/lineage/identity.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "clears a worktree identity marker and prunes the oldest past a fixed retain " +
        "count, expired and undatable first. A marker carries no content beyond the " +
        "fact that a worktree was seen, and the next run re-creates the live ones.",
    },
    "src/core/project-history/git/ingest.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "clears the git-ingest `state.json` watermark on a rescan that found no head, " +
        "so the next run starts as an initial walk instead of inheriting a marker that " +
        "points at a commit the repository no longer has.",
    },

    // --- Regenerable derivations -----------------------------------------
    "src/core/claims/truth/store.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "removes a claim-event shard only when compaction has filtered every line out " +
        "of it, so the file removed is provably empty of surviving events at the moment " +
        "it goes.",
    },

    // --- Bootstrap: a tree that did not exist a moment ago ---------------
    "src/core/install/init.ts": {
      calls: ["renameSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "re-dates the starter bundle's own log filenames immediately after copying them " +
        "into a destination the pre-check already proved empty. This is also the path " +
        "that CREATES the tree, so it cannot be gated on anything the tree is about to " +
        "contain.",
    },

    // --- The archive machinery itself ------------------------------------
    "src/core/snapshots/snapshot.ts": {
      calls: ["renameSync", "rmSync", "unlinkSync"],
      recovery: UNARCHIVED_EXCLUDED,
      reason:
        "the module that MAKES recovery points: it prunes archives past the retention " +
        "count, removes a partial store archive whose snapshot was refused, and swaps a " +
        "decompressed database into place. Gating any of it on taking a snapshot would " +
        "be circular, so `pruneSnapshots` carries a floor and a named refusal instead " +
        "and `restoreSnapshot` takes a manual recovery point of the tree it discards.",
    },
    "src/core/snapshots/tar-extract.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_EXCLUDED,
      reason:
        "extracts a snapshot into the private temp folder its caller made outside the " +
        "vault, and removes only a file or link an earlier member of the same archive put " +
        "there, so a later member replaces it as tar does. No vault byte is touched; the " +
        "restore that copies the tree into `Brain/` takes its own recovery point.",
    },

    // --- Concurrency primitives ------------------------------------------
    "src/core/brain/sync-lockfile.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "the lock release and the process-exit sweep that releases any lock still held, " +
        "each only while the lock file is still the one its holder created, and " +
        "`removeStaleLockSync`, which removes an abandoned lock for the one contender whose " +
        "exclusive takeover claim on that file won (the lineage gap-sidecar trim lock and " +
        "the hook-state scope locks break theirs through it). A lock file's meaning comes " +
        "entirely from its exclusive creation; removing one grants access rather than " +
        "destroying anything.",
    },

    "src/core/brain/notes/pending/settlement.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "the interests of the agents whose staged writes wait for review, in this device's state " +
        "folder and never in a vault: a rename claims one for a report and gives a claim back " +
        "whose holder is gone, and the removal follows the written report, or 90 days without a " +
        "verdict. The staged entry and the row of its verdict stay where they are; a lost " +
        "interest costs one report.",
    },

    "src/core/delivery/anticipatory-queue.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "the anticipatory refresh queue under the device-local store state, never in the " +
        "vault: a request file is renamed from its `.tmp` into place (the rename publishes " +
        "it; nothing is displaced), renamed again to its attempt name while the worker " +
        "refreshes, and unlinked only after that refresh (processed at once; a lost " +
        "request costs one cache refresh on the next read, the cache is a derived pack), " +
        "a file that is not a request or that killed a worker on every attempt is " +
        "unlinked unread, a `.tmp` a killed hook never renamed is swept after ten minutes. " +
        "Its worker lock is the store's process lock (`process-lock.ts`), released there " +
        "only while the holder record still carries its own token. Beside it the capture " +
        "outbox, device-local too: one file per event of a session, renamed into place, to " +
        "its attempt name and back when the store refuses it, unlinked only after its " +
        "capture. An event that fails three times is renamed into `parked/` beside a note " +
        "and not lost; what waited or lay there for 14 days, and the oldest of more than " +
        "256 parked ones, is unlinked and counted as a skipped write.",
    },

    // --- Rewrites through a temp file ------------------------------------
    "src/core/brain/policy/freeze.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "removes the freeze marker, whose whole content was its existence: the file carries " +
        "no memory, `o2b brain freeze` writes an identical one in a single command, and the " +
        "`unfreeze` log event records who lifted the freeze plus what the marker said before " +
        "it went. Archiving it would preserve a fact the log already holds.",
    },

    "src/core/upkeep/maintenance/journal.ts": {
      calls: ["renameSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "the tmp-plus-rename half of the journal cap sweep, which runs only while the " +
        "maintenance lease is held. The rename is what makes the trim atomic - a reader " +
        "sees either the full journal or the capped one, never a torn file.",
    },
    "src/core/brain/secrets/store.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "the tmp-plus-rename half of a hand-rolled atomic write that must land at mode " +
        "0600, which no shared writer expresses. The store holds encrypted secrets and " +
        "is deliberately outside every snapshot archive, so its safety comes from the " +
        "atomicity of the swap and not from a recovery point. The rmSync removes only " +
        "this process's own staging copy of the vault-secrets adoption, whose source " +
        "stays in the vault untouched.",
    },
    "src/core/brain/secrets/envelope.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "wraps the plaintext keyfile into a passphrase-verified envelope through a " +
        "tmp-plus-rename swap that lands at mode 0600, and the unlink is only the tmp " +
        "whose wrap failed, so the displaced bytes are the keyfile the envelope just " +
        "replaced and the wrapping passphrase re-derives the key it protects - a lost " +
        "passphrase is the documented, permanent loss. The custody state sits outside " +
        "every snapshot archive by design.",
    },
    "src/core/brain/secrets/token-store.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "the tmp-plus-rename half of the per-agent MCP token store's write, which must " +
        "land at mode 0600 at creation, so no shared writer serves it. The store is " +
        "hash-at-rest by design: the bytes a rotation displaces are the previous hash " +
        "and non-secret prefix, never a credential, and overwriting them is the rotate, " +
        "limit or revoke doing its job. Custody state sits outside every snapshot archive. " +
        "The removal drops only the empty new file that could not be restricted.",
    },
    "src/core/store-migration/local-state.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the copy of an accepted skill this run just placed in the vault's skills " +
        "folder when it does not match its source and still holds the bytes this run wrote; " +
        "the source stays.",
    },

    // --- Two-phase accept with a journalled rollback ---------------------
    "src/core/surface/skill-proposals.ts": {
      calls: ["rmdirSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "the pending, accepted and materialised pages are removed through the lane " +
        "page store (task 2.10 WP6), after the accepted copy landed and the journal " +
        "recorded the commit phase, and only when the journal recorded that neither " +
        "existed beforehand. The `rmdirSync` finishes that rollback for a `mature_page` " +
        "accept, which creates a directory to hold its SKILL.md: `rmdirSync` refuses a " +
        "non-empty directory, so only the empty shell this sequence made is removed. " +
        "A `scored_rewrite` accept OVERWRITES an incumbent, so when the journal " +
        "recorded that the artifact DID exist and carries a prior-content copy, the " +
        "same rollback restores the incumbent bytes through `atomicWriteFileSync` " +
        "instead of removing anything; a missing copy is a named refusal that keeps " +
        "the journal on disk, because silently leaving the candidate body on an " +
        "incumbent's path is the one outcome worse than the crash being recovered " +
        "from.",
    },

    // --- Repair under an explicit apply ----------------------------------
    "src/core/upkeep/watchdog.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "under `--remediate` without `--dry-run` only: removes a non-directory " +
        "occupying a path the Brain tree requires to be a directory, immediately before " +
        "creating it. The plan naming that file is returned on every dry run, so the " +
        "operator sees the exact removal before authorising it.",
    },

    // --- Reached from the gate, but not lexically inside it --------------
    "src/core/sources/source-cleanup.ts": {
      calls: ["rmSync"],
      recovery: Object.freeze({
        recoveryPoint: true,
        blastRadius: Object.freeze({ brainTopLevel: true, outsideBrainRoot: true }),
      }),
      reason:
        "`removeFile` is reached only from `runDeletion`, which `deleteBySource` hands to " +
        "`withDestructiveSnapshot` BY NAME - so the archive exists before any removal, but the " +
        "census sees a helper rather than a gated block and this entry is that claim written " +
        "down. The one ungated call of `runDeletion` is the no-work branch, where the derived, " +
        "originals and manifest lists are all empty and the loops remove nothing. Recovery is " +
        "PARTIAL rather than covered because `--include-originals` removes the imported file " +
        "outside `Brain/`, which no archive has ever held.",
    },
    "src/core/delivery/anticipatory-prune.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "prunes the anticipatory context cache under `Brain/.state/anticipatory/` by file age " +
        "and a hard count cap, never the entry the calling refresh just wrote. Every entry is " +
        "a derived context pack rebuilt from the vault it sits in, so removing one costs one " +
        "recomputation on the next refresh or read and loses no content.",
    },
    "src/core/brain/notes/write-record.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "prunes before-images past a retention window measured from each file's own mtime, " +
        "and an image whose age cannot be measured at all is kept rather than removed. Every " +
        "image is a COPY of note content that still exists somewhere the snapshot region " +
        "archives - either on disk as the note's current body or inside an earlier archive - " +
        "so removing one loses no content; it only narrows how far back a revert can reach, " +
        "and a revert that cannot reach its before-image refuses that target by name rather " +
        "than discovering the absence silently.",
    },
    "src/core/brain/notes/lifecycle.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "the note MOVE, which is a relink and not a copy: `linkSync` attaches the inode to the " +
        "destination name and the name is re-confirmed on disk before the source name is " +
        "dropped, so the bytes are reachable under two names at that instant and under one at " +
        "every other. The case-only rename cannot use that order - unlinking the source would " +
        "remove the destination with it - so it stages a third private name for the same inode " +
        "first. A note lives outside `Brain/` by construction, which is why no archive covers " +
        "it and why the DELETE arm of the same module is behind the gate instead - including " +
        "the `--delete-linked` cascade, whose extra unlinks all sit inside that one gate call " +
        "and whose Brain-resident half the archive therefore does hold.",
    },

    "src/core/brain/notes/folder-lifecycle.ts": {
      calls: ["rmdirSync", "unlinkSync"],
      recovery: EMPTY_SHELL_ONLY,
      reason:
        "prunes the moved folder's own emptied directories after every file of the move set " +
        "has relocated: `rmdirSync` refuses a non-empty directory, so a folder whose " +
        "subtree still holds a failed file - or any file this surface does not address - " +
        "keeps it, which is exactly where the report says the bytes are. The one " +
        "`unlinkSync` drops a destination name a mid-set fault linked after the source " +
        "name's own drop had already failed: the source name still holds that inode, so " +
        "the bytes outlive the removal and the failure report's kept-path claim stays " +
        "true. No file bytes are ever reached: both removals take names, never bytes.",
    },

    // --- Outside the vault entirely --------------------------------------
    "src/core/brain/portability/pointer.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "the project-side pointer NAMING a vault lives outside that vault - " +
        "`assertNotInsideVault` enforces it - so no archive could ever have covered it, " +
        "and its whole content is one path an operator can write again.",
    },
    // --- Sites outside the Brain tree, added when the census moved to src/core ---
    "src/core/search/bench/embedding-cache.ts": {
      calls: ["renameSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "rewrites the benchmark vector cache in the caller-supplied bench runs directory through a temp file and rename; the cache is disposable benchmark data outside the vault.",
    },
    "src/core/search/bench/run-store.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "publishes benchmark checkpoints and reports in the bench runs directory by temp file and rename, and removes only its own failed temp file; the runs directory is disposable benchmark storage outside the vault.",
    },
    "src/core/pages/html-state.ts": {
      calls: ["renameSync", "rmSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "publishes the board HTML page and its stamp in the store's device state by staged file and rename, and removes only its staging folder, its temp file and its own lock mark; nothing under Brain is touched.",
    },
    "src/core/board/observed-record.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "the record of one session's observed work, in the store's device state and never in a " +
        "vault: removed seven days after its last change, or when the transcript it was read " +
        "from was rewritten. The card on the board stays; a session that works on is seen anew.",
    },

    "src/core/board/quiet-notice-day.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "clears the per-store day marker for the quiet notice in the store's device state; absence of that marker is the cleared state and no vault file is touched.",
    },
    "src/core/board/session-paths.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes a folder or special file that occupies the session paths index path in the store's device state before writing the index atomically; no vault or store record is touched.",
    },
    "src/core/decision-model/eval/mark.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "clears one evaluation tuning mark in the decision-model state directory outside the vault; the mark records a cached tuning check and the next run recreates it.",
    },
    "src/core/install/doctor-selftest.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the throwaway vault, config and store root that the doctor self-test created under a fresh temporary directory; no configured vault or user data is touched.",
    },
    "src/core/doctor.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the transient writability probe file and temporary config file that the doctor itself created at the vault root; both carry no vault content and disappear at once.",
    },
    "src/core/fs-atomic.ts": {
      calls: ["renameSync", "rmSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "the shared atomic write pipeline renames its sibling temp file over the caller's target and unlinks only its own temp after a failed write, and `removeTreeSync` repeats the recursive removal its caller declares for itself; callers pass guarded targets and no vault path is built here.",
    },
    "src/core/fs-lock.ts": {
      calls: ["rmdirSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "lock primitive: removes only its own probe names, released lock names and stale takeover claims under caller-supplied lock paths; no file content is ever the subject of the removal.",
    },
    "src/core/install/adapters/aider.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "uninstall removes the generated aider context sidecar and drops the host configuration block it owns; the sidecar is a rendered template at `<vault>/.open-second-brain/aider-context.md`, outside Brain, and holds no Brain page or user record.",
    },
    "src/core/install/adapters/grok.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "uninstall removes the host hooks file that the adapter itself created in the Grok configuration directory; the file lives outside the vault and its removal follows the recorded install.",
    },
    "src/core/install/adapters/opencode.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the host MCP configuration file once the adapter's block was the only content, and the plugin file it owns, on uninstall or when a stray directory or special file sits at the plugin path during install; all three live under the host configuration directory outside the vault.",
    },
    "src/core/install/adapters/pi.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "uninstall removes the recorded skill links that are still symbolic links, and install with `--force` removes a non-link entry at the link path after the same install refused it without `--force`; the paths are under the host skill directory outside the vault.",
    },
    "src/core/maintenance/dependency-tree.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "installs the missing packages of this checkout in a folder of its own beside them, moves the finished `node_modules` in with one rename onto a name nothing holds, and removes that folder, the ones killed installs left and the claim file; every byte comes from the lockfile and no vault is reached.",
    },
    "src/core/maintenance/self-heal-upgrade-state.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "clears the automatic upgrade failure marker, its stale lock and its takeover claim in the derived store or machine state; the marker records a retry delay and is not vault content.",
    },
    "src/core/migration-gate.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "releases the migration gate file and its progress file in the machine state root when the run that holds the gate ends; no vault file is touched.",
    },
    "src/core/pulse/outdated-marks.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes one outdated-server mark file from the store's device state after its process is gone; the mark is machine-local state and never a vault file.",
    },
    "src/core/pulse/snapshot.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "clears the page-pending marker in the store's device state once the pulse page settled; the marker is machine-local scheduler state and never a vault file.",
    },
    "src/core/pulse/trigger-run.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the pulse trigger run state, pending queue or log file in the store's device state as the dispatcher is cleaned up; no vault or store record is touched.",
    },
    "src/core/pulse/trigger.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the idle pulse trigger liveness state file in the store's device state when no dispatcher runs; the file is machine-local liveness state and not a vault file.",
    },
    "src/core/pages/pulse/watch.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the pulse watch service state file in the store's device state on shutdown when it still names this instance; the file is machine-local service state.",
    },
    "src/core/pages/pulse/web-port.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "replaces a malformed pulse page secret with a fresh one through a temp file and rename, and always removes its own temp file; the secret lives in the store's device state.",
    },
    "src/core/pages/pulse/web-wake.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "replaces and later removes the pulse wake FIFO pipe in the store's device state, checking its device and inode before removal; the pipe holds no vault content.",
    },
    "src/core/repairs/runner.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "moves a conflicting device-local file aside into the repairs attic for retention and purges attic day folders older than the keep window; the attic keeps the moved bytes and is device-local state.",
    },
    "src/core/search/activation/store.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "retention sweep drops expired or over-cap access-event files under Brain/search on a legacy machine and rewrites the derived activation state; the events are local search telemetry",
    },
    "src/core/search/build-progress.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the rebuild progress record, a released staging-read claim or a dead build claim beside the search index; these are machine-local barrier files and never notes.",
    },
    "src/core/search/feedback.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "resets the learned-weights cache under Brain/search on a legacy machine while the feedback events it folds remain on disk and can replay it; no note is touched.",
    },
    "src/core/search/freshen.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "takes, restores and clears the freshen claim and pending marker beside the search index; these are machine-local scheduler markers and hold no vault content.",
    },
    "src/core/search/indexer.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_DERIVED_STORE,
      reason:
        "swaps the freshly built derived SQLite search index into place through the park and rename protocol and removes parked or staging journal files; a verified new index or the parked previous index remains.",
    },
    "src/core/search/link-ratchet.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the temporary work directory that the link ratchet created under the system temp folder for a copied subject vault; nothing in the real vault is touched.",
    },
    "src/core/search/reinforce.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "explicit reset clears the reinforcement event folder under Brain/search on a legacy machine so the fold replays empty; the events are derived ranking signals and no note is touched.",
    },
    "src/core/search/session-focus.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "clears the persisted per-session focus file beside the search index after a directory symlink check; the focus is ephemeral query steering state and not a vault note.",
    },
    "src/core/search/store/lifecycle.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the park marker beside the search index once a live index is back in place; the marker is machine-local swap state and never a note or store record.",
    },
    "src/core/search/store/writer-lock.ts": {
      calls: ["rmdirSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "lock primitive: releases the search index writer lock directory or removes a lock past its stale window after checking its mtime and inode; no file content is involved.",
    },
    "src/core/search/tuning-store.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "deletes the persisted tuning choice under Brain/search on a legacy machine so search returns to its default parameters; the file holds no note and is rebuilt by a later tuning run.",
    },
    "src/core/serving/shared/server.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes or renames the shared server socket path in the user runtime directory after matching its inode; a socket entry holds no vault content.",
    },
    "src/core/sqlite-file-set.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_DERIVED_STORE,
      reason:
        "moves, undoes and discards the SQLite database file set and its journal siblings for the derived search index or a snapshot store file set; no note or markdown page is touched.",
    },
    "src/core/state/state-moves.ts": {
      calls: ["rmdirSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "moves machine state files between device-local roots, unlinks a source only after the target or a kept-aside copy holds the same bytes, then removes emptied folders with rmdir.",
    },
    "src/core/store-engine/atomic.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "store engine atomic publication: renames a temp file over a store partition file and unlinks only its own temp file on failure; store data is outside Brain and no note is touched.",
    },
    "src/core/store-engine/blob-write.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the temp or repair file that blob publication created beside a content-addressed store blob; the temp name is its own and the store blob is never a vault note.",
    },
    "src/core/store-engine/clock.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "unlinks only the temporary clock file after replacing the store clock file failed; the clock is store machine state outside Brain and no user content is touched.",
    },
    "src/core/store-migration/auto-claimed-writes.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "clears the automatic migration state file in the device-local automatic migration folder when the state is removed or cleared; no vault file is touched.",
    },
    "src/core/store-migration/auto-removal-notice.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "clears the automatic removal state file in the device-local automatic migration folder; the automatic removal state lives outside every vault.",
    },
    "src/core/store-migration/auto-removal.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "replaces its stale lock claim in the device-local automatic migration folder and gives it back at the end; the automatic removal state lives outside every vault.",
    },
    "src/core/store-migration/auto-state.ts": {
      calls: ["renameSync", "rmdirSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "maintains the worker lock, state and notice files in the device-local automatic migration folder through atomic renames, stale claim removal and empty folder pruning; no vault file is touched.",
    },
    "src/core/store-migration/backup.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN_AND_OUTSIDE,
      reason:
        "removes the test-restore scratch folder, old backup snapshots beyond the current one and stale sync-copy files in the device-local migration folder; a rollback puts a backed-up file, checked by hash, in its place in the vault through the shared atomic copy; the verified current backup and manifest stay.",
    },
    "src/core/runtime/device-config.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes or renames aside the device token copy only when its recorded hash matches or the vault copy has the expected bytes, and clears its own temp file; custody state is outside Brain.",
    },
    "src/core/store-migration/exporters.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "rollback exporters write the legacy tree from the verified store fold and delete only a signal or lane page whose fold removed it; the migration backup and rollback journal stay until rollback completes.",
    },
    "src/core/store-migration/freeze-carry.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_BRAIN_AND_OUTSIDE,
      reason:
        "removes a freeze marker only where the freeze was lifted or its successor is written next: the device-local copy an earlier attempt placed, the marker a rollback restored after the owner lifted it, and the device-local one once the vault holds it. A freeze a rollback laid aside in the device-local migration folder is renamed into the empty place of that marker, and is removed when the rollback is through or was given up.",
    },
    "src/core/store-migration/journal.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "clears the rollback state, restore record and replay journal in the device-local migration folder once a rollback ended; these are machine-local migration records outside every vault.",
    },
    "src/core/store-migration/relocation-surface.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "clears the store relocation state record in the device-local folder of all stores when a run ended as refused or failed; no vault file is touched.",
    },
    "src/core/store-migration/removal.ts": {
      calls: ["renameSync", "rmSync", "rmdirSync", "unlinkSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "moves the legacy Brain and derived roots into a dated archive by rename or by verified copy then remove, unlinks a source file only while the destination holds the same bytes, renames a version the copy replaces beside the archive, drops from the archive the entries the catalogue marks rebuildable, and clears empty folders and the journal after completion.",
    },
    "src/core/store-migration/rollback.ts": {
      calls: ["renameSync", "rmSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "restores Brain from the migration snapshot whose extraction and staging completed before any entry is replaced, removes files an interrupted restore left cut short once the tree is copied aside, keeps any late legacy items, and clears the rollback state and journal only when the restore finished; the snapshot stays for the resume.",
    },
    "src/core/store-migration/spill-map.ts": {
      calls: ["rmSync", "rmdirSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the scratch SQLite spill file and its journal siblings and prunes its empty folder in device-local migration storage; no vault file is touched.",
    },
    "src/core/store-migration/state-migrate.ts": {
      calls: ["rmSync", "rmdirSync"],
      recovery: UNARCHIVED_BRAIN,
      reason:
        "state migration removes a source file only after every copy landed and verified against the manifest digest, unwinds landed copies on failure and prunes only empty folders; a rollback can restore the manifest tree.",
    },
    "src/core/store/clock-store.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "replaces the store clock file by temp file and rename and unlinks only its own failed temp file; the clock lives in device or store state outside Brain.",
    },
    "src/core/store/held-ledger.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes one held-partition marker from the device-local ledger when a partition is forgotten; the marker names a store root for this machine and holds no vault content.",
    },
    "src/core/store/local-lock.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "lock primitive: publishes the holder record by temp file and rename and cleans temp, holder or stale-lock names under caller-supplied lock targets; no file content is destroyed.",
    },
    "src/core/store/partition-leave.ts": {
      calls: ["rmSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes the board page and stamp, digest cache, session paths index and stale board lock mark in store device state when a private partition leaves; no Brain page or store record is touched.",
    },
    "src/core/store/process-lock.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "lock primitive: removes its own holder token file or a lock file only under the exact path it owns; the lock coordinates store writers and carries no vault content.",
    },
    "src/core/store/safe-fs.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "removes a stale non-directory entry or link at a store partition temp path before creating it exclusively; the path belongs to the store and never names a vault note.",
    },
    "src/core/store/session-paths-clear.ts": {
      calls: ["rmSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "clears the per-store transcript session paths index in the store's device state under its lock or when the folder is refused; the index holds machine-local paths and no vault content.",
    },
    "src/core/store/store-relocation.ts": {
      calls: ["renameSync", "rmSync", "rmdirSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "cleans its staging, carried-file and temp entries while moving a store into the reserved store folder in the vault; every partition is copied and verified before the old root is marked relocated, and no Brain page is touched.",
    },
    "src/core/vault-adapter/vault-binding.ts": {
      calls: ["renameSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "renames an unreadable vault bindings file aside to a timestamped sibling before rewriting the bindings, preserving its bytes; the bindings file is derived machine state outside Brain.",
    },
    "src/core/view/default-folder.ts": {
      calls: ["renameSync", "rmSync", "rmdirSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "moves the old default view folder to the new one and removes only pages the view wrote after the new folder holds every one of them and no foreign file is present; view pages are generated and outside Brain.",
    },
    "src/core/view/page-io.ts": {
      calls: ["renameSync", "rmdirSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "replaces, captures and moves generated view pages through temp names, rechecking bytes and restoring a captured page when a newer file appeared; view pages are generated, outside Brain and recoverable by render.",
    },
    "src/core/view/pulse-page.ts": {
      calls: ["renameSync", "unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "publishes the generated pulse page by temp file and rename and unlinks only its own temp on failure; the page is generated in the view folder outside Brain and is rewritten from the board.",
    },
    "src/core/view/view-records.ts": {
      calls: ["unlinkSync"],
      recovery: UNARCHIVED_OUTSIDE,
      reason:
        "clears one render intent record or stale intent file in the store's device state; these records steer the next render pass and hold no vault page content.",
    },
  });

/**
 * The verdict for one declared site, or `null` when the path carries no
 * declaration (which for a real path means it routes through the gate).
 *
 * Derived rather than stored, so a registry entry cannot claim a state
 * its own facts do not support.
 */
export function destructiveSiteRecoverability(path: string): RecoverabilityVerdict | null {
  const entry = DESTRUCTIVE_SITES[path];
  return entry === undefined ? null : classifyRecoverability(entry.recovery);
}
