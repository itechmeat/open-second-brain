/**
 * Project vault pointers (Workspace Insight Suite, t_1375e69f).
 *
 * A `.o2b-vault.json` pointer file links any project directory - a repo,
 * a monorepo package, a sibling worktree - to its owning vault, so every
 * command launched from that directory resolves the right Brain without
 * copying vault files or pasting prompt snippets. `resolveVault` consults
 * `resolvePointerVault` of the paths door after the `VAULT_DIR` env override and
 * before the profile/config chain, and follows a pointer only where the
 * registry below holds the same link: the file is part of the project, so
 * one that came with a project somebody else wrote decides nothing.
 *
 * A linked-projects registry (`projects.json` beside the config file,
 * mirroring the `profiles.json` conventions: stable key order, atomic
 * writes, tolerant reads) lets `o2b brain project list|status` inspect
 * and repair every link without scanning the filesystem.
 *
 * A pointer is read only as a regular file of at most
 * `VAULT_POINTER_MAX_BYTES` that is itself no link, opened without
 * waiting (`readOwnRegularFile`): a FIFO, a socket, a device, a folder or
 * a link at its name is no pointer there, and the walk goes on to the
 * parent, so a working folder can never hold a read (the end-of-turn
 * check of the Stop hook resolves the vault through it). A regular file
 * over the cap is a malformed pointer.
 */

import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

import { atomicWriteFileSync } from "../../fs-atomic.ts";
import { isDir as isDirectory } from "../../fs-utils.ts";

// The pointer read side (the file name, the probe, the walk, the
// resolution of the vault it names) lives in the kernel paths module
// (`core/paths/vault-pointer.ts`); readers take it from the paths door.
// The writers of the pointer and of the registry stay here.
import {
  projectsRegistryPath,
  readProjectsRegistry,
  readVaultPointer,
  refuseBroadRoot,
  requirePlatformDirsEnv,
  VAULT_POINTER_FILE,
  type ProjectsRegistry,
  type RootMachine,
} from "../../paths/index.ts";

function assertNotInsideVault(projectDir: string, vault: string): void {
  const project = resolve(projectDir);
  const vaultAbs = resolve(vault);
  if (project === vaultAbs || project.startsWith(vaultAbs + sep)) {
    throw new Error(
      `project directory is inside the vault it would point at (${vaultAbs}); ` +
        "a vault never needs a pointer to itself",
    );
  }
}

/**
 * Write (or overwrite) the pointer file linking a project to a vault. A
 * folder that is no vault (`refuseBroadRoot`) is refused as either, unless
 * it is in use as that already.
 */
export function writeVaultPointer(
  projectDir: string,
  vault: string,
  machine: RootMachine,
  opts: { now?: Date } = {},
): string {
  requirePlatformDirsEnv(machine?.dirs, "writeVaultPointer");
  if (!isDirectory(projectDir)) {
    throw new Error(`project directory does not exist: ${projectDir}`);
  }
  if (!isDirectory(vault)) {
    throw new Error(`vault directory does not exist: ${vault}`);
  }
  assertNotInsideVault(projectDir, vault);
  refuseBroadRoot(vault, machine);
  refuseBroadRoot(projectDir, machine, "project");
  const path = join(resolve(projectDir), VAULT_POINTER_FILE);
  const linkedAt = (opts.now ?? new Date()).toISOString();
  // A project name the operator wrote into the pointer stays across a re-link.
  const named = readVaultPointer(resolve(projectDir))?.pointer?.project ?? null;
  atomicWriteFileSync(
    path,
    JSON.stringify(
      { vault: resolve(vault), linked_at: linkedAt, ...(named !== null ? { project: named } : {}) },
      null,
      2,
    ) + "\n",
  );
  return path;
}

/**
 * Put `bytes` back as the pointer file of this directory, as they stood
 * before a link that failed. They are not chosen anew, so nothing is judged.
 */
export function restoreVaultPointer(projectDir: string, bytes: Uint8Array): void {
  atomicWriteFileSync(join(resolve(projectDir), VAULT_POINTER_FILE), bytes);
}

/** Delete the pointer file in this directory. Returns false when absent. */
export function removeVaultPointer(projectDir: string): boolean {
  const path = join(resolve(projectDir), VAULT_POINTER_FILE);
  if (!existsSync(path)) return false;
  rmSync(path);
  return true;
}

// ── Linked-projects registry ────────────────────────────────────────────────

export interface LinkedProject {
  readonly path: string;
  readonly vault: string;
}

export type LinkedPointerState = "ok" | "missing" | "malformed" | "mismatch";

export interface LinkedProjectStatus extends LinkedProject {
  readonly pointer: LinkedPointerState;
  readonly vaultExists: boolean;
}

function saveRegistry(configPath: string, data: ProjectsRegistry): void {
  const path = projectsRegistryPath(configPath);
  mkdirSync(dirname(path), { recursive: true });
  // Stable key order for byte-identical writes under Syncthing.
  const ordered: ProjectsRegistry = {
    projects: Object.fromEntries(
      Object.keys(data.projects)
        .toSorted()
        .map((k) => [k, data.projects[k]!]),
    ),
  };
  atomicWriteFileSync(path, JSON.stringify(ordered, null, 2) + "\n");
}

/** Record (or update) a project link in the registry. */
export function registerLinkedProject(configPath: string, projectDir: string, vault: string): void {
  const data = readProjectsRegistry(configPath);
  data.projects[resolve(projectDir)] = { vault: resolve(vault) };
  saveRegistry(configPath, data);
}

/** Drop a project link from the registry. Returns false when absent. */
export function unregisterLinkedProject(configPath: string, projectDir: string): boolean {
  const data = readProjectsRegistry(configPath);
  const key = resolve(projectDir);
  if (!(key in data.projects)) return false;
  delete data.projects[key];
  saveRegistry(configPath, data);
  return true;
}

/** Every registered project link, sorted by path. */
export function listLinkedProjects(configPath: string): ReadonlyArray<LinkedProject> {
  const data = readProjectsRegistry(configPath, { tolerateParseError: true });
  return Object.freeze(
    Object.keys(data.projects)
      .toSorted()
      .map((path) => Object.freeze({ path, vault: data.projects[path]!.vault })),
  );
}

/**
 * Health of every registered link: whether the pointer file is present,
 * parseable, and agrees with the registry, and whether the vault it
 * names still exists.
 */
export function linkedProjectsStatus(configPath: string): ReadonlyArray<LinkedProjectStatus> {
  return Object.freeze(
    listLinkedProjects(configPath).map((project) => {
      const probe = readVaultPointer(project.path);
      let pointer: LinkedPointerState;
      if (probe === null) pointer = "missing";
      else if (probe.pointer === null) pointer = "malformed";
      else if (resolve(probe.pointer.vault) !== resolve(project.vault)) pointer = "mismatch";
      else pointer = "ok";
      return Object.freeze({
        path: project.path,
        vault: project.vault,
        pointer,
        vaultExists: isDirectory(project.vault),
      });
    }),
  );
}
