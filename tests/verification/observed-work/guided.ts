import { makeGuidedProblems, type GuidedProblem } from "../guided-rule.ts";

/** The structural rule of the guided export of the observed work protocol. */
export const guidedProblems: (file: string, text: string) => GuidedProblem[] = makeGuidedProblems(
  String.raw`SCHEDULE\[idx\]\.(?:a|n|s|b)`,
);
