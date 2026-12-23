/**
 * Runs of the doctor over a temporary brain through the door of its module,
 * with the operations and the host values the entries pass, and a rule both
 * the repair and the remediation have something to do for.
 */
import { openDoctor } from "../../src/core/brain/doctor/index.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../src/core/runtime/markdown-neutralize-mode.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { diagnosticHost } from "../../src/core/serving/diagnostic-host.ts";
import type { StoreEnv } from "../core/store/fixtures/store-env.ts";
import { doctorHost } from "./host-inputs.ts";
import { doctorRulePolicy as testRulePolicy } from "./doctor-policy.ts";
import { searchOperations } from "./search-ports.ts";

export const doctor = await openDoctor().groups("pass", "semantic", "repair", "remediation");
const { writePreference } = await openRules().groups("preferences");

export type Brain = Pick<StoreEnv, "vault" | "configPath">;
type PassOptions = Parameters<typeof doctor.runDoctor>[1];
type RepairOptions = Parameters<typeof doctor.applyRepair>[1];

export const DOCTOR_NOW = new Date("2026-07-18T12:00:00Z");
/** A signal no brain holds, which the seeded rule cites. */
export const DEAD_SIGNAL = "sig-never-written";

/** A content hash no text has, which the seeded rule carries. */
export const WRONG_HASH = "0".repeat(64);

/** What every run of the doctor over `brain` takes from its caller. */
export const runOptions = (brain: Brain) => ({
  ...doctorHost(),
  policy: testRulePolicy,
  host: diagnosticHost,
  searchOperations,
  env: process.env,
  readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
  configPath: brain.configPath,
  now: DOCTOR_NOW,
});

export const pass = (brain: Brain, over: Partial<PassOptions> = {}) =>
  doctor.runDoctor(brain.vault, { ...runOptions(brain), ...over }, brain.configPath);

export const repair = (
  brain: Brain,
  over: Partial<RepairOptions> & Pick<RepairOptions, "dryRun">,
) => doctor.applyRepair(brain.vault, { ...runOptions(brain), ...over });

/** The target a repair names for the dead evidence of the rule `slug`. */
export const deadEvidenceOf = (slug: string): string =>
  `Brain/preferences/pref-${slug}.md::_evidenced_by::${DEAD_SIGNAL}`;

/** Store a confirmed rule that cites {@link DEAD_SIGNAL} and carries {@link WRONG_HASH}. */
export function seedRule(
  brain: Brain,
  slug: string,
  principle = `rule of ${slug}`,
  overwrite = false,
): void {
  writePreference(
    brain.vault,
    {
      slug,
      topic: slug,
      principle,
      created_at: "2026-05-01T00:00:00Z",
      unconfirmed_until: "2026-05-08T00:00:00Z",
      confirmed_at: "2026-05-08T00:00:00Z",
      status: "confirmed",
      evidenced_by: [`[[${DEAD_SIGNAL}]]`],
      content_hash: WRONG_HASH,
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: doctorHost().platformDirsEnv,
      configPath: brain.configPath,
      ...(overwrite ? { overwrite: true } : {}),
    },
  );
}
