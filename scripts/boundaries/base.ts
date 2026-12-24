/**
 * The base a change is compared with: the list of every path of a git
 * revision (the base inventory) and the texts of its files under
 * `boundaries/`. The working tree and the index are never touched, and
 * the sources of the base are read only when a caller asks for them by
 * name (`caller-origins.ts`). Also the staged snapshot: the
 * files of the index written out, which the pre-commit hook gates
 * instead of the working tree.
 *
 * Git is started with an argument list, never through a shell, and its
 * listings are split on NUL so that no path is quoted or escaped.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import { BOUNDARIES_DIR, UNSUPPORTED_ENTRY_DEFECT } from "./store.ts";

export interface BaseSnapshot {
  readonly inventory: ReadonlySet<string>;
  /** The raw text of every file of the base under `boundaries/`, by path. */
  readonly files: ReadonlyMap<string, string>;
  readonly sources: BaseSources;
}

/** The files of the base, read on demand. */
export interface BaseSources {
  /** Whether the base holds other bytes than `bytes` at `path`, or no file there. Reads no text. */
  differs(path: string, bytes: Uint8Array): boolean;
  /** The texts of `paths`, read at once; a file that cannot be read is left out. */
  read(paths: ReadonlyArray<string>): ReadonlyMap<string, string>;
}

const NUL = "\u0000";
const GIT_BUFFER = 512 * 1024 * 1024;
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([".git", "node_modules"]);
/**
 * The tree entry mode of a symbolic link, which the snapshot does not write
 * as a file and does not accept under `boundaries/`.
 */
const SYMLINK_MODE = "120000";
/** The length of an object id of git by SHA-256; any other id is one by SHA-1. */
const SHA256_ID_LENGTH = 64;

function git(
  root: string,
  args: ReadonlyArray<string>,
  input?: string,
  env?: Readonly<Record<string, string>>,
): { ok: boolean; stdout: Buffer } {
  const result = spawnSync("git", args as string[], {
    cwd: root,
    input,
    env: env === undefined ? process.env : { ...process.env, ...env },
    maxBuffer: GIT_BUFFER,
    stdio: ["pipe", "pipe", "pipe"],
  });
  return { ok: result.status === 0 && result.error === undefined, stdout: result.stdout };
}

function splitNul(output: Buffer): string[] {
  return output
    .toString("utf8")
    .split(NUL)
    .filter((part) => part !== "");
}

/** Read the raw bytes of the blobs of `ids` in one `git cat-file --batch` run, in order. */
function readBlobBytes(root: string, ids: ReadonlyArray<string>): Buffer[] | null {
  if (ids.length === 0) return [];
  const result = git(root, ["cat-file", "--batch"], ids.map((id) => `${id}\n`).join(""));
  if (!result.ok) return null;
  const out = result.stdout;
  const blobs: Buffer[] = [];
  let offset = 0;
  for (let index = 0; index < ids.length; index += 1) {
    const headerEnd = out.indexOf(0x0a, offset);
    if (headerEnd < 0) return null;
    const header = out.subarray(offset, headerEnd).toString("utf8").split(" ");
    const size = Number(header[2]);
    if (header[1] !== "blob" || !Number.isSafeInteger(size)) return null;
    blobs.push(out.subarray(headerEnd + 1, headerEnd + 1 + size));
    offset = headerEnd + 1 + size + 1;
  }
  return blobs;
}

/** Read the blobs of `ids` as UTF-8 text, in order. */
function readBlobs(root: string, ids: ReadonlyArray<string>): string[] | null {
  return readBlobBytes(root, ids)?.map((blob) => blob.toString("utf8")) ?? null;
}

/**
 * Write the files of the tree the index of `root` commits to `dir`: the
 * tree comes from `git write-tree` over a copy of the index at `copy`, so
 * intent-to-add paths stay out, skip-worktree paths stay in and the index
 * is never rewritten, and every file holds its raw blob bytes, so no
 * attribute of the working tree converts it. An entry under `boundaries/`
 * that is no regular file (a symbolic link, a submodule) is refused, not
 * left out, and its target is never followed. Gives the usage message of
 * the failure, or null when the files are written.
 */
function writeIndexTree(root: string, dir: string, copy: string): string | null {
  const failed = `--staged: git cannot write the index of ${root}`;
  const indexPath = git(root, ["rev-parse", "--git-path", "index"]);
  if (!indexPath.ok) return failed;
  const index = resolve(root, indexPath.stdout.toString("utf8").trim());
  if (existsSync(index)) copyFileSync(index, copy);
  const tree = git(root, ["write-tree"], undefined, { GIT_INDEX_FILE: copy });
  if (!tree.ok) return failed;
  const listing = git(root, [
    "ls-tree",
    "-r",
    "-z",
    "--full-tree",
    tree.stdout.toString("utf8").trim(),
  ]);
  if (!listing.ok) return failed;
  const files: { path: string; id: string }[] = [];
  const unsupported: string[] = [];
  for (const record of splitNul(listing.stdout)) {
    const tab = record.indexOf("\t");
    const [mode, type, id] = record.slice(0, tab).split(" ");
    const path = record.slice(tab + 1);
    const regular = type === "blob" && mode !== SYMLINK_MODE && id !== undefined;
    if (regular) files.push({ path, id });
    else if (path.startsWith(`${BOUNDARIES_DIR}/`)) unsupported.push(path);
  }
  if (unsupported.length > 0) {
    return unsupported.map((path) => `--staged: ${path} ${UNSUPPORTED_ENTRY_DEFECT}`).join("\n");
  }
  const bytes = readBlobBytes(
    root,
    files.map((file) => file.id),
  );
  if (bytes === null) return failed;
  files.forEach((file, index) => {
    const target = join(dir, ...file.path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes[index]!);
  });
  return null;
}

/** Whether `bytes` are the blob `id` names, computed as git does. */
function isBlob(id: string, bytes: Uint8Array): boolean {
  const hash = createHash(id.length === SHA256_ID_LENGTH ? "sha256" : "sha1");
  return hash.update(`blob ${bytes.byteLength}${NUL}`).update(bytes).digest("hex") === id;
}

/** The files of the git work tree at `root` with the blob ids of `ids`, by path. */
function gitSources(root: string, ids: ReadonlyMap<string, string>): BaseSources {
  return {
    differs: (path, bytes) => {
      const id = ids.get(path);
      return id === undefined || !isBlob(id, bytes);
    },
    read: (paths) => {
      const known = paths.filter((path) => ids.has(path));
      const texts = readBlobs(
        root,
        known.map((path) => ids.get(path)!),
      );
      return new Map(texts === null ? [] : known.map((path, index) => [path, texts[index]!]));
    },
  };
}

/**
 * The snapshot of revision `ref` of the git work tree at `root`, or a
 * usage message when `root` is no git work tree or `ref` names no commit.
 */
export function baseFromGit(root: string, ref: string): BaseSnapshot | { readonly usage: string } {
  const inside = git(root, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok || inside.stdout.toString("utf8").trim() !== "true") {
    return { usage: `--base: ${root} is no git work tree` };
  }
  const commit = git(root, [
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${ref}^{commit}`,
  ]);
  if (!commit.ok) return { usage: `--base: git cannot resolve ${ref} to a commit` };
  const id = commit.stdout.toString("utf8").trim();
  const listing = git(root, ["ls-tree", "-r", "-z", "--full-tree", id]);
  if (!listing.ok) return { usage: `--base: git cannot list ${ref}` };
  const inventory = new Set<string>();
  const ids = new Map<string, string>();
  for (const record of splitNul(listing.stdout)) {
    const tab = record.indexOf("\t");
    const [, type, blobId] = record.slice(0, tab).split(" ");
    const path = record.slice(tab + 1);
    inventory.add(path);
    if (type === "blob" && blobId !== undefined) ids.set(path, blobId);
  }
  const data = [...ids].filter(([path]) => path.startsWith(`${BOUNDARIES_DIR}/`));
  const texts = readBlobs(
    root,
    data.map(([, blobId]) => blobId),
  );
  if (texts === null) return { usage: `--base: git cannot read ${BOUNDARIES_DIR} of ${ref}` };
  return {
    inventory,
    files: new Map(data.map(([path], index) => [path, texts[index]!])),
    sources: gitSources(root, ids),
  };
}

/** The text of `path`, or `null` when the file cannot be read. */
function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function walk(root: string, components: string[], into: Map<string, string | null>): void {
  for (const entry of readdirSync(join(root, ...components), { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) walk(root, [...components, entry.name], into);
    } else if (entry.isFile()) {
      const path = [...components, entry.name];
      into.set(
        path.join("/"),
        path[0] === BOUNDARIES_DIR ? readFileSync(join(root, ...path), "utf8") : null,
      );
    }
  }
}

/**
 * The snapshot of a tree written to a directory: every file below it
 * (`.git` and `node_modules` skipped) and the texts of its files under
 * `boundaries/`. It reads what `baseFromGit` reads from a revision.
 */
export function baseFromDirectory(dir: string): BaseSnapshot {
  const found = new Map<string, string | null>();
  walk(dir, [], found);
  const files = new Map<string, string>();
  for (const [path, text] of found) if (text !== null) files.set(path, text);
  const nativePath = (path: string): string => join(dir, ...path.split("/"));
  const sources: BaseSources = {
    differs: (path, bytes) => {
      if (!found.has(path)) return true;
      try {
        return !readFileSync(nativePath(path)).equals(bytes);
      } catch {
        return true;
      }
    },
    read: (paths) => {
      const texts = new Map<string, string>();
      for (const path of paths) {
        if (!found.has(path)) continue;
        const text = readText(nativePath(path));
        if (text !== null) texts.set(path, text);
      }
      return texts;
    },
  };
  return { inventory: new Set(found.keys()), files, sources };
}

/** The prefix of the directory a staged snapshot is written to, under the git directory. */
export const STAGED_PREFIX = "o2b-boundaries-staged-";
/** The suffix of the copy of the index, beside the snapshot directory. */
const INDEX_COPY_SUFFIX = ".index";

/**
 * Run `use` on the files of the index of the git work tree at `root`
 * (what the next commit would hold, sources and `boundaries/` alike),
 * written to a new directory under the git directory and removed after,
 * or give a usage message when `root` is no git work tree. The working
 * tree and the index are never touched.
 */
export function withStagedTree<T>(
  root: string,
  use: (dir: string) => T,
): { readonly value: T } | { readonly usage: string } {
  const inside = git(root, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok || inside.stdout.toString("utf8").trim() !== "true") {
    return { usage: `--staged: ${root} is no git work tree` };
  }
  const gitDir = git(root, ["rev-parse", "--absolute-git-dir"]);
  if (!gitDir.ok) return { usage: `--staged: git cannot name the git directory of ${root}` };
  const dir = mkdtempSync(join(gitDir.stdout.toString("utf8").trim(), STAGED_PREFIX));
  const indexCopy = `${dir}${INDEX_COPY_SUFFIX}`;
  try {
    const failure = writeIndexTree(root, dir, indexCopy);
    if (failure !== null) return { usage: failure };
    return { value: use(dir) };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    rmSync(indexCopy, { force: true, maxRetries: 5, retryDelay: 100 });
  }
}
