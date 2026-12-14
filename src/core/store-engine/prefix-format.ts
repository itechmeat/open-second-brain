/**
 * The format of the verified-prefix memory (FORMAT.md, "Reading"; design
 * Decision 3, "Prefixes"): what one remembered entry holds, how the file
 * is parsed and written, and the constants that key it. A file of another
 * layout or verifier is read as empty: one full check, then remembered
 * under the new key. `tests/core/store/envelope-rules-pin.test.ts` pins
 * these declarations to `VERIFIED_PREFIXES_LAYOUT`.
 */

import type { BigIntStats } from "node:fs";

import { STORE_FORMAT_VERSION } from "../store/constants.ts";
import { ENVELOPE_RULES_VERSION } from "./envelope.ts";

/**
 * Layout of the memory file: what each remembered entry means. A file of
 * another layout is read as empty. `tests/core/store/envelope-rules-pin.test.ts`
 * pins the code that writes and reads an entry and fails until this is
 * raised with any change to it.
 */
export const VERIFIED_PREFIXES_LAYOUT = 2;

/**
 * The block the prefix is hashed by. The reader reads a shard from byte 0
 * in chunks of this size, so each chunk it feeds completes whole blocks;
 * `tests/core/store/verified-prefixes-mid-read.test.ts` holds the two
 * equal.
 */
export const VERIFIED_PREFIXES_BLOCK_BYTES = 1 << 20;

/**
 * What the remembered checks were made under: the rules a line is checked
 * by and the store format, not the release, so an update that leaves both
 * as they were keeps the memory. A build that checks by other rules checks
 * every line again. The text never equals the release-keyed one of 2.0.9
 * and 2.0.10 (`<release>/<format>`), so their files are read as empty.
 */
export const VERIFIED_PREFIXES_VERIFIER = `envelope-rules-${ENVELOPE_RULES_VERSION}/format-${STORE_FORMAT_VERSION}`;

/**
 * Once the reads of this process have checked this many lines since the
 * memory was last written (in one shard or across several), the next
 * shard they remember writes it at once: a check that large (a tenth of a
 * second or more) is worth a write of a few milliseconds, and a hook
 * killed later keeps it.
 */
export const VERIFIED_PREFIXES_EAGER_LINES = 4096;

interface PrefixEntry {
  /** Bytes from the shard's start whose every line verified. */
  readonly size: number;
  /**
   * sha256 of each {@link VERIFIED_PREFIXES_BLOCK_BYTES} block of those
   * bytes from byte 0, the last one partial (ending at `size`):
   * `Math.ceil(size / VERIFIED_PREFIXES_BLOCK_BYTES)` of them, none for
   * an empty prefix.
   */
  readonly blocks: readonly string[];
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  /** Wall-clock time (ms) taken before the read that verified the bytes. */
  readonly readAtMs: number;
}

/** Whether `raw` is an entry's block list: one hex sha256 per block of a prefix of `size` bytes, no other. */
export function isBlockList(raw: unknown, size: number): raw is readonly string[] {
  if (!Array.isArray(raw) || raw.length !== Math.ceil(size / VERIFIED_PREFIXES_BLOCK_BYTES)) {
    return false;
  }
  return raw.every((sum) => typeof sum === "string" && /^[0-9a-f]{64}$/.test(sum));
}

function parseEntries(text: string): Map<string, PrefixEntry> {
  const out = new Map<string, PrefixEntry>();
  const parsed = JSON.parse(text) as {
    version?: unknown;
    verifier?: unknown;
    shards?: Record<string, unknown>;
  };
  if (
    parsed.version !== VERIFIED_PREFIXES_LAYOUT ||
    parsed.verifier !== VERIFIED_PREFIXES_VERIFIER ||
    typeof parsed.shards !== "object" ||
    parsed.shards === null
  ) {
    return out;
  }
  for (const [key, raw] of Object.entries(parsed.shards)) {
    const e = raw as Record<string, unknown>;
    if (
      typeof e["size"] !== "number" ||
      !Number.isSafeInteger(e["size"]) ||
      e["size"] < 0 ||
      !isBlockList(e["blocks"], e["size"]) ||
      typeof e["readAtMs"] !== "number"
    ) {
      continue;
    }
    try {
      out.set(key, {
        size: e["size"],
        blocks: [...e["blocks"]],
        dev: BigInt(e["dev"] as string),
        ino: BigInt(e["ino"] as string),
        mtimeNs: BigInt(e["mtimeNs"] as string),
        ctimeNs: BigInt(e["ctimeNs"] as string),
        readAtMs: e["readAtMs"],
      });
    } catch {
      // An entry that does not parse is not trusted; the shard is read whole.
    }
  }
  return out;
}

function serialise(entries: ReadonlyMap<string, PrefixEntry>): string {
  const shards: Record<string, unknown> = {};
  for (const key of [...entries.keys()].toSorted()) {
    const e = entries.get(key)!;
    shards[key] = {
      size: e.size,
      blocks: e.blocks,
      dev: String(e.dev),
      ino: String(e.ino),
      mtimeNs: String(e.mtimeNs),
      ctimeNs: String(e.ctimeNs),
      readAtMs: e.readAtMs,
    };
  }
  return `${JSON.stringify({ version: VERIFIED_PREFIXES_LAYOUT, verifier: VERIFIED_PREFIXES_VERIFIER, shards })}\n`;
}

/** Whether `stat` is still the file the entry's stamp vouched for (every field equal). */
export function stampEqual(entry: PrefixEntry, stat: BigIntStats): boolean {
  return (
    entry.dev === stat.dev &&
    entry.ino === stat.ino &&
    BigInt(entry.size) === stat.size &&
    entry.mtimeNs === stat.mtimeNs &&
    entry.ctimeNs === stat.ctimeNs
  );
}

/**
 * A trusting read of one shard: what it may skip, proven by the bytes it
 * is fed as it reads them.
 */
export interface PrefixTrust {
  /**
   * The end of the longest run of bytes from 0 proven so far to be the
   * verified bytes BY THE BUFFERS THAT WERE PARSED. A line that ends at or
   * before it skips the envelope check. The end never moves back.
   */
  confirmedUntil(): number;
  /**
   * The bytes of one chunk the read just got from `readSync` at `base`,
   * called before any line of it is parsed. Feeds must be contiguous from
   * byte 0. In stamp mode one `fstat` after the bytes are in the buffer
   * extends the confirmed run over the chunk (capped at the remembered
   * size) while the stamp that vouched still holds; in hash mode every
   * remembered block whose bytes are now complete is compared, a match
   * extends the run to the block's end. A mismatch, a stamp that moved,
   * bytes out of order or a gap ends the trust for good. Never throws.
   */
  feed(base: number, bytes: Buffer): void;
  /** Counts one line: skipped (trusted) or checked. */
  count(trusted: boolean): void;
  /**
   * After the read: remember the shard as verified up to `nextOffset`
   * when the read was clean (no diagnostic, nothing held back), every byte
   * of the file was fed and the file did not change while it was read;
   * forget the entry when the read was not clean. The entry stores the
   * block hashes of the bytes this read parsed. A read under a stamp that
   * vouched to the end keeps the entry as it is (nothing new to remember);
   * one whose stamp stopped vouching mid-read remembers nothing.
   */
  finish(read: {
    readonly clean: boolean;
    readonly nextOffset: number;
    readonly size: number;
  }): void;
}

export { parseEntries, serialise };
export type { PrefixEntry };
