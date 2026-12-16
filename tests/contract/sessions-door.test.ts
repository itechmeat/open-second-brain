/**
 * The public surface of the door of `core/brain/sessions`: the exact value
 * and type names `src/core/brain/sessions/index.ts` exports, the file each
 * name is forwarded from, the whole-statement form of its type exports,
 * and a name the door keeps private, checked by compiling synthetic
 * consumers in a temporary directory.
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
const DOOR = join(REPO, "src", "core", "brain", "sessions", "index.ts");

interface Forwarded {
  readonly values: ReadonlyArray<string>;
  readonly types: ReadonlyArray<string>;
}

/** The inventory of design Decision 3, keyed by the specifier each name is forwarded from. */
const INVENTORY: Readonly<Record<string, Forwarded>> = {
  "./import.ts": {
    values: ["importSession", "importSessionPath", "IMPORT_WRITE_MODE"],
    types: [],
  },
  "./discover.ts": {
    values: [
      "discoverSessions",
      "discoveryGap",
      "readSessionLedger",
      "recordSessionImports",
      "runtimeForPath",
    ],
    types: ["RuntimeCoverage", "SessionDiscovery", "SessionImportRecord"],
  },
  "./dream-transcript.ts": {
    values: ["isDreamSessionTranscript"],
    types: [],
  },
  "./mining-census.ts": {
    values: ["buildMiningCensus", "minedTurnMaterial"],
    types: ["SessionMiningCensus"],
  },
  "./checkpoint.ts": { values: ["SESSION_RESUME_DISCARD"], types: ["SessionResumeDiscard"] },
  "./types.ts": {
    values: ["SessionImportError", "isSessionAdapterId"],
    types: ["SessionAdapterId", "SessionTurn"],
  },
  "./registry.ts": {
    values: ["detectAdapterFromHead", "getAdapter", "sessionAdapterFormatChoices"],
    types: [],
  },
  "./head.ts": { values: ["readSessionDetectHead"], types: [] },
  "./validate-feedback.ts": { values: ["validateBrainFeedbackInput"], types: [] },
};

const VALUE_COUNT = 19;
const TYPE_COUNT = 7;

/** A name that only tests use; the door keeps it private. */
const PRIVATE_NAME = "lineReaderRetainedBytes";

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
  /** The single diagnostic code the case must produce, or none for a passing neighbour. */
  readonly codes: ReadonlyArray<number>;
}

const MISSING_EXPORT = [2305, 2724];
const doorSpecifier = JSON.stringify(DOOR);

const COMPILE_CASES: ReadonlyArray<CompileCase> = [
  {
    name: "door-neighbour",
    source: `import { detectAdapterFromHead, readSessionDetectHead } from ${doorSpecifier};
import type { SessionTurn } from ${doorSpecifier};
export const detect = (path: string) => detectAdapterFromHead(readSessionDetectHead(path));
export const roleOf = (turn: SessionTurn) => turn.role;`,
    codes: [],
  },
  {
    name: "private-line-reader",
    source: `import { ${PRIVATE_NAME} } from ${doorSpecifier};\nexport { ${PRIVATE_NAME} };`,
    codes: MISSING_EXPORT,
  },
];

/** Compile every case in one program; the diagnostic codes of each case file. */
function compileCases(): Map<string, number[]> {
  const dir = mkTemp("o2b-sessions-door-compile-");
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

describe("the door of core/brain/sessions", () => {
  test("the inventory holds 19 values and 7 types", () => {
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
    const dir = mkTemp("o2b-sessions-door-synthetic-");
    const door = (name: string, text: string): string => {
      const path = join(dir, `${name}.ts`);
      writeFileSync(path, text);
      return path;
    };
    const extra = doorStatements(
      door("extra", `export { readLines, ${PRIVATE_NAME} } from "./read-lines.ts";\n`),
    );
    expect(extra.values).toContain(PRIVATE_NAME);
    expect(expectedValues).not.toContain(PRIVATE_NAME);
    expect(() =>
      doorStatements(door("inline", 'export { type SessionTurn } from "./types.ts";\n')),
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

  test("a consumer of a private name fails to type-check, its neighbour passes", () => {
    const codes = compileCases();
    for (const c of COMPILE_CASES) {
      const got = codes.get(c.name) ?? [];
      if (c.codes.length === 0) {
        expect([c.name, got]).toEqual([c.name, []]);
      } else {
        expect([c.name, got.length]).toEqual([c.name, 1]);
        expect([c.name, c.codes.includes(got[0]!)]).toEqual([c.name, true]);
      }
    }
  });
});
