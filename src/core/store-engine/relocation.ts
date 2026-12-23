/**
 * Where a relocated store went: the marker a moved root carries, and
 * whether the root it names still holds the store. The engine's open
 * follows one move and never a second (`followRelocation`); the legacy
 * `src/core/store/relocation-target.ts` keeps the same reading for the
 * writer and the relocation command, except that the engine also holds
 * the destination a marker names to the lexical check of every path the
 * door is handed (`location.ts`): a relative or unnormalised destination
 * makes the marker unreadable, so it is never resolved against the
 * working directory nor bound as a handle's root.
 *
 * A marker is absent, valid, or present and unreadable; an unreadable one
 * is never taken for an absent one, because a relocation that committed
 * and whose marker was damaged since would then split the store. Neither
 * root is used while it is unreadable.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { STORE_IDENTITY_FILE, STORE_PARTITIONS, STORE_RELOCATED_FILE } from "../store/constants.ts";
import type { StorePartition } from "./layout.ts";
import { isUlid } from "./ids.ts";
import { pathProblem } from "./location.ts";

/** What `relocated.json` in the old root says. */
export interface RelocatedMarker {
  readonly store_id: string;
  /** The root the store moved to. */
  readonly to: string;
  /** The device that moved it. */
  readonly device: string;
  readonly at: string;
  /**
   * Bytes of each of this device's files already in the new root when the
   * move committed, by path relative to the old root (`/` separators):
   * what a late-write carry starts from. A shard's offset ends on a
   * whole line.
   */
  readonly files: Readonly<Record<string, number>>;
}

/** The marker of a root as read once: absent, valid, or there and not usable. */
export type RelocationMarkerRead =
  | { readonly kind: "absent" }
  | { readonly kind: "valid"; readonly marker: RelocatedMarker }
  | { readonly kind: "unreadable"; readonly path: string; readonly why: string };

function isOffsetMap(value: unknown): value is Record<string, number> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value).every(
    (n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0,
  );
}

function isMarker(value: unknown): value is RelocatedMarker {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    isUlid(v["store_id"]) &&
    pathProblem(v["to"], process.platform) === null &&
    typeof v["device"] === "string" &&
    v["device"] !== "" &&
    typeof v["at"] === "string" &&
    isOffsetMap(v["files"])
  );
}

/** The relocation marker of `root`, read once (module docblock). */
export function readRelocationMarker(root: string): RelocationMarkerRead {
  const path = join(root, STORE_RELOCATED_FILE);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { kind: "absent" };
    return { kind: "unreadable", path, why: `cannot be read (${code ?? String(err)})` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: "unreadable", path, why: "is not valid JSON" };
  }
  if (!isMarker(parsed)) {
    return { kind: "unreadable", path, why: "is not a relocation marker this release can read" };
  }
  return { kind: "valid", marker: parsed };
}

/** Where the store at a root is after a relocation (see {@link relocationOf}). */
export type RelocationOf =
  | { readonly kind: "none" }
  /** Moved to a root whose partitions `held` carry this store's identity file. */
  | {
      readonly kind: "moved";
      readonly to: string;
      readonly held: ReadonlySet<StorePartition>;
    }
  /** It moved, and its destination holds no store or another one now. */
  | { readonly kind: "unavailable"; readonly to: string; readonly found: string }
  /** Its marker is there and cannot be read: whether it moved cannot be told. */
  | { readonly kind: "unreadable"; readonly marker: string; readonly why: string };

/** A relocation state in which the store is opened at neither root. */
export type RelocationRefused = Extract<RelocationOf, { kind: "unavailable" | "unreadable" }>;

/**
 * Where the store `storeId` at `root` is now: not moved, moved to a root
 * that holds the same store, moved to a root that does not hold it now
 * (removed, replaced by another store, or not synced back yet), or behind
 * a marker that cannot be read. In the last two cases neither root is the
 * store: the old one is a frozen recovery copy, and a write or read must
 * be refused rather than go to either.
 */
export function relocationOf(root: string, storeId: string): RelocationOf {
  const read = readRelocationMarker(root);
  if (read.kind === "absent") return { kind: "none" };
  if (read.kind === "unreadable") return { kind: "unreadable", marker: read.path, why: read.why };
  if (read.marker.store_id !== storeId) return { kind: "none" };
  const to = read.marker.to;
  const ids = new Set<string>();
  const held = new Set<StorePartition>();
  for (const partition of STORE_PARTITIONS) {
    const id = identityAt(join(to, partition, STORE_IDENTITY_FILE));
    if (id === null) continue;
    ids.add(id);
    if (id === storeId) held.add(partition);
  }
  if (ids.size === 1 && ids.has(storeId)) return { kind: "moved", to, held };
  const found = ids.size === 0 ? "no brain store" : `another brain store (${[...ids].join(", ")})`;
  return { kind: "unavailable", to, found };
}

/** Where writes and opens of the store at a root go: {@link followRelocation}. */
export type FollowedRelocation =
  | { readonly kind: "none" }
  | {
      readonly kind: "moved";
      readonly to: string;
      readonly held: ReadonlySet<StorePartition>;
    }
  /** Neither root is the store: `root` is the one to name in the refusal. */
  | { readonly kind: "refused"; readonly root: string; readonly state: RelocationRefused };

/**
 * {@link relocationOf}, followed one move and never a second: the one rule
 * an open (`store-open.ts`) and a write through a handle opened before the
 * move (`appender.ts`) both go by, so a write never lands where an open
 * refuses. The root the store moved to must not itself name a move of the
 * store elsewhere (two restored copies whose markers point at each other,
 * or a chain), nor carry a marker that cannot be read or names a move to a
 * root that does not hold the store. A marker that names its own root is
 * no move.
 */
export function followRelocation(root: string, storeId: string): FollowedRelocation {
  const first = relocationOf(root, storeId);
  if (first.kind === "none") return first;
  if (first.kind !== "moved") return { kind: "refused", root, state: first };
  // A marker that names its own root (a recovery copy copied back into the
  // folder it moved to) names no move: the store is here.
  if (first.to === root) return { kind: "none" };
  const onward = relocationOf(first.to, storeId);
  if (onward.kind === "unavailable" || onward.kind === "unreadable") {
    return { kind: "refused", root: first.to, state: onward };
  }
  if (onward.kind === "moved" && onward.to !== first.to) {
    return {
      kind: "refused",
      root,
      state: {
        kind: "unavailable",
        to: first.to,
        found: `a copy of the store whose own relocation marker points on to ${onward.to}`,
      },
    };
  }
  return first;
}

/** The store id an identity file names, "unreadable" when it cannot be read, null when absent. */
function identityAt(path: string): string | null {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? null : "unreadable";
  }
  try {
    const id = (JSON.parse(text) as { store_id?: unknown }).store_id;
    return isUlid(id) ? id : "unreadable";
  } catch {
    return "unreadable";
  }
}

/** Why a store whose relocation cannot be followed is neither read nor written. */
export function relocationUnavailableReason(root: string, state: RelocationRefused): string {
  if (state.kind === "unreadable") {
    return (
      `the brain store at ${root} carries a relocation marker that ${state.why} ` +
      `(${state.marker}), so whether the store moved into the vault cannot be told; nothing is ` +
      `read or written at ${root} or in the vault until that is settled. If the vault's ` +
      `store folder holds this store, it moved there: move ${root} aside (it is the recovery ` +
      `copy). If it does not, remove ${state.marker}`
    );
  }
  return (
    `the brain store at ${root} moved to ${state.to}, which holds ${state.found} now; ` +
    `${root} is a recovery copy and is not used, so nothing is read or written until ` +
    `${state.to} holds the store again (let the sync finish, or restore that folder)`
  );
}
