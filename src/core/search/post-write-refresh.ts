/**
 * Post-write index evidence and the detached refresh claim. The vocabulary
 * lives in the notes module (`brain/notes/index-refresh.ts`), an earlier
 * module this search file imports downward; note write paths receive the
 * operations from host or entry code instead of importing search.
 */

import type { SearchConfigOperations } from "./types.ts";
import { existsSync } from "node:fs";
import { dirname } from "node:path";

import { requireNextStep } from "../answers/next-step.ts";
import {
  MissingOperationError,
  requirePolicyOperations,
  type PlatformDirsEnv,
  type OwnerProtection,
  INDEX_EVIDENCE,
  INDEX_REFRESH,
} from "../paths/index.ts";
import type {
  IndexEvidence,
  NoteRefreshOperations,
  PostWriteRefreshClaim,
} from "../brain/notes/index.ts";

/**
 * The command that reconciles the derived index with the vault. Resolved
 * from the diagnostics registry rather than written here, so the string
 * an operator is handed is the same one every other index advisory names,
 * and a registry rename fails at import instead of inside the advisory it
 * was meant to explain.
 */
const REINDEX_COMMAND = requireNextStep("search-index-missing").nextCommand;

/**
 * Read the derived index's freshness. Never throws: this is evidence
 * ABOUT the operation, and an unreadable index must not fail a write
 * that already succeeded - it must be reported as unreadable, which is a
 * different answer from "no stale references exist".
 *
 * `wrote` is what separates {@link INDEX_EVIDENCE.stale} from
 * {@link INDEX_EVIDENCE.unchanged}: the staleness claim is about what
 * THIS call did to the vault, so a plan-only run - which moved nothing
 * and rewrote nothing - cannot have aged an index and must not say it
 * did. The other two states are facts about the index file itself and
 * read the same either way.
 */
export async function readIndexEvidence(
  vault: string,
  wrote: boolean,
  configPath: string,
  protectToOwner: OwnerProtection,
  platformDirsEnv: PlatformDirsEnv,
  searchOperations: SearchConfigOperations,
): Promise<IndexEvidence> {
  try {
    const { resolveSearchConfig } = await import("./search-config.ts");
    const { LAST_INDEXED_AT_STATE_KEY, Store } = await import("./store.ts");
    const config = resolveSearchConfig({
      vault,
      configPath,
      protectToOwner,
      searchOperations,
      platformDirsEnv,
    });
    if (!existsSync(config.dbPath)) {
      return Object.freeze({
        state: INDEX_EVIDENCE.absent,
        lastIndexedAt: null,
        nextCommand: REINDEX_COMMAND,
      });
    }
    const store = await Store.open(config, { mode: "read" });
    try {
      const last = store.getState(LAST_INDEXED_AT_STATE_KEY);
      if (last === null) {
        return Object.freeze({
          state: INDEX_EVIDENCE.unreadable,
          lastIndexedAt: null,
          nextCommand: REINDEX_COMMAND,
        });
      }
      return Object.freeze({
        state: wrote ? INDEX_EVIDENCE.stale : INDEX_EVIDENCE.unchanged,
        lastIndexedAt: last,
        nextCommand: REINDEX_COMMAND,
      });
    } finally {
      await store.close();
    }
  } catch (e) {
    if (e instanceof MissingOperationError) throw e;
    return Object.freeze({
      state: INDEX_EVIDENCE.unreadable,
      lastIndexedAt: null,
      nextCommand: REINDEX_COMMAND,
    });
  }
}

/** The claim-shaped answer for an index this call did not age or cannot refresh. */
const NO_INDEX_CLAIM: PostWriteRefreshClaim = Object.freeze({
  refresh: INDEX_REFRESH.notClaimed,
  // The machinery's own token for an index with nothing to refresh: an
  // absent index and an unreadable one both hold no stamp to force past,
  // and both are already on the report with the command that rebuilds
  // or reconciles them.
  refreshReason: "no_index",
});

/**
 * Try to claim one detached refresh of the derived index on behalf of a
 * write that just happened - the freshen-on-read machinery, forced past
 * the freshness gate because the stamp is now older than the vault it
 * describes. The claim protocol is the reader path's, verbatim: the
 * same claim file, so a lifecycle refresh and a reader-triggered
 * freshen exclude each other, and a second write that arrives while the
 * first run still holds the claim starts nothing.
 *
 * Everything that can refuse is allowed to, and every refusal and every
 * failure lands on {@link INDEX_REFRESH.notClaimed} with ITS REASON on
 * {@link PostWriteRefreshClaim.refreshReason}: the write already
 * happened, the refresh is best-effort by design, and the report's next
 * command reconciles the index whatever became of the spawn. `spawn` is
 * the injected test seam; absent, the child is the real detached run.
 * `now` is the caller's injected clock: passed through as the decision's
 * `nowMs`, so the freshness and backoff judgements are made on the same
 * instant the rest of the run is reproducible against. `configPath` is
 * the config file the CALLER resolved its own world through - the CLI's
 * `--config`, the MCP server's config path - so the claim reads the same
 * index and spawns the child with the same freshen settings the rest of
 * the invocation used; absent, the config resolves from the environment
 * alone, exactly as a caller that passed no config path resolves
 * everything else. There is no
 * freshness floor against the write's own instant: the index stamp marks
 * when a run FINISHED, and a run that finished after the write began may
 * have scanned before the write landed, so a stamp cannot prove the
 * index has seen the write - a floor built on it would silently drop the
 * one refresh the write needs. Back-to-back applied writes spawn one run
 * each; the claim machinery itself - exclusivity, backoff, the
 * writer-lock probe - caps them.
 *
 * The claim is also the one seam every applied in-process write crosses,
 * which makes it the one place the search side's 60 s behind-count memo
 * can be retired from: the invalidation below fires before the stale
 * gate, because it is a fact about the WRITE (the vault changed; a
 * memoized count describes a vault that no longer exists), not a
 * decision about the index the way the refresh claim is. Without it, an
 * origin where nothing freshens serves a confident 0 across notes this
 * process just wrote (M9).
 */
export async function claimPostWriteRefresh(
  vault: string,
  index: IndexEvidence,
  protectToOwner: OwnerProtection,
  platformDirsEnv: PlatformDirsEnv,
  searchOperations: SearchConfigOperations,
  spawn: (argv: string[]) => void,
  configPath: string,
  now?: Date,
): Promise<PostWriteRefreshClaim> {
  try {
    const { resolveSearchConfig } = await import("./search-config.ts");
    const config = resolveSearchConfig({
      vault,
      configPath,
      protectToOwner,
      searchOperations,
      platformDirsEnv,
    });
    const { invalidateIndexBehindMemo } = await import("./search.ts");
    invalidateIndexBehindMemo(config);
    // Stale is the only state that describes an index this call aged. An
    // absent index holds nothing to refresh, an unreadable one has no
    // stamp to force past, and both are already on the report with the
    // command that rebuilds or reconciles them.
    if (index.state !== INDEX_EVIDENCE.stale) return NO_INDEX_CLAIM;
    const { FRESHEN_SKIP, markFreshenPending, maybeFreshenIndex } = await import("./freshen.ts");
    const decision = await maybeFreshenIndex(config, {
      lastIndexedAt: index.lastIndexedAt,
      force: true,
      spawn,
      ...(now !== undefined ? { nowMs: now.getTime() } : {}),
    });
    if (decision !== "spawned") {
      // A refusal is a stated reason, not a thrown one: the freshen
      // machinery answers with a skip token - `spawn_failed` among them
      // - so the throwing arm below never ran for a spawn that failed
      // inside it. Every refusal now names itself on the result that
      // carries it, so `not_claimed` is never the whole answer.
      //
      // `claimed` and `writer_lock` are the two refusals that are a
      // QUEUE, not a dead end: a run is in flight either way.
      // `claimed` is the freshen claim held while the child runs - its
      // fresh stamp would otherwise suppress freshen-on-read for a whole
      // interval. `writer_lock` is the SAME run while it holds the index
      // writer lock - the bulk of its pass - where the lock probe
      // answers before the claim is ever consulted; a write that took
      // the lock's answer home unmarked would be exactly the mid-refresh
      // drop the marker exists to prevent. (A lock held by a NON-freshen
      // writer - a manual index - leaves the marker for the next freshen
      // child, whose scan start is later than the marker's instant, so
      // its settle drops it as covered.) The marker beside the freshen
      // state says a write is pending since this instant; the child
      // compares it with its scan start before releasing the claim and
      // runs one bounded extra pass when it is newer. Every other
      // refusal has no run to inform, and an off config has a run to NOT
      // inform - neither marks.
      if (decision === FRESHEN_SKIP.claimed || decision === FRESHEN_SKIP.writerLock) {
        markFreshenPending(dirname(config.dbPath), now?.getTime() ?? Date.now());
      }
      return Object.freeze({
        refresh: INDEX_REFRESH.notClaimed,
        refreshReason: decision,
      });
    }
    return Object.freeze({ refresh: INDEX_REFRESH.claimed, refreshReason: null });
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    // The token stays `not_claimed` - the report's vocabulary does not
    // grow a third member for a branch nothing can act on - but the
    // failure is no longer swallowed whole: the message lands on the
    // result, so a broken freshen path can be named by the report that
    // hit it.
    return Object.freeze({
      refresh: INDEX_REFRESH.notClaimed,
      refreshReason: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * The whole claim for a write path that does not already hold index
 * evidence: read it, then claim. Note creation and content edits land
 * here - the claim needs the same stale-gate and stamp input the
 * lifecycle's own writes assemble, and one read is the difference
 * between every write surface reporting the same refusal reason and each
 * guessing its own.
 */
export async function claimNoteWriteRefresh(
  vault: string,
  protectToOwner: OwnerProtection,
  platformDirsEnv: PlatformDirsEnv,
  searchOperations: SearchConfigOperations,
  spawn: (argv: string[]) => void,
  configPath: string,
  now?: Date,
): Promise<PostWriteRefreshClaim> {
  const index = await readIndexEvidence(
    vault,
    true,
    configPath,
    protectToOwner,
    platformDirsEnv,
    searchOperations,
  );
  return claimPostWriteRefresh(
    vault,
    index,
    protectToOwner,
    platformDirsEnv,
    searchOperations,
    spawn,
    configPath,
    now,
  );
}

/**
 * The members every resolution needs, named here so that a note write
 * checks them without loading the configuration resolver.
 */
const CONFIG_BINDINGS = Object.freeze([
  "readDeviceId",
  "resolveVaultScope",
] as const) satisfies ReadonlyArray<keyof SearchConfigOperations>;

/**
 * The real operations a note write path receives from host or entry code.
 * They carry the configuration port, which the notes module does not know;
 * a missing member is refused here, before the write path starts.
 */
export function noteRefreshOperations(
  searchOperations: SearchConfigOperations,
): NoteRefreshOperations {
  requirePolicyOperations(searchOperations, CONFIG_BINDINGS, "noteRefreshOperations");
  return Object.freeze({
    readIndexEvidence: (vault, wrote, configPath, protectToOwner, platformDirsEnv) =>
      readIndexEvidence(
        vault,
        wrote,
        configPath,
        protectToOwner,
        platformDirsEnv,
        searchOperations,
      ),
    claimPostWriteRefresh: (
      vault,
      index,
      protectToOwner,
      platformDirsEnv,
      spawn,
      configPath,
      now,
    ) =>
      claimPostWriteRefresh(
        vault,
        index,
        protectToOwner,
        platformDirsEnv,
        searchOperations,
        spawn,
        configPath,
        now,
      ),
  } satisfies NoteRefreshOperations);
}
