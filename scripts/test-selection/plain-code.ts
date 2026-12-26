/**
 * Fixed code handed to an interpreter that can reach nothing but its own
 * process: `setTimeout(() => {}, 1000)`, `process.exit(0)` or no code at
 * all, the children tests start for a process id. Everything it may name
 * is listed; any other name, a load or a computed member leaves the
 * launch unbounded.
 */

import ts from "typescript-api";

/** Globals that neither load code, read files nor start a process. */
const PLAIN_GLOBALS: ReadonlySet<string> = new Set([
  "Array",
  "Boolean",
  "Date",
  "JSON",
  "Math",
  "Number",
  "Promise",
  "String",
  "clearInterval",
  "clearTimeout",
  "console",
  "process",
  "setInterval",
  "setTimeout",
  "undefined",
]);
/** Members of `process` with the same property. */
const PLAIN_PROCESS: ReadonlySet<string> = new Set([
  "argv",
  "cwd",
  "env",
  "exit",
  "exitCode",
  "on",
  "once",
  "pid",
  "platform",
  "ppid",
  "stderr",
  "stdin",
  "stdout",
]);
/** Members through which any value reaches the function constructor. */
const REFLECTIVE: ReadonlySet<string> = new Set(["constructor", "__proto__", "prototype"]);

/** Whether `text` is code of that kind. */
export function isPlainCode(text: string): boolean {
  const file = ts.createSourceFile("code.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const faults =
    (file as unknown as { parseDiagnostics?: ReadonlyArray<unknown> }).parseDiagnostics ?? [];
  if (faults.length > 0) return false;
  const declared = new Set<string>();
  const collect = (node: ts.Node): void => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isIdentifier(node.name))
      declared.add(node.name.text);
    ts.forEachChild(node, collect);
  };
  collect(file);
  const plain = (node: ts.Node): boolean => {
    if (
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isImportEqualsDeclaration(node) ||
      ts.isMetaProperty(node) ||
      ts.isElementAccessExpression(node) ||
      node.kind === ts.SyntaxKind.ImportKeyword ||
      node.kind === ts.SyntaxKind.ThisKeyword
    )
      return false;
    if (ts.isPropertyAccessExpression(node)) {
      const member = node.name.text;
      if (REFLECTIVE.has(member)) return false;
      if (ts.isIdentifier(node.expression) && node.expression.text === "process")
        return PLAIN_PROCESS.has(member);
      return plain(node.expression);
    }
    if (ts.isIdentifier(node)) {
      // `process` alone would hand every member on.
      if (node.text === "process") return false;
      return declared.has(node.text) || PLAIN_GLOBALS.has(node.text);
    }
    return ts.forEachChild(node, (child) => (plain(child) ? undefined : true)) !== true;
  };
  return plain(file);
}
