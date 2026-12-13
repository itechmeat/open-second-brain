/**
 * Builds the import graph of the source tree from the files on disk.
 *
 * Every source file with a unit is read and parsed exactly once; the
 * importers outside `src/` are parsed once as well and keep only their
 * edges to source files. What a file holds never makes this throw:
 * extraction errors are returned in `errors`.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

import { collectImports } from "./imports.ts";
import { collectProcessUses } from "./process-uses.ts";
import { resolveSpecifier } from "./resolve.ts";
import { listImporterFiles, listTreeFiles } from "./tree-files.ts";
import {
  compareCodeUnits,
  type EdgeKind,
  type GraphError,
  type ImportEdge,
  type ImportForm,
  type ModuleGraph,
  type RawImport,
  type SourceFileFacts,
} from "./types.ts";
import { isSourcePath, listDeclarations, listUnits, unitOf } from "./units.ts";

/** The top directories outside `src/` whose TypeScript files import source files. */
export const IMPORTER_ROOTS: ReadonlyArray<string> = ["hooks", "plugins", "scripts", "tests"];

/** The detail of a `no-unit` error. */
export const NO_UNIT_DETAIL = "file lies directly in src/";

const EDGE_KIND_ORDER: ReadonlyArray<EdgeKind> = ["type", "value", "dynamic"];
const IMPORT_FORM_ORDER: ReadonlyArray<ImportForm> = [
  "import-from",
  "side-effect",
  "re-export",
  "dynamic-import",
  "import-type",
];

/** File system errors that mean a directory of the path does not exist. */
const MISSING_DIRECTORY_CODES: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);

export interface BuildGraphOptions {
  readonly importerRoots?: ReadonlyArray<string>;
  readonly visit?: (path: string, sourceFile: ts.SourceFile, text: string) => void;
}

interface Listing {
  readonly files: ReadonlySet<string>;
  readonly directories: ReadonlySet<string>;
}

function readListing(root: string, dir: string): Listing | null {
  try {
    const entries = readdirSync(join(root, dir), { withFileTypes: true });
    return {
      files: new Set(entries.filter((entry) => entry.isFile()).map((entry) => entry.name)),
      directories: new Set(
        entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name),
      ),
    };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== undefined && MISSING_DIRECTORY_CODES.has(code)) return null;
    throw error;
  }
}

/**
 * The `exists` callback of `resolveSpecifier`: true only when every
 * component of the repository-relative path equals, by exact string, an
 * entry of its parent directory, and the last one is a regular file.
 * Each directory is listed at most once.
 */
export function exactFileExists(root: string): (path: string) => boolean {
  const listings = new Map<string, Listing | null>();
  const listing = (dir: string): Listing | null => {
    if (!listings.has(dir)) listings.set(dir, readListing(root, dir));
    return listings.get(dir)!;
  };
  return (path) => {
    const parts = path.split("/");
    let dir = "";
    for (const [index, part] of parts.entries()) {
      const entries = listing(dir);
      if (entries === null) return false;
      if (index === parts.length - 1) return entries.files.has(part);
      if (!entries.directories.has(part)) return false;
      dir = dir === "" ? part : `${dir}/${part}`;
    }
    return false;
  };
}

/** Merges the imports of files into edges keyed by importing file and target identity. */
class EdgeCollector {
  private readonly edges = new Map<
    string,
    {
      from: string;
      to: string;
      external: boolean;
      kinds: Set<EdgeKind>;
      forms: Set<ImportForm>;
      exportStar: boolean;
    }
  >();

  add(from: string, to: string, external: boolean, raw: RawImport): void {
    const key = `${from}\u0000${external ? 1 : 0}\u0000${to}`;
    const entry = this.edges.get(key) ?? {
      from,
      to,
      external,
      kinds: new Set<EdgeKind>(),
      forms: new Set<ImportForm>(),
      exportStar: false,
    };
    entry.kinds.add(raw.kind);
    entry.forms.add(raw.form);
    entry.exportStar ||= raw.exportStar;
    this.edges.set(key, entry);
  }

  list(): ImportEdge[] {
    return [...this.edges.values()]
      .map((entry) => ({
        from: entry.from,
        to: entry.to,
        external: entry.external,
        kinds: EDGE_KIND_ORDER.filter((kind) => entry.kinds.has(kind)),
        forms: IMPORT_FORM_ORDER.filter((form) => entry.forms.has(form)),
        exportStar: entry.exportStar,
      }))
      .toSorted(compareEdges);
  }
}

function compareEdges(a: ImportEdge, b: ImportEdge): number {
  return (
    compareCodeUnits(a.from, b.from) ||
    Number(a.external) - Number(b.external) ||
    compareCodeUnits(a.to, b.to)
  );
}

function compareErrors(a: GraphError, b: GraphError): number {
  return (
    compareCodeUnits(a.file, b.file) ||
    compareCodeUnits(a.code, b.code) ||
    compareCodeUnits(a.detail, b.detail)
  );
}

function parse(root: string, path: string): { sourceFile: ts.SourceFile; text: string } {
  const text = readFileSync(join(root, ...path.split("/")), "utf8");
  const sourceFile = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  return { sourceFile, text };
}

/** Importers resolve only to source files, so no file outside them is ever asked for. */
const NO_OTHER_FILE = (): boolean => false;

/** Read the tree below `root` and return its import graph. */
export function buildGraph(root: string, options: BuildGraphOptions = {}): ModuleGraph {
  const treeFiles = listTreeFiles(root);
  const errors: GraphError[] = [];
  const sourcePaths: string[] = [];
  for (const path of treeFiles) {
    const unit = unitOf(path);
    if (unit === null) errors.push({ code: "no-unit", file: path, detail: NO_UNIT_DETAIL });
    else if (isSourcePath(path)) sourcePaths.push(path);
  }
  const sourceSet: ReadonlySet<string> = new Set(sourcePaths);
  const exists = exactFileExists(root);

  const files: SourceFileFacts[] = [];
  const edges = new EdgeCollector();
  for (const path of sourcePaths) {
    const { sourceFile, text } = parse(root, path);
    const imports = collectImports(sourceFile);
    const uses = collectProcessUses(sourceFile);
    files.push({
      path,
      unit: unitOf(path)!,
      imports: imports.imports,
      unresolvedDynamic: imports.unresolvedDynamic,
      loadingForms: imports.loadingForms,
      exportStars: imports.exportStars,
      uses: uses.uses,
      aliased: uses.aliased,
    });
    for (const raw of imports.imports) {
      const resolution = resolveSpecifier(path, raw.specifier, sourceSet, exists);
      if ("error" in resolution) {
        errors.push({ code: resolution.error, file: path, detail: raw.specifier });
      } else {
        edges.add(path, resolution.to, resolution.external, raw);
      }
    }
    options.visit?.(path, sourceFile, text);
  }

  const importers = listImporterFiles(root, options.importerRoots ?? IMPORTER_ROOTS);
  const importerEdges = new EdgeCollector();
  for (const path of importers) {
    const { sourceFile, text } = parse(root, path);
    for (const raw of collectImports(sourceFile).imports) {
      const resolution = resolveSpecifier(path, raw.specifier, sourceSet, NO_OTHER_FILE);
      if ("to" in resolution && !resolution.external) {
        importerEdges.add(path, resolution.to, false, raw);
      }
    }
    options.visit?.(path, sourceFile, text);
  }

  return {
    treeFiles,
    files,
    units: listUnits(treeFiles),
    declarations: listDeclarations(treeFiles),
    edges: edges.list(),
    importers,
    importerEdges: importerEdges.list(),
    errors: errors.toSorted(compareErrors),
  };
}
