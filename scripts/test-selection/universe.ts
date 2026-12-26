/**
 * The parsed TypeScript of a checkout and the sets of tests each kind of
 * changed input reaches, computed once per selection.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript-api";

import { analyzeFile } from "./analyze.ts";
import { type FileFacts, ROOT_SEGMENTS } from "./facts.ts";
import { Bits } from "./bits.ts";
import { Engine, type ObservationSite, type SiteRef } from "./engine.ts";
import { InputError } from "./inputs.ts";

/** The extension of a Markdown file, the document form a repository read can name. */
const MARKDOWN_SUFFIX = ".md";

/** Entries whose reach decides the Python suites: the CLI and the MCP server. */
export const SERVER_ENTRIES: ReadonlyArray<string> = ["src/cli/main.ts", "src/mcp/server.ts"];

export interface Universe {
  readonly facts: ReadonlyMap<string, FileFacts>;
  readonly texts: ReadonlyMap<string, string>;
  readonly packages: ReadonlySet<string>;
}

/** Parse every tracked TypeScript file at the head; a parse failure stops the selection. */
export function loadUniverse(root: string, tree: ReadonlyMap<string, string>): Universe {
  const facts = new Map<string, FileFacts>();
  const texts = new Map<string, string>();
  for (const [path, mode] of tree) {
    if (!path.endsWith(".ts") || path.endsWith(".d.ts")) continue;
    if (mode !== "100644" && mode !== "100755") continue;
    const text = readFileSync(join(root, ...path.split("/")), "utf8");
    const sourceFile = ts.createSourceFile(
      path,
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const diagnostics =
      (sourceFile as unknown as { parseDiagnostics?: ReadonlyArray<unknown> }).parseDiagnostics ??
      [];
    if (diagnostics.length > 0) throw new InputError("parse-failure", `${path} does not parse`);
    facts.set(path, analyzeFile(path, sourceFile));
    texts.set(path, text);
  }
  let manifest: Record<string, unknown> = {};
  try {
    manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<
      string,
      unknown
    >;
  } catch {
    throw new InputError("manifest", "package.json cannot be read");
  }
  const packages = new Set<string>();
  for (const key of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    const deps = manifest[key];
    if (typeof deps === "object" && deps !== null)
      for (const name of Object.keys(deps)) packages.add(name);
  }
  return { facts, texts, packages };
}

/** Code that runs only under the test runner or the repository's own tooling. */
export function isTestSide(file: string): boolean {
  return file.startsWith("tests/") || file.startsWith("scripts/");
}

/** Whether `path` lies at or below the prefix `prefix` (`""` is everything). */
export function covers(prefix: string, path: string): boolean {
  return prefix === "" || path === prefix || path.startsWith(`${prefix}/`);
}

/** The sets of roots each kind of changed input reaches. */
export class Reach {
  readonly engine: Engine;
  readonly roots: ReadonlyArray<string>;
  readonly index: ReadonlyMap<string, number>;
  readonly loaderOpen: Bits;
  readonly processBroad: Bits;
  /** Roots whose reach can name the test runner or the test tree. */
  readonly testIngredients: Bits;
  readonly processBroadTests: Bits;
  readonly metadataReaders: Bits;

  constructor(universe: Universe, tree: ReadonlyMap<string, string>, roots: ReadonlyArray<string>) {
    this.roots = roots;
    this.index = new Map(roots.map((root, i) => [root, i]));
    this.engine = new Engine({
      files: new Set(tree.keys()),
      packages: universe.packages,
      facts: universe.facts,
      roots,
    });
    const engine = this.engine;
    this.loaderOpen = engine.reachUnion(engine.openSites);
    for (const file of engine.openFiles.keys()) this.loaderOpen.or(engine.closureOf(file));
    this.processBroad = engine.reachUnion(engine.broadSites);
    const ingredients: SiteRef[] = [];
    const readers: SiteRef[] = [];
    for (const [path, file] of universe.facts) {
      for (const owner of file.testWords) ingredients.push({ file: path, owner });
      if (path.startsWith("tests/")) {
        for (const [owner, roots] of file.segments)
          if (roots.has("tests")) ingredients.push({ file: path, owner });
      }
      for (const owner of file.metadataNames.keys()) readers.push({ file: path, owner });
    }
    this.testIngredients = engine.reachUnion(ingredients);
    // A launch that can run tests counts for a test edit when it is test-side
    // code; product code counts only where its reach can name the runner or the tree.
    this.processBroadTests = engine
      .reachUnion(engine.broadSites.filter((site) => site.testCapable && !isTestSide(site.file)))
      .and(this.testIngredients)
      .or(
        engine.reachUnion(
          engine.broadSites.filter((site) => site.testCapable && isTestSide(site.file)),
        ),
      );
    this.metadataReaders = engine.reachUnion(readers);
  }

  /** Roots whose explicit closure contains `path`. */
  closure(path: string): Bits {
    return this.engine.empty().or(this.engine.closureOf(path));
  }

  /** Roots reaching a read whose target can be `path`. */
  observers(path: string, filter: (site: ObservationSite) => boolean = () => true): Bits {
    return this.engine.reachUnion(
      this.engine.observations.filter((site) => filter(site) && covers(site.prefix, path)),
    );
  }

  /** Roots reaching a read anywhere below the top directory `root` or of an unknown root. */
  rootObservers(root: string): Bits {
    return this.engine.reachUnion(
      this.engine.observations.filter((site) => site.prefix === "" || covers(root, site.prefix)),
    );
  }

  /** Roots reaching a read anchored to one Markdown file of the repository. */
  markdownObservers(): Bits {
    return this.engine.reachUnion(
      this.engine.observations.filter((site) => site.prefix.endsWith(MARKDOWN_SUFFIX)),
    );
  }

  /** Roots reaching code that names a top directory as a whole path segment. */
  segmentReaders(root: string): Bits {
    if (!ROOT_SEGMENTS.has(root)) return this.engine.empty();
    const sites: SiteRef[] = [];
    for (const [path, file] of this.engine.input.facts) {
      for (const [owner, roots] of file.segments)
        if (roots.has(root)) sites.push({ file: path, owner });
    }
    return this.engine.reachUnion(sites);
  }

  bit(root: string): number {
    const i = this.index.get(root);
    if (i === undefined) throw new Error(`${root} is not a root of this selection`);
    return i;
  }
}

export function makeBits(size: number): Bits {
  return new Bits(size);
}
