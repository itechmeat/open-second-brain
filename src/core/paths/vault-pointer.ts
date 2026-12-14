/**
 * Reading the vault pointer: the `.o2b-vault.json` file an operator
 * writes into a project folder to link it to a vault, and the walk up
 * the tree that finds the nearest one.
 *
 * This is the read side only, and it sits in the paths module because
 * the project identity (`brain/project-identity.ts`) and the scope
 * identity (`brain/scope-identity.ts`) both resolve a folder's project
 * through it. The writer and the linked-projects registry stay with the
 * portability module (`brain/portability/pointer.ts`), which re-exports
 * these names so every importer keeps its path. Nothing here writes.
 */

import { dirname, join, resolve } from "node:path";

import { isOwnRegularFile, readOwnRegularFile } from "../fs/index.ts";

export const VAULT_POINTER_FILE = ".o2b-vault.json";

/** The largest pointer file read; a pointer is about a hundred bytes. */
export const VAULT_POINTER_MAX_BYTES = 64 * 1024;

export interface VaultPointer {
  readonly vault: string;
  readonly linkedAt: string | null;
  /**
   * The project's name the operator wrote into the pointer by hand (a
   * monorepo package, an alias), or `null`: the linked folder's own name
   * names the project then.
   */
  readonly project: string | null;
}

export interface PointerProbe {
  /** Pointer file location. */
  readonly path: string;
  /** Directory that contains the pointer file. */
  readonly dir: string;
  /** Parsed pointer, or null when the file is malformed. */
  readonly pointer: VaultPointer | null;
  /** Malformation reason, or null when the pointer parsed cleanly. */
  readonly error: string | null;
}

function probeAt(dir: string): PointerProbe | null {
  const path = join(dir, VAULT_POINTER_FILE);
  // Only a regular file that is no link: anything else at the name is no pointer here.
  if (!isOwnRegularFile(path)) return null;
  const text = readOwnRegularFile(path, VAULT_POINTER_MAX_BYTES, { whole: true });
  if (text === null) {
    return Object.freeze({
      path,
      dir,
      pointer: null,
      error: `pointer cannot be read whole within ${VAULT_POINTER_MAX_BYTES} bytes`,
    });
  }
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    const vault = raw["vault"];
    if (typeof vault !== "string" || vault.trim() === "") {
      return Object.freeze({ path, dir, pointer: null, error: "pointer has no vault field" });
    }
    const linkedAt = typeof raw["linked_at"] === "string" ? raw["linked_at"] : null;
    const named = raw["project"];
    const project = typeof named === "string" && named.trim() !== "" ? named.trim() : null;
    return Object.freeze({
      path,
      dir,
      pointer: Object.freeze({ vault, linkedAt, project }),
      error: null,
    });
  } catch (exc) {
    return Object.freeze({
      path,
      dir,
      pointer: null,
      error: `pointer is not valid JSON: ${(exc as Error).message}`,
    });
  }
}

/** Read the pointer file in exactly this directory (no walk-up). */
export function readVaultPointer(projectDir: string): PointerProbe | null {
  return probeAt(resolve(projectDir));
}

/**
 * Walk up from `startDir` to the filesystem root and return the first
 * pointer file found - malformed pointers included (with `error` set),
 * so callers can report them. Null when no pointer exists anywhere up
 * the tree.
 */
export function findVaultPointer(startDir: string): PointerProbe | null {
  let dir = resolve(startDir);
  for (;;) {
    const probe = probeAt(dir);
    if (probe !== null) return probe;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
