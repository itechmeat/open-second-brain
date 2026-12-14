/**
 * The fields a doctor finding names its artifacts in, the contract the
 * reference projection (`core/brain/render/finding-refs.ts` `doctorIssueRefs`)
 * and the surfaces that filter findings by reach share.
 */

/** The fields a doctor finding names artifacts in. */
export interface DoctorIssueNaming {
  readonly message: string;
  readonly path?: string;
  readonly target?: string;
  readonly sources?: ReadonlyArray<string>;
}
