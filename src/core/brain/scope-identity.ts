/**
 * Server-resolved scope identity for the scoped operator rules
 * (`scoped-rules.ts`).
 *
 * Every axis is derived from a fact the caller cannot name:
 *
 *   - project: the directory holding the nearest `.o2b-vault.json`
 *     pointer that names the serving vault, where this machine holds the
 *     link `o2b brain project link` made;
 *   - harness: the launch-time `o2b mcp --harness` option written by the
 *     packager or installer, else the install target (`--host-target`);
 *   - host: the device id, never the host name (not stable, not unique,
 *     and host names must not reach public text).
 *
 * Never `clientInfo`, never a tool argument, never page frontmatter.
 */

import { basename } from "node:path";

import { linkedPointersAbove, type HarnessId } from "../paths/index.ts";
import { scopedRuleKey } from "../text/index.ts";

/**
 * Project key of a workspace directory: the basename of the directory
 * that holds the nearest pointer naming the serving vault, keyed by
 * `scopedRuleKey`. A pointer that names another vault, is malformed, or
 * that nobody linked here does not count and does not stop the walk: a
 * repository, cloned inside a linked project or not, cannot choose or
 * suppress a project's scope with a committed pointer. `null` for a null
 * directory or when no linked pointer up the tree names the serving vault
 * (fail closed). The links are the ones recorded beside `configPaths`
 * (`linkConfigPaths` of the paths door).
 */
export function resolveProjectScope(
  workspaceDir: string | null,
  servingVault: string,
  configPaths: ReadonlyArray<string>,
): string | null {
  if (workspaceDir === null) return null;
  const [nearest] = linkedPointersAbove(workspaceDir, servingVault, configPaths);
  return nearest === undefined ? null : scopedRuleKey(basename(nearest.dir));
}

/** Whether `dir` lies in a folder linked to any vault in the registries beside `configPaths`. */
export function inLinkedFolder(dir: string, configPaths: ReadonlyArray<string>): boolean {
  return linkedPointersAbove(dir, null, configPaths).length > 0;
}

export interface HostScope {
  /** The device id as a scoped-rule key, or `null` when there is none. */
  readonly host: string | null;
  /** True when the device id could not be read (the config is unreadable). */
  readonly unreadable: boolean;
}

/**
 * What the host caller resolved for the device id: the id itself, or
 * the fact that the config could not be read. The resolution (which may
 * mint and persist an id) is the host reader's; this module only keys
 * the answer it hands over.
 */
export type HostDeviceInput =
  | { readonly kind: "resolved"; readonly deviceId: string }
  | { readonly kind: "unreadable" };

/**
 * Host key from the handed-over device resolution. The empty id is the
 * operator's explicit opt-out and is silent; an unreadable config is
 * reported through `unreadable` so the reader can say host-scoped rules
 * were not applied.
 */
export function resolveHostScope(input: HostDeviceInput): HostScope {
  if (input === null || typeof input !== "object" || !("kind" in input)) {
    throw new TypeError("resolveHostScope requires a HostDeviceInput from the caller");
  }
  if (input.kind === "unreadable") return Object.freeze({ host: null, unreadable: true });
  if (input.kind !== "resolved" || typeof input.deviceId !== "string") {
    throw new TypeError("resolveHostScope requires a HostDeviceInput from the caller");
  }
  if (input.deviceId === "") return Object.freeze({ host: null, unreadable: false });
  return Object.freeze({ host: scopedRuleKey(input.deviceId), unreadable: false });
}

/** The `--harness` value, else the install target, else `null`. */
export function resolveHarnessScope(
  harness: HarnessId | undefined,
  hostTarget: HarnessId | undefined,
): HarnessId | null {
  return harness ?? hostTarget ?? null;
}
