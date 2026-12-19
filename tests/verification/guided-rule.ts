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
 * The net opening braces of one line, skipping strings, line comments and
 * block comments. `inBlock` carries a block comment across lines.
 */
function braceDelta(
  line: string,
  inBlock: boolean,
): { readonly delta: number; readonly inBlock: boolean } {
  let delta = 0;
  let block = inBlock;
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
      index += 1;
      while (index < line.length) {
        if (line[index] === "\\") index += 2;
        else if (line[index] === '"') {
          index += 1;
          break;
        } else index += 1;
      }
      continue;
    }
    if (char === "/" && next === "/") break;
    if (char === "/" && next === "*") {
      block = true;
      index += 2;
      continue;
    }
    if (char === "{") delta += 1;
    else if (char === "}") delta -= 1;
    index += 1;
  }
  return { delta, inBlock: block };
}

/**
 * Every use of `guided` in `text` (the file `file`) that is not one of the
 * allowed forms. `scheduledChoice` is the pattern of the choices a guided
 * domain may be narrowed to. An action's scope opens on the brace of its
 * header line and closes when the brace depth returns to the depth before
 * that line; a one-line action ends before the next line is read.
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
      const named = ACTION.exec(line);
      if (named !== null) action = { name: named[1]!, depth };
      const braces = braceDelta(line, inBlock);
      inBlock = braces.inBlock;
      depth += braces.delta;
      if (action !== null && named === null && depth <= action.depth) action = null;
      const count = line.match(OCCURRENCE)?.length ?? 0;
      if (count === 0) return;
      const at = { file, line: index + 1, text: line.trim() };
      const form = forms.find((f) => f.pattern.test(line));
      if (form === undefined || count !== 1) {
        problems.push({ ...at, reason: "not one of the allowed forms of guided" });
        return;
      }
      if (form.name === "binding" && !IMPORT_INSTANCE.test(line)) {
        problems.push({ ...at, reason: "binds guided outside a module instance" });
      }
      if (form.name === "branch") {
        const branch = form.pattern.exec(line)![1];
        if (branch !== action?.name) {
          problems.push({
            ...at,
            reason: `names the action ${branch} inside ${action?.name ?? "no action"}`,
          });
        }
      }
    });
    return problems;
  };
}
