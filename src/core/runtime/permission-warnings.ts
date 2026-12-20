/**
 * The host warning writer of the permissions document: the one place
 * that remembers which document warnings a process has already written.
 *
 * Policy keeps no warning memory and writes to no process stream. Its
 * parser, loaders and conflict predicates receive a sink from their
 * caller; composition passes the sink of the store scope a read works on,
 * the store root a read resolves or the vault root of an unswitched
 * machine. One writer per scope writes each path, field and message once
 * per process, so two stores with the same defect each report it and
 * neither suppresses the other.
 */

import { isStoreOnly } from "../store/store-only.ts";
import { resolveConfiguredStoreRoot } from "../store/store-paths.ts";

/** The warning sink policy asks its callers to supply. */
export type PermissionWarningSink = (path: string, field: string, message: string) => void;

/** One fresh writer with its own memory, for a caller that isolates its scope. */
export function createPermissionWarningWriter(): PermissionWarningSink {
  const written = new Set<string>();
  return (path, field, message) => {
    const key = `${path}\u0000${field}\u0000${message}`;
    if (written.has(key)) return;
    written.add(key);
    process.stderr.write(`warning: ${path}: ${field}: ${message}\n`);
  };
}

const writers = new Map<string, PermissionWarningSink>();

/** The one writer of `scope`: every call for that scope returns the same sink. */
export function permissionWarningWriterFor(scope: string): PermissionWarningSink {
  const existing = writers.get(scope);
  if (existing !== undefined) return existing;
  const created = createPermissionWarningWriter();
  writers.set(scope, created);
  return created;
}

/**
 * The scope a permissions read works in: the vault root on an unswitched
 * machine that has one, otherwise the store root the configuration names.
 */
export function permissionWarningScope(vault: string | null, configPath?: string | null): string {
  const config = typeof configPath === "string" && configPath !== "" ? configPath : undefined;
  if (vault !== null && (config === undefined || !isStoreOnly({ vault, configPath: config }))) {
    return vault;
  }
  if (config !== undefined) {
    try {
      return resolveConfiguredStoreRoot(config).root;
    } catch {
      // A configuration whose store root cannot be resolved still has a
      // scope: the vault it names, or the configuration path itself.
    }
  }
  return vault ?? config ?? "";
}

/**
 * The writer of the store scope a permissions read of this machine works
 * on. The scope is resolved when the first warning arrives, so a caller
 * that passes the sink and meets no warning reads nothing for it.
 */
export function permissionWarningSinkFor(
  vault: string | null,
  configPath?: string | null,
): PermissionWarningSink {
  let writer: PermissionWarningSink | undefined;
  return (path, field, message) => {
    writer ??= permissionWarningWriterFor(permissionWarningScope(vault, configPath));
    writer(path, field, message);
  };
}
