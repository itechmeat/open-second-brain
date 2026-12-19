import { makeGuidedProblems, type GuidedProblem } from "../guided-rule.ts";

export { GUIDED, type GuidedProblem } from "../guided-rule.ts";

/** The structural rule of the guided export of the dream-owner protocol. */
export const guidedProblems: (file: string, text: string) => GuidedProblem[] = makeGuidedProblems(
  String.raw`(?:INITIAL|SCHEDULE\[idx\]\.(?:who|a|b))`,
);
