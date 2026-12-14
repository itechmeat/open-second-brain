/**
 * The device-local memory of verified shard prefixes: for a process that
 * opts in ({@link trustVerifiedPrefixes}), a shard read from its start
 * skips the envelope check (the checksum over the canonical JSON of every
 * record, most of the cost of a read) for the lines it verified before,
 * as long as those bytes are unchanged.
 *
 * What is remembered, per shard: the length of a prefix whose every line
 * verified (a read with no diagnostic), the sha256 of each 1 MiB block of
 * those bytes ({@link VERIFIED_PREFIXES_BLOCK_BYTES}, the last one partial),
 * and the file's stamp (device, inode, size, times) when they were read.
 *
 * The proof covers the very bytes that are parsed. The reader feeds the
 * trust object each chunk of the shard right after its `readSync` and
 * before any line of it is parsed ({@link PrefixTrust.feed}), and a line
 * skips the envelope check only when its end is at or before the confirmed
 * end: the end of the longest run of bytes from 0 proven, BY THE BUFFERS
 * THAT ARE PARSED, to be the bytes that verified before. That run grows
 * under one of two rules, chosen before the read:
 *
 *  - stamp mode (same size, and the stamp still vouches: same inode, size
 *    and times, observed outside the racy window, `fs-stamp.ts`): after
 *    each chunk is in the buffer, one `fstat` must still equal the stamp
 *    that vouched. A write between the two moves the times (ctime cannot
 *    be set by a user), and the stamp was vouched only when its times are
 *    at least the racy window older than its read, so a changed file never
 *    matches. No hashing.
 *  - hash mode (the file grew, or the stamp does not vouch): each block
 *    of the remembered prefix is hashed from the bytes fed and compared
 *    with the remembered one; a match confirms the block, the first
 *    mismatch ends the run for good.
 *
 * Bytes that arrive out of order, with a gap, or past a mismatch end the
 * run for good: trust is contiguous from 0 only, so a line that spans
 * chunks or a changed block is verified whole. A line whose end is past
 * the confirmed end is verified, as without the memory: a changed line is
 * reported, never handed out clean.
 *
 * Anything else (no entry, a shorter file) trusts nothing and reads the
 * shard whole, verifying every line, as without the memory; the blocks of
 * what it verifies are hashed along the way, to remember. A trusted line
 * is still parsed, its device still checked against the shard's, and a
 * blob body still read and checked: only the envelope check of unchanged
 * bytes is skipped.
 *
 * Only the hooks opt in ({@link trustVerifiedPrefixes}): they must answer
 * inside the host's time limit on a large store (today the session start
 * injection, the view render, the lifecycle capture with its workers and
 * the Stop quote check). One other use is scoped to a single synchronous
 * call, {@link withTrustedVerifiedPrefixes}: the
 * dream digest notice the MCP server builds for its `initialize` answer,
 * which is the notice the session start hook reads under the same trust.
 * No command does, so `o2b doctor` and every other command find a record
 * that fails verification exactly as before, and no MCP tool call runs
 * with the trust on.
 *
 * The second mode is the process-local scope
 * ({@link withVerifiedOnce}, {@link withVerifiedOnceAsync}), for the
 * commands that read the store several times over (`o2b brain status`,
 * `o2b doctor`). It trusts nothing from disk: its memory starts empty
 * when the outermost scope opens, is never read from or written to a
 * file, and is dropped when that scope ends. Inside it, a read trusts
 * only bytes that a read of the same scope verified and that are proven
 * unchanged by the same rules, so every record a command returns was
 * checked by the envelope rules in that command. In a process that
 * already trusts the persistent memory (a hook) the scope changes
 * nothing.
 *
 * The memory is device-local state (the store's directory under the
 * state base, keyed by the store root as the seen-shards ledger is),
 * never in the synced store. It is written by atomic rename (a temporary
 * file renamed over it), merged with what is on disk at the time, so two
 * sessions writing at once lose at most each other's newest entries; a
 * lost, stale or unreadable file only costs a full read. A kill in the
 * middle of a write leaves the old file whole, and a file cut short does
 * not parse, so it is never trusted. Every entry vouches only for the
 * bytes it hashed, so an old entry a writer puts back after another
 * dropped it trusts nothing that changed since: its blocks are compared
 * with the bytes the reader holds, never with a separate read.
 *
 * It is written as soon as what it holds is worth keeping, not only when
 * the process exits: once the reads have checked many lines since the
 * last write, and at the end of a hook's read pass
 * ({@link flushVerifiedPrefixes}). A hook the host kills at its time limit
 * keeps what it verified before the kill; the exit write is left with
 * whatever came after.
 *
 * The remembered checks are kept across releases: they are made under the
 * envelope rules version (`ENVELOPE_RULES_VERSION`, next to
 * `verifyEnvelope`) and the store format version, in a file of this
 * layout ({@link VERIFIED_PREFIXES_LAYOUT}), and a file made under any
 * other key (a file of 2.0.9 or 2.0.10, keyed on the release) is read as
 * empty: one full check, then remembered under the new key.
 *
 * The memory is trusted as much as the store is, and no more: it sits in
 * this user's own state directory, so whoever can write it can write the
 * store's shards as well. It is not signed, and the state base is not meant
 * to live in a synced folder.
 *
 * The memory itself, its proofs and its file format live in the store
 * engine (`src/core/store-engine/`), held by a resource object. This file
 * keeps the process mode flags and the old exports over the legacy
 * default resource object (`clock-floor.ts`), which the hooks' persistent
 * trust uses, and over a resource object of its own for each outermost
 * process-local scope, created when the scope opens and closed when it
 * ends, so a scope's memory never outlives it.
 */

import {
  createStoreResources,
  flushVerifiedPrefixes as flushEngine,
  verifiedPrefixStats as engineStats,
  type ShardFileTrust,
  type StoreResources,
  type VerifiedPrefixStats,
} from "../store-engine/index.ts";
import { legacyStoreResources, renewLegacyStoreResources } from "./clock-floor.ts";

export {
  VERIFIED_PREFIXES_BLOCK_BYTES,
  VERIFIED_PREFIXES_EAGER_LINES,
  VERIFIED_PREFIXES_LAYOUT,
  VERIFIED_PREFIXES_VERIFIER,
} from "../store-engine/index.ts";

let trusting = false;
let exitHook = false;
/** Depth of open process-local scopes; the scope's resource object exists while it is above zero. */
let scopeDepth = 0;
/** The resource object of the open scope, `null` while no scope is open. */
let scopeResources: StoreResources | null = null;
/** The counters of the scopes that have ended since the last reset. */
const endedScopes: { -readonly [K in keyof VerifiedPrefixStats]: number } = {
  trustedLines: 0,
  verifiedLines: 0,
  prefixHashes: 0,
  remembered: 0,
};

/**
 * Counters since the process started: lines whose envelope check was
 * skipped, lines checked in a trusting read, blocks of a remembered prefix
 * whose hash was compared with the bytes read (hash mode), entries
 * remembered.
 */
export function verifiedPrefixStats(): VerifiedPrefixStats {
  const parts = [engineStats(legacyStoreResources()), endedScopes];
  if (scopeResources !== null) parts.push(engineStats(scopeResources));
  return {
    trustedLines: parts.reduce((n, p) => n + p.trustedLines, 0),
    verifiedLines: parts.reduce((n, p) => n + p.verifiedLines, 0),
    prefixHashes: parts.reduce((n, p) => n + p.prefixHashes, 0),
    remembered: parts.reduce((n, p) => n + p.remembered, 0),
  };
}

/**
 * Let the shard reads of this process trust remembered verifications
 * (the hooks). The memory is written once the reads have checked many
 * lines ({@link VERIFIED_PREFIXES_EAGER_LINES}), by
 * {@link flushVerifiedPrefixes} (called when a whole-log read pass ends,
 * `brain/log-days.ts`), and when the process exits, if anything is left
 * unwritten.
 */
export function trustVerifiedPrefixes(): void {
  trusting = true;
  if (!exitHook) {
    exitHook = true;
    process.on("exit", () => flushVerifiedPrefixes());
  }
}

/** Whether this process trusts remembered verifications (a hook, or inside a scope). */
export function trustsVerifiedPrefixes(): boolean {
  return trusting || scopeDepth > 0;
}

/**
 * Run the synchronous `fn` with the shard reads trusting the memory, when
 * the process does not already trust, and turn it off again in `finally`
 * (after a flush, as a hook's read pass ends with one). In a process that
 * already trusts ({@link trustVerifiedPrefixes}) it only runs `fn`.
 *
 * The scope is SYNCHRONOUS only: `trusting` is one flag for the whole
 * process, so an `await` inside `fn` would let other work run under the
 * trust after the scope meant to end. It exists for the dream digest
 * notice of the MCP handshake (`buildInstructions`), which is the notice
 * the session start hook reads under the same trust; tool calls never
 * run inside it. No exit hook is installed: the flush in `finally`
 * covers what the scope verified.
 */
export function withTrustedVerifiedPrefixes<T>(fn: () => T): T {
  if (trusting) return fn();
  trusting = true;
  try {
    return fn();
  } finally {
    trusting = false;
    flushVerifiedPrefixes();
  }
}

/**
 * Run the synchronous `fn` in a process-local scope: inside it, a shard
 * read trusts only bytes that a read inside the same open scope verified
 * and that are proven unchanged since (stamp vouches, or the prefix
 * hashes to the remembered sha256). Every record the read returns was
 * checked by the envelope rules inside this scope.
 *
 * What is NOT trusted: anything on disk (the memory is neither read nor
 * written here, there is no flush and no exit hook), anything verified by
 * another process, and anything verified before the scope opened or
 * after it ended. A shard with any diagnostic is never remembered, so
 * each read of it verifies and reports again. In a process that already
 * trusts the persistent memory (a hook) the scope changes nothing.
 *
 * The depth counter is shared with {@link withVerifiedOnceAsync}: the
 * memory is created when the depth goes from 0 to 1 and dropped when it
 * returns to 0, in `finally`, also on a throw.
 */
export function withVerifiedOnce<T>(fn: () => T): T {
  if (trusting) return fn();
  openScope();
  try {
    return fn();
  } finally {
    closeScope();
  }
}

/**
 * The asynchronous form of {@link withVerifiedOnce}, for a body that
 * awaits between its reads. Overlapping scopes in one process (a server
 * answering two calls at once) share one depth counter, so the memory
 * lives until the last of them ends; nothing is trusted after that.
 */
export async function withVerifiedOnceAsync<T>(fn: () => Promise<T>): Promise<T> {
  if (trusting) return fn();
  openScope();
  try {
    return await fn();
  } finally {
    closeScope();
  }
}

function openScope(): void {
  scopeDepth += 1;
  if (scopeDepth === 1) scopeResources = createStoreResources();
}

function closeScope(): void {
  scopeDepth -= 1;
  if (scopeDepth === 0 && scopeResources !== null) {
    const ended = engineStats(scopeResources);
    endedScopes.trustedLines += ended.trustedLines;
    endedScopes.verifiedLines += ended.verifiedLines;
    endedScopes.prefixHashes += ended.prefixHashes;
    endedScopes.remembered += ended.remembered;
    scopeResources.close();
    scopeResources = null;
  }
}

/**
 * The trust the legacy shard reads place in remembered verifications: the
 * persistent memory of the legacy default resource object in a process
 * that trusts it (a hook), the memory of the open process-local scope, or
 * none.
 */
export function legacyPrefixTrust(): ShardFileTrust | undefined {
  if (trusting) return { resources: legacyStoreResources(), prefixTrust: "persistent" };
  if (scopeResources !== null) return { resources: scopeResources, prefixTrust: "once" };
  return undefined;
}

/**
 * Write what this process learned: its changed entries over what the file
 * holds now (another session may have written since this one read it),
 * by atomic rename. Writes nothing when nothing changed since the last
 * write. Never throws; a write that fails only costs time.
 */
export function flushVerifiedPrefixes(): void {
  flushEngine(legacyStoreResources());
}

/** Forget the loaded memories and the counters (tests that stand for a new process). */
export function resetVerifiedPrefixesForTests(): void {
  trusting = false;
  renewLegacyStoreResources();
  scopeResources?.close();
  scopeResources = null;
  scopeDepth = 0;
  endedScopes.trustedLines = 0;
  endedScopes.verifiedLines = 0;
  endedScopes.prefixHashes = 0;
  endedScopes.remembered = 0;
}
