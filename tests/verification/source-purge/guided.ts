import { makeGuidedProblems, type GuidedProblem } from "../guided-rule.ts";

export { GUIDED, type GuidedProblem } from "../guided-rule.ts";

/**
 * The structural rule of the guided export of the folder forget protocol. The
 * model makes no choice inside an action, so a schedule names actions only.
 */
export const guidedProblems: (file: string, text: string) => GuidedProblem[] = makeGuidedProblems(
  String.raw`SCHEDULE\[idx\]\.act`,
);
