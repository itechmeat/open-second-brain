/**
 * Whether a failed write is worth trying again. The capture of a session
 * event keeps an event whose write was refused for a cause that passes by
 * itself or by the owner's hand; the list of those causes is closed, and it
 * is the same for a machine whose brain is the store and for one with a
 * vault: the lock is held, the place is read-only, full, unreachable or not
 * permitted, the settings cannot be read, the machine is short of memory or
 * file handles, the vault is not the one bound to the store. A vault whose
 * migration runs is not permitted until that run ends, and one that is not
 * bound until the owner binds it (`o2b init --vault`).
 */

import { isEntryLogged } from "../brain/log.ts";
import { VaultUnexaminableError } from "../fs/index.ts";
import { MigrationInProgressError } from "../migration-gate.ts";
import { BrainSettingsUnreadableError, ConfigReadError } from "../paths/index.ts";
import {
  EnvelopeError,
  HeldPartitionLostError,
  RecordTooLargeError,
  RelocatedStoreUnavailableError,
} from "../store-engine/index.ts";
import { StoreWriteError } from "./store-write.ts";
import { isVaultBindingRefusal } from "./vault-of-store.ts";

/** The errno codes of the temporary causes. */
const TEMPORARY_CODES: ReadonlySet<string> = new Set([
  // The lock, or the file itself, is held by another process.
  "ELOCKED",
  "EBUSY",
  // Read-only.
  "EROFS",
  // Full.
  "ENOSPC",
  "EDQUOT",
  // Not permitted.
  "EACCES",
  "EPERM",
  // Unreachable: a failing disk, a device or a network share that is away.
  "EIO",
  "ENXIO",
  "ENODEV",
  "ESTALE",
  "ETIMEDOUT",
  "ENOTCONN",
  "EHOSTDOWN",
  "EHOSTUNREACH",
  "ENETDOWN",
  "ENETUNREACH",
  // Short of a resource of the machine: file handles, memory.
  "EMFILE",
  "ENFILE",
  "ENOMEM",
  "EAGAIN",
]);

/** A device config the policy module could not read; its class stays behind that module's door. */
const MACHINE_CONFIG_UNREADABLE = "MachineConfigUnreadableError";

/**
 * A vault that is not the bound one. A damaged list of bindings has the same
 * code, and what the worker of the capture outbox learns of a failure in a
 * process of its own is a code and a name, so the name decides.
 */
const VAULT_NOT_BOUND = "VaultBindingMismatchError";

/** An errno code, unlike Node's own `ERR_` codes of a wrong call. */
const ERRNO_RE = /^E(?!RR_)[A-Z0-9]+$/;

/**
 * Whether an errno code says that a name is taken or too long: it is said of
 * the record's name, not of the place. A folder that cannot be made because
 * a file stands there is told by the same code and is the place's.
 */
function isNameRefused(error: Error, code: string): boolean {
  if (code === "ENAMETOOLONG") return true;
  return code === "EEXIST" && (error as NodeJS.ErrnoException).syscall !== "mkdir";
}

/** Causes followed below one error; a wrapped store error has three or four. */
const MAX_CAUSES = 8;

/** `error` and the errors it was made from. */
function causesOf(error: unknown): Error[] {
  const out: Error[] = [];
  for (let at = error; at instanceof Error && out.length < MAX_CAUSES; at = at.cause) out.push(at);
  return out;
}

function codeOf(error: Error): string | undefined {
  const { code } = error as NodeJS.ErrnoException;
  return typeof code === "string" ? code : undefined;
}

function isTemporaryCause(error: Error): boolean {
  return (
    TEMPORARY_CODES.has(codeOf(error) ?? "") ||
    error instanceof VaultUnexaminableError ||
    error instanceof HeldPartitionLostError ||
    error instanceof RelocatedStoreUnavailableError ||
    error instanceof MigrationInProgressError ||
    error instanceof BrainSettingsUnreadableError ||
    error instanceof ConfigReadError ||
    isVaultBindingRefusal(error) ||
    error.name === MACHINE_CONFIG_UNREADABLE
  );
}

/**
 * Whether the write that threw `error` was refused for a temporary cause.
 * An append whose entry stands ({@link isEntryLogged}) was not refused.
 */
export function isTemporaryRefusal(error: unknown): boolean {
  return !isEntryLogged(error) && causesOf(error).some(isTemporaryCause);
}

/**
 * Whether a write was refused because its vault is not the one bound to the
 * store: of the temporary causes the one that no waiting ends.
 */
export function isUnboundVaultRefusal(error: unknown): boolean {
  return !isEntryLogged(error) && causesOf(error).some((at) => at.name === VAULT_NOT_BOUND);
}

/** Whether a store write failed over the record itself: what it holds, or where it belongs. */
function isRecordRefused(error: StoreWriteError): boolean {
  return (
    error.reason === "partition-unavailable" ||
    error.reason === "shared-only" ||
    causesOf(error).some((at) => at instanceof RecordTooLargeError || at instanceof EnvelopeError)
  );
}

/**
 * Whether the place refused the write and will refuse it again: no store, a
 * store inside the vault, another store's identity, a file where a folder
 * should be. A record refused for what it holds is neither this nor
 * temporary.
 */
export function isLastingRefusal(error: unknown): boolean {
  if (isEntryLogged(error) || isTemporaryRefusal(error)) return false;
  return causesOf(error).some((at) => {
    if (at instanceof StoreWriteError) return !isRecordRefused(at);
    const code = codeOf(at);
    return code !== undefined && !isNameRefused(at, code) && ERRNO_RE.test(code);
  });
}
