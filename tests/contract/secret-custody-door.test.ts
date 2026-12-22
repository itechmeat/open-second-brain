/**
 * The public surface of the door of `core/brain/secrets`: the exact value
 * and type names `src/core/brain/secrets/index.ts` exports, the file each
 * name is forwarded from, the whole-statement form of its type exports,
 * and the signatures the contract fixes (the path-level key readers, the
 * owner-protection input of the wrap and of the token readers, the time
 * reader of the token resolve and the explicit context of the run),
 * checked by compiling synthetic consumers in a temporary directory.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

import { tempDirs } from "../helpers/temp-dir.ts";

// Compiling the synthetic consumers type-checks everything the door loads.
setDefaultTimeout(60_000);

const mkTemp = tempDirs();

const REPO = resolve(import.meta.dir, "..", "..");
const TSCONFIG = join(REPO, "tsconfig.json");
const DOOR = join(REPO, "src", "core", "brain", "secrets", "index.ts");

interface Forwarded {
  readonly values: ReadonlyArray<string>;
  readonly types: ReadonlyArray<string>;
}

/** The inventory of the design section "Door", keyed by the specifier each name is forwarded from. */
const INVENTORY: Readonly<Record<string, Forwarded>> = {
  "./envelope.ts": {
    values: [
      "SECRET_STORE_PASSPHRASE_ENV",
      "SecretStoreKeyfileMissingError",
      "SecretStoreLockedError",
      "isEnvelopeBytes",
      "wrapKeyfile",
      "unlockKeyfile",
      "heldKeyOrRefusal",
    ],
    types: [],
  },
  "./store.ts": {
    values: [
      "keyPath",
      "tokenStorePath",
      "listSecrets",
      "setSecret",
      "removeSecret",
      "lockSecretKeyfile",
      "unlockSecretKeyfile",
      "unwrapSecretKeyfile",
      "storeLockedForThisProcess",
    ],
    types: [],
  },
  "./owner-copy.ts": { values: ["copyOwnerOnly", "ensureOwnerOnlyRoot"], types: [] },
  "./exec.ts": { values: ["runWithSecret", "SecretExecDeniedError"], types: [] },
  "./bundle.ts": {
    values: [
      "exportSecretBundle",
      "importSecretBundle",
      "bundleEgressScanTree",
      "bundleFromEgressScan",
      "resealBundleMetadata",
    ],
    types: [],
  },
  "./sync-exposure.ts": {
    values: [
      "secretsSyncExposure",
      "attestationKeysSyncExposure",
      "formatSecretsSyncExposure",
      "formatWrappedKeyfileExposure",
      "formatAttestationKeysSyncExposure",
      "formatAttestationWrappedKeysSyncExposure",
    ],
    types: [],
  },
  "./device-token-path.ts": { values: ["DEVICE_TOKEN_FILE", "deviceTokenStorePath"], types: [] },
  "./secret-resolver.ts": { values: ["resolveMergedValue", "resolveNamedSecret"], types: [] },
  "./token-store.ts": {
    values: [
      "mintAgentToken",
      "rotateAgentToken",
      "revokeAgentToken",
      "listAgentTokens",
      "listAgentTokensAt",
      "hasAnyAgentTokenAt",
      "resolveAgentForTokenAt",
      "tokenMapReadPath",
      "isPlaceholderAgentName",
      "isValidMcpTokenName",
      "McpTokenPlaceholderAgentError",
      "McpTokenStoreError",
      "ROTATION_GRACE_MS",
    ],
    types: [],
  },
  "./owner-protection.ts": { values: [], types: ["OwnerProtection"] },
  "./context.ts": { values: [], types: ["SecretContext", "SecretInvocation"] },
};

const VALUE_COUNT = 48;
const TYPE_COUNT = 3;

/** Names the door keeps private: the raw store read, the exec resolver, a reference name nobody moved for. */
const PRIVATE_NAMES = ["readStore", "resolveSecretForExec", "listSecretReferences"];

const sorted = (names: ReadonlyArray<string>): string[] => names.toSorted();

const expectedValues = sorted(Object.values(INVENTORY).flatMap((f) => f.values));
const expectedTypes = sorted(Object.values(INVENTORY).flatMap((f) => f.types));

interface DoorStatements extends Forwarded {
  /** Each exported name with the specifier its statement forwards it from. */
  readonly origin: ReadonlyMap<string, string>;
}

/** The names the door exports, split by whole-statement form; throws on any other statement. */
function doorStatements(path: string): DoorStatements {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
  const values: string[] = [];
  const types: string[] = [];
  const origin = new Map<string, string>();
  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      throw new Error(`${path}: a door holds only named re-exports`);
    }
    for (const element of statement.exportClause.elements) {
      if (element.isTypeOnly)
        throw new Error(`${path}: inline type modifier on ${element.name.text}`);
      (statement.isTypeOnly ? types : values).push(element.name.text);
      origin.set(element.name.text, statement.moduleSpecifier.text);
    }
  }
  return { values, types, origin };
}

function compilerOptions(): ts.CompilerOptions {
  const config = ts.readConfigFile(TSCONFIG, ts.sys.readFile);
  return ts.parseJsonConfigFileContent(config.config, ts.sys, REPO, undefined, TSCONFIG).options;
}

interface CompileCase {
  readonly name: string;
  readonly source: string;
  /** The exact diagnostic codes the case must produce, or none for a passing neighbour. */
  readonly codes: ReadonlyArray<number>;
}

const MISSING_EXPORT = [2305];
const ARGUMENT_TYPE = [2345];
const ARGUMENT_COUNT = [2554];
const READ_ONLY = [2540];

const doorSpecifier = JSON.stringify(DOOR);

const STAND_IN = `type Protect = import(${doorSpecifier}).SecretContext["protectToOwner"];
const protect = (() => true) as unknown as Protect;
const invoke = (async () => ({ stdout: "", stderr: "", exitCode: 0 })) as unknown as SecretInvocation;
const keyfile = "/vault/keyfile";
const tokenMap = "/vault/mcp-tokens.json";
`;

/** The stand-in with the one type it names, for a case that imports nothing else from the door. */
const STAND_IN_ALONE = `import type { SecretInvocation } from ${doorSpecifier};
${STAND_IN}`;

const COMPILE_CASES: ReadonlyArray<CompileCase> = [
  {
    name: "door-neighbour",
    source: `import {
  heldKeyOrRefusal, unlockKeyfile, wrapKeyfile, listSecrets, runWithSecret, SecretExecDeniedError,
  listAgentTokensAt, hasAnyAgentTokenAt, resolveAgentForTokenAt, ROTATION_GRACE_MS,
} from ${doorSpecifier};
import type { SecretContext, SecretInvocation } from ${doorSpecifier};
${STAND_IN}
export const use = async (vault: string, argv: ReadonlyArray<string>, protect2: typeof protect) => {
  const key: Buffer = heldKeyOrRefusal(keyfile);
  const dek: Buffer = unlockKeyfile(keyfile, "phrase");
  const envelope = wrapKeyfile(keyfile, "phrase", dek, protect);
  const names = listSecrets(vault, protect).map((meta) => meta.name);
  const tokens = listAgentTokensAt(tokenMap, protect);
  const any: boolean = hasAnyAgentTokenAt(tokenMap, protect);
  const who = resolveAgentForTokenAt(tokenMap, "presented", protect, Date.now);
  const ctx: SecretContext = { agent: "tester", now: new Date(0), protectToOwner: protect, invoke };
  const run = await runWithSecret(vault, "api-key", argv, ctx);
  const invocation: SecretInvocation = (request) =>
    Promise.resolve({ stdout: request.injection.name + request.argv.join(""), stderr: "", exitCode: 0 });
  const denied = new SecretExecDeniedError("api-key", "cmd", []);
  return [key, dek, envelope, names, tokens, any, who, run, invocation, denied, ROTATION_GRACE_MS];
};`,
    codes: [],
  },
  ...PRIVATE_NAMES.map((name) => ({
    name: `private-${name}`,
    source: `import { ${name} } from ${doorSpecifier};\nexport { ${name} };`,
    codes: MISSING_EXPORT,
  })),
  {
    name: "wrap-without-protection",
    source: `import { wrapKeyfile } from ${doorSpecifier};
${STAND_IN_ALONE}
export const wrapped = wrapKeyfile(keyfile, "phrase", Buffer.alloc(32));`,
    codes: ARGUMENT_COUNT,
  },
  {
    name: "tokens-without-protection",
    source: `import { listAgentTokensAt } from ${doorSpecifier};
export const tokens = listAgentTokensAt("/vault/mcp-tokens.json");`,
    codes: ARGUMENT_COUNT,
  },
  {
    name: "any-token-without-protection",
    source: `import { hasAnyAgentTokenAt } from ${doorSpecifier};
export const any = hasAnyAgentTokenAt("/vault/mcp-tokens.json");`,
    codes: ARGUMENT_COUNT,
  },
  {
    name: "resolve-without-protection",
    source: `import { resolveAgentForTokenAt } from ${doorSpecifier};
export const who = resolveAgentForTokenAt("/vault/mcp-tokens.json", "presented", Date.now);`,
    codes: ARGUMENT_COUNT,
  },
  {
    name: "resolve-without-time",
    source: `import { resolveAgentForTokenAt } from ${doorSpecifier};
${STAND_IN_ALONE}
export const who = resolveAgentForTokenAt(tokenMap, "presented", protect);`,
    codes: ARGUMENT_COUNT,
  },
  {
    name: "run-without-invocation",
    source: `import { runWithSecret } from ${doorSpecifier};
${STAND_IN_ALONE}
export const run = (vault: string) =>
  runWithSecret(vault, "api-key", ["echo"], { agent: "tester", now: new Date(0), protectToOwner: protect });`,
    codes: ARGUMENT_TYPE,
  },
  {
    name: "run-without-protection",
    source: `import { runWithSecret } from ${doorSpecifier};
${STAND_IN_ALONE}
export const run = (vault: string) =>
  runWithSecret(vault, "api-key", ["echo"], { agent: "tester", now: new Date(0), invoke });`,
    codes: ARGUMENT_TYPE,
  },
  {
    name: "run-with-audit-context-alone",
    source: `import { runWithSecret } from ${doorSpecifier};
${STAND_IN_ALONE}
export const run = (vault: string) => runWithSecret(vault, "api-key", ["echo"], { agent: "tester", now: new Date(0) });`,
    codes: ARGUMENT_TYPE,
  },
  {
    name: "key-readers-stay-path-level",
    source: `import { heldKeyOrRefusal } from ${doorSpecifier};
export const key = heldKeyOrRefusal("/vault/keyfile", "phrase");`,
    codes: ARGUMENT_COUNT,
  },
  {
    name: "context-writable",
    source: `import type { SecretContext } from ${doorSpecifier};
export const f = (c: SecretContext) => { c.agent = "other"; };`,
    codes: READ_ONLY,
  },
  {
    name: "invocation-result-shape",
    source: `import type { SecretInvocation } from ${doorSpecifier};
export const invoke: SecretInvocation = (request) =>
  Promise.resolve({ stdout: request.injection.name + request.argv.join(" "), stderr: "", code: 0 });`,
    // The result is not assignable to the result type: the status field is `exitCode`.
    codes: [2322],
  },
];

/** Compile every case in one program; the diagnostic codes of each case file. */
function compileCases(): Map<string, number[]> {
  const dir = mkTemp("o2b-custody-door-compile-");
  const files = COMPILE_CASES.map((c) => {
    const file = join(dir, `${c.name}.ts`);
    writeFileSync(file, `${c.source}\n`);
    return file;
  });
  const program = ts.createProgram(files, compilerOptions());
  const codes = new Map<string, number[]>();
  for (const [index, file] of files.entries()) {
    const sourceFile = program.getSourceFile(file);
    if (sourceFile === undefined) throw new Error(`not compiled: ${file}`);
    const diagnostics = [
      ...program.getSyntacticDiagnostics(sourceFile),
      ...program.getSemanticDiagnostics(sourceFile),
    ];
    codes.set(
      COMPILE_CASES[index]!.name,
      diagnostics.map((d) => d.code),
    );
  }
  return codes;
}

describe("the door of core/brain/secrets", () => {
  test("the inventory holds 48 values and 3 types", () => {
    expect([expectedValues.length, expectedTypes.length]).toEqual([VALUE_COUNT, TYPE_COUNT]);
  });

  test("it exports exactly its values and whole-statement types", async () => {
    const statements = doorStatements(DOOR);
    expect(sorted(statements.values)).toEqual(expectedValues);
    expect(sorted(statements.types)).toEqual(expectedTypes);
    const loaded = await import(DOOR);
    expect(sorted(Object.keys(loaded))).toEqual(expectedValues);
  });

  test("each name is forwarded from the file that declares it", () => {
    const { origin } = doorStatements(DOOR);
    for (const [specifier, forwarded] of Object.entries(INVENTORY)) {
      for (const name of [...forwarded.values, ...forwarded.types]) {
        expect([name, origin.get(name)]).toEqual([name, specifier]);
      }
    }
  });

  test("the surface check rejects an extra export, an inline type modifier and a local statement", () => {
    const dir = mkTemp("o2b-custody-door-synthetic-");
    const door = (name: string, text: string): string => {
      const path = join(dir, `${name}.ts`);
      writeFileSync(path, text);
      return path;
    };
    const extra = doorStatements(door("extra", `export { readStore } from "./store.ts";\n`));
    expect(extra.values).toContain("readStore");
    expect(expectedValues).not.toContain("readStore");
    expect(() =>
      doorStatements(door("inline", 'export { type SecretContext } from "./context.ts";\n')),
    ).toThrow(/inline type modifier/);
    expect(() => doorStatements(door("local", "export const local = 1;\n"))).toThrow(
      /only named re-exports/,
    );
  });

  test("every type name is a type only, and every value statement carries a value", () => {
    const program = ts.createProgram([DOOR], compilerOptions());
    const checker = program.getTypeChecker();
    const symbol = checker.getSymbolAtLocation(program.getSourceFile(DOOR)!)!;
    const meanings = new Map<string, ts.SymbolFlags>();
    for (const exported of checker.getExportsOfModule(symbol)) {
      const target =
        exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      meanings.set(exported.name, target.flags);
    }
    for (const name of expectedValues) {
      expect([name, (meanings.get(name) ?? 0) & ts.SymbolFlags.Value]).not.toEqual([name, 0]);
    }
    for (const name of expectedTypes) {
      const flags = meanings.get(name) ?? 0;
      expect([name, flags & ts.SymbolFlags.Value, (flags & ts.SymbolFlags.Type) !== 0]).toEqual([
        name,
        0,
        true,
      ]);
    }
  });

  test("each synthetic consumer gets exactly its intended diagnostic, the neighbours none", () => {
    const codes = compileCases();
    for (const c of COMPILE_CASES) {
      const got = codes.get(c.name) ?? [];
      expect([c.name, sorted(got.map(String))]).toEqual([c.name, sorted(c.codes.map(String))]);
    }
  });
});
