/**
 * The doctor handle: the pass over a brain, its exits, the semantic report,
 * the guarded repair, the remediation and the verdicts on alias candidates,
 * in groups loaded on demand.
 *
 * `openDoctor()` is synchronous, reads nothing and holds no state. Every
 * group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door and this opener; a caller loads the
 * group it needs at the point where it needs it. Each member is the
 * function, class or value its file declares, unchanged: every operation
 * receives its vault, its configuration, the operations of other modules
 * and the values of the host from the caller.
 */

/** The pass over a brain. */
export interface DoctorPassGroup extends Pick<typeof import("./run.ts"), "runDoctor"> {}

/** The next step of every finding code, and why a code has none. */
export interface DoctorExitsGroup extends Pick<
  typeof import("./exits.ts"),
  "NO_EXIT_KEY" | "noExitReasons"
> {}

/** The semantic report on its own, without the pass. */
export interface DoctorSemanticGroup
  extends
    Pick<typeof import("./semantic-health-check.ts"), "computeSemanticHealth">,
    Pick<typeof import("./health/reconcile.ts"), "foldSemanticHealthVerdict"> {}

/** The guarded repair of what a pass found. */
export interface DoctorRepairGroup extends Pick<typeof import("./repair.ts"), "applyRepair"> {}

/** The remediation plan, what it is made from, and its application. */
export interface DoctorRemediationGroup extends Pick<
  typeof import("./health/remediation.ts"),
  "applyRemediation" | "collectDriftedSlugs" | "collectWidePermissions" | "planRemediation"
> {}

/** The verdicts of the decision model on alias candidates. */
export interface DoctorAliasVerdictsGroup extends Pick<
  typeof import("./entity-alias-verdicts.ts"),
  "annotateEntityAliasIssues"
> {}

/** The groups of the handle by name. */
export interface DoctorGroups {
  readonly pass: DoctorPassGroup;
  readonly exits: DoctorExitsGroup;
  readonly semantic: DoctorSemanticGroup;
  readonly repair: DoctorRepairGroup;
  readonly remediation: DoctorRemediationGroup;
  readonly aliasVerdicts: DoctorAliasVerdictsGroup;
}

/** The name of a group of the handle. */
export type DoctorGroupName = keyof DoctorGroups;

/**
 * The members of several groups in one object: those of every named group.
 * A name chosen at run time gives the members of one of its groups only, so
 * its type is a choice between them, never all of them.
 */
export type DoctorGroupsOf<K extends ReadonlyArray<DoctorGroupName>> = K extends readonly [
  infer First extends DoctorGroupName,
  ...infer Rest extends ReadonlyArray<DoctorGroupName>,
]
  ? DoctorGroups[First] & DoctorGroupsOf<Rest>
  : unknown;

/** The doctor handle: one loader per group, and the members of several groups at once. */
export interface DoctorHandle {
  pass(): Promise<DoctorPassGroup>;
  exits(): Promise<DoctorExitsGroup>;
  semantic(): Promise<DoctorSemanticGroup>;
  repair(): Promise<DoctorRepairGroup>;
  remediation(): Promise<DoctorRemediationGroup>;
  aliasVerdicts(): Promise<DoctorAliasVerdictsGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends ReadonlyArray<DoctorGroupName>>(...names: K): Promise<DoctorGroupsOf<K>>;
}

export function openDoctor(): DoctorHandle {
  const handle: DoctorHandle = {
    async pass(): Promise<DoctorPassGroup> {
      const run = await import("./run.ts");
      return {
        runDoctor: run.runDoctor,
      };
    },
    async exits(): Promise<DoctorExitsGroup> {
      const exits = await import("./exits.ts");
      return {
        NO_EXIT_KEY: exits.NO_EXIT_KEY,
        noExitReasons: exits.noExitReasons,
      };
    },
    async semantic(): Promise<DoctorSemanticGroup> {
      const [semanticHealthCheck, healthReconcile] = await Promise.all([
        import("./semantic-health-check.ts"),
        import("./health/reconcile.ts"),
      ]);
      return {
        computeSemanticHealth: semanticHealthCheck.computeSemanticHealth,
        foldSemanticHealthVerdict: healthReconcile.foldSemanticHealthVerdict,
      };
    },
    async repair(): Promise<DoctorRepairGroup> {
      const repair = await import("./repair.ts");
      return {
        applyRepair: repair.applyRepair,
      };
    },
    async remediation(): Promise<DoctorRemediationGroup> {
      const healthRemediation = await import("./health/remediation.ts");
      return {
        applyRemediation: healthRemediation.applyRemediation,
        collectDriftedSlugs: healthRemediation.collectDriftedSlugs,
        collectWidePermissions: healthRemediation.collectWidePermissions,
        planRemediation: healthRemediation.planRemediation,
      };
    },
    async aliasVerdicts(): Promise<DoctorAliasVerdictsGroup> {
      const entityAliasVerdicts = await import("./entity-alias-verdicts.ts");
      return {
        annotateEntityAliasIssues: entityAliasVerdicts.annotateEntityAliasIssues,
      };
    },
    async groups<K extends ReadonlyArray<DoctorGroupName>>(
      ...names: K
    ): Promise<DoctorGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as DoctorGroupsOf<K>;
    },
  };
  return handle;
}
