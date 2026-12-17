/**
 * The pure file-name grammar of the per-device shards of every
 * append-only ledger. The ledger reader keeps the file operations and
 * resolves the device shard; the path builders of the kernel need only
 * the name.
 */

/**
 * The shard-id shape: the lowercase slug `resolveDeviceId` produces,
 * bounded so a shard id can never dominate a file name. Kept in sync
 * with `DEVICE_ID_RE` in `src/core/config.ts` by construction - the only
 * values that ever reach a shard name come from that resolver - and
 * deliberately not shared with it: this one also has to admit the
 * segment as it appears MID-NAME, where the config regex's anchoring on
 * a leading alphanumeric is not what a reader of a file name checks.
 */
export const LEDGER_SHARD_ID_RE = /^[a-z0-9-]{1,32}$/;

/** Source form of {@link LEDGER_SHARD_ID_RE}, for composing name regexes. */
export const LEDGER_SHARD_ID_PATTERN = "[a-z0-9-]{1,32}";

/**
 * The file name a writer on shard `shardId` appends to. The empty shard
 * id yields the bare `<base>.<ext>`, which is exactly the legacy name -
 * so a vault whose device id resolves empty writes the same bytes to the
 * same file it always did, and no migration renames anything.
 */
export function shardedFileName(base: string, shardId: string, ext: string): string {
  if (shardId !== "" && !LEDGER_SHARD_ID_RE.test(shardId)) {
    throw new Error(
      `invalid ledger shard id ${JSON.stringify(shardId)} - ` +
        "expected a lowercase slug matching the device_id config shape",
    );
  }
  return shardId === "" ? `${base}.${ext}` : `${base}.${shardId}.${ext}`;
}
