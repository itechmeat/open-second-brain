/** The structural rule of the guided export shared by the verification protocols. */
export const GUIDED = "guided";

const OCCURRENCE = /\bguided\b/g;
const ACTION = /^\s*action (\w+) =/;
const IMPORT_INSTANCE = /^\s*import \w+\(.*\)\.\*/;

/** One line of a model file that uses `guided` in a way the rule forbids. */
export interface GuidedProblem {
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly reason: string;
}

/**
 * The net opening braces of one line and its code with comments removed,
 * skipping string literals for the count. `inBlock` carries a block comment
 * across lines.
 */
function scanLine(
  line: string,
  inBlock: boolean,
): { readonly delta: number; readonly inBlock: boolean; readonly code: string } {
  let delta = 0;
  let block = inBlock;
  let code = "";
  let index = 0;
  while (index < line.length) {
    const char = line[index]!;
    const next = line[index + 1];
    if (block) {
      if (char === "*" && next === "/") {
        block = false;
        index += 2;
      } else index += 1;
      continue;
    }
    if (char === '"') {
      code += char;
      index += 1;
      while (index < line.length) {
        code += line[index]!;
        if (line[index] === "\\") {
          index += 1;
          if (index < line.length) code += line[index]!;
          index += 1;
        } else if (line[index] === '"') {
          index += 1;
          break;
        } else index += 1;
      }
      continue;
    }
    if (char === "/" && next === "/") break;
    if (char === "/" && next === "*") {
      block = true;
      code += " ";
      index += 2;
      continue;
    }
    code += char;
    if (char === "{") delta += 1;
    else if (char === "}") delta -= 1;
    index += 1;
  }
  return { delta, inBlock: block, code };
}

/**
 * Every use of `guided` in `text` (the file `file`) that is not one of the
 * allowed forms. `scheduledChoice` is the pattern of the choices a guided
 * domain may be narrowed to. An action's scope opens on the brace of its
 * header line and closes when the brace depth returns to the depth before
 * that line; a one-line action ends on its own line.
 */
export function makeGuidedProblems(
  scheduledChoice: string,
): (file: string, text: string) => GuidedProblem[] {
  const forms: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp }> = [
    { name: "declaration", pattern: /^\s*const guided: bool$/ },
    { name: "binding", pattern: /\bguided = (?:true|false)(?=\s*[,)])/ },
    {
      name: "domain",
      pattern: new RegExp(
        String.raw`^\s*nondet \w+ = [\w.]+\.filter\(c => not\(guided\) or c == ${scheduledChoice}\)\.oneOf\(\)$`,
      ),
    },
    { name: "branch", pattern: /^\s*not\(guided\) or SCHEDULE\[idx\]\.act == "(\w+)",$/ },
    { name: "index", pattern: /^\s*idx' = if \(guided\) idx \+ 1 else idx,?$/ },
  ];
  return (file, text) => {
    const problems: GuidedProblem[] = [];
    let action: { readonly name: string; readonly depth: number } | null = null;
    let depth = 0;
    let inBlock = false;
    const lines = text.split(/\r?\n/);
    lines.forEach((line, index) => {
      const scanned = scanLine(line, inBlock);
      inBlock = scanned.inBlock;
      const { code } = scanned;
      const named = ACTION.exec(code);
      if (named !== null) action = { name: named[1]!, depth };
      depth += scanned.delta;
      const scope = action !== null && (named !== null || depth > action.depth) ? action : null;
      action = scope !== null && depth > scope.depth ? scope : null;
      const count = code.match(OCCURRENCE)?.length ?? 0;
      if (count === 0) return;
      const at = { file, line: index + 1, text: line.trim() };
      const trimmed = code.trimEnd();
      const form = forms.find((f) => f.pattern.test(trimmed));
      if (form === undefined || count !== 1) {
        problems.push({ ...at, reason: "not one of the allowed forms of guided" });
        return;
      }
      if (form.name === "binding" && !IMPORT_INSTANCE.test(code)) {
        problems.push({ ...at, reason: "binds guided outside a module instance" });
      }
      if (form.name === "branch") {
        const branch = form.pattern.exec(trimmed)![1];
        if (branch !== scope?.name) {
          problems.push({
            ...at,
            reason: `names the action ${branch} inside ${scope?.name ?? "no action"}`,
          });
        }
      }
    });
    return problems;
  };
}
