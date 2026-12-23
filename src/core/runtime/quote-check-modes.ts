/**
 * The per-phase modes of the answer-time quote check for one vault,
 * wherever its brain settings live.
 *
 * A vault that has not switched to the store keeps them in the
 * `quote_check` block of `Brain/_brain.yaml`, read by the resolvers in
 * `src/core/config.ts` (an absent file or block reads as the defaults, a
 * block that cannot be honoured raises). A switched vault, whose
 * `Brain/` tree may be gone, keeps them as shared settings records
 * (`brain.quote_check.<phase>`), written by `o2b brain settings set
 * quote_check.<phase> <mode>` and read here through the one store-backed
 * settings reader. There the settings are never absent: an unset phase is
 * the default, and settings that cannot be read raise as the file does.
 *
 * The two reads of the store come from the caller (the group
 * `settingReads` of the policy door): the modes are resolved synchronously
 * and opening a door is not. A missing one is refused by name.
 */

import {
  ANSWER_QUOTE_CHECK_DEFAULT,
  ANSWER_QUOTE_CHECK_PHASES,
  type AnswerQuoteCheckMode,
  type AnswerQuoteCheckPhase,
} from "../paths/index.ts";
import {
  resolveAnswerQuoteCheckActive,
  resolveAnswerQuoteCheckRecall,
  resolveAnswerQuoteCheckSubagent,
} from "../config.ts";
import { brainConfigPath } from "../brain/paths.ts";
import type { PolicySettingReadsGroup } from "../brain/policy/index.ts";
import { requirePolicyOperations } from "../paths/index.ts";

export type AnswerQuoteCheckModes = Readonly<Record<AnswerQuoteCheckPhase, AnswerQuoteCheckMode>>;

/** Where a vault keeps its settings, and the settings of the store, from the policy door. */
export type AnswerQuoteCheckReads = Pick<
  PolicySettingReadsGroup,
  "readSettingsInStore" | "readBrainSettingsFromStore"
>;

/** Every phase's mode for `vault`; throws when the settings in force cannot be read. */
export function resolveAnswerQuoteCheckModes(
  vault: string,
  configPath: string,
  reads: AnswerQuoteCheckReads | null,
): AnswerQuoteCheckModes {
  requirePolicyOperations(
    reads,
    ["readSettingsInStore", "readBrainSettingsFromStore"],
    "the modes of the answer quote check",
  );
  const { readSettingsInStore, readBrainSettingsFromStore } = reads as AnswerQuoteCheckReads;
  if (readSettingsInStore(vault, configPath)) {
    const block = readBrainSettingsFromStore({ configPath }).config.quote_check ?? {};
    const out = {} as Record<AnswerQuoteCheckPhase, AnswerQuoteCheckMode>;
    for (const phase of ANSWER_QUOTE_CHECK_PHASES) {
      out[phase] = block[phase] ?? ANSWER_QUOTE_CHECK_DEFAULT;
    }
    return Object.freeze(out);
  }
  const path = brainConfigPath(vault);
  return Object.freeze({
    recall: resolveAnswerQuoteCheckRecall(path),
    active: resolveAnswerQuoteCheckActive(path),
    subagent: resolveAnswerQuoteCheckSubagent(path),
  });
}
