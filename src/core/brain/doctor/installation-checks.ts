/**
 * The installation and machine checks this installation ships, as one
 * registration (module catalogue, Hypothesis 15).
 *
 * A pass is assembled with a registration of these checks, supplied by
 * the caller or, when it supplies none, assembled here for that pass
 * alone. Nothing is registered when a module loads, and two assemblies
 * share no list: each call returns a new registration, and each pass
 * builds its own lists from the one it was handed.
 */

import type { InstallationChecks } from "./check.ts";
import { disciplineDoctorCheck, legacyDisciplineJobsCheck } from "./discipline-check.ts";
import { lessonsBlockCheck } from "./lessons-block-check.ts";
import { sessionIdentityCheck } from "./session-identity-check.ts";
import { staleLockProbe } from "./uncertainty-probes.ts";

/** A new registration of the installation and machine checks this installation ships. */
export function installationChecks(): InstallationChecks {
  return Object.freeze({
    sessionIdentityCheck,
    lessonsBlockCheck,
    staleLockProbe,
    disciplineDoctorCheck,
    legacyDisciplineJobsCheck,
  });
}
