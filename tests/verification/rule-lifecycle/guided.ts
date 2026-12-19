/**
 * The structural rule of the guided export (design decision 5 of the
 * change `pulse-verification-pilot`, `verification/pulse/decisions.md`
 * "Guided export"): every use of `guided` in a model file is one of three
 * forms, so a guided run narrows choices to its schedule and changes no
 * guard, fold rule or observation. The parameter's declaration and the
 * instance bindings that set it are the only other places it may appear.
 */

/** The name of the parameter. */
export const GUIDED = "guided";

/** The scheduled choices a guided domain may be narrowed to. */
const SCHEDULED_CHOICE = String.raw`(?:INITIAL|SCHEDULE\[idx\]\.(?:reader|record))`;

/** Every allowed form, each matched against one line; `branch` marks the conjunct that names its action. */
const FORMS: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp }> = [
  { name: "declaration", pattern: /^\s*const guided: bool$/ },
  { name: "binding", pattern: /\bguided = (?:true|false)\b/ },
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

/** One line of a model file that uses `guided` in a way the rule forbids. */
export interface GuidedProblem {
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly reason: string;
}

/** Every use of `guided` in `text` (the file `file`) that is not one of the allowed forms. */
export function guidedProblems(file: string, text: string): GuidedProblem[] {
  const problems: GuidedProblem[] = [];
  let action: string | null = null;
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const named = ACTION.exec(line);
    if (named !== null) action = named[1]!;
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
      if (branch !== action) {
        problems.push({
          ...at,
          reason: `names the action ${branch} inside ${action ?? "no action"}`,
        });
      }
    }
  });
  return problems;
}
