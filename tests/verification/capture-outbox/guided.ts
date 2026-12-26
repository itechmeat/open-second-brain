import { makeGuidedProblems, type GuidedProblem } from "../guided-rule.ts";

/** The structural rule of the guided export of the capture outbox protocol. */
export const guidedProblems: (file: string, text: string) => GuidedProblem[] = makeGuidedProblems(
  String.raw`(?:INITIAL|SCHEDULE\[idx\]\.(?:who|event))`,
);
