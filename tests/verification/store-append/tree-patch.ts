/**
 * A strict, portable unified-diff applier for disposable source trees
 * (design decision 6 of the change `store-door`). A seeded fault is a
 * patch of repository files; it is applied only to a fresh copy that holds
 * the complete transitive closure of relative imports of the files it
 * needs, at their repository paths, with the resources they read beside
 * them and the checkout's packages linked in, so every relative import of
 * the copy resolves inside the copy. The checkout is only read.
 *
 * Refused, each before anything runs: a patch path that is absolute, has
 * a drive, a backslash, an empty, `.` or `..` component, or differs
 * between its two headers; a hunk whose counts do not match its lines,
 * that overlaps or precedes the one before it, or whose context does not
 * stand exactly at its line; a target the copy does not hold; a relative
 * import, before or after the patch, that resolves outside the copy or
 * to no file of it. No patch executable is used. The copy is removed on
 * every outcome.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import ts from "typescript-api";

/** A refusal of a patch, a closure or a staged tree. */
export class PatchError extends Error {}

const DRIVE = /^[A-Za-z]:/;
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const SOURCE_EXTENSIONS = [".ts", ".tsx", ".js", ".mjs"] as const;
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;
/** What the copy needs from the checkout's root besides the closure. */
const ROOT_FILES = ["package.json"] as const;
const PACKAGES = "node_modules";

/** A repository path: forward slashes, relative, no empty, `.` or `..` component, no drive. */
export function checkRepositoryPath(path: string, what: string): string {
  if (path === "" || path.includes("\\") || path.startsWith("/") || DRIVE.test(path)) {
    throw new PatchError(`${what} ${JSON.stringify(path)} is not a relative repository path`);
  }
  for (const part of path.split("/")) {
    if (part === "" || part === "." || part === "..") {
      throw new PatchError(`${what} ${JSON.stringify(path)} leaves its tree or is not normal`);
    }
  }
  return path;
}

/** The repository path of a native path under `root`, or a refusal when it lies outside. */
function repositoryPathOf(root: string, native: string): string {
  const rel = relative(root, native);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel) || DRIVE.test(rel)) {
    throw new PatchError(`${native} lies outside ${root}`);
  }
  return rel.split(sep).join("/");
}

/** The relative specifiers a source text imports or re-exports, dynamic and type positions included. */
export function relativeSpecifiers(text: string): string[] {
  const info = ts.preProcessFile(text, true, true);
  return info.importedFiles
    .map((f) => f.fileName)
    .filter((s) => s.startsWith("./") || s.startsWith("../"));
}

/** The repository path a relative specifier of `from` resolves to under `root`, or a refusal. */
function resolveSpecifier(root: string, from: string, specifier: string): string {
  const target = resolve(join(root, ...from.split("/"), ".."), specifier);
  const path = repositoryPathOf(root, target);
  if (!existsSync(target) || !statSync(target).isFile()) {
    throw new PatchError(`${from} imports ${specifier}, which is no file of ${root}`);
  }
  return path;
}

/** The transitive closure of relative imports of `entries` in the tree at `root`, sorted. */
export function sourceClosure(root: string, entries: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const queue = entries.map((e) => checkRepositoryPath(e, "the entry"));
  while (queue.length > 0) {
    const path = queue.pop()!;
    if (seen.has(path)) continue;
    const native = join(root, ...path.split("/"));
    if (!existsSync(native)) throw new PatchError(`${path} is no file of ${root}`);
    seen.add(path);
    if (!SOURCE_EXTENSIONS.some((ext) => path.endsWith(ext))) continue;
    for (const specifier of relativeSpecifiers(readFileSync(native, "utf8"))) {
      queue.push(resolveSpecifier(root, path, specifier));
    }
  }
  return [...seen].toSorted();
}

interface Hunk {
  readonly oldStart: number;
  readonly lines: ReadonlyArray<string>;
  /** A `\ No newline at end of file` marker followed the hunk's last old line. */
  readonly oldNoEol: boolean;
  /** The marker followed the hunk's last new line. */
  readonly newNoEol: boolean;
}

/** One file of a patch and its hunks. */
export interface FilePatch {
  readonly path: string;
  readonly hunks: ReadonlyArray<Hunk>;
}

/** A line that starts the next file of a multi-file diff (`git diff` writes them before its headers). */
function fileMetadata(line: string): boolean {
  return line.startsWith("diff ") || line.startsWith("index ");
}

/** The files and hunks of a unified diff, every path and count checked. */
export function parseUnifiedDiff(text: string): FilePatch[] {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  const files: FilePatch[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.startsWith("--- ")) {
      if (fileMetadata(line)) {
        i += 1;
        continue;
      }
      throw new PatchError(`an unexpected patch line: ${line}`);
    }
    const next = lines[i + 1];
    if (next === undefined || !next.startsWith("+++ ")) {
      throw new PatchError(`the header ${line} has no +++ line`);
    }
    const old = line.slice(4).split("\t")[0]!;
    const neu = next.slice(4).split("\t")[0]!;
    if (!old.startsWith("a/") || !neu.startsWith("b/")) {
      throw new PatchError(`the headers ${old} and ${neu} are not a/ and b/ paths`);
    }
    const path = checkRepositoryPath(old.slice(2), "the patch path");
    if (neu.slice(2) !== path) throw new PatchError(`the headers name ${path} and ${neu.slice(2)}`);
    i += 2;
    const hunks: Hunk[] = [];
    while (i < lines.length && !lines[i]!.startsWith("--- ") && !fileMetadata(lines[i]!)) {
      const head = HUNK.exec(lines[i]!);
      if (head === null) throw new PatchError(`an unexpected patch line: ${lines[i]}`);
      const oldCount = head[2] === undefined ? 1 : Number(head[2]);
      const newCount = head[4] === undefined ? 1 : Number(head[4]);
      const body: string[] = [];
      i += 1;
      let olds = 0;
      let news = 0;
      let oldNoEol = false;
      let newNoEol = false;
      // A marker names the side of the line before it: a context line ends both files.
      const marker = (): void => {
        const kind = body.at(-1)?.[0];
        if (kind === undefined)
          throw new PatchError(`the hunk at line ${head[1]} of ${path} starts with a marker`);
        if (kind !== "+") oldNoEol = true;
        if (kind !== "-") newNoEol = true;
        i += 1;
      };
      while (i < lines.length && (olds < oldCount || news < newCount)) {
        const l = lines[i]!;
        if (l.startsWith("\\")) {
          marker();
          continue;
        }
        const kind = l[0];
        if (kind !== " " && kind !== "-" && kind !== "+") {
          throw new PatchError(`the hunk at line ${head[1]} of ${path} ends early`);
        }
        // The marker must follow the last line of its side in the hunk: a
        // context or `-` line after `oldNoEol`, or a context or `+` line
        // after `newNoEol`, would put the marked end of the file in the
        // middle of it.
        if (oldNoEol && (kind === " " || kind === "-")) {
          throw new PatchError(
            `the hunk at line ${head[1]} of ${path} has a marker before the last line of its old side`,
          );
        }
        if (newNoEol && (kind === " " || kind === "+")) {
          throw new PatchError(
            `the hunk at line ${head[1]} of ${path} has a marker before the last line of its new side`,
          );
        }
        if (kind !== "+") olds += 1;
        if (kind !== "-") news += 1;
        body.push(l);
        i += 1;
      }
      while (i < lines.length && lines[i]!.startsWith("\\")) marker();
      if (olds !== oldCount || news !== newCount) {
        throw new PatchError(`the hunk at line ${head[1]} of ${path} does not match its counts`);
      }
      const start = Number(head[1]);
      const previous = hunks.at(-1);
      if (previous !== undefined) {
        const end = previous.oldStart + previous.lines.filter((l) => !l.startsWith("+")).length;
        if (start < end) throw new PatchError(`the hunks of ${path} overlap or are out of order`);
      }
      hunks.push({ oldStart: start, lines: body, oldNoEol, newNoEol });
    }
    if (hunks.length === 0) throw new PatchError(`the patch of ${path} has no hunk`);
    // The end of the file can only be marked in its last hunk.
    if (hunks.slice(0, -1).some((h) => h.oldNoEol || h.newNoEol)) {
      throw new PatchError(`a marker in ${path} is not in its last hunk`);
    }
    if (files.some((f) => f.path === path)) throw new PatchError(`${path} is patched twice`);
    files.push({ path, hunks });
  }
  if (files.length === 0) throw new PatchError("the patch names no file");
  return files;
}

/** `original` with the hunks applied; each hunk's context must stand exactly at its line. */
export function applyHunks(original: string, file: FilePatch): string {
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  // The lines without the final newline, which the markers decide apart.
  const endsWithEol = original === "" || original.endsWith(eol);
  const lines = original === "" ? [] : original.split(eol);
  if (original.endsWith(eol)) lines.pop();
  const oldNoEol = file.hunks.some((h) => h.oldNoEol);
  if (oldNoEol && endsWithEol) {
    throw new PatchError(`the patch of ${file.path} does not match the end of the file`);
  }
  let shift = 0;
  for (const hunk of file.hunks) {
    const before = hunk.lines.filter((l) => !l.startsWith("+")).map((l) => l.slice(1));
    const after = hunk.lines.filter((l) => !l.startsWith("-")).map((l) => l.slice(1));
    const at = (before.length === 0 ? hunk.oldStart : hunk.oldStart - 1) + shift;
    if (
      at < 0 ||
      at + before.length > lines.length ||
      !before.every((b, k) => lines[at + k] === b)
    ) {
      throw new PatchError(`the hunk at line ${hunk.oldStart} of ${file.path} does not match`);
    }
    // The marked old line is the file's last line.
    if (hunk.oldNoEol && at + before.length !== lines.length) {
      throw new PatchError(
        `the hunk at line ${hunk.oldStart} of ${file.path} marks the old end of the file before its last line`,
      );
    }
    lines.splice(at, before.length, ...after);
    // The marked new lines end at the last line of the result.
    if (hunk.newNoEol && at + after.length !== lines.length) {
      throw new PatchError(
        `the hunk at line ${hunk.oldStart} of ${file.path} marks the new end of the file before its last line`,
      );
    }
    shift += after.length - before.length;
  }
  // The new file ends without a newline only where a marker says so; a
  // patch that marks only the old end gives the new file one.
  const newNoEol = file.hunks.some((h) => h.newNoEol);
  const newEndsWithEol = newNoEol ? false : oldNoEol ? true : endsWithEol;
  return lines.join(eol) + (newEndsWithEol && lines.length > 0 ? eol : "");
}

/** A staged copy: its root and the repository paths it holds. */
export interface StagedTree {
  readonly root: string;
  readonly files: ReadonlySet<string>;
  /** The native path of a repository path of the copy. */
  path(repositoryPath: string): string;
}

/** What to stage and how to patch it. */
export interface PatchedTreeOptions {
  /** The checkout the copy is taken from. */
  readonly checkout: string;
  /** Repository paths whose closure the copy holds. */
  readonly entries: ReadonlyArray<string>;
  /** Repository paths of files the code reads at run time (for example `src/core/store/FORMAT.md`). */
  readonly resources?: ReadonlyArray<string>;
  /** The unified diff to apply to the copy. */
  readonly patch: string;
  /** Where the disposable directory is made; the system temp directory by default. */
  readonly parent?: string;
}

/** Every relative import of every source file of the copy resolves to a file of the copy. */
export function assertImportsInside(tree: StagedTree): void {
  for (const path of tree.files) {
    if (!SOURCE_EXTENSIONS.some((ext) => path.endsWith(ext))) continue;
    for (const specifier of relativeSpecifiers(readFileSync(tree.path(path), "utf8"))) {
      const target = resolveSpecifier(tree.root, path, specifier);
      if (!tree.files.has(target)) {
        throw new PatchError(`${path} imports ${specifier}, which the copy does not hold`);
      }
    }
  }
}

/**
 * Stage the closure of `options.entries` with the resources in a fresh
 * directory, apply the patch to the copy, check every import of the copy,
 * then run `use`. The directory is removed on every outcome, a refusal
 * and a throw from `use` included.
 */
export async function withPatchedTree<T>(
  options: PatchedTreeOptions,
  use: (tree: StagedTree) => T | Promise<T>,
): Promise<T> {
  const patches = parseUnifiedDiff(options.patch);
  const root = mkdtempSync(join(options.parent ?? tmpdir(), "o2b-store-append-tree-"));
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
