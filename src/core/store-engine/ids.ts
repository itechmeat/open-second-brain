/**
 * The identifier grammars the store protocol judges: device ids and ULIDs.
 *
 * These are the same rules as the host predicates in `src/core/config.ts`
 * (device ids) and `src/core/store/ulid.ts` (ULIDs); the engine keeps its
 * own copy so that it depends on no host or configuration code, and
 * `tests/contract/store-door/` holds the two copies equal declaration by
 * declaration. A record envelope, a shard listing and a shard key are
 * judged by them, so every machine must accept the same ids.
 */

export const DEVICE_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/**
 * Names Windows reserves for devices in every path component (`nul`,
 * `con`, `com1`, ...): there a directory under such a name makes writes
 * vanish or reads block. Device ids carry no dot, so the reserved forms
 * with an extension cannot occur.
 */
const WINDOWS_RESERVED_DEVICE_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

/**
 * Whether `value` has the shape of a device id. Platform-independent: it
 * judges data that comes from peers, and every machine must accept the
 * same records or their folds and digests stop matching across platforms.
 * A Windows reserved name is a valid id here; choosing this machine's own
 * id is {@link isUsableLocalDeviceId}.
 */
export function isValidDeviceId(value: string): boolean {
  return DEVICE_ID_RE.test(value) && !value.startsWith("sync-conflict");
}

/** Whether `value` is one of the names Windows reserves for devices (`nul`, `con`, ...). */
export function isWindowsReservedDeviceId(value: string): boolean {
  return WINDOWS_RESERVED_DEVICE_NAME_RE.test(value);
}

/**
 * Whether `value` may be THIS machine's device id on `platform`. An
 * existing reserved id is refused only on Windows.
 */
export function isUsableLocalDeviceId(
  value: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return isValidDeviceId(value) && !(platform === "win32" && isWindowsReservedDeviceId(value));
}

const ULID_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

/** Whether `value` is a canonical (uppercase) ULID. */
export function isUlid(value: unknown): value is string {
  return typeof value === "string" && ULID_RE.test(value);
}
