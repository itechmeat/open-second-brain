/**
 * The facts one TypeScript file contributes to test selection, and the
 * fixed names the analysis recognizes.
 */

import type { Value } from "./values.ts";

export const INIT = "<init>";
/** The owner that stands for every export of a module (a namespace that escapes). */
export const NAMESPACE = "*";
/** The owner of top-level code guarded by `import.meta.main`: it runs when the file is started, never when it is imported. */
export const MAIN = "<main>";

/** The top-level directories whose whole-segment mention is a repository reference. */
export const ROOT_SEGMENTS: ReadonlySet<string> = new Set([
  "src",
  "tests",
  "docs",
  "openspec",
  ".github",
  "boundaries",
]);

export interface Edge {
  readonly spec: string;
  readonly owner: string;
  /** `static`: runs when the module loads; `dynamic`: runs when its owner runs. */
  readonly when: "static" | "dynamic";
  readonly form: string;
}

export interface OpenLoad {
  readonly owner: string;
  readonly form: string;
  /** What the load names, as far as the evaluator can follow. */
  readonly target: Value;
  readonly detail: string;
}

export type LaunchForm = "spawn" | "shell" | "fork" | "alias";

export interface Launch {
  readonly owner: string;
  readonly form: LaunchForm;
  /** The command as a list (program first) for `spawn` and `fork`, the command text for `shell`. */
  readonly command: Value;
  readonly cwd: Value | null;
  readonly detail: string;
}

export interface Observation {
  readonly owner: string;
  readonly form: string;
  readonly target: Value;
}

export interface CallRecord {
  readonly owner: string;
  readonly callee: string;
  readonly args: ReadonlyArray<Value>;
}

export type Export = { readonly local: string } | { readonly spec: string; readonly name: string };

export interface FileFacts {
  readonly path: string;
  readonly edges: ReadonlyArray<Edge>;
  readonly openLoads: ReadonlyArray<OpenLoad>;
  readonly decls: ReadonlyArray<string>;
  /** Owner to the top-level names it references (local declarations and import bindings). */
  readonly refs: ReadonlyMap<string, ReadonlySet<string>>;
  /** Owner to namespace members it reads: `local\0member`. */
  readonly members: ReadonlyMap<string, ReadonlySet<string>>;
  readonly imports: ReadonlyMap<string, { readonly spec: string; readonly name: string }>;
  readonly exports: ReadonlyMap<string, Export>;
  readonly stars: ReadonlyArray<string>;
  readonly launches: ReadonlyArray<Launch>;
  readonly observations: ReadonlyArray<Observation>;
  readonly calls: ReadonlyArray<CallRecord>;
  /** Local names referenced other than as a callee, with the owners that do so. */
  readonly escapes: ReadonlyMap<string, ReadonlySet<string>>;
  /** Owner to the repository roots its string literals name as whole path segments. */
  readonly segments: ReadonlyMap<string, ReadonlySet<string>>;
  /** Owner to the boundary metadata names its string literals mention. */
  readonly metadataNames: ReadonlyMap<string, ReadonlySet<string>>;
  /** Exported constants whose value the evaluator can follow. */
  readonly exportedValues: ReadonlyMap<string, Value>;
  /** What each top-level function returns, as far as the evaluator can follow; parameters stay symbolic. */
  readonly returnValues: ReadonlyMap<string, Value>;
  /** Owner to the literals that can name the test runner as a command (`test` as an argument, `bun test`). */
  readonly testWords: ReadonlySet<string>;
  readonly unresolvedDynamic: number;
  readonly loadingForms: number;
}

export const SPAWN_NAMES: ReadonlySet<string> = new Set([
  "spawn",
  "spawnSync",
  "execFile",
  "execFileSync",
]);
export const SHELL_NAMES: ReadonlySet<string> = new Set(["exec", "execSync"]);
export const FORK_NAMES: ReadonlySet<string> = new Set(["fork"]);
export const BUN_LAUNCH: ReadonlySet<string> = new Set(["spawn", "spawnSync", "$"]);
export const FS_READS: ReadonlySet<string> = new Set([
  "readFileSync",
  "readFile",
  "readdirSync",
  "readdir",
  "existsSync",
  "exists",
  "statSync",
  "stat",
  "lstatSync",
  "lstat",
  "opendirSync",
  "opendir",
  "globSync",
  "glob",
  "createReadStream",
  "accessSync",
  "access",
  "realpathSync",
  "realpath",
  "readlinkSync",
  "readlink",
  "watch",
  "watchFile",
  "cpSync",
  "cp",
  "copyFileSync",
  "copyFile",
]);

/** Names of metadata files whose mention marks a reader of boundary metadata. */
export const METADATA_NAMES: ReadonlyArray<string> = ["module.json", "module-catalogue.json"];
