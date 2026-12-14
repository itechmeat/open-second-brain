/**
 * What reaches the engine and what the engine reaches (design Decision 7,
 * "Reachability"; Decision 4, undeclared dependencies). No file outside
 * the engine, a test included, imports a file of the engine other than its
 * door, in any form; the engine imports only its own files, the doors of
 * `core/fs` and `core/integrity`, the format vocabulary of
 * `core/store/constants.ts` and Node built-ins, and never the format
 * writer, the host locks, the legacy file primitives or a process starter.
 * Each rule is also run on a synthetic input that breaks it.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ENGINE = "src/core/store-engine/";
const SCANNED = ["src", "tests", "scripts", "hooks", "plugins"];

/** Every import specifier of `text`, in every form: static, re-export, dynamic, type position. */
export function specifiers(text: string): string[] {
  const out: string[] = [];
  const forms = [
    /\b(?:import|export)\b[^"'`;]*?\bfrom\s*["']([^"'\n]+)["']/g,
    /\bimport\s*\(\s*["']([^"'\n]+)["']\s*\)/g,
    /^\s*import\s*["']([^"'\n]+)["']/gm,
  ];
  for (const form of forms) for (const match of text.matchAll(form)) out.push(match[1]!);
  return out;
}

/** The repository path a relative specifier of `file` names, with forward slashes; `null` for a bare one. */
function target(file: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  return relative(REPO, resolve(REPO, dirname(file), specifier))
    .split("\\")
    .join("/");
}

/** The imports of `files` that land on a file of the engine other than its door. */
export function innerImports(files: ReadonlyArray<{ path: string; text: string }>): string[] {
  const found: string[] = [];
  for (const { path, text } of files) {
    if (path.startsWith(ENGINE)) continue;
    for (const specifier of specifiers(text)) {
      const to = target(path, specifier);
      if (to !== null && to.startsWith(ENGINE) && to !== `${ENGINE}index.ts`) {
        found.push(`${path} -> ${to}`);
      }
    }
  }
  return found;
}

const ALLOWED_OUTSIDE = new Set([
  "src/core/fs/index.ts",
  "src/core/integrity/index.ts",
  "src/core/store/constants.ts",
]);
const BUILTINS = new Set(["node:fs", "node:path", "node:crypto"]);

/** Every import of an engine file that leaves the engine for anything not allowed. */
export function engineEdges(files: ReadonlyArray<{ path: string; text: string }>): string[] {
  const found: string[] = [];
  for (const { path, text } of files) {
    if (!path.startsWith(ENGINE)) continue;
    for (const specifier of specifiers(text)) {
      const to = target(path, specifier);
      if (to === null) {
        if (!BUILTINS.has(specifier)) found.push(`${path} -> ${specifier}`);
      } else if (!to.startsWith(ENGINE) && !ALLOWED_OUTSIDE.has(to)) {
        found.push(`${path} -> ${to}`);
      }
    }
  }
  return found;
}

function tracked(): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(REPO, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && !entry.name.startsWith(".")) walk(rel);
      } else if (/\.(?:ts|js|mjs)$/.test(entry.name)) {
        out.push({ path: rel, text: readFileSync(join(REPO, rel), "utf8") });
      }
    }
  };
  for (const dir of SCANNED) walk(dir);
  return out;
}

const files = tracked();

describe("imports of the engine land at its door", () => {
  test("no file outside the engine imports a private file of it", () => {
    expect(innerImports(files)).toEqual([]);
  });

  test("the door is imported, so the scan sees the imports it judges", () => {
    const users = files.filter((f) =>
      specifiers(f.text).some((s) => target(f.path, s) === `${ENGINE}index.ts`),
    );
    expect(users.length).toBeGreaterThan(10);
  });

  test("a private import in any form is found, a type position included", () => {
    const synthetic = [
      {
        path: "tests/x/a.test.ts",
        text: 'import { scanFile } from "../../src/core/store-engine/scan.ts";',
      },
      {
        path: "src/core/x/b.ts",
        text: 'import type { ShardRead } from "../store-engine/scan.ts";',
      },
      {
        path: "src/core/x/c.ts",
        text: 'type T = import("../store-engine/types.ts").StoreLocation;',
      },
      {
        path: "src/core/x/d.ts",
        text: 'export { readStoreId } from "../store-engine/identity.ts";',
      },
      { path: "src/core/x/e.ts", text: 'import { inspectStore } from "../store-engine/index.ts";' },
    ];
    expect(innerImports(synthetic)).toEqual([
      "tests/x/a.test.ts -> src/core/store-engine/scan.ts",
      "src/core/x/b.ts -> src/core/store-engine/scan.ts",
      "src/core/x/c.ts -> src/core/store-engine/types.ts",
      "src/core/x/d.ts -> src/core/store-engine/identity.ts",
    ]);
  });
});

describe("the engine reaches only what its declaration allows", () => {
  test("every engine import stays inside, at a kernel door, the format vocabulary or a built-in", () => {
    const engine = files.filter((f) => f.path.startsWith(ENGINE));
    expect(engine.length).toBeGreaterThan(10);
    expect(engineEdges(engine)).toEqual([]);
  });

  test("the declaration lists only the format vocabulary and forbids starting a process", () => {
    const declaration = JSON.parse(readFileSync(join(REPO, ENGINE, "module.json"), "utf8")) as {
      readonly layer: string;
      readonly tier: number;
      readonly allow: ReadonlyArray<string>;
      readonly forbidExternal: ReadonlyArray<string>;
      readonly exceptions: ReadonlyArray<{ readonly imports: string }>;
    };
    expect(declaration.layer).toBe("storage");
    expect(declaration.tier).toBe(2);
    expect(declaration.allow).toEqual(["core/fs", "core/integrity"]);
    expect(declaration.forbidExternal).toEqual(["node:child_process"]);
    const ceiling = new Set(["core/store/constants.ts", "core/store/format-doc-text.ts"]);
    for (const entry of declaration.exceptions) expect(ceiling.has(entry.imports)).toBe(true);
  });

  test("an engine edge to the format writer, a host lock, a legacy primitive or a process starter is found", () => {
    const synthetic = [
      { path: `${ENGINE}a.ts`, text: 'import { writeFormatDoc } from "../store/format-doc.ts";' },
      { path: `${ENGINE}b.ts`, text: 'import { withLocalLock } from "../store/local-lock.ts";' },
      { path: `${ENGINE}c.ts`, text: 'import { acquire } from "../store/process-lock.ts";' },
      { path: `${ENGINE}d.ts`, text: 'import { ensureStoreDir } from "../store/safe-fs.ts";' },
      { path: `${ENGINE}e.ts`, text: 'import { spawnSync } from "node:child_process";' },
      { path: `${ENGINE}f.ts`, text: 'import { sameDevIno } from "../fs/fs-identity.ts";' },
      {
        path: `${ENGINE}g.ts`,
        text: 'import { shippedFormatDoc } from "../store/format-doc-text.ts";',
      },
    ];
    expect(engineEdges(synthetic)).toEqual([
      `${ENGINE}a.ts -> src/core/store/format-doc.ts`,
      `${ENGINE}b.ts -> src/core/store/local-lock.ts`,
      `${ENGINE}c.ts -> src/core/store/process-lock.ts`,
      `${ENGINE}d.ts -> src/core/store/safe-fs.ts`,
      `${ENGINE}e.ts -> node:child_process`,
      `${ENGINE}f.ts -> src/core/fs/fs-identity.ts`,
      `${ENGINE}g.ts -> src/core/store/format-doc-text.ts`,
    ]);
  });
});
