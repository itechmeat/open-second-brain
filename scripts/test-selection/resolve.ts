/**
 * Resolution of a specifier to a tracked file, a proven builtin or a
 * proven external package, the way the pinned Bun runner resolves it in
 * this repository.
 *
 * A relative specifier resolves to the tracked file it names exactly, or
 * to the first of the extensions Bun tries. A bare specifier is external
 * only when its package is a declared dependency. Anything else is
 * unresolved, and its importer's consumers are loader-open.
 */

import { builtinModules } from "node:module";
import { dirname, join } from "node:path/posix";

export type Target =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "builtin" }
  | { readonly kind: "external"; readonly name: string }
  | { readonly kind: "unresolved"; readonly reason: string };

const BUILTINS: ReadonlySet<string> = new Set(builtinModules);
/** What Bun tries after the exact path, in order. */
const SUFFIXES: ReadonlyArray<string> = [
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
  "/index.ts",
  "/index.tsx",
  "/index.js",
];

export interface ResolveContext {
  /** Every tracked regular file at the head, repository-relative with `/`. */
  readonly files: ReadonlySet<string>;
  /** Names of the packages the manifest declares. */
  readonly packages: ReadonlySet<string>;
}

export function packageName(spec: string): string {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

export function isBuiltin(spec: string): boolean {
  if (spec === "bun" || spec.startsWith("bun:")) return true;
  if (spec.startsWith("node:")) return BUILTINS.has(spec.slice(5)) || BUILTINS.has(spec);
  return BUILTINS.has(spec);
}

export function resolveTarget(from: string, spec: string, context: ResolveContext): Target {
  if (spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..") {
    const joined = join(dirname(from), spec);
    if (joined === ".." || joined.startsWith("../"))
      return { kind: "unresolved", reason: "outside the repository" };
    if (context.files.has(joined)) return { kind: "file", path: joined };
    for (const suffix of SUFFIXES) {
      if (context.files.has(joined + suffix)) return { kind: "file", path: joined + suffix };
    }
    if (joined.endsWith(".js")) {
      const ts = `${joined.slice(0, -3)}.ts`;
      if (context.files.has(ts)) return { kind: "file", path: ts };
    }
    return { kind: "unresolved", reason: `no tracked file ${joined}` };
  }
  if (isBuiltin(spec)) return { kind: "builtin" };
  if (
    spec.startsWith("/") ||
    /^[A-Za-z]:/.test(spec) ||
    spec.startsWith("#") ||
    spec.startsWith("file:")
  ) {
    return { kind: "unresolved", reason: "absolute, private or URL specifier" };
  }
  const name = packageName(spec);
  if (context.packages.has(name)) return { kind: "external", name };
  return { kind: "unresolved", reason: `undeclared package ${name}` };
}
