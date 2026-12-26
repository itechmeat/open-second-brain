/**
 * The TypeScript side of the door check (design Decision 7, "Door"): a
 * program over the real door and a synthetic consumer, built with the
 * project's compiler options, and the same program with one door file
 * replaced in memory. A loader error or the type stripping of `bun test`
 * proves nothing, so every assertion here reads the compiler's own
 * diagnostics and symbols.
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript-api";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const DOOR = resolve(REPO, "src", "core", "store-engine", "index.ts");
export const ENGINE_TYPES = resolve(REPO, "src", "core", "store-engine", "types.ts");
const LEGACY_OPEN = resolve(REPO, "src", "core", "store", "store-open.ts");

/** The project's compiler options. */
export function projectOptions(): ts.CompilerOptions {
  const read = ts.readConfigFile(resolve(REPO, "tsconfig.json"), ts.sys.readFile);
  return { ...ts.parseJsonConfigFileContent(read.config, ts.sys, REPO).options, noEmit: true };
}

/** A program over `consumer` (text of a file at `consumerPath`), with door files replaced as asked. */
export function programWith(
  consumerPath: string,
  consumer: string,
  replaced: ReadonlyMap<string, string> = new Map(),
): ts.Program {
  const options = projectOptions();
  const host = ts.createCompilerHost(options);
  const files = new Map<string, string>([[resolve(consumerPath), consumer], ...replaced]);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, language, onError, fresh) => {
    const text = files.get(resolve(name));
    return text === undefined
      ? getSourceFile(name, language, onError, fresh)
      : ts.createSourceFile(name, text, language, true);
  };
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (name) => files.has(resolve(name)) || fileExists(name);
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => files.get(resolve(name)) ?? readFile(name);
  return ts.createProgram([resolve(consumerPath)], options, host);
}

/** One diagnostic of a file: its 1-based line and code. */
export interface Found {
  readonly line: number;
  readonly code: number;
}

/** The diagnostics the compiler reports for `path` in `program`. */
export function diagnosticsOf(program: ts.Program, path: string): Found[] {
  const source = program.getSourceFile(resolve(path));
  if (source === undefined) throw new Error(`${path} is not part of the program`);
  return ts
    .getPreEmitDiagnostics(program, source)
    .filter((d) => d.file !== undefined && resolve(d.file.fileName) === resolve(path))
    .map((d) => ({
      line: d.file!.getLineAndCharacterOfPosition(d.start ?? 0).line + 1,
      code: d.code,
    }));
}

/** The 1-based line of the first line of `text` that holds `marker`. */
export function lineOf(text: string, marker: string): number {
  const index = text.split("\n").findIndex((l) => l.includes(marker));
  if (index === -1) throw new Error(`no line holds ${marker}`);
  return index + 1;
}

/** What the door exports, split by kind, with each function's printed signature. */
export interface DoorExports {
  readonly values: ReadonlyArray<string>;
  readonly types: ReadonlyArray<string>;
  readonly signatures: Readonly<Record<string, string>>;
}

/** The exports of the door in `program`, read from the type checker. */
export function doorExports(program: ts.Program): DoorExports {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(DOOR);
  if (source === undefined) throw new Error("the door is not part of the program");
  const module = checker.getSymbolAtLocation(source);
  if (module === undefined) throw new Error("the door is no module");
  const values: string[] = [];
  const types: string[] = [];
  const signatures: Record<string, string> = {};
  for (const exported of checker.getExportsOfModule(module)) {
    const target =
      (exported.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(exported) : exported;
    if ((target.flags & ts.SymbolFlags.Value) === 0) {
      types.push(exported.name);
      continue;
    }
    values.push(exported.name);
    if ((target.flags & ts.SymbolFlags.Function) !== 0 && target.valueDeclaration !== undefined) {
      signatures[exported.name] = checker.typeToString(
        checker.getTypeOfSymbolAtLocation(target, target.valueDeclaration),
        undefined,
        ts.TypeFormatFlags.NoTruncation,
      );
    }
  }
  return { values: values.toSorted(), types: types.toSorted(), signatures };
}

/** The import specifier of the door and of the legacy open, for a consumer anywhere. */
export const DOOR_URL = DOOR.split("\\").join("/");
export const LEGACY_OPEN_URL = LEGACY_OPEN.split("\\").join("/");
