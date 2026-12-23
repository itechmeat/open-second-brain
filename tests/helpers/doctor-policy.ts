/**
 * The operations of `testRulePolicy` with the reader of outside payload
 * references, for the tests that run the doctor or the verdicts on
 * payloads. It stands apart because the reader comes through the upkeep
 * door, and only these tests are to follow a change of what that door
 * reaches.
 */

import { payloadPort } from "./upkeep-ports.ts";
import { testRulePolicy } from "./rule-policy.ts";

/** What an entry passes to the doctor. */
export const doctorRulePolicy: typeof testRulePolicy & typeof payloadPort = {
  ...testRulePolicy,
  ...payloadPort,
};
