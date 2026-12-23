/**
 * The groups of the doctor handle and the members each file gives to each
 * group: the one table the door test and the load test hold the opener to.
 */
export const DOCTOR_GROUPS: Readonly<
  Record<string, Readonly<Record<string, ReadonlyArray<string>>>>
> = {
  pass: { "./run.ts": ["runDoctor"] },
  exits: { "./exits.ts": ["NO_EXIT_KEY", "noExitReasons"] },
  semantic: {
    "./semantic-health-check.ts": ["computeSemanticHealth"],
    "./health/reconcile.ts": ["foldSemanticHealthVerdict"],
  },
  repair: { "./repair.ts": ["applyRepair"] },
  remediation: {
    "./health/remediation.ts": [
      "applyRemediation",
      "collectDriftedSlugs",
      "collectWidePermissions",
      "planRemediation",
    ],
  },
  aliasVerdicts: { "./entity-alias-verdicts.ts": ["annotateEntityAliasIssues"] },
};

/** The types the door forwards, by the file that declares them. */
export const DOCTOR_TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./check.ts": [
    "DoctorBoardPort",
    "DoctorDreamPort",
    "DoctorMigrationPort",
    "DoctorPolicy",
    "DoctorReadsPort",
    "DoctorRepairPolicy",
    "DoctorRepairPort",
    "DoctorTopicsPort",
    "DoctorUpkeepPort",
    "DoctorViewPort",
  ],
  "./entity-alias-verdicts.ts": ["EntityAliasVerdictPort"],
  "./host.ts": ["DoctorHost"],
  "./repair.ts": ["RepairOutcome"],
  "./report.ts": ["RunDoctorOptions", "RunDoctorResult"],
  "./semantic-health-check.ts": ["SemanticHealthPolicy"],
};
