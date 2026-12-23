/**
 * The register of theses with the commitment operations of the rules bound,
 * as a caller composes them.
 */
import * as theses from "../../src/core/brain/doctor/health/thesis.ts";
import { doctorRulePolicy as testRulePolicy } from "./doctor-policy.ts";

export { ThesisError } from "../../src/core/brain/doctor/health/thesis.ts";

export const recordThesis = (vault: string, input: theses.RecordThesisInput) =>
  theses.recordThesis(vault, input, testRulePolicy);
export const updateThesis = (vault: string, input: theses.UpdateThesisInput) =>
  theses.updateThesis(vault, input, testRulePolicy);
export const recordThesisSupport = (
  vault: string,
  slug: string,
  opts?: { readonly date?: string; readonly now?: Date },
) => theses.recordThesisSupport(vault, slug, testRulePolicy, opts);
export const closeThesis = (vault: string, slug: string) =>
  theses.closeThesis(vault, slug, testRulePolicy);
export const showThesis = (vault: string, slug: string) =>
  theses.showThesis(vault, slug, testRulePolicy);
export const listTheses = (vault: string, options?: { readonly activeOnly?: boolean }) =>
  theses.listTheses(vault, testRulePolicy, options);
