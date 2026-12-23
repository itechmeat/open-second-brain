/**
 * The operations of `testRulePolicy` with what the doctor and its repair
 * take from their caller, for the tests that run the doctor or the verdicts
 * on payloads. It stands apart because these operations come through the
 * doors of the settings, the rules, the claims, the search and upkeep, and
 * only these tests are to follow a change of what those doors reach.
 */

import type {
  DoctorDreamPort,
  DoctorMigrationPort,
  DoctorReadsPort,
  DoctorRepairPort,
  DoctorTopicsPort,
  DoctorUpkeepPort,
} from "../../src/core/brain/doctor/index.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { openClaims } from "../../src/core/claims/index.ts";
import { openDream } from "../../src/core/dream/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { openStoreMigration } from "../../src/core/store-migration/index.ts";
import { openTopics } from "../../src/core/topics/index.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";
import { payloadPort } from "./upkeep-ports.ts";
import { testRulePolicy } from "./rule-policy.ts";

const settings = openPolicy({ vault: null, configPath: "unused" });

/** What an entry passes to the doctor and to its repair. */
export const doctorRulePolicy: typeof testRulePolicy &
  typeof payloadPort &
  DoctorReadsPort &
  DoctorUpkeepPort &
  DoctorMigrationPort &
  DoctorDreamPort &
  DoctorTopicsPort &
  DoctorRepairPort = {
  ...(await settings.diagnosticSettings()),
  ...(await settings.diagnosticSignals()),
  ...(await openRules().groups("diagnosticReads", "diagnosticWork")),
  ...(await openClaims().diagnosticReads()),
  ...(await openSearch().diagnostics()),
  ...(await openUpkeep().groups("payloads", "staleDependencies", "storageSizes")),
  ...(await openStoreMigration().groups("diagnostics", "report", "sizes")),
  ...(await openDream().diagnostics()),
  ...(await openTopics().titles()),
  ...testRulePolicy,
  ...payloadPort,
};
