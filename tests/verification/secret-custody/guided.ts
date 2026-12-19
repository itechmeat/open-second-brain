/**
 * The structural rule of the guided export: every use of `guided` in a
 * model file is one of the three allowed forms, so a guided run narrows
 * only the choice selection and the schedule indexing.
 */
export const GUIDED = "guided";

const SCHEDULED_CHOICE = String.raw`(?:INITIAL|SCHEDULE\[idx\]\.(?:who|vault|key|n)|rawOf\(SCHEDULE\[idx\]\.n\))`;

const FORMS: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp }> = [
  { name: "declaration", pattern: /^\s*const guided: bool$/ },
  { name: "binding", pattern: /\bguided = (?:true|false)(?=\s*[,)])/ },
  {
    name: "domain",
    pattern: new RegExp(
      String.raw`^\s*nondet \w+ = [\w.]+\.filter\(c => not\(guided\) or c == ${SCHEDULED_CHOICE}\)\.oneOf\(\)$`,
    ),
  },
  { name: "branch", pattern: /^\s*not\(guided\) or SCHEDULE\[idx\]\.act == "(\w+)",$/ },
  { name: "index", pattern: /^\s*idx' = if \(guided\) idx \+ 1 else idx,?$/ },
];

const OCCURRENCE = /\bguided\b/g;
const ACTION = /^\s*action (\w+) =/;
const IMPORT_INSTANCE = /^\s*import \w+\(.*\)\.\*/;
const COMMENT = /\/\/.*$/;
const STRING = /"(?:\\.|[^"\\])*"/g;

/** The net opening braces of one line, ignoring comments and string literals. */
function braceDelta(line: string): number {
  let delta = 0;
  for (const char of line.replace(COMMENT, "").replace(STRING, "")) {
    if (char === "{") delta += 1;
    else if (char === "}") delta -= 1;
  }
  return delta;
}

export interface GuidedProblem {
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly reason: string;
}

export function guidedProblems(file: string, text: string): GuidedProblem[] {
  const problems: GuidedProblem[] = [];
  let action: { readonly name: string; readonly depth: number } | null = null;
  let depth = 0;
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const named = ACTION.exec(line);
    if (named !== null) action = { name: named[1]!, depth };
    depth += braceDelta(line);
    if (action !== null && named === null && depth <= action.depth) action = null;
    const count = line.match(OCCURRENCE)?.length ?? 0;
    if (count === 0) return;
    const at = { file, line: index + 1, text: line.trim() };
    const form = FORMS.find((f) => f.pattern.test(line));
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
}
