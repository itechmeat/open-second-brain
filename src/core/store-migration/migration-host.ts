/**
 * The host operations the store migration needs from its callers: store
 * creation, the automatic managed-file upgrade, the view writer role and
 * the dream owner claim. None of them may be reached from the portable
 * migration module directly; the caller (host or entry code) builds this
 * record and every portable call refuses explicitly before a write when
 * it is absent.
 */

import {
  MissingOperationError,
  requireOwnerProtection,
  type OwnerProtection,
} from "../paths/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import type { SelfHealUpgradeOutcome } from "./upgrade-state.ts";

/** The outcome of a view writer claim or read, as the migration names it. */
export type MigrationViewWriterClaim =
  | { readonly claimed: true }
  | { readonly claimed: false; readonly writer: string | null };

export interface StoreMigrationHost {
  /** Restrict copied secrets and state to the current user. */
  protectToOwner: OwnerProtection;
  /** Create the configured brain store unless it exists (`ensureBrainStore`). */
  createStore(options: { readonly configPath?: string }): void;
  /** Run the automatic managed-file upgrade worker for one vault. */
  runUpgrade(
    vault: string,
    options: { readonly now: Date; readonly configPath?: string },
  ): { readonly outcome: SelfHealUpgradeOutcome };
  /** Claim the view writer role on a created or migrated store. */
  claimViewWriter(
    store: StoreHandle,
    options: { readonly agent: string },
  ): MigrationViewWriterClaim;
  /** Read the view writer role of a store. */
  readViewWriter(store: StoreHandle): { readonly writer: string | null };
  /** Claim the dream owner role on the first machine that migrates. */
  claimDreamOwner(
    store: StoreHandle,
    agent: string,
    options: { readonly writer: string; readonly authority: "human" },
  ): unknown;
}

/** Raised before any write when a portable migration operation got no host record. */
export class StoreMigrationHostMissingError extends MissingOperationError {
  override readonly name = "StoreMigrationHostMissingError";
  constructor() {
    super("the store migration requires its host operations");
  }
}

/**
 * `host`, or an explicit refusal when the caller passed none or a record
 * without owner protection.
 */
export function requireMigrationHost(host: StoreMigrationHost | undefined): StoreMigrationHost {
  if (host === undefined) throw new StoreMigrationHostMissingError();
  requireOwnerProtection(host.protectToOwner);
  return host;
}
