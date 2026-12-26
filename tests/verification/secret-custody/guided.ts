import { makeGuidedProblems, type GuidedProblem } from "../guided-rule.ts";

export { GUIDED, type GuidedProblem } from "../guided-rule.ts";

/** The structural rule of the guided export of the secret-custody protocol. */
export const guidedProblems: (file: string, text: string) => GuidedProblem[] = makeGuidedProblems(
  String.raw`(?:INITIAL|SCHEDULE\[idx\]\.(?:who|vault|key|n)|(?:rawOf|wantOf|claimOf)\(SCHEDULE\[idx\]\.n\))`,
);
