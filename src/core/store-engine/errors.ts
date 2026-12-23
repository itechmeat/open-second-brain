/**
 * Every error class the engine's door exports, apart from `EnvelopeError`
 * (`envelope.ts`). The legacy files under `src/core/store/` re-export
 * these classes by name, so a caller of either interface catches the same
 * constructor, with the same name, discriminants and message.
 */

import {
  STORE_FORMAT_VERSION,
  STORE_IDENTITY_FILE,
  STORE_LINE_CAP_BYTES,
} from "../store/constants.ts";
import type { StorePartition } from "./layout.ts";
import { relocationUnavailableReason, type RelocationRefused } from "./relocation.ts";
import { VAULT_STORE_LINK_REMEDY, VAULT_STORE_LINK_WHY } from "./safe-fs.ts";

/** A store that cannot be opened as asked. */
export class StoreOpenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreOpenError";
  }
}

/**
 * The store at a root moved, and the root it moved to does not hold it
 * now, or its relocation marker cannot be read: the old root is a frozen
 * recovery copy, so the store is not opened at either.
 */
export class RelocatedStoreUnavailableError extends StoreOpenError {
  constructor(
    readonly root: string,
    state: RelocationRefused,
  ) {
    super(relocationUnavailableReason(root, state));
    this.name = "RelocatedStoreUnavailableError";
  }
}

/**
 * The store root or a partition folder in a vault's reserved store folder
 * is a link (or a junction): the store is not opened through it.
 */
export class LinkedVaultStoreFolderError extends StoreOpenError {
  constructor(readonly path: string) {
    super(`${path} ${VAULT_STORE_LINK_WHY}. To use the store, ${VAULT_STORE_LINK_REMEDY}`);
    this.name = "LinkedVaultStoreFolderError";
  }
}

/**
 * The identity file names a store format this release does not know:
 * appending to it, or folding it without the records this release cannot
 * read, would damage a store a newer release keeps.
 */
export class StoreFormatError extends StoreOpenError {
  constructor(
    /** The identity file. */
    readonly path: string,
    format: unknown,
    /**
     * The store id the file names, `null` when it names no valid one: what a
     * reader needs to find this machine's state of a store it does not open.
     */
    readonly storeId: string | null,
  ) {
    super(
      `${path} names store format ${JSON.stringify(format)}, which this release does not know ` +
        `(it knows format ${STORE_FORMAT_VERSION}), so the store is not opened and nothing was ` +
        "written to it; update Open Second Brain on this machine",
    );
    this.name = "StoreFormatError";
  }
}

/** The root holds no store yet; `o2b store init` creates one. */
export class NoStoreError extends StoreOpenError {
  constructor(readonly root: string) {
    super(
      `no brain store at ${root}: no partition holds ${STORE_IDENTITY_FILE}; ` +
        "run `o2b store init` to create one, or let sync deliver it from a machine that has it",
    );
    this.name = "NoStoreError";
  }
}

/** A partition's identity file exists but holds no valid store id (corrupt, or half written). */
export class StoreIdentityError extends StoreOpenError {
  constructor(message: string) {
    super(message);
    this.name = "StoreIdentityError";
  }
}

/**
 * A partition this machine has held lost its identity file: the store as it
 * shows now would read without that partition's records, so it is not
 * opened at all (fail closed).
 */
export class HeldPartitionLostError extends StoreOpenError {
  constructor(
    readonly root: string,
    readonly partitions: ReadonlyArray<StorePartition>,
  ) {
    // Leaving `shared` is leaving the store, so the verb refuses it: for a
    // lost `shared` the only remedy is the restore. Name only the restores
    // when `shared` is among the lost partitions.
    const leave = partitions.includes("shared")
      ? ""
      : `, or run ${partitions
          .map((p) => `\`o2b store partition leave ${p}\``)
          .join(" and ")} to stop holding ${partitions.length > 1 ? "them" : "it"} on this machine`;
    super(
      `the ${partitions.join(" and ")} partition${partitions.length > 1 ? "s" : ""} of the ` +
        `brain store at ${root}, which this machine has held, no longer show${
          partitions.length > 1 ? "" : "s"
        } ${STORE_IDENTITY_FILE}; its records cannot be read, so the store is not opened. ` +
        `Restore ${partitions.map((p) => `${p}/${STORE_IDENTITY_FILE}`).join(" and ")} ` +
        `from sync or a backup${leave}`,
    );
    this.name = "HeldPartitionLostError";
  }
}

/** Why `o2b store init` would not run. */
export type StoreInitRefusalReason = "exists" | "partial" | "mixed" | "corrupt";

/** Init would not run; the message says why and what to do. */
export class StoreInitRefusal extends Error {
  constructor(
    readonly reason: StoreInitRefusalReason,
    message: string,
  ) {
    super(message);
    this.name = "StoreInitRefusal";
  }
}

/** A write or a read names a partition this machine does not hold. */
export class PartitionUnavailableError extends Error {
  readonly partition: StorePartition;

  constructor(partition: StorePartition, root: string) {
    super(
      `this machine does not hold the ${partition} partition of the brain store at ${root}; ` +
        "the record was not written",
    );
    this.name = "PartitionUnavailableError";
    this.partition = partition;
  }
}

/** A record line that stays above the line cap even with its body in a blob. */
export class RecordTooLargeError extends Error {
  constructor(bytes: number) {
    super(
      `a store record line is ${bytes} bytes even with its body in a blob, above the ${STORE_LINE_CAP_BYTES}-byte cap; shorten its agent, scope or kind`,
    );
    this.name = "RecordTooLargeError";
  }
}

/** A lock that stayed busy past its wait (`ELOCKED`). */
export class LockBusyError extends Error {
  readonly code = "ELOCKED";
  readonly path: string;
  readonly holder: string | null;

  constructor(message: string, path: string, holder: string | null, cause: unknown) {
    super(message, { cause });
    this.name = "LockBusyError";
    this.path = path;
    this.holder = holder;
  }
}

/**
 * The saved clock of a device is there and does not read as a clock. The
 * stamps it had issued are not known, so no stamp is issued over it: a
 * later write could order before an earlier one.
 */
export class StoreClockDamagedError extends Error {
  /** The clock file. */
  readonly path: string;

  constructor(path: string) {
    super(
      `the saved clock of this device is damaged (${path} does not read as a clock), so no new ` +
        "record is stamped: it could order before an earlier one. Run `o2b store clock " +
        "restore` to set it again from the records on this machine",
    );
    this.name = "StoreClockDamagedError";
    this.path = path;
  }
}

/** A path inside a partition that the store refuses to write through. */
export class StoreUnsafePathError extends Error {
  readonly path: string;

  constructor(
    path: string,
    why: string,
    remedy = "remove it and let the store create the path again",
  ) {
    super(
      `refusing to write through ${path} in the brain store: it ${why}. ` +
        `Something other than Open Second Brain put it there (a sync peer, a restore, a manual ` +
        `edit); ${remedy}`,
    );
    this.name = "StoreUnsafePathError";
    this.path = path;
  }
}

/** A handle or a resource object was used after its `close()`. */
export class StoreClosedError extends Error {
  constructor(what: string) {
    super(`the ${what} is closed; open a new one`);
    this.name = "StoreClosedError";
  }
}
