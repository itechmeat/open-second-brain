/**
 * A trusting read of one shard (design Decision 3, "Prefixes"): which of
 * its lines may skip the envelope check because this machine verified the
 * same bytes before, proven by the very buffers that are parsed.
 *
 * The trust mode is chosen per read, never by a module flag: `persistent`
 * uses the memory file under the stores state directory, `once` a memory
 * of the resource object that is never read from or written to disk, and
 * the two never see each other's entries. A read that may not persist (a
 * read-only handle) consults the persistent memory but never changes it.
 *
 * Two proofs extend the confirmed run from byte 0: in stamp mode (same
 * size, and the stamp still vouches, `core/fs` stamps) one `fstat` after
 * each chunk must still equal the stamp; in hash mode each remembered
 * block is compared with the hash of the bytes fed. Bytes out of order,
 * a gap or a mismatch end the trust for good.
 */

import { createHash, type Hash } from "node:crypto";
import { type BigIntStats, fstatSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";

import { sameDevIno, stampVouches } from "../fs/index.ts";
import { readStoreId } from "./identity.ts";
import { isPartition, prefixMemoryPath } from "./layout.ts";
import {
  VERIFIED_PREFIXES_BLOCK_BYTES,
  VERIFIED_PREFIXES_EAGER_LINES,
  stampEqual,
  type PrefixEntry,
  type PrefixTrust,
} from "./prefix-format.ts";
import {
  flushState,
  persistentMemory,
  type PrefixMemory,
  type ResourceState,
} from "./resources.ts";

/** Where a trusting read of one shard looks its entry up. */
export interface TrustRequest {
  readonly state: ResourceState;
  readonly mode: "once" | "persistent";
  /** Whether the read may change the memory: a read-only handle never changes the persistent one. */
  readonly keeps: boolean;
  readonly fd: number;
  readonly path: string;
  readonly partitionRoot: string;
  readonly storesStateDir: string | undefined;
}

/**
 * The trust a read of the shard open at `fd` from its start may place in
 * the memory of `request.state`; `null` when the shard lies outside a
 * store or its identity cannot be read. Never throws.
 */
export function prefixTrustFor(request: TrustRequest): PrefixTrust | null {
  const { state, mode, keeps, fd, path, partitionRoot } = request;
  // Before the stat and the read, as the racy-window rule asks. The rule
  // compares with the file system's own times, so it reads the wall clock.
  const readAtMs = Date.now();
  const partition = basename(partitionRoot);
  if (!isPartition(partition)) return null;
  let memory: PrefixMemory | null;
  let entries: Map<string, PrefixEntry>;
  let before: BigIntStats;
  try {
    const storeId = readStoreId(partitionRoot);
    if (storeId === null) return null;
    const storeRoot = resolve(dirname(partitionRoot));
    if (mode === "persistent") {
      if (request.storesStateDir === undefined) return null;
      memory = persistentMemory(
        state,
        prefixMemoryPath(request.storesStateDir, storeId, storeRoot),
      );
      entries = memory.entries;
    } else {
      memory = null;
      const scope = `${storeId}\n${storeRoot}`;
      let scoped = state.once.get(scope);
      if (scoped === undefined) {
        scoped = new Map();
        state.once.set(scope, scoped);
      }
      entries = scoped;
    }
    before = fstatSync(fd, { bigint: true });
  } catch {
    return null;
  }
  const key = `${partition}/${relative(partitionRoot, path).split("\\").join("/")}`;
  const entry = entries.get(key);
  const size = Number(before.size);
  // Stamp mode: the entry stands and each chunk is proven by one `fstat`.
  // Hash mode: the remembered blocks are compared with the bytes fed.
  let stamp = false;
  let compared = false;
  if (entry !== undefined && size >= entry.size) {
    if (
      size === entry.size &&
      stampVouches(
        {
          dev: entry.dev,
          ino: entry.ino,
          size: BigInt(entry.size),
          mtimeNs: entry.mtimeNs,
          ctimeNs: entry.ctimeNs,
          readAtMs: entry.readAtMs,
        },
        before,
      )
    ) {
      stamp = true;
    } else {
      compared = true;
    }
  }
  /** The confirmed end of the verified bytes (a run from 0). */
  let confirmed = 0;
  /** The trust ended for good: nothing past `confirmed` is trusted. */
  let stopped = !stamp && !compared;
  /** The feeds stopped being contiguous from 0: nothing more is proven or remembered. */
  let broken = false;
  /** The first byte not yet fed. */
  let fed = 0;
  // Hash mode: the remembered block being confirmed, and its running hash
  // from the block's start (`null` once every block is confirmed or one
  // mismatched).
  let block = 0;
  let blockHash: Hash | null = compared ? createHash("sha256") : null;
  // The new entry: the blocks of the whole read, hashed as fed. None in
  // stamp mode (no hashing there: the entry stands).
  const blocks: string[] = [];
  let newHash: Hash | null = stamp ? null : createHash("sha256");

  return {
    confirmedUntil: () => confirmed,
    feed(base, bytes) {
      if (base !== fed || broken) {
        stopped = true;
        broken = true;
        return;
      }
      const end = base + bytes.length;
      fed = end;
      // The new entry's blocks: the running hash is cut at each block boundary.
      for (let cursor = 0; newHash !== null && cursor < bytes.length;) {
        const boundary = (blocks.length + 1) * VERIFIED_PREFIXES_BLOCK_BYTES;
        const take = Math.min(bytes.length - cursor, boundary - (base + cursor));
        newHash.update(bytes.subarray(cursor, cursor + take));
        cursor += take;
        if (base + cursor === boundary) {
          blocks.push(newHash.digest("hex"));
          newHash = createHash("sha256");
        }
      }
      if (stopped) return;
      if (stamp) {
        // The bytes are in the buffer: the stamp that vouched must still hold.
        try {
          if (stampEqual(entry!, fstatSync(fd, { bigint: true })))
            confirmed = Math.min(entry!.size, end);
          else stopped = true;
        } catch {
          stopped = true;
        }
        return;
      }
      // Hash mode: the bytes inside the remembered prefix feed the block
      // being confirmed, cut at each remembered block's end, so a chunk
      // that crosses a boundary puts each byte in its own block's hash.
      // A block is compared as soon as its bytes are complete; the first
      // mismatch ends the trust for good.
      for (
        let cursor = 0;
        blockHash !== null && cursor < bytes.length && base + cursor < entry!.size;
      ) {
        const blockEnd = Math.min((block + 1) * VERIFIED_PREFIXES_BLOCK_BYTES, entry!.size);
        const take = Math.min(bytes.length - cursor, blockEnd - (base + cursor));
        blockHash.update(bytes.subarray(cursor, cursor + take));
        cursor += take;
        if (base + cursor !== blockEnd) continue;
        const sum = blockHash.digest("hex");
        state.stats.prefixHashes += 1;
        if (sum !== entry!.blocks[block]) {
          stopped = true;
          blockHash = null;
          return;
        }
        confirmed = blockEnd;
        block += 1;
        blockHash = block < entry!.blocks.length ? createHash("sha256") : null;
      }
    },
    count(trusted) {
      if (trusted) state.stats.trustedLines += 1;
      else {
        state.stats.verifiedLines += 1;
        if (memory !== null && keeps) state.checkedSinceWrite += 1;
      }
    },
    finish(read) {
      if (!read.clean) {
        if (entry !== undefined && keeps) {
          entries.delete(key);
          memory?.touched.add(key);
        }
        return;
      }
      // Under a stamp that vouched to the end of the read the entry stands
      // as it is; one that stopped vouching has nothing to remember.
      if (stamp) return;
      if (broken || read.nextOffset !== read.size || fed !== read.size || newHash === null) return;
      let after: BigIntStats;
      try {
        after = fstatSync(fd, { bigint: true });
      } catch {
        return;
      }
      if (
        !sameDevIno(before, after) ||
        after.size !== before.size ||
        after.mtimeNs !== before.mtimeNs ||
        after.ctimeNs !== before.ctimeNs ||
        Number(after.size) !== read.size
      ) {
        return;
      }
      // The last block is partial unless the size is a whole number of blocks.
      if (fed % VERIFIED_PREFIXES_BLOCK_BYTES !== 0) blocks.push(newHash.digest("hex"));
      if (!keeps) return;
      entries.set(key, {
        size: read.size,
        blocks,
        dev: after.dev,
        ino: after.ino,
        mtimeNs: after.mtimeNs,
        ctimeNs: after.ctimeNs,
        readAtMs,
      });
      if (memory !== null) memory.touched.add(key);
      state.stats.remembered += 1;
      // A large check is written now, so a kill before the pass ends keeps it.
      if (memory !== null && state.checkedSinceWrite >= VERIFIED_PREFIXES_EAGER_LINES) {
        flushState(state);
      }
    },
  };
}
