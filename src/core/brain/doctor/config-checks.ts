/**
 * Operator-declared configuration that cannot do what it says.
 *
 * `_brain.yaml` itself, the `vault:` scope block, and the capture
 * boundary's message patterns are all things the operator wrote down and
 * the runtime then has to honour. When one of them is unreadable, names a
 * schema this build does not know, points at nothing, or fails to
 * compile, the declaration and the behaviour have silently diverged -
 * which is the single condition this module reports. Beside it stands the
 * folder the vault is: one that is never chosen as a vault today may hold
 * a brain from before ({@link broadVaultIssue}).
 */

import {
  BRAIN_CONFIG_SUPPORTED_VERSIONS,
  BrainConfigError,
  broadRootOf,
  DECLARED_PATTERNS_SETTING,
  MissingOperationError,
  STORE_SET_ASIDE_CODE,
  type PlatformDirsEnv,
} from "../../paths/index.ts";
import { BRAIN_ROOT_REL, STORE_VAULT_DIR } from "../../fs/index.ts";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

import { brainConfigPath } from "../paths.ts";
import type { DoctorCheck, StoreSideDoctorCheck } from "./check.ts";
import { withholdsPrivate } from "./store-check.ts";
import {
  describeStoreSetAside,
  RESTORE_SETTINGS_FIRST,
  storeSetAside,
} from "../../store/store-only.ts";
import { NO_LIST_ENTRY, readDeclaredList } from "../../redactor.ts";
import { platformWord } from "../../shell-quote.ts";
import { sweptFailureReason } from "../../integrity/index.ts";
import { toolProfilePrice } from "../../text/index.ts";
import type { DoctorIssue } from "../types.ts";

/**
 * The warning for a vault that is the root of a file system, a system
 * folder, the home folder or a folder that holds keys, or null. The brain
 * goes on working there, so the finding names the way to a folder of its
 * own. Below local reach nothing is said: the path tells of the machine.
 */
export function broadVaultIssue(
  vault: string,
  ctx: Parameters<typeof withholdsPrivate>[0] & { readonly platformDirsEnv: PlatformDirsEnv },
): DoctorIssue | null {
  if (withholdsPrivate(ctx)) return null;
  const broad = broadRootOf(vault, ctx.platformDirsEnv);
  if (broad === null) return null;
  const folder = broad.example ?? "<folder>";
  return {
    severity: "warning",
    code: "vault-root-broad",
    path: vault,
    message:
      `the vault ${broad.what} and everything in it counts as notes. Make a folder of its own` +
      `${broad.example === null ? "" : `, for example ${broad.example}`}; move your notes into it, ` +
      `with the folders ${STORE_VAULT_DIR} and ${BRAIN_ROOT_REL} where they are there; then run ` +
      `\`o2b init --vault ${platformWord(folder)}\``,
  };
}

export const configCheck: DoctorCheck = {
  failSoft: false,
  run(ctx, { issues }) {
    const { vault, configPath, policy } = ctx;
    // On a store-only machine the settings come from the store, so there
    // is no `_brain.yaml` to miss (design D14 item 3): the folded settings
    // are validated under the store reader's label instead.
    const fromStore = policy.readSettingsInStore(vault, configPath);
    const cfgPath = fromStore ? policy.STORE_SETTINGS_SOURCE : brainConfigPath(vault);
    // Not `existsSync`: it answers false for a permission denial on the
    // file or on any parent component exactly as it does for a config
    // nobody has written, and this branch advises `o2b brain init` -
    // which on a populated store the doctor merely could not read is
    // advice to bootstrap over it. A read failure is the same finding
    // the catch arm below reports for a file that opens and does not
    // parse: the declaration could not be honoured, for a stated reason.
    const absence = fromStore ? null : configAbsence(cfgPath);
    // A folder made beside a store: `o2b brain init` would only add files to
    // it, and the records are in the store. Below local reach the plain finding
    // stands: that a store holds records may rest on private ones alone.
    const aside =
      absence?.code === "config-missing" && !withholdsPrivate(ctx)
        ? storeSetAside({ vault, configPath })
        : null;
    if (aside !== null) {
      issues.push({
        severity: "error",
        code: STORE_SET_ASIDE_CODE,
        path: aside,
        message: `_brain.yaml is missing; ${RESTORE_SETTINGS_FIRST} ${describeStoreSetAside(aside)}`,
      });
      return;
    }
    if (absence !== null) {
      issues.push(absence);
      return;
    }
    try {
      const { config, warnings } = policy.loadBrainConfigDetailedAt(vault, configPath);
      if (!BRAIN_CONFIG_SUPPORTED_VERSIONS.includes(config.schema_version)) {
        issues.push({
          severity: "error",
          code: "schema-version-unknown",
          path: cfgPath,
          message:
            `_brain.yaml schema_version ${config.schema_version} is not in the supported set ` +
            `(${BRAIN_CONFIG_SUPPORTED_VERSIONS.join(", ")})`,
        });
      }
      for (const w of warnings) {
        issues.push({
          severity: "warning",
          code: "config-warning",
          path: cfgPath,
          message: w.message,
        });
      }
      // This version reads the profile; the machine it breaks is another one
      // on the vault, whose user is told of a bad name and not of its origin.
      const price = fromStore ? null : toolProfilePrice(config.install?.tool_profile);
      if (price !== null) {
        issues.push({
          severity: "warning",
          code: "config-warning",
          path: cfgPath,
          message: `install.tool_profile is \`working\`. ${price}`,
        });
      }
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      if (err instanceof BrainConfigError) {
        issues.push({
          severity: "error",
          code: "config-invalid",
          path: cfgPath,
          message: err.message,
        });
      } else {
        issues.push({
          severity: "error",
          code: "config-invalid",
          path: cfgPath,
          message: `_brain.yaml could not be loaded: ${(err as Error).message ?? String(err)}`,
        });
      }
    }
  },
};

/**
 * The finding for a `_brain.yaml` that could not be opened at all, or
 * `null` when it is there to be loaded. Absence keeps its own code and
 * its own message, byte for byte; every other failure reports the same
 * `config-invalid` the load path already reports, naming the errno.
 */
function configAbsence(cfgPath: string): DoctorIssue | null {
  try {
    statSync(cfgPath);
    return null;
  } catch (err) {
    const reason = sweptFailureReason(err);
    if (reason === null) {
      return {
        severity: "error",
        code: "config-missing",
        path: cfgPath,
        message: "_brain.yaml is missing; run `o2b brain init` to bootstrap the Brain layer",
      };
    }
    return {
      severity: "error",
      code: "config-invalid",
      path: cfgPath,
      message: `_brain.yaml could not be read: ${reason}`,
    };
  }
}

/** Rising numbers in words, a run of them as its two ends: `2-4, 7`. */
function inRanges(numbers: ReadonlyArray<number>): string {
  const runs: Array<[first: number, last: number]> = [];
  for (const number of numbers) {
    const run = runs.at(-1);
    if (run !== undefined && run[1] === number - 1) run[1] = number;
    else runs.push([number, number]);
  }
  return runs.map(([first, last]) => (first === last ? `${first}` : `${first}-${last}`)).join(", ");
}

/** A command the settings of the brain name, which no machine takes from there. */
export const COMMAND_IN_BRAIN_CODE = "command-in-brain-settings";
/** A command this machine's configuration names, whoever wrote the line. */
export const COMMAND_IN_MACHINE_CONFIG_CODE = "command-in-machine-config";

/**
 * The lines that name a command. One in the settings of the brain is a
 * warning: it does nothing, and its user may believe it runs. The line of
 * this machine is no fault and cannot be told from one an earlier version
 * copied, so it stands in the uncertain stream, as does a line of a settings
 * file the store took the place of. The configuration of this machine is not
 * spoken of below local reach.
 */
export const machineCommandCheck: StoreSideDoctorCheck = {
  failSoft: true,
  run(ctx, { issues, uncertain }) {
    const { vault, configPath, commandsInFile } = ctx;
    for (const found of ctx.policy.commandFindings(vault, configPath, commandsInFile)) {
      const { path, message } = found;
      // The check of the settings in force reports that they cannot be read.
      if (found.unreadable && found.of === "brain" && found.inForce) continue;
      if (found.of === "machine") {
        if (withholdsPrivate(ctx)) continue;
        uncertain.push({ code: COMMAND_IN_MACHINE_CONFIG_CODE, path, message });
      } else if (found.inForce) {
        issues.push({ severity: "warning", code: COMMAND_IN_BRAIN_CODE, path, message });
      } else uncertain.push({ code: COMMAND_IN_BRAIN_CODE, path, message });
    }
  },
};

/** The code of {@link declaredPatternCheck}. */
export const REDACTION_PATTERN_UNUSABLE_CODE = "redaction-pattern-unusable";

/**
 * The owner's list of words to hide holds an entry that is not used. The
 * finding names entries by their number and never prints one: the list says
 * what is sensitive. Below local reach not even the numbers are given.
 */
export const declaredPatternCheck: StoreSideDoctorCheck = {
  failSoft: true,
  run(ctx, { issues }) {
    let text: string | undefined;
    try {
      text = ctx.host.discoverConfig(ctx.configPath).data[DECLARED_PATTERNS_SETTING];
    } catch {
      // A configuration that cannot be read is a finding of its own.
      return;
    }
    const { rules, findings } = readDeclaredList(text);
    const numbers = [...new Set(findings.map(({ entry }) => entry))];
    if (numbers.length === 0) return;
    let which: string;
    if (withholdsPrivate(ctx)) which = "a declared pattern cannot be used in full. ";
    else if (numbers.includes(NO_LIST_ENTRY)) {
      which = "the list of declared patterns is no list, so no declared word is hidden. ";
    } else {
      let others = "";
      if (rules.length === 0) others = "No declared word is hidden; ";
      else if (rules.some(({ entry }) => !numbers.includes(entry))) {
        others = "Every other one is in use; ";
      }
      which = `declared patterns that cannot be used in full: entry ${inRanges(numbers)}. ${others}`;
    }
    issues.push({
      severity: "warning",
      code: REDACTION_PATTERN_UNUSABLE_CODE,
      message: `${which}\`o2b brain redaction list\` says why`,
    });
  },
};

/**
 * v0.10.9 hygiene lint, extended in v1.46.0: surface declared entries
 * under `vault:` that do not resolve to anything on disk. Such entries
 * are typically typos — they look like a boundary and cannot fire.
 *
 * The two polarities get different severities because their
 * consequences are not comparable. A dead EXCLUSION costs nothing: the
 * path it names is not there to exclude, so the vault behaves exactly
 * as the operator intended, and bare-name rules are skipped entirely
 * (a missing `.git` directory is not a finding). A dead INCLUDE ROOT
 * means the allowlist admits nothing under it — with one root declared
 * and misspelt, the index is empty and every recall returns nothing for
 * a reason no other check would name.
 *
 * The include side therefore checks BOTH kinds against the vault root.
 * A bare name still matches at any depth when the matcher runs, so the
 * finding says what was verified — that the root is not there — rather
 * than claiming the rule can never fire.
 *
 * Only runs when the operator declared the block themselves; the
 * built-in default set may legitimately list paths that do not exist
 * in a given vault.
 */
export const vaultIgnoreCheck: DoctorCheck = {
  failSoft: false,
  run({ vault, configPath, policy }, { issues }) {
    let scope;
    try {
      scope = policy.resolveVaultScopeAt(vault, configPath);
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      // `configCheck` already reports the malformed/unreadable _brain.yaml.
      // Do not let this follow-on lint mask the primary config issue.
      return;
    }
    // Each polarity is linted only when the OPERATOR declared it. A vault
    // that writes `include_paths` alone still resolves with the built-in
    // exclusions in force, and warning about one of those would name a key
    // the operator's config does not contain.
    if (scope.declared.ignore) {
      for (const rule of scope.rules.ignore) {
        if (rule.kind !== "path") continue;
        if (existsSync(join(vault, rule.raw))) continue;
        issues.push({
          severity: "warning",
          code: "vault-ignore-missing-path",
          message: `vault.ignore_paths entry '${rule.raw}' does not exist in this vault`,
        });
      }
    }
    if (!scope.declared.include) return;

    // A path-kind include root is anchored at the vault root, so its absence
    // there is decidable and worth naming on its own. A name-kind root is
    // NOT: the grammar matches a bare name at any depth, so `existsSync` at
    // the root answers a question the rule never asked and reported a
    // working allowlist as broken. Those are covered by the aggregate below
    // instead, which asks the question the check actually exists for.
    for (const rule of scope.rules.include ?? []) {
      if (rule.kind !== "path") continue;
      if (existsSync(join(vault, rule.raw))) continue;
      issues.push({
        severity: "error",
        code: "vault-include-missing-path",
        message:
          `vault.include_paths entry '${rule.raw}' names a path that does not exist in this vault; ` +
          "an include root that matches nothing narrows the index for no reason",
      });
    }

    // The aggregate: an allowlist that admits no file at all. This is the
    // failure the per-entry check was reaching for and could not see, and it
    // catches every shape of it - a typo in a bare name, a root that climbs
    // out of the vault, a set of roots that happen to hold no notes - by
    // measuring the walk rather than inferring from the rules. It is an
    // error because an empty index is not a degraded search, it is no
    // search: nothing is recalled, and nothing says why.
    if (policy.walkVaultScopeAt(vault, scope).includedFiles === 0) {
      issues.push({
        severity: "error",
        code: "vault-include-admits-nothing",
        message:
          `vault.include_paths (${scope.includePaths?.join(", ") ?? ""}) admits no file in this ` +
          "vault, so the index would be empty; check the roots against the vault layout",
      });
    }
  },
};

/**
 * Memory Integrity Suite: capture-boundary patterns that failed to
 * compile (invalid regex in sessions.ignore_message_patterns or the
 * machine-local additions). Capture itself degrades gracefully; the
 * doctor makes the skipped pattern visible.
 */
export const capturePatternCheck: DoctorCheck = {
  failSoft: true,
  run({ vault, configPath, platformDirsEnv, policy }, { issues }) {
    // The machine-local additions come from the default config, as before.
    for (const warning of policy.buildCaptureBoundary(
      vault,
      { platformDirsEnv, policy },
      configPath,
    ).warnings) {
      issues.push({
        severity: "warning",
        code: "invalid-capture-pattern",
        message: warning,
      });
    }
  },
};
