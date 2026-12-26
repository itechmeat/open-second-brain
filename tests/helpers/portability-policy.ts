/**
 * The operations the portability files read from their caller, for tests:
 * the policy and claims operations of `rule-policy.ts` joined with the page
 * readers, the vault map readers and the preference transaction of the
 * rules door.
 */

import type {
  BankExportPolicy,
  BankImportPolicy,
  InstalledPackPort,
  PackInstallPolicy,
} from "../../src/core/brain/portability/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { testRulePolicy } from "./rule-policy.ts";

const rules = await openRules().groups("pages", "preferences", "signals", "vaultMap");

/** Every port of the portability files, as a caller passes them. */
export const testPortabilityPolicy: typeof testRulePolicy &
  BankExportPolicy &
  BankImportPolicy &
  PackInstallPolicy &
  InstalledPackPort = {
  ...testRulePolicy,
  legacyMemoryPage: rules.legacyMemoryPage,
  storeMemoryPages: rules.storeMemoryPages,
  memoryFolderPages: rules.memoryFolderPages,
  memoryPageNamed: rules.memoryPageNamed,
  parsePreferenceMeta: rules.parsePreferenceMeta,
  parseSignalPage: rules.parseSignalPage,
  BrainCollisionError: rules.BrainCollisionError,
  noRevisionRewind: rules.noRevisionRewind,
  noForgottenReturn: rules.noForgottenReturn,
  noUntrustedReplace: rules.noUntrustedReplace,
  writePreferenceTxn: rules.writePreferenceTxn,
  loadVaultMap: rules.loadVaultMap,
  resolveTokens: rules.resolveTokens,
};
