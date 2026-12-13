/**
 * The role of each changed path, decided by path and status before its
 * extension: an eligible document, a selectable participant, boundary
 * metadata, or a change that requires the complete suite and why.
 */

import type { Reason } from "./plan.ts";

export type Status = "A" | "M" | "D" | "T";

export interface ChangeRecord {
  readonly status: Status;
  readonly path: string;
  /** The git mode at the side the record names: the head for A, M and T, the base for D. */
  readonly mode: string;
}

/** Documents whose change alone runs no test. */
export const DOCUMENT_PATTERN =
  /^(docs\/.*\.(md|txt|png|jpe?g|gif|svg|webp)|[^/]+\.md|\.github\/.*\.md|openspec\/.*\.md)$/;

/** The supported test runner files. */
export const TEST_PATTERN = /^tests\/(?:.+\/)?[^/]+\.test\.ts$/;

/** Every name Bun's runner treats as a test file, in any directory. */
export const RUNNER_PATTERN = /(?:^|\/)[^/]*(?:\.test|_test|\.spec|_spec)\.(?:[cm]?[jt]sx?)$/;

/** Gitlink, symbolic link and other modes a selection cannot follow. */
const REGULAR_MODES: ReadonlySet<string> = new Set(["100644", "100755"]);

export const COMMON_PRELOAD_REASON = "common-preload";

/** Paths outside every selectable role, by the reason the complete suite runs. */
const FULL_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\.github\/workflows\//, "workflow"],
  [/^\.github\//, "ci-configuration"],
  [/^(?:package\.json|package-files\.txt)$/, "manifest"],
  [/^(?:bun\.lockb?|uv\.lock|package-lock\.json|yarn\.lock)$/, "lockfile"],
  [
    /^(?:tsconfig[^/]*\.json|bunfig\.toml|oxlint\.json|\.oxfmtrc\.json|pyproject\.toml|\.gitattributes|\.gitignore|\.npmrc|\.codexignore)$/,
    "configuration",
  ],
  [/(?:^|\/)\.env(?:\.[^/]*)?$/, "environment"],
  [/^src\/core\/version\.ts$/, "version"],
  [
    /^(?:plugin\.yaml|openclaw\.plugin\.json|\.claude-plugin\/|\.codex-plugin\/|plugins\/codex\/\.codex-plugin\/|plugins\/hermes\/plugin\.yaml)/,
    "version",
  ],
  [/\.d\.ts$/, "declaration"],
  [/^tests\/python\//, "python"],
  [/^plugins\//, "plugin"],
  [/^hooks\//, "hook"],
  [/^scripts\//, "script"],
  [/^native\//, "native"],
  [/^skills\//, "skill"],
  [/^(?:bin|install|templates|schemas)\//, "packaged-input"],
  [/\.py$/, "python"],
];

/** Whether a path is a fixture, snapshot or golden by its directory or name. */
export function isFixtureOrSnapshot(path: string): string | null {
  const segments = path.split("/");
  if (
    segments.some(
      (s) => s === "snapshots" || s === "__snapshots__" || s === "goldens" || s === "golden",
    )
  )
    return "snapshot";
  if (path.endsWith(".snap")) return "snapshot";
  if (segments.some((s) => s === "fixtures" || s === "__fixtures__")) return "fixture";
  const base = segments[segments.length - 1] ?? "";
  if (/fixture/i.test(base)) return "fixture";
  return null;
}

export type Role =
  | { readonly kind: "document" }
  | { readonly kind: "source" }
  | { readonly kind: "test" }
  | { readonly kind: "helper" }
  | { readonly kind: "metadata" }
  | { readonly kind: "full"; readonly reason: Reason };

/**
 * The role of a changed path by path, status and mode alone. A test-side
 * TypeScript file that is neither a test nor a fixture is a `helper` here;
 * the graph decides later whether its role is established.
 */
export function classifyRecord(record: ChangeRecord, baselinePaths: ReadonlySet<string>): Role {
  const { status, path, mode } = record;
  const full = (code: string, detail?: string): Role => ({
    kind: "full",
    reason: { code, path, ...(detail === undefined ? {} : { detail }) },
  });
  if (status === "T") return full("type-change");
  if (!REGULAR_MODES.has(mode))
    return full(mode === "120000" ? "symlink" : "unsupported-mode", mode);
  if (DOCUMENT_PATTERN.test(path)) return { kind: "document" };
  if (status === "D") return full("removal");
  if (mode !== "100644") return full("unsupported-mode", mode);
  if (
    /^src\/(?:.+\/)?module\.json$/.test(path) ||
    path === "docs/module-catalogue.json" ||
    baselinePaths.has(path)
  ) {
    return { kind: "metadata" };
  }
  for (const [pattern, code] of FULL_RULES) if (pattern.test(path)) return full(code);
  if (path === "tests/setup.ts") return full(COMMON_PRELOAD_REASON);
  const fixture = isFixtureOrSnapshot(path);
  if (fixture !== null) return full(fixture);
  if (RUNNER_PATTERN.test(path) && !TEST_PATTERN.test(path)) return full("unsupported-runner-name");
  if (path.startsWith("src/")) return path.endsWith(".ts") ? { kind: "source" } : full("data");
  if (path.startsWith("tests/")) {
    if (TEST_PATTERN.test(path)) return { kind: "test" };
    if (path.endsWith(".ts")) return { kind: "helper" };
    return full("data");
  }
  if (path.startsWith("docs/") || path.startsWith("openspec/")) return full("data");
  return full("unknown");
}

/** Whether the first lines of a source mark it as generated. */
export function isGenerated(text: string): boolean {
  const head = text.split("\n", 6).join("\n");
  return /@generated|\bauto-?generated\b|\bgenerated by\b|\bdo not edit\b/i.test(head);
}
