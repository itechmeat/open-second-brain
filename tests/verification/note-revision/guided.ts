import { makeGuidedProblems, type GuidedProblem } from "../guided-rule.ts";

export { GUIDED, type GuidedProblem } from "../guided-rule.ts";

/**
 * The structural rule of the guided export of the note revision protocol: a
 * schedule names the action, the writer, the text saved and whether the call
 * names its revision.
 */
export const guidedProblems: (file: string, text: string) => GuidedProblem[] = makeGuidedProblems(
  String.raw`SCHEDULE\[idx\]\.(?:who|text|names)`,
);
