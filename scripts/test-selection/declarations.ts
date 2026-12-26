/**
 * The first pass of the file analysis: imports, top-level declarations and
 * exports, with the static edges they create and the top-level functions
 * whose parameters and returns later passes follow.
 */

import ts from "typescript-api";

import { declarationSpecifier, specifierImportedName } from "../boundaries/imports.ts";
import {
  type CallRecord,
  type Edge,
  type Export,
  INIT,
  type Launch,
  NAMESPACE,
  type Observation,
  type OpenLoad,
} from "./facts.ts";
import { bindingNames, hasModifier } from "./syntax.ts";
import { UNKNOWN, type Value } from "./values.ts";

/** What the passes of one file collect. */
export class Collector {
  readonly edges: Edge[] = [];
  readonly openLoads: OpenLoad[] = [];
  readonly decls = new Set<string>();
  readonly refs = new Map<string, Set<string>>();
  readonly members = new Map<string, Set<string>>();
  readonly imports = new Map<string, { spec: string; name: string }>();
  readonly exports = new Map<string, Export>();
  readonly stars: string[] = [];
  readonly launches: Launch[] = [];
  readonly observations: Observation[] = [];
  readonly calls: CallRecord[] = [];
  readonly escapes = new Map<string, Set<string>>();
  readonly segments = new Map<string, Set<string>>();
  readonly metadataNames = new Map<string, Set<string>>();
  readonly exportedValues = new Map<string, Value>();
  readonly returnValues = new Map<string, Value>();
  readonly testWords = new Set<string>();

  add(map: Map<string, Set<string>>, owner: string, value: string): void {
    const set = map.get(owner) ?? new Set<string>();
    set.add(value);
    map.set(owner, set);
  }
}

/** Read the imports, declarations and exports of `sourceFile` into `c`; return its top-level functions. */
export function collectDeclarations(
  sourceFile: ts.SourceFile,
  c: Collector,
): Map<string, ts.SignatureDeclaration> {
  const topFunctions = new Map<string, ts.SignatureDeclaration>();
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const spec = declarationSpecifier(statement);
      const clause = statement.importClause;
      if (spec === null) continue;
      if (clause === undefined) {
        c.edges.push({ spec, owner: INIT, when: "static", form: "side-effect" });
        continue;
      }
      if (clause.isTypeOnly) continue;
      c.edges.push({ spec, owner: INIT, when: "static", form: "import" });
      if (clause.name !== undefined) c.imports.set(clause.name.text, { spec, name: "default" });
      const bindings = clause.namedBindings;
      if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        c.imports.set(bindings.name.text, { spec, name: NAMESPACE });
      } else if (bindings !== undefined) {
        for (const element of bindings.elements) {
          if (element.isTypeOnly) continue;
          c.imports.set(element.name.text, { spec, name: specifierImportedName(element) });
        }
      }
    } else if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      const spec = declarationSpecifier(statement);
      const clause = statement.exportClause;
      if (spec !== null) {
        c.edges.push({ spec, owner: INIT, when: "static", form: "re-export" });
        if (clause === undefined) c.stars.push(spec);
        else if (ts.isNamespaceExport(clause))
          c.exports.set(clause.name.text, { spec, name: NAMESPACE });
        else
          for (const element of clause.elements) {
            if (!element.isTypeOnly)
              c.exports.set(element.name.text, { spec, name: specifierImportedName(element) });
          }
      } else if (clause !== undefined && ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          if (!element.isTypeOnly)
            c.exports.set(element.name.text, { local: specifierImportedName(element) });
        }
      }
    } else if (ts.isFunctionDeclaration(statement)) {
      const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
      const name = statement.name?.text ?? "default";
      c.decls.add(name);
      topFunctions.set(name, statement);
      if (hasModifier(statement, ts.SyntaxKind.ExportKeyword))
        c.exports.set(isDefault ? "default" : name, { local: name });
    } else if (ts.isClassDeclaration(statement)) {
      const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
      const name = statement.name?.text ?? "default";
      c.decls.add(name);
      if (hasModifier(statement, ts.SyntaxKind.ExportKeyword))
        c.exports.set(isDefault ? "default" : name, { local: name });
    } else if (ts.isVariableStatement(statement)) {
      const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
      for (const declaration of statement.declarationList.declarations) {
        const names: string[] = [];
        bindingNames(declaration.name, names);
        for (const name of names) {
          c.decls.add(name);
          if (exported) c.exports.set(name, { local: name });
        }
        const init = declaration.initializer;
        if (
          ts.isIdentifier(declaration.name) &&
          init !== undefined &&
          (ts.isArrowFunction(init) || ts.isFunctionExpression(init))
        ) {
          topFunctions.set(declaration.name.text, init);
        }
      }
    } else if (ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement)) {
      if (ts.isIdentifier(statement.name)) {
        c.decls.add(statement.name.text);
        if (hasModifier(statement, ts.SyntaxKind.ExportKeyword))
          c.exports.set(statement.name.text, { local: statement.name.text });
      }
    } else if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      if (ts.isIdentifier(statement.expression)) {
        c.exports.set("default", { local: statement.expression.text });
      } else {
        c.decls.add("default");
        c.exports.set("default", { local: "default" });
      }
    } else if (ts.isImportEqualsDeclaration(statement) && !statement.isTypeOnly) {
      const ref = statement.moduleReference;
      if (ts.isExternalModuleReference(ref) && ts.isStringLiteral(ref.expression)) {
        c.edges.push({
          spec: ref.expression.text,
          owner: INIT,
          when: "static",
          form: "import-equals",
        });
        c.imports.set(statement.name.text, { spec: ref.expression.text, name: NAMESPACE });
      } else {
        c.openLoads.push({
          owner: INIT,
          form: "import-equals",
          target: UNKNOWN,
          detail: statement.getText(sourceFile).slice(0, 80),
        });
      }
    }
  }

  return topFunctions;
}
