/**
 * The place of the benchmark: a root folder of the repository that the
 * published package never carries and that no product file imports.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import ts from "typescript-api";

import { parseManifest } from "../../scripts/package-files.ts";
import { FORBIDDEN_PACKED_PATHS, validatePack } from "../../scripts/pack-manifest.ts";

const REPO = resolve(import.meta.dir, "..", "..");
const FOLDER = "benchmarks/";
const PRODUCT_ROOTS = ["src", "hooks", "scripts"] as const;
/** The one script that only starts a measurement of the benchmark. */
const STARTERS: ReadonlySet<string> = new Set(["scripts/measure-token-surface.ts"]);

/** Each import of a benchmark file, as `<importer> imports <file>`. */
function importsOfTheBenchmark(files: Iterable<readonly [path: string, text: string]>): string[] {
  const found: string[] = [];
  for (const [path, text] of files) {
    if (STARTERS.has(path) || !text.includes("benchmarks")) continue;
    for (const { fileName } of ts.preProcessFile(text, true, true).importedFiles) {
      if (!fileName.startsWith(".")) continue;
      const target = posix.join(posix.dirname(path), fileName);
      if (target.startsWith(FOLDER)) found.push(`${path} imports ${target}`);
    }
  }
  return found;
}

function* productFiles(): Generator<readonly [string, string]> {
  for (const root of PRODUCT_ROOTS) {
    for (const entry of readdirSync(resolve(REPO, root), { recursive: true, encoding: "utf8" })) {
      if (!/\.(ts|js|mjs|cjs)$/.test(entry)) continue;
      const path = `${root}/${entry.replaceAll("\\", "/")}`;
      yield [path, readFileSync(resolve(REPO, path), "utf8")];
    }
  }
}

describe("the package", () => {
  test("the packed list holds no path of the benchmark", () => {
    const { paths, optional } = parseManifest(
      readFileSync(resolve(REPO, "package-files.txt"), "utf8"),
    );
    expect(paths.length).toBeGreaterThan(100);
    expect([...paths, ...optional].filter((path) => path.startsWith(FOLDER))).toEqual([]);
  });

  test("a file list that carries one fails the package check by name", () => {
    const paths = ["benchmarks/run.ts", "package.json"];
    const sizes = { packedSize: 1, unpackedSize: 1 };
    expect(
      validatePack({
        packedPaths: paths,
        manifestPaths: paths,
        sizes,
        ceilings: sizes,
        packageJson: {},
      }),
    ).toEqual(["forbidden packed path: benchmarks/run.ts"]);
    expect(FORBIDDEN_PACKED_PATHS).toContain(FOLDER);
  });
});

describe("the product", () => {
  test("no file of it imports the benchmark", () => {
    expect(importsOfTheBenchmark(productFiles())).toEqual([]);
  });

  test("an import is named with both files, whatever its form", () => {
    expect(
      importsOfTheBenchmark([
        ["src/core/a.ts", 'import { x } from "../../benchmarks/lib/result.ts";'],
        ["src/cli/b.ts", 'import type { X } from "../../benchmarks/lib/parts.ts";'],
        ["hooks/c.ts", 'const m = await import("../benchmarks/run.ts");'],
        ["scripts/d.ts", '// see benchmarks/README.md\nimport "./npm.ts";'],
        ["scripts/measure-token-surface.ts", 'import "../benchmarks/metrics/x.ts";'],
      ]),
    ).toEqual([
      "src/core/a.ts imports benchmarks/lib/result.ts",
      "src/cli/b.ts imports benchmarks/lib/parts.ts",
      "hooks/c.ts imports benchmarks/run.ts",
    ]);
  });
});
