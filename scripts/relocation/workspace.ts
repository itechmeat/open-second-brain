/**
 * The file system as the relocation tool sees it.
 *
 * Paths are matched against directory listings by exact string, so a
 * plan path that differs from the tree by letter case is absent also
 * where the file system ignores letter case. No symbolic link is
 * followed. Every change is first made in memory; a real run replays
 * the recorded writes and deletions in order, so a dry run and a real
 * run compute the same result.
 */

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
  type Dirent,
} from "node:fs";
import { join } from "node:path";

import { compareCodeUnits, SHIM_MARKER } from "./types.ts";

/** What lies at a path: nothing, a regular file, or anything else. */
export type EntryKind = "absent" | "file" | "obstructed";

const MISSING_CODES: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);

/** What a removal reports for a directory that still holds an entry. */
const NOT_EMPTY_CODES: ReadonlySet<string> = new Set(["ENOTEMPTY", "EEXIST"]);

/** One recorded change, replayed in order by a real run. */
export type Operation =
  | { readonly kind: "write"; readonly path: string; readonly bytes: Uint8Array }
  | { readonly kind: "delete"; readonly path: string };

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

/** The text of bytes that are valid UTF-8 without NUL, or `null`. */
export function textOf(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

/** The UTF-8 bytes of a string. */
export function bytesOf(text: string): Uint8Array {
  return encoder.encode(text);
}

/** Whether bytes start with the shim marker. */
export function isShimBytes(bytes: Uint8Array): boolean {
  const marker = bytesOf(SHIM_MARKER);
  if (bytes.length < marker.length) return false;
  return marker.every((byte, index) => bytes[index] === byte);
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => b[index] === byte);
}

function nativePath(root: string, path: string): string {
  return path === "" ? root : join(root, ...path.split("/"));
}

/** Every directory a path stands in, from the top one down to the one that holds it. */
function directoriesOf(path: string): string[] {
  const directories: string[] = [];
  for (let slash = path.indexOf("/"); slash >= 0; slash = path.indexOf("/", slash + 1)) {
    directories.push(path.slice(0, slash));
  }
  return directories;
}

/** A view of a tree with in-memory changes on top. */
export class Workspace {
  private readonly listings = new Map<string, Dirent[] | null>();
  private readonly overlay = new Map<string, Uint8Array | null>();
  private readonly diskCache = new Map<string, Uint8Array>();
  readonly operations: Operation[] = [];

  constructor(readonly root: string) {}

  private listing(dir: string): Dirent[] | null {
    if (!this.listings.has(dir)) {
      try {
        this.listings.set(dir, readdirSync(nativePath(this.root, dir), { withFileTypes: true }));
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === undefined || !MISSING_CODES.has(code)) throw error;
        this.listings.set(dir, null);
      }
    }
    return this.listings.get(dir)!;
  }

  /**
   * What lies at `path` on disk. With `caseAliasObstructs`, a component
   * that matches an entry only when letter case is ignored makes the
   * path obstructed instead of absent.
   */
  diskKind(path: string, caseAliasObstructs = false): EntryKind {
    const parts = path.split("/");
    let dir = "";
    for (const [index, part] of parts.entries()) {
      const entries = this.listing(dir);
      if (entries === null) return "absent";
      const entry = entries.find((candidate) => candidate.name === part);
      if (entry === undefined) {
        const folded = part.toLowerCase();
        const alias = entries.some((candidate) => candidate.name.toLowerCase() === folded);
        return alias && caseAliasObstructs ? "obstructed" : "absent";
      }
      const last = index === parts.length - 1;
      if (last) return entry.isFile() ? "file" : "obstructed";
      if (!entry.isDirectory()) return "obstructed";
      dir = dir === "" ? part : `${dir}/${part}`;
    }
    return "absent";
  }

  /** What lies at `path` with the in-memory changes applied. */
  kind(path: string, caseAliasObstructs = false): EntryKind {
    if (this.overlay.has(path)) return this.overlay.get(path) === null ? "absent" : "file";
    return this.diskKind(path, caseAliasObstructs);
  }

  private diskBytes(path: string): Uint8Array {
    let bytes = this.diskCache.get(path);
    if (bytes === undefined) {
      bytes = new Uint8Array(readFileSync(nativePath(this.root, path)));
      this.diskCache.set(path, bytes);
    }
    return bytes;
  }

  /** The bytes of a regular file, or `null` when there is none. */
  read(path: string): Uint8Array | null {
    if (this.overlay.has(path)) return this.overlay.get(path)!;
    return this.diskKind(path) === "file" ? this.diskBytes(path) : null;
  }

  /** The bytes of `path` before any in-memory change, or `null`. */
  original(path: string): Uint8Array | null {
    return this.diskKind(path) === "file" ? this.diskBytes(path) : null;
  }

  /** Record a write; a write that changes nothing is not recorded. */
  write(path: string, bytes: Uint8Array): boolean {
    const current = this.read(path);
    if (current !== null && sameBytes(current, bytes)) return false;
    this.overlay.set(path, bytes);
    this.operations.push({ kind: "write", path, bytes });
    return true;
  }

  /** Record a deletion of a regular file. */
  delete(path: string): void {
    if (this.read(path) === null) return;
    this.overlay.set(path, null);
    this.operations.push({ kind: "delete", path });
  }

  /** Paths created by the in-memory changes (absent before, a file now). */
  createdPaths(): string[] {
    return [...this.overlay.entries()]
      .filter(([path, bytes]) => bytes !== null && this.original(path) === null)
      .map(([path]) => path);
  }

  /** Paths deleted by the in-memory changes. */
  removedPaths(): string[] {
    return [...this.overlay.entries()]
      .filter(([path, bytes]) => bytes === null && this.original(path) !== null)
      .map(([path]) => path);
  }

  /** Paths whose final bytes differ from the bytes on disk. */
  changedPaths(): string[] {
    return [...this.overlay.entries()]
      .filter(([path, bytes]) => {
        const before = this.original(path);
        if (bytes === null || before === null) return bytes !== before;
        return !sameBytes(before, bytes);
      })
      .map(([path]) => path);
  }

  /** Files created in memory, for listings that must include them. */
  overlayFiles(): string[] {
    return [...this.overlay.entries()].filter(([, bytes]) => bytes !== null).map(([p]) => p);
  }

  /** Whether `path` is deleted in memory. */
  isDeleted(path: string): boolean {
    return this.overlay.has(path) && this.overlay.get(path) === null;
  }

  /**
   * The directories the recorded deletions leave empty, deepest first:
   * each directory a deleted file stands in whose every entry is a file
   * the run deletes or a directory of the same kind, up to the top
   * directory of the deleted path, which is never taken. A directory that
   * holds any other entry, or that was empty before the run, stays, and
   * so do the directories above it.
   */
  emptiedDirectories(): string[] {
    const deleted = new Set(this.removedPaths());
    // A directory a created file stands in holds a file after the run; a
    // directory a deleted file stands in is one the run may empty.
    const occupied = new Set(this.createdPaths().flatMap(directoriesOf));
    const vacated = new Set([...deleted].flatMap(directoriesOf));
    const emptied = new Set<string>();
    const prune = (dir: string): boolean => {
      if (emptied.has(dir)) return true;
      // The top directory of a deleted path stays, whatever it holds.
      if (!dir.includes("/") || occupied.has(dir) || !vacated.has(dir)) return false;
      for (const entry of this.listing(dir) ?? []) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory() ? !prune(path) : !deleted.has(path)) return false;
      }
      emptied.add(dir);
      return true;
    };
    for (const dir of vacated) prune(dir);
    return [...emptied].toSorted(
      (a, b) => b.split("/").length - a.split("/").length || compareCodeUnits(a, b),
    );
  }

  /**
   * Remove the given directories from disk, in the order given, and
   * return the ones removed: a directory that is not empty or no longer
   * stands stays, and so do the ones above it. Any other failure is
   * raised.
   */
  removeDirectories(directories: ReadonlyArray<string>): string[] {
    const removed: string[] = [];
    for (const dir of directories) {
      try {
        rmdirSync(nativePath(this.root, dir));
        removed.push(dir);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === undefined || !(NOT_EMPTY_CODES.has(code) || MISSING_CODES.has(code))) {
          throw error;
        }
      }
    }
    return removed;
  }

  /** Replay the recorded operations on disk, in the order they were recorded. */
  apply(): void {
    for (const operation of this.operations) {
      const target = nativePath(this.root, operation.path);
      if (operation.kind === "write") {
        const parent = operation.path.includes("/")
          ? operation.path.slice(0, operation.path.lastIndexOf("/"))
          : "";
        mkdirSync(nativePath(this.root, parent), { recursive: true });
        writeFileSync(target, operation.bytes);
      } else {
        rmSync(target);
      }
    }
  }
}
