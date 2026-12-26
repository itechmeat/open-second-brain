/**
 * The three composers of what a resolution of the search configuration
 * takes from its caller: one for commands, one for tools, one for hooks.
 * A presence check cannot tell a permissive function from the real one,
 * so each composer is held to the bindings of the doors, to the answers
 * of the policy door, and to the needs of every shape of configuration.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript-api";

import { searchConfigOperations as hookOperations } from "../../hooks/lib/hook-vault.ts";
import { searchConfigOperations as commandOperations } from "../../src/cli/helpers.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { resolveMergedValue, resolveNamedSecret } from "../../src/core/brain/secrets/index.ts";
import { openDecisionModel } from "../../src/core/decision-model/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { resolveSearchConfig, SEARCH_CONFIG_MEMBERS } from "../../src/core/search/search-config.ts";
import type { SearchConfigOperations } from "../../src/core/search/types.ts";
import { walkVault } from "../../src/core/search/walker.ts";
import { searchConfigOperations as toolOperations } from "../../src/mcp/rule-claims-operations.ts";
import { sourcesBelow } from "../helpers/shipped-sources.ts";
import { createTempVault, writeMd } from "../helpers/search-fixtures.ts";
import { walkScope } from "../helpers/search-ports.ts";

/** A setting that names a stored value; no value stands in a test. */
const NAMED_REFERENCE = "$secret:example-name";

const COMPOSERS = {
  commands: commandOperations,
  tools: toolOperations,
  hooks: hookOperations,
} as const;
/** The variables a need reads; every case starts without them. */
const VARIABLES = [
  "OPEN_SECOND_BRAIN_EMBEDDING_PROVIDER",
  "OPEN_SECOND_BRAIN_EMBEDDING_API_KEY",
  "OPEN_SECOND_BRAIN_SEARCH_RERANK_PROVIDER",
  "OPEN_SECOND_BRAIN_SEARCH_RERANK_KIND",
  "EXAMPLE_RERANK_KEY",
] as const;

let env: ReturnType<typeof createTempVault>;
let configPath: string;
let saved: Record<string, string | undefined>;
beforeEach(() => {
  env = createTempVault("search-composers");
  configPath = join(env.vault, "machine-config.yaml");
  writeFileSync(configPath, "");
  saved = Object.fromEntries(VARIABLES.map((name) => [name, process.env[name]]));
  for (const name of VARIABLES) delete process.env[name];
});
afterEach(() => {
  for (const name of VARIABLES) {
    const value = saved[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  env.cleanup();
});

const names = (operations: SearchConfigOperations): string[] => Object.keys(operations).toSorted();
const members = (...groups: ReadonlyArray<keyof typeof SEARCH_CONFIG_MEMBERS>): string[] =>
  groups.flatMap((group) => [...SEARCH_CONFIG_MEMBERS[group]] as string[]).toSorted();

/** One shape of configuration and the members it needs. */
const CASES: ReadonlyArray<{
  readonly name: string;
  readonly config?: string;
  readonly variables?: Partial<Record<(typeof VARIABLES)[number], string>>;
  readonly needs: ReadonlyArray<keyof typeof SEARCH_CONFIG_MEMBERS>;
}> = [
  { name: "no setting", needs: ["always"] },
  { name: "a built-in provider", config: "embedding_provider: local\n", needs: ["always"] },
  {
    name: "a reference in the configuration",
    config: `embedding_api_key: ${JSON.stringify(NAMED_REFERENCE)}\n`,
    needs: ["always", "custody"],
  },
  {
    name: "a reference in the environment",
    variables: { OPEN_SECOND_BRAIN_EMBEDDING_API_KEY: NAMED_REFERENCE },
    needs: ["always", "custody"],
  },
  {
    name: "a registered embedding provider",
    config: "embedding_provider: example-profile\n",
    needs: ["always", "custody"],
  },
  {
    name: "a registered rerank provider",
    config: "search_rerank_provider: example-profile\n",
    needs: ["always"],
  },
  {
    name: "a registered rerank provider whose key is a reference",
    config: "search_rerank_provider: example-profile\n",
    variables: { EXAMPLE_RERANK_KEY: "$secret:example-name" },
    needs: ["always", "custody"],
  },
  {
    name: "the rerank kind of an HTTP endpoint",
    config: "search_rerank_kind: openai-compat\n",
    needs: ["always"],
  },
  {
    name: "the rerank kind of a decision model",
    config: "search_rerank_kind: decision-model\n",
    needs: ["always", "decision"],
  },
  {
    name: "the rerank kind of a decision model in the environment",
    variables: { OPEN_SECOND_BRAIN_SEARCH_RERANK_KIND: "decision-model" },
    needs: ["always", "decision"],
  },
];

for (const [consumer, compose] of Object.entries(COMPOSERS)) {
  describe(`the search configuration port of ${consumer}`, () => {
    for (const { name, config, variables, needs } of CASES) {
      test(`${name} composes ${needs.join(" and ")}`, async () => {
        if (config !== undefined) writeFileSync(configPath, config);
        for (const [key, value] of Object.entries(variables ?? {})) process.env[key] = value;
        expect(names(await compose(configPath))).toEqual(members(...needs));
      });
    }

    test("a configuration that cannot be read needs neither, and the resolver names it", async () => {
      const folder = join(env.vault, "machine-folder.yaml");
      mkdirSync(folder, { recursive: true });
      const operations = await compose(folder);
      expect(names(operations)).toEqual(members("always"));
      expect(() =>
        resolveSearchConfig({
          vault: env.vault,
          configPath: folder,
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          searchOperations: operations,
        }),
      ).toThrow(folder);
    });

    test("the custody operations are the bindings of the secrets door", async () => {
      writeFileSync(configPath, `embedding_api_key: ${JSON.stringify(NAMED_REFERENCE)}\n`);
      const operations = await compose(configPath);
      expect(operations.resolveNamedSecret).toBe(resolveNamedSecret);
      expect(operations.resolveMergedValue).toBe(resolveMergedValue);
    });

    test("the decision operations are the bindings of the decision model door", async () => {
      writeFileSync(configPath, "search_rerank_kind: decision-model\n");
      const operations = await compose(configPath);
      const door = await openDecisionModel().groups("config");
      for (const member of SEARCH_CONFIG_MEMBERS.decision) {
        expect<unknown>(operations[member]).toBe(Reflect.get(door, member));
      }
    });

    test("the vault scope is the one the policy door resolves", async () => {
      writeMd(env.vault, "kept/note.md", "# Kept\n");
      writeMd(env.vault, "left-out/note.md", "# Left out\n");
      writeMd(
        env.vault,
        "Brain/_brain.yaml",
        "schema_version: 1\nvault:\n  ignore_paths:\n    - left-out/\n",
      );
      const config = resolveSearchConfig({
        vault: env.vault,
        configPath,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        searchOperations: await compose(configPath),
      });
      const policy = await openPolicy({ vault: null, configPath: "unused" }).groups("scope");
      expect(config.scopeRules).toEqual(policy.resolveVaultScopeAt(env.vault, configPath).rules);
      const walked = [...walkVault(config, walkScope)].map((file) => file.relPath);
      expect(walked).toContain("kept/note.md");
      expect(walked.filter((path) => path.startsWith("left-out/"))).toEqual([]);
    });
  });
}

/** The files that may write a value of the port: the composers. */
const COMPOSER_FILES = [
  "hooks/lib/hook-vault.ts",
  "src/cli/helpers.ts",
  "src/mcp/rule-claims-operations.ts",
];

test("no shipped file outside the composers writes the search configuration port", () => {
  const writers: string[] = [];
  for (const { path, text } of [
    ...sourcesBelow("src"),
    ...sourcesBelow("hooks"),
    ...sourcesBelow("scripts"),
  ]) {
    if (!text.includes("resolveVaultScope")) continue;
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (
        ts.isObjectLiteralExpression(node) &&
        node.properties.some((entry) => entry.name?.getText(source) === "resolveVaultScope") &&
        node.properties.some((entry) => entry.name?.getText(source) === "readDeviceId")
      ) {
        writers.push(path);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  expect(writers.toSorted()).toEqual(COMPOSER_FILES);
});

/** Where the module that keeps named values declares its functions. */
const CUSTODY_FILES = "src/core/brain/secrets/";

/** The names of the port and of the walk decision, each with the files that may declare it. */
const OWNERS: Readonly<Record<string, string>> = {
  readDeviceId: "src/core/config.ts",
  resolveMergedValue: CUSTODY_FILES,
  resolveNamedSecret: CUSTODY_FILES,
  resolveVaultScope: "src/core/brain/policy/",
  resolveVaultScopeAt: "src/core/brain/policy/",
  admitToIndex: "src/core/brain/policy/",
  matchScope: "src/core/brain/policy/",
  mayDescend: "src/core/brain/policy/",
};

/** Every use of a name in `text` that is neither a read nor a member passed on. */
function ownValues(path: string, text: string): string[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const named = (node: ts.Node | undefined): string | null => {
    const name = node?.getText(source);
    if (name === undefined || !Object.hasOwn(OWNERS, name)) return null;
    return path.startsWith(OWNERS[name]!) ? null : name;
  };
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node)) {
      const name = named(node.name);
      const value = node.initializer;
      const passedOn =
        ts.isPropertyAccessExpression(value) && Object.hasOwn(OWNERS, value.name.text);
      if (name !== null && !passedOn) found.push(`${path}: ${name}`);
    } else if (
      (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) &&
      named(node.name) !== null
    ) {
      found.push(`${path}: ${named(node.name)}`);
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      named(node.name) !== null
    ) {
      found.push(`${path}: ${named(node.name)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("a value of the port or of the walk decision is only ever taken from its door", () => {
  const found: string[] = [];
  for (const { path, text } of [
    ...sourcesBelow("src"),
    ...sourcesBelow("hooks"),
    ...sourcesBelow("scripts"),
  ]) {
    if (!Object.keys(OWNERS).some((name) => text.includes(name))) continue;
    found.push(...ownValues(path, text));
  }
  expect(found).toEqual([]);
  // The rule sees a value written on the spot.
  expect(ownValues("src/a.ts", "const walk = { mayDescend: () => true };")).toEqual([
    "src/a.ts: mayDescend",
  ]);
  expect(ownValues("src/a.ts", "const walk = { mayDescend: policy.mayDescend };")).toEqual([]);
});
