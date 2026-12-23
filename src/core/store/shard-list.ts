/**
 * Enumerate the shards of one stream in a partition (design D1).
 *
 * A shard is `<stream>[/<ledger>]/<device>/<YYYY-MM>[.<suffix>].jsonl`,
 * where the optional suffix names a compaction output. Every other entry
 * (a sync tool's conflict copy, a temp file, a stray directory) is not a
 * shard and is left out, so a reader never folds a half-merged copy.
 */

import { isValidDeviceId, isWindowsReservedDeviceId } from "../paths/index.ts";
import { listShardFiles, type ShardEntry, type StreamRef } from "../store-engine/index.ts";
import { STORE_SHARD_EXT } from "../store-engine/index.ts";
import { nativeStorePath } from "./store-paths.ts";

/** Shard file names: a month, an optional compaction suffix, the extension. */
export const SHARD_FILE_RE = new RegExp(
  `^\\d{4}-(0[1-9]|1[0-2])(\\.[a-z0-9][a-z0-9-]{0,39})?\\.${STORE_SHARD_EXT}$`,
);

/** Whether `name` is a shard file name (and not a sync tool's conflict copy). */
export function isShardFileName(name: string): boolean {
  return SHARD_FILE_RE.test(name) && !name.includes(".sync-conflict");
}

/**
 * Whether a device directory named `name` is read on `platform`: a valid
 * device id, and on Windows not a reserved name (`nul`, `con`, ...),
 * which there names a device rather than a directory. Such a directory
 * cannot exist on NTFS; one that does is skipped and the doctor reports
 * it. Elsewhere a reserved name is read like any other id.
 */
export function isReadableDeviceDir(
  name: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return isValidDeviceId(name) && !(platform === "win32" && isWindowsReservedDeviceId(name));
}

/** One shard of a stream: the store engine's shape. */
export type { ShardEntry } from "../store-engine/index.ts";

/**
 * Every shard of `ref` in the partition at `partitionRoot`, sorted by
 * relative path. A shard name that is a symbolic link is listed too, as is
 * a shard under a stream or ledger folder that is a link: given the
 * partition, the reader refuses to read through either (`not-a-file`), and
 * listing them is what lets the doctor report them instead of passing over
 * them in silence. A device folder that is a link is no directory entry
 * here and is skipped. The store engine lists (`listShardFiles`).
 */
export function listShards(partitionRoot: string, ref: StreamRef): ShardEntry[] {
  return listShardFiles(nativeStorePath(partitionRoot), ref);
}
