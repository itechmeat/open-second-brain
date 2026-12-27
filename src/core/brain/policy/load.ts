/**
 * Reading `<vault>/Brain/_brain.yaml` off disk, and the fallback policy
 * for vaults where that read cannot succeed.
 *
 * One reason to change: what happens when the config file is missing,
 * unreadable, or malformed. Those are TWO conditions, not one, and every
 * entry point here splits on the same predicate:
 *
 *   - ABSENT - a vault that has never run `o2b brain init`. There are no
 *     operator settings to contradict, so the documented defaults are the
 *     configuration. The `*Safe` entry points exist for exactly this, so
 *     a freshly-cloned vault keeps working.
 *   - PRESENT BUT UNREADABLE - malformed YAML, a block that does not
 *     validate, a permission error, a directory in the file's place. The
 *     operator's settings exist and are not in force; answering with the
 *     defaults would revert them silently and leave the vault looking
 *     healthy. The `*Safe` entry points do not absorb this.
 *
 * The strict entry point ({@link loadBrainConfig}) throws on both.
 *
 * On a store-only machine (design D14 item 3, task 2.10), and with no
 * vault at all, there is no `_brain.yaml` to read: every entry point here
 * answers from the single store-backed settings reader
 * (`./settings-source.ts`), the folded shared settings records plus the
 * device keys of the machine config over the defaults. There the settings
 * are never ABSENT; they are the defaults until a record says otherwise,
 * and folded values that do not validate are UNREADABLE settings.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  isRegularFile,
  pathPresent,
  readRegularText,
  VaultUnexaminableError,
} from "../../fs/index.ts";
import type { BrainConfig, BrainInstallConfig, ResolvedBrainIntegrityConfig } from "../types.ts";
import { parseBrainYaml, type ParsedBlock } from "../yaml-parse.ts";
import { BRAIN_CONFIG_FILE, BRAIN_ROOT_REL, brainConfigPath } from "../paths.ts";
import { BrainConfigError, BrainSettingsUnreadableError } from "../../paths/index.ts";
import type { BrainConfigLoadWarning, MachineCommand } from "../../paths/index.ts";
import { validateBrainConfigDetailed } from "./validate.ts";
import { DEFAULT_BRAIN_CONFIG } from "./defaults.ts";
import {
  commandSettingsInStore,
  commandsOfMachine,
  MachineConfigUnreadableError,
  readBrainSettingsFromStore,
  requireConfigPath,
  STORE_SETTINGS_SOURCE,
} from "./settings-source.ts";
import {
  BRAIN_COMMAND_SETTINGS,
  setCommandCall,
  type BrainCommandSetting,
} from "./settings-keys.ts";
import { requireMapBlock } from "./field-checks.ts";
import type { PolicyReadMemo } from "./read-memo.ts";
import { isStoreOnly } from "../../store/store-only.ts";
import { BRAIN_STORAGE_DEFAULTS, resolveStorage } from "./blocks/storage.ts";
import { BRAIN_MOST_APPLIED_DEFAULTS, resolveMostApplied } from "./blocks/active.ts";
import { BRAIN_NOTES_DEFAULTS, resolveNotes } from "./blocks/notes.ts";
import { BRAIN_TEMPORAL_DEFAULTS, resolveTemporal } from "./blocks/temporal.ts";
import { BRAIN_GUARDRAIL_DEFAULTS, resolveGuardrails } from "./blocks/guardrails.ts";
import { BRAIN_MAINTENANCE_DEFAULTS, resolveMaintenance } from "./blocks/maintenance.ts";
import {
  BRAIN_INTEGRITY_DEFAULTS,
  BRAIN_INTEGRITY_STRICT_FALLBACK,
  resolveIntegrity,
} from "./blocks/integrity.ts";

export interface LoadBrainConfigResult {
  readonly config: BrainConfig;
  readonly warnings: ReadonlyArray<BrainConfigLoadWarning>;
  readonly path: string;
  /** What the settings file names a command with; absent where the store was read. */
  readonly commands?: ReadonlyArray<BrainCommandPlace>;
}

/**
 * Read and validate `<vault>/Brain/_brain.yaml`.
 *
 * Throws {@link BrainConfigError} on:
 *   - missing file
 *   - YAML shape errors
 *   - unsupported `schema_version`
 *   - non-integer / out-of-range thresholds
 *   - non-integer / non-positive `snapshots.retention_count`
 *
 * Unknown top-level keys are reported as warnings, not errors.
 */
export function loadBrainConfig(
  vault: string | null,
  configPath: string,
  memo?: PolicyReadMemo,
): BrainConfig {
  return loadBrainConfigDetailed(vault, configPath, memo).config;
}

/**
 * Whether the settings of `vault` come from the store rather than its
 * `_brain.yaml`: with no vault, or on a store-only machine.
 */
export function brainSettingsFromStore(
  vault: string | null,
  configPath: string,
  _memo?: PolicyReadMemo,
): boolean {
  const resolvedConfigPath = requireConfigPath(configPath, "brainSettingsFromStore");
  if (vault === null || vault.trim() === "") return true;
  return isStoreOnly({ vault, configPath: resolvedConfigPath });
}

/**
 * Same as {@link loadBrainConfig} but also returns parser warnings (for
 * the future `o2b brain doctor` integration).
 */
export function loadBrainConfigDetailed(
  vault: string | null,
  configPath: string,
  memo?: PolicyReadMemo,
): LoadBrainConfigResult {
  const resolvedConfigPath = requireConfigPath(configPath, "loadBrainConfigDetailed");
  if (vault === null || brainSettingsFromStore(vault, resolvedConfigPath, memo)) {
    const read = readBrainSettingsFromStore({ configPath: resolvedConfigPath }, memo);
    return { config: read.config, warnings: read.warnings, path: read.source };
  }
  const path = brainConfigPath(vault);
  if (!existsSync(path)) {
    throw new BrainConfigError(
      "config file does not exist; run `o2b brain init` first",
      null,
      path,
    );
  }
  const read = readBrainYaml(path);
  const { config, warnings } = validateBrainConfigDetailed(read.parsed, path);
  return { config, warnings, path, commands: commandsIn(read, path) };
}

interface BrainYamlRead {
  readonly text: string;
  readonly parsed: ParsedBlock;
}

/** The text of the settings file at `path` and what it holds; throws {@link BrainConfigError}. */
function readBrainYaml(path: string): BrainYamlRead {
  let text: string;
  try {
    // Only a regular file, a link followed to one, opened without waiting:
    // a FIFO or a device at its place would hold the read (a hook reads
    // these settings under its own budget), so it cannot be read.
    if (!isRegularFile(path)) throw new Error("not a regular file");
    const read = readRegularText(path);
    if (read === null) throw new Error("the file cannot be read");
    text = read;
  } catch (err) {
    throw new BrainSettingsUnreadableError(
      `failed to read: ${(err as Error).message ?? String(err)}`,
      path,
    );
  }

  try {
    return { text, parsed: parseBrainYaml(text) };
  } catch (err) {
    throw new BrainConfigError((err as Error).message, null, path);
  }
}

/** A place in the settings of a brain that names a command, which has no effect there. */
export interface BrainCommandPlace {
  readonly setting: BrainCommandSetting;
  /** The settings file, or `null` for a record of the store. */
  readonly path: string | null;
  /** Its line in the file, `null` where the file's form does not tell. */
  readonly line: number | null;
}

/** The line of `field` below `block` in the text of a settings file, or `null`. */
function lineOfField(text: string, { block, field }: BrainCommandSetting): number | null {
  let inside = false;
  for (const [at, line] of text.split(/\r?\n/).entries()) {
    const key = /^(\s*)([^\s#:][^:]*?)\s*:/.exec(line);
    if (key === null) continue;
    if (key[1] === "") inside = key[2] === block;
    else if (inside && key[2] === field) return at + 1;
  }
  return null;
}

/** The commands a settings file names; throws {@link BrainConfigError} for a block of another form. */
function commandsIn({ text, parsed }: BrainYamlRead, path: string): BrainCommandPlace[] {
  return BRAIN_COMMAND_SETTINGS.flatMap((setting) => {
    if (parsed[setting.block] === undefined) return [];
    const block = requireMapBlock(parsed[setting.block], setting.block, path);
    if (!Object.hasOwn(block, setting.field)) return [];
    return [{ setting, path, line: lineOfField(text, setting) }];
  });
}

/**
 * The commands the settings file of `vault` names, which stays beside the
 * store after a migration. A file that cannot be looked at is unreadable, not
 * absent.
 */
function commandsOfFile(vault: string | null): BrainCommandPlace[] {
  if (vault === null || vault.trim() === "") return [];
  let path = settingsFileOf(vault);
  try {
    path = brainConfigPath(vault);
    if (!pathPresent(vault, path)) return [];
  } catch (err) {
    if (!(err instanceof VaultUnexaminableError)) throw err;
    throw unexaminableSettings(err, path);
  }
  return commandsIn(readBrainYaml(path), path);
}

/** The place of the settings file, named without a look at its folder, which `brainConfigPath` takes. */
const settingsFileOf = (vault: string): string => resolve(vault, BRAIN_ROOT_REL, BRAIN_CONFIG_FILE);

const unexaminableSettings = (err: VaultUnexaminableError, path: string) =>
  new BrainSettingsUnreadableError(`cannot be examined (${err.code})`, path);

/** {@link brainSettingsFromStore}, or the failed look at the folder of the brain, which decides it. */
function settingsFromStore(
  vault: string | null,
  configPath: string,
): boolean | VaultUnexaminableError {
  try {
    return brainSettingsFromStore(vault, configPath);
  } catch (err) {
    if (err instanceof VaultUnexaminableError) return err;
    throw err;
  }
}

/** The commands the shared records name, where the settings are known to come from the store. */
function commandsOfStore(vault: string | null, configPath: string): BrainCommandPlace[] {
  if (settingsFromStore(vault, configPath) !== true) return [];
  return commandSettingsInStore(configPath).map((setting) => ({ setting, path: null, line: null }));
}

/**
 * Whether the settings of a brain name a command for `setting`: its settings
 * file or the shared records. Each is looked at by itself, so one that cannot
 * be read hides nothing the other names.
 */
function brainNames(
  setting: BrainCommandSetting,
  vault: string | null,
  configPath: string,
): boolean {
  return [() => commandsOfFile(vault), () => commandsOfStore(vault, configPath)].some((read) => {
    try {
      return read().some((place) => place.setting === setting);
    } catch (err) {
      if (err instanceof BrainConfigError) return false;
      throw err;
    }
  });
}

/** One line or record that names a command, or settings that cannot be read, as both doctors report it. */
export interface CommandFinding {
  /** Where it stands: in the brain, where it has no effect, or on this machine, where it counts. */
  readonly of: "brain" | "machine";
  /** Whether this machine still reads the settings it stands in. */
  readonly inForce: boolean;
  /** Whether the settings at `path` cannot be read, so what they name is unknown. */
  readonly unreadable: boolean;
  readonly path: string;
  /** What to know about it, without the command. */
  readonly message: string;
}

/**
 * Every place that names a command for `vault` on this machine. An earlier
 * version copied such lines from a brain into the machine config without a
 * mark, so a line there is named and not judged. Settings that cannot be
 * read are named as such: whether they name one is not known. A caller that
 * has read the settings file already hands over what it names, `inFile`.
 */
export function commandFindings(
  vault: string | null,
  configPath: string,
  inFile?: ReadonlyArray<BrainCommandPlace>,
): CommandFinding[] {
  const resolvedConfigPath = requireConfigPath(configPath, "commandFindings");
  const fromStore = settingsFromStore(vault, resolvedConfigPath);
  const settingsPath = vault === null ? "" : settingsFileOf(vault);
  /** What `read` finds at one place, or the one finding that it cannot be read. */
  const look = (
    place: Pick<CommandFinding, "of" | "inForce" | "path">,
    read: () => ReadonlyArray<Omit<CommandFinding, "of" | "inForce" | "path" | "unreadable">>,
  ): CommandFinding[] => {
    try {
      return read().map((found) => ({ ...place, ...found, unreadable: false }));
    } catch (err) {
      if (!(err instanceof BrainConfigError)) throw err;
      const lead = `${err.source}: `;
      const why = err.message.startsWith(lead) ? err.message.slice(lead.length) : err.message;
      const message =
        "the settings there could not be read, so it is not known whether one names a command: " +
        why.replace(/\s+/g, " ");
      return [{ ...place, unreadable: true, message }];
    }
  };
  const inBrain = (what: string, setting: BrainCommandSetting, after = ""): string =>
    `${what} sets ${setting.name}, which has no effect there: a command counts only from this ` +
    "machine's own configuration. To run one here, look at what it names and set it with " +
    `\`${setCommandCall(setting)}\`${after}`;
  return [
    ...look({ of: "brain", inForce: fromStore !== true, path: settingsPath }, () => {
      if (typeof fromStore === "object") throw unexaminableSettings(fromStore, settingsPath);
      return (inFile ?? commandsOfFile(vault)).map(({ setting, line }) => {
        const what = line === null ? "the settings file" : `line ${line} of the settings file`;
        return { message: inBrain(what, setting, "; the line in the brain can be deleted") };
      });
    }),
    ...look({ of: "brain", inForce: true, path: STORE_SETTINGS_SOURCE }, () =>
      commandsOfStore(vault, resolvedConfigPath).map(({ setting }) => ({
        message: inBrain("a record of the brain store", setting),
      })),
    ),
    ...look({ of: "machine", inForce: true, path: resolvedConfigPath }, () => {
      const lines = commandsOfMachine(resolvedConfigPath);
      return lines.map(({ setting, line, command }) => {
        const last = lines.findLast((other) => other.setting === setting)!;
        const what = `line ${line} of this machine's configuration, ${setting.configKey}, `;
        if (last.line !== line) {
          return {
            message: `${what}has no effect: line ${last.line} sets the same, and the last counts`,
          };
        }
        if (command === undefined) return { message: `${what}holds no command and has no effect` };
        return {
          message:
            `${what}names a command that runs here. An earlier version could copy such a line ` +
            "from the settings of a brain, and a copied line looks like one written by hand: " +
            "delete it if you did not set it",
        };
      });
    }),
  ];
}

/** What a caller about to run a configured command learns. */
export interface BrainCommandRead {
  /** The command this machine names, `undefined` when it names none. */
  readonly command: MachineCommand | undefined;
  /**
   * Why none runs although one is named somewhere, as one sentence without
   * the command and without a path; `null` when there is nothing to say.
   */
  readonly notice: string | null;
}

/**
 * The command of the setting `name`, from this machine's configuration alone.
 * One the brain names is not taken: `notice` says so, for a caller that has
 * something to run it for. Nothing here refuses: a scan works without its
 * command.
 */
export function readBrainCommand(
  name: string,
  vault: string | null,
  configPath: string,
): BrainCommandRead {
  const resolvedConfigPath = requireConfigPath(configPath, "readBrainCommand");
  const setting = BRAIN_COMMAND_SETTINGS.find((each) => each.name === name);
  if (setting === undefined) throw new TypeError(`"${name}" is no setting that names a command`);
  const none = (notice: string | null): BrainCommandRead => ({ command: undefined, notice });
  try {
    const own = commandsOfMachine(resolvedConfigPath).findLast((line) => line.setting === setting);
    if (own?.command !== undefined) return { command: own.command, notice: null };
    if (own !== undefined) {
      return none(
        `${setting.configKey} in the configuration of this machine holds no command, so none was ` +
          "run; it takes one text in double quotes",
      );
    }
    if (!brainNames(setting, vault, resolvedConfigPath)) return none(null);
  } catch (err) {
    if (err instanceof MachineConfigUnreadableError) {
      return none(
        `${name} was not run: the configuration of this machine cannot be read (${err.code})`,
      );
    }
    throw err;
  }
  return none(
    `${name} stands in the settings of this brain and was not run, because a command counts only ` +
      `from this machine's own configuration; to run one here, the owner sets it with ` +
      `\`${setCommandCall(setting)}\``,
  );
}

/**
 * Whether `<vault>/Brain/_brain.yaml` is there at all.
 *
 * The ONE predicate every reader in this module splits on, so "absent"
 * cannot come to mean two different things on two surfaces. It is
 * deliberately existence and nothing more: a file that exists but cannot
 * be opened is present, and its contents are not the defaults. Settings
 * read from the store are always present (see the module docblock).
 */
export function brainConfigExists(vault: string | null, configPath: string): boolean {
  const resolvedConfigPath = requireConfigPath(configPath, "brainConfigExists");
  if (vault === null || brainSettingsFromStore(vault, resolvedConfigPath)) return true;
  return existsSync(brainConfigPath(vault));
}

/**
 * Factory for the "resolve a block, tolerating a vault that has never
 * run `o2b brain init`" pattern repeated at every `load*ConfigSafe`
 * below.
 *
 * Exactly ONE condition is absorbed, and it is named: `_brain.yaml` is
 * ABSENT. A vault with no config has no operator settings to contradict,
 * so the block defaults ARE the configuration, and these read surfaces
 * keep working on a freshly-cloned vault.
 *
 * Every other failure propagates as a {@link BrainConfigError}: malformed
 * YAML, a block that parses but does not validate, a permission error, a
 * directory where the file should be. All four mean the operator's
 * settings exist and are NOT the ones in force, and answering with the
 * defaults would make that vault indistinguishable from a healthy one
 * while silently reverting whatever they configured. This is the same
 * split {@link loadIntegrityConfigSafe} makes; it differs only in what it
 * does with the unreadable case, and says why at its own site.
 */
function makeAbsentTolerantLoader<T>(
  resolveFn: (config: BrainConfig) => T,
  fallback: T,
): (vault: string | null, configPath: string, memo?: PolicyReadMemo) => T {
  return (vault: string | null, configPath: string, memo?: PolicyReadMemo): T => {
    if (!brainConfigExists(vault, configPath)) return fallback;
    return resolveFn(loadBrainConfig(vault, configPath, memo));
  };
}

/**
 * Load + resolve the `notes:` block, falling back to
 * `BRAIN_NOTES_DEFAULTS` when the config file is absent. Used by
 * `scan-inline` and every other note walk so a freshly-cloned vault that
 * has not been `brain init`-ed still produces a clean "no user folders to
 * read" result. On an unreadable config it raises: an empty root list is
 * indistinguishable from a scan that found nothing, and a scanner that
 * silently walks the wrong folders is worse than one that stops.
 */
export const loadNotesConfigSafe = makeAbsentTolerantLoader(resolveNotes, BRAIN_NOTES_DEFAULTS);

/**
 * Load + resolve the `temporal:` block, falling back to
 * `BRAIN_TEMPORAL_DEFAULTS` when the config file is absent. Used by every
 * temporal consumer (MCP wrappers, CLI verbs) so a freshly-initialised
 * vault still produces a useful report; each of those callers is a verb
 * or a tool that can report the raise on an unreadable config, and the
 * operator snapshot already degrades its own way rather than reading
 * all-clear.
 */
export const loadTemporalConfigSafe = makeAbsentTolerantLoader(
  resolveTemporal,
  BRAIN_TEMPORAL_DEFAULTS,
);

/**
 * Load + resolve the `guardrails:` block, falling back to
 * `BRAIN_GUARDRAIL_DEFAULTS` when the config file is absent. Used by
 * agent-facing surfaces (e.g. the context pack) that must work on a vault
 * without a full `brain init`; the opt-in toggles therefore default off
 * there. They must NOT default off on a vault where the operator turned
 * one on and then broke the file: every flag in this block is a
 * containment or isolation switch, so a quiet revert to `false` is the
 * gate silently opening.
 */
export const loadGuardrailsConfigSafe = makeAbsentTolerantLoader(
  resolveGuardrails,
  BRAIN_GUARDRAIL_DEFAULTS,
);

/**
 * Load the configured `feedback.default_scope`, or `undefined` when the
 * config file is absent or carries no feedback block. Used by the
 * feedback write surfaces so a vault without a full `brain init` stays
 * scope-less (byte-identical to pre-feature behaviour) instead of
 * throwing when the signal is recorded. An unreadable config raises
 * before the write: a signal recorded under the wrong scope is a durable
 * record no later fix reaches.
 */
export const loadFeedbackDefaultScopeSafe = makeAbsentTolerantLoader(
  (config: BrainConfig) => config.feedback?.default_scope,
  undefined as string | undefined,
);

/**
 * Load the configured snapshot `retention_count`, falling back to the
 * default when the config file is absent, so a vault that has not run
 * `brain init` still prunes to a sane bound. This is the SAME
 * `snapshots.retention_count` the dream pass reads via
 * {@link loadBrainConfig}.
 *
 * An unreadable config raises, and the prune is the one caller that most
 * needs it to: pruning is destructive, and doing it at a GUESSED
 * retention deletes archives the operator asked to keep. The
 * destructive-snapshot gate already catches a prune failure and warns on
 * stderr with the operation's result intact, so the raise costs a
 * deferred cleanup and buys a named cause.
 */
export const loadSnapshotRetentionSafe = makeAbsentTolerantLoader(
  (config: BrainConfig) => config.snapshots.retention_count,
  DEFAULT_BRAIN_CONFIG.snapshots.retention_count,
);

/**
 * Derived-store coverage as the archiver consumes it: whether to include
 * the store, and the ceiling above which inclusion is refused.
 *
 * A pair rather than two loaders because the two are never useful apart
 * - the ceiling only means anything when inclusion is on, and reading
 * them from two config loads would let one call see a file the other
 * did not.
 */
export interface BrainDerivedStorePolicy {
  readonly include: boolean;
  readonly maxBytes: number;
}

/**
 * Load `snapshots.include_derived_store` and
 * `snapshots.derived_store_max_bytes`, falling back to the defaults when
 * the config file is absent so a vault that has never run `brain init`
 * still snapshots its Markdown tree (with coverage off, which is what
 * the defaults say).
 *
 * An unreadable config raises, exactly as it does for the retention
 * count beside it: coverage is what an operator turned ON, and answering
 * with the default `false` would silently strip the store out of every
 * recovery point on a vault whose `_brain.yaml` merely has a typo.
 */
export const loadSnapshotDerivedStorePolicySafe = makeAbsentTolerantLoader<BrainDerivedStorePolicy>(
  (config: BrainConfig) => ({
    include: config.snapshots.include_derived_store,
    maxBytes: config.snapshots.derived_store_max_bytes,
  }),
  Object.freeze({
    include: DEFAULT_BRAIN_CONFIG.snapshots.include_derived_store,
    maxBytes: DEFAULT_BRAIN_CONFIG.snapshots.derived_store_max_bytes,
  }),
);

/**
 * Load + resolve the `maintenance:` block, falling back to
 * `BRAIN_MAINTENANCE_DEFAULTS` when the config file is absent — which
 * leaves the host-pressure gate unconfigured, exactly as an operator who
 * has never run `o2b brain init` has never asked for it.
 *
 * An unreadable config raises, and that is the point: both knobs here
 * decide whether heavy work starts, so answering with the defaults would
 * run a pass the operator had gated and retry a task the operator's
 * limit had refused, on a vault that otherwise looks healthy.
 */
export const loadMaintenanceConfigSafe = makeAbsentTolerantLoader(
  resolveMaintenance,
  BRAIN_MAINTENANCE_DEFAULTS,
);

/**
 * Load + resolve the `storage:` block, falling back to
 * `BRAIN_STORAGE_DEFAULTS` when the config file is absent - which leaves
 * the vault unbounded, exactly as an operator who has never configured a
 * cap has never asked for the gate.
 *
 * An unreadable config raises, and that is the point here as it is for
 * the maintenance loader: both outcomes decide whether writes are
 * refused, so answering with the defaults would run - or refuse - work
 * the operator's own file gates differently, on a vault that otherwise
 * looks healthy.
 */
export const loadStorageConfigSafe = makeAbsentTolerantLoader(
  resolveStorage,
  BRAIN_STORAGE_DEFAULTS,
);

/**
 * Load the RAW `install:` block, or `undefined` when the config file is
 * absent or declares no block.
 *
 * The one loader here that hands back the unresolved block rather than a
 * resolved value, because its consumer
 * (`src/core/install/settings.ts`) sits in the middle of a four-tier
 * ladder: the committed vault tier outranks the machine-local
 * `config.yaml`, so "the block set this key" and "the block did not" must
 * stay distinguishable. Resolving here would fold them together and hand
 * the compiled default a victory over a user-level key that should have
 * won.
 *
 * An unreadable config raises, and for this reader that is the whole
 * point rather than a side effect: generated install and hook content is
 * a WRITER, and it cannot infer an operator's intent from a file it could
 * not parse. Defaulting would silently regenerate the shipped timeout
 * over a vault whose `_brain.yaml` merely has a typo, and the
 * re-construction check would then report the operator's own file as
 * drift on every other machine.
 */
export const loadInstallBlockSafe = makeAbsentTolerantLoader(
  (config: BrainConfig) => config.install,
  undefined as BrainInstallConfig | undefined,
);

/**
 * Load + resolve `active.most_applied`, falling back to
 * `BRAIN_MOST_APPLIED_DEFAULTS` when the config file is absent, so a vault
 * that has never run `brain init` still renders its most-applied section
 * over the documented window. Read by `active.md` and by the digest, which
 * report the same section and must agree on its window.
 *
 * An unreadable config raises: the section is the operator's own list of
 * the rules they lean on, and re-windowing it silently would change WHICH
 * rules appear while the digest looks entirely healthy. Both callers have
 * a channel for the raise - the CLI verb reports `digest failed: …`, the
 * MCP tool returns the error - so neither has to guess a window.
 */
export const loadActiveMostAppliedSafe = makeAbsentTolerantLoader(
  resolveMostApplied,
  BRAIN_MOST_APPLIED_DEFAULTS,
);

/**
 * Why `_brain.yaml` could not be read, or `null` when it reads fine or
 * does not exist.
 *
 * Exists so the unreadable-config condition is NAMEABLE on a surface
 * rather than only inferable from a gate that suddenly refuses. The
 * runtime-notice channel reports it; `loadIntegrityConfigSafe` uses the
 * same distinction to choose its fallback.
 */
export function brainConfigReadFailure(vault: string | null, configPath: string): string | null {
  const resolvedConfigPath = requireConfigPath(configPath, "brainConfigReadFailure");
  if (!brainConfigExists(vault, resolvedConfigPath)) return null;
  try {
    loadBrainConfig(vault, resolvedConfigPath);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * The one-line operator-facing statement of {@link brainConfigReadFailure},
 * or `null` when the config is absent or reads fine.
 *
 * One formulation, because the condition now reaches an operator on more
 * than one surface: the runtime-notice channel pushes it at SessionStart
 * and `vault_health`, and a delivery surface that DEGRADED because of it
 * carries it on its own result. Two hand-written copies of the same
 * sentence would drift, and an operator who saw one would not recognise
 * the other as the same fault.
 *
 * It names no command on purpose. The repair is an edit to the YAML the
 * parser just rejected and no `o2b` verb performs it, which is why
 * `brain_config_unreadable` is deliberately absent from
 * `DIAGNOSTIC_SIGNALS` - see the notice that raises it. The cause the
 * parser gave IS the actionable part, so it is quoted verbatim.
 */
export function brainConfigUnreadableReport(
  vault: string | null,
  configPath: string,
): string | null {
  const resolvedConfigPath = requireConfigPath(configPath, "brainConfigUnreadableReport");
  const failure = brainConfigReadFailure(vault, resolvedConfigPath);
  if (failure === null) return null;
  const fromStore = vault === null || brainSettingsFromStore(vault, resolvedConfigPath);
  const what = fromStore ? "The brain settings" : "Brain/_brain.yaml";
  // Store-backed settings have no file to fix: the value is corrected
  // through the settings verb, or in the machine config for a device key.
  const remedy = fromStore
    ? "Correct the value with `o2b brain settings set <name> <value>` (or `unset <name>`), " +
      "or fix its `brain_*` line in the machine config, then re-run."
    : "Fix the file, then re-run.";
  return (
    `${what} could not be read, so configured settings are not in force ` +
    `and the integrity gates fall back to their strictest mode (${failure}). ${remedy}`
  );
}

/**
 * Load + resolve the `integrity:` block.
 *
 * Two failure modes, deliberately NOT collapsed into one:
 *
 *   - CONFIG ABSENT - a vault that has never run `o2b brain init`. The
 *     search layer reads its gate on a store open and must keep working
 *     there, so the gates land on `BRAIN_INTEGRITY_DEFAULTS`. This is the
 *     case the safe-loader pattern legitimately defends.
 *   - CONFIG PRESENT BUT UNREADABLE - a bad gate token, or any unrelated
 *     syntax error anywhere else in the file. Falling back to the
 *     defaults here would silently turn an operator's
 *     `owner_scope_delivery: fail` into `off`. It resolves to
 *     {@link BRAIN_INTEGRITY_STRICT_FALLBACK} instead, and
 *     {@link brainConfigReadFailure} names the cause.
 *
 * This is the one reader that resolves rather than raises on the second
 * case, and the reason is its caller: the search layer reads its gate on
 * every store open, including inside a fail-soft path, so a throw there
 * would take out recall instead of tightening it. Resolving STRICT is
 * what makes that safe - the unreadable config cannot loosen a gate, it
 * can only close one.
 */
export function loadIntegrityConfigSafe(
  vault: string | null,
  configPath: string,
  memo?: PolicyReadMemo,
): ResolvedBrainIntegrityConfig {
  const resolvedConfigPath = requireConfigPath(configPath, "loadIntegrityConfigSafe");
  try {
    return resolveIntegrity(loadBrainConfig(vault, resolvedConfigPath, memo));
  } catch {
    return brainConfigExists(vault, resolvedConfigPath)
      ? BRAIN_INTEGRITY_STRICT_FALLBACK
      : BRAIN_INTEGRITY_DEFAULTS;
  }
}

/**
 * Load + resolve the `integrity:` block for a WRITER.
 *
 * The reader/writer asymmetry, stated on the side it belongs to. This
 * sits on the WRITE side, and it is the absent-tolerant loader every
 * other block already uses ({@link makeAbsentTolerantLoader}) - absent
 * config resolves to the documented defaults, an unreadable one raises.
 *
 * It is NOT {@link loadIntegrityConfigSafe}, and the difference is the
 * point. That loader's strict fallback has a rationale scoped entirely
 * to READERS: "the unreadable config cannot loosen a gate, it can only
 * close one". Closing a gate a reader cannot read is conservative -
 * the reader withholds more than it had to, and nothing on disk
 * changes. Handing the same strict verdict to a writer inverts it:
 * `owner_scope_delivery` in its strict reading STAMPS, so one bad token
 * anywhere in `_brain.yaml` made a preference writer start marking new
 * pages `owner: <whoever wrote them>` - permanently, because ownership
 * is carried forward and never re-derived, so the pages outlived the
 * repair of the typo that caused them. On an install with no resolvable
 * identity the same typo turned every preference write into a hard
 * failure instead.
 *
 * A writer cannot infer an operator's intent to enable ownership from a
 * file it could not read, so it does not try. It raises, naming the
 * parse failure, and writes nothing: never a silent stamp, never a
 * silent skip.
 */
export const loadIntegrityConfigForWrite = makeAbsentTolerantLoader(
  resolveIntegrity,
  BRAIN_INTEGRITY_DEFAULTS,
);
