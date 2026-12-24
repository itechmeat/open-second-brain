/**
 * What the opener file of a light door imports, read off its syntax tree:
 * its static value imports, and the specifiers of its dynamic imports by
 * the group method that holds each. Both load tests hold a door to it.
 */
import { readFileSync } from "node:fs";
import ts from "typescript-api";

/** Where an import of the opener sits: the group method that holds it, or none. */
export const OUTSIDE_A_METHOD = "<outside a group method>";

export interface OpenerFacts {
  readonly staticValueImports: ReadonlyArray<string>;
  readonly importsByMethod: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly methods: ReadonlyArray<string>;
}

/** The facts of the opener file at `path`. */
export function openerFacts(path: string): OpenerFacts {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
  const staticValueImports: string[] = [];
  const importsByMethod = new Map<string, string[]>();
  const methods: string[] = [];
  const visit = (node: ts.Node, method: string): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (node.importClause?.isTypeOnly !== true) {
        staticValueImports.push(node.moduleSpecifier.text);
      }
    }
    let inside = method;
    if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) {
      inside = node.name.text;
      methods.push(inside);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      const specifier =
        arg !== undefined && ts.isStringLiteral(arg) ? arg.text : "<non-literal import>";
      importsByMethod.set(inside, [...(importsByMethod.get(inside) ?? []), specifier]);
    }
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  visit(source, OUTSIDE_A_METHOD);
  return { staticValueImports, importsByMethod, methods };
}
