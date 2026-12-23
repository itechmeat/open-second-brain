/**
 * Shared types of the module boundaries program.
 *
 * Every term follows `docs/module-conventions.md`: an import edge is a
 * pair of an importing file and a resolved target, a unit is what rule
 * L3 maps a file to by its path, and a breach record has one of the two
 * shapes rule B1 gives a baseline entry. Every path is relative to the
 * repository root and written with forward slashes.
 */

/** The kinds an import contributes to its edge. */
export type EdgeKind = "type" | "value" | "dynamic";

/** The five forms of an import edge. */
export type ImportForm =
  | "import-from"
  | "side-effect"
  | "re-export"
  | "dynamic-import"
  | "import-type";

/** One import of a file as written, before its specifier is resolved. */
export interface RawImport {
  readonly specifier: string;
  readonly kind: EdgeKind;
  readonly form: ImportForm;
  readonly exportStar: boolean;
}

/** The loading forms rule L1 excludes. */
export type LoadingForm =
  | "require"
  | "module.require"
  | "createRequire"
  | "import.meta.require"
  | "import-equals";

/** The occurrences of one counted form of rule C2 or C3 in one file. */
export interface ProcessUse {
  readonly rule: "C2" | "C3";
  readonly form: string;
  readonly count: number;
}

/** What one parsed source file contributes to the graph. */
export interface SourceFileFacts {
  readonly path: string;
  readonly unit: string;
  readonly imports: ReadonlyArray<RawImport>;
  readonly unresolvedDynamic: number;
  readonly loadingForms: Readonly<Partial<Record<LoadingForm, number>>>;
  readonly exportStars: number;
  readonly uses: ReadonlyArray<ProcessUse>;
  readonly aliased: boolean;
}

/**
 * One import edge. Its identity is the triple of `from`, `external` and
 * `to`: a source target and an external target are never merged, also
 * when their text is equal.
 */
export interface ImportEdge {
  readonly from: string;
  readonly to: string;
  readonly external: boolean;
  readonly kinds: ReadonlyArray<EdgeKind>;
  readonly forms: ReadonlyArray<ImportForm>;
  readonly exportStar: boolean;
}

/** A unit of rule L3, named by the path of its root relative to `src/`. */
export interface Unit {
  readonly name: string;
  readonly kind: "entry" | "unit" | "flat-root";
  readonly declared: boolean;
  readonly files: number;
  readonly sourceFiles: number;
}

/** One file named `module.json` under `src/`. Its content is not read. */
export interface Declaration {
  readonly path: string;
  readonly unit: string | null;
  readonly placed: boolean;
}

/** An extraction error: something that keeps the graph from being read faithfully. */
export interface GraphError {
  readonly code: "unresolved" | "outside-repository" | "no-unit";
  readonly file: string;
  readonly detail: string;
}

/** The import graph of the source tree and its importers outside it. */
export interface ModuleGraph {
  readonly treeFiles: ReadonlyArray<string>;
  readonly files: ReadonlyArray<SourceFileFacts>;
  readonly units: ReadonlyArray<Unit>;
  readonly declarations: ReadonlyArray<Declaration>;
  readonly edges: ReadonlyArray<ImportEdge>;
  readonly importers: ReadonlyArray<string>;
  readonly importerEdges: ReadonlyArray<ImportEdge>;
  readonly errors: ReadonlyArray<GraphError>;
}

/** Every rule the conventions mark Static. */
export type StaticRuleId =
  | "B1"
  | "L1"
  | "L2"
  | "L3"
  | "L4"
  | "L5"
  | "D1"
  | "D2"
  | "D3"
  | "D4"
  | "D7"
  | "M1"
  | "M2"
  | "M3"
  | "C2"
  | "C3"
  | "Y1"
  | "Y2"
  | "Y3"
  | "R2"
  | "R4";

/** A breach in one of the two shapes rule B1 gives a baseline entry. */
export type Breach =
  | {
      readonly form: "edge";
      readonly rule: StaticRuleId;
      readonly file: string;
      readonly target: string;
      readonly external: boolean;
    }
  | {
      readonly form: "count";
      readonly rule: StaticRuleId;
      readonly file: string;
      readonly count: number;
    };

/**
 * What a program cannot decide from the tree. `hostPaths` lists paths
 * under `src/core` that review decided are host code: a file, or a
 * directory with a trailing `/` that covers everything below it.
 * `shims` holds the paths of validated shims.
 */
export interface BoundaryPolicy {
  readonly hostPaths: ReadonlyArray<string>;
  readonly shims: ReadonlySet<string>;
}

export const EMPTY_POLICY: BoundaryPolicy = Object.freeze({
  hostPaths: Object.freeze([]),
  shims: new Set<string>(),
});

/** Code unit order of two strings, the order of every sorted list of the program. */
export function compareCodeUnits(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** File system error codes that mean a directory of the path does not exist. */
const MISSING_DIRECTORY_CODES: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);

/** Whether a file system error means that a directory of the path does not exist. */
export function isMissingDirectoryError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code !== undefined && MISSING_DIRECTORY_CODES.has(code);
}
