/**
 * A strict unified-diff applier for the store migration fault proofs. The
 * parser, closure walker and hunk applier are the ones of the store-append
 * protocol (`../store-append/tree-patch.ts`); this module adds the optional
 * patch so a clean staged copy can be checked without a patch and keeps the
 * disposable directory named for this protocol. The copy is removed on every
 * outcome.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  applyHunks,
  assertImportsInside,
  checkRepositoryPath,
  parseUnifiedDiff,
  PatchError,
  sourceClosure,
} from "../store-append/tree-patch.ts";

export { PatchError, parseUnifiedDiff };

const ROOT_FILES = ["package.json"] as const;
const PACKAGES = "node_modules";
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;

/** A staged copy: its root and the repository paths it holds. */
export interface StagedTree {
  readonly root: string;
  readonly files: ReadonlySet<string>;
  path(repositoryPath: string): string;
}

/** What to stage and how to patch it. */
export interface PatchedTreeOptions {
  readonly checkout: string;
  readonly entries: ReadonlyArray<string>;
  readonly resources?: ReadonlyArray<string>;
  /** The unified diff to apply to the copy, or absent for an unpatched copy. */
  readonly patch?: string;
  readonly parent?: string;
}

/**
 * Stage the closure of `options.entries` with the resources in a fresh
 * directory, apply the patch to the copy, check every import of the copy,
 * then run `use`. The directory is removed on every outcome, a refusal and
 * a throw from `use` included.
 */
export async function withPatchedTree<T>(
  options: PatchedTreeOptions,
  use: (tree: StagedTree) => T | Promise<T>,
): Promise<T> {
  const patches = options.patch === undefined ? [] : parseUnifiedDiff(options.patch);
  const root = mkdtempSync(join(options.parent ?? tmpdir(), "o2b-store-migration-tree-"));
  const link = join(root, PACKAGES);
  try {
    const closure = sourceClosure(options.checkout, options.entries);
    const resources = (options.resources ?? []).map((r) => checkRepositoryPath(r, "the resource"));
    const files = new Set([...closure, ...resources]);
    const tree: StagedTree = { root, files, path: (p) => join(root, ...p.split("/")) };
    for (const path of files) {
      const from = join(options.checkout, ...path.split("/"));
      if (!existsSync(from)) throw new PatchError(`${path} is no file of the checkout`);
      mkdirSync(dirname(tree.path(path)), { recursive: true });
      copyFileSync(from, tree.path(path));
    }
    for (const file of ROOT_FILES) copyFileSync(join(options.checkout, file), join(root, file));
    symlinkSync(join(options.checkout, PACKAGES), link, "junction");
    for (const patch of patches) {
      if (!files.has(patch.path)) {
        throw new PatchError(`the patch names ${patch.path}, which the copy does not hold`);
      }
      writeFileSync(
        tree.path(patch.path),
        applyHunks(readFileSync(tree.path(patch.path), "utf8"), patch),
      );
    }
    assertImportsInside(tree);
    return await use(tree);
  } finally {
    // The link goes first and alone, so the removal never walks into the checkout's packages.
    rmSync(link, { force: true });
    rmSync(root, REMOVE_TREE);
  }
}
