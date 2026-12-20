/**
 * The caller-owned run memo of policy reads.
 *
 * Policy keeps no vault-dependent state at module scope. A run that wants
 * the settings fold or the write binding reused across its calls passes a
 * memo it owns; each slot is revalidated by the same stamp or fingerprint
 * the module caches used before. A handle owns one memo and empties it on
 * close. This file has types only and no run-time export, and imports
 * nothing, so no cycle runs through the memo.
 */

/** One remembered settings fold, keyed by the store root and config path it read. */
export interface PolicySettingsMemoSlot {
  readonly key: string;
  readonly fingerprint: string;
  readonly read: unknown;
}

/** One remembered write binding, keyed by its vault and configuration stamp. */
export interface PolicyBindingMemoSlot {
  readonly vault: string;
  readonly identity: string;
  readonly binding: { readonly pathPrefixes: ReadonlyArray<string> } | null;
}

/** The mutable record a run or a handle passes to the readers that may reuse a read. */
export interface PolicyReadMemo {
  settings?: PolicySettingsMemoSlot;
  binding?: PolicyBindingMemoSlot;
}
