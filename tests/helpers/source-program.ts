/**
 * Compiler programs over the product source for the door tests, and the
 * one place that says what such a program reads: files below `src/`, the
 * manifest the source imports, the case files a test writes outside the
 * repository, and installed packages. A program that reaches any other
 * file of the repository is refused by name, so a test built on this
 * module depends on `src/` and not on the rest of the tree.
 */
import { realpathSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import ts from "typescript-api";

const TSCONFIG = join(import.meta.dir, "..", "..", "tsconfig.json");
const SOURCE = join(import.meta.dir, "..", "..", "src");
const MANIFEST = join(import.meta.dir, "..", "..", "package.json");
const SOURCE_PREFIX = "src/";

/** Options that name a path, which would be read from the configuration's own folder. */
const PATH_OPTIONS = ["baseUrl", "paths", "rootDir", "rootDirs", "typeRoots", "outDir"] as const;

/** The compiler options of the project, without the file list its `include` names. */
function projectOptions(): ts.CompilerOptions {
  const read = ts.readConfigFile(TSCONFIG, ts.sys.readFile);
  const json = (read.config as { compilerOptions?: Record<string, unknown> }).compilerOptions ?? {};
  const named = PATH_OPTIONS.filter((option) => option in json);
  if (named.length > 0) throw new Error(`tsconfig.json: ${named.join(", ")} needs a base folder`);
  const { options, errors } = ts.convertCompilerOptionsFromJson(json, ".", TSCONFIG);
  if (errors.length > 0) throw new Error(`tsconfig.json: ${errors[0]!.code}`);
  return options;
}

/** The absolute path of `path`, a repository path below `src/`. */
export function sourcePath(path: string): string {
  if (!path.startsWith(SOURCE_PREFIX) || path.split("/").includes(".."))
    throw new Error(`${path} is not below ${SOURCE_PREFIX}`);
  return join(SOURCE, path.slice(SOURCE_PREFIX.length));
}

/** A program over `files`, each below `src/` or outside the repository. */
export function sourceProgram(files: ReadonlyArray<string>): ts.Program {
  const program = ts.createProgram([...files], projectOptions());
  const source = realpathSync(SOURCE);
  const manifest = realpathSync(MANIFEST);
  for (const { fileName } of program.getSourceFiles()) {
    const inside = relative(source, fileName).split(sep);
    // Below `src/`, in a package, the manifest, or not in the repository at all.
    if (inside[0] !== ".." || inside.includes("node_modules") || resolve(fileName) === manifest)
      continue;
    if (inside[1] !== "..") throw new Error(`${fileName} is not a file this program may read`);
  }
  return program;
}
