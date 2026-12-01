/**
 * Test helper: the project a caller resolves to, as the tool stamps it
 * from a working folder, for the tests that call the shared handler
 * directly.
 */
import type { PulseProjectIdentity } from "../../../../src/core/pulse/identity.ts";
import { scopedRuleKey } from "../../../../src/core/brain/scoped-rule-key.ts";

/** The project of a repository whose root folder is named `name`. */
export function repoProject(name: string): PulseProjectIdentity {
  const key = scopedRuleKey(name);
  if (key === null) throw new Error(`${name} keys to nothing`);
  return { origin: "repository", name, key };
}
