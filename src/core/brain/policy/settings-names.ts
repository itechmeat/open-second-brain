/**
 * Names, classification and values of the shared brain settings: the
 * part of `./settings-write.ts` that touches no storage. A name is
 * `<block>.<field>` (or a scalar key such as `primary_agent`, with an
 * optional `brain.` prefix); it is classified by `./settings-keys.ts`, so
 * only a `shared` key resolves, a `device` key is refused with the
 * machine-config key that holds it, and `schema_version` is no setting.
 * A value is what the `_brain.yaml` parser reads: a scalar, or a list of
 * scalars.
 *
 * A few settings are native to the store and have no `_brain.yaml` home
 * ({@link STORE_NATIVE_SETTINGS}): they keep their own key (no `brain.`
 * prefix), are written as store records on every machine, and carry their
 * own validator. The task board's eleven settings are among them, built
 * from `BOARD_SETTINGS` and the settings fold's rules.
 */

import { pulseNamesValueProblem } from "../../store/setting-grammar.ts";
import { SETTING_RULES } from "../../store/fold-settings.ts";
import {
  isOperatorOnlySetting,
  SETTING_PULSE_TURN_REMINDER,
  SETTING_PULSE_PROJECT_NAMES,
  SETTING_PULSE_PROJECT_ORDER,
  SETTING_DREAM_APPLY_DRAFTS,
  SETTING_DREAM_AUTO,
  SETTING_SILENT_DEVICE_DAYS,
  SETTING_RULES_STRIKE_LIMIT,
  SETTING_REPAIRS_OFF,
  SETTING_VIEW_ABOUT_ME_LIMIT,
  SETTING_TOPIC_MIN_NOTE_DAYS,
  SETTING_TOPIC_MIN_NOTE_SESSIONS,
  SETTING_TOPIC_MIN_NOTES,
  SETTING_TOPIC_MIN_RECORDS,
  SETTING_TOPIC_MIN_SESSIONS,
  SETTING_TOPIC_QUIET_DAYS,
  type SettingKey,
} from "../../store/constants.ts";
import {
  parsePermissionsDocumentText,
  PERMISSIONS_DOCUMENT_SETTING,
  type PermissionWarningSink,
} from "./permissions/document.ts";
import { BOARD_SETTINGS, invalidVaultMapValue, VAULT_MAP_SETTING } from "../../paths/index.ts";
import { DEFAULT_BRAIN_CONFIG } from "./defaults.ts";
import { brainConfigKey, brainKeyHome, setCommandCall } from "./settings-keys.ts";
import { brainSettingKey, toolProfilePrice } from "../../text/index.ts";
import type { YamlSettingValue } from "./settings-yaml-edit.ts";

/** Who writes a setting: the operator at the CLI, or an agent over MCP. */
export type SettingAuthority = "human" | "agent";

/** Why a settings operation was refused. */
export type BrainSettingErrorCode =
  | "unknown_setting"
  | "device_setting"
  | "machine_command"
  | "not_a_setting"
  | "field_required"
  | "invalid_setting_value"
  | "human_value_in_force"
  | "operator_only_setting"
  | "private_setting_value"
  | "no_settings_file"
  | "settings_unreadable";

export class BrainSettingError extends Error {
  readonly code: BrainSettingErrorCode;
  /** For `device_setting` and `machine_command`: the machine-config key that holds this value. */
  readonly configKey?: string;

  constructor(code: BrainSettingErrorCode, message: string, configKey?: string) {
    super(message);
    this.name = "BrainSettingError";
    this.code = code;
    if (configKey !== undefined) this.configKey = configKey;
  }
}

export interface SettingTarget {
  readonly block: string;
  readonly field: string | undefined;
  readonly name: string;
  readonly key: string;
  /** Set for a store-native setting: its validator and default. */
  readonly native?: StoreNativeSetting;
}

/** A setting that lives in the store only, under its own key. */
export interface StoreNativeSetting {
  /** `null` when `value` is valid, else why it is not. */
  readonly invalid: (value: unknown, warnSink: PermissionWarningSink) => string | null;
  /** What applies when the setting is not set. */
  readonly default: unknown;
  /** Only the operator (human authority) sets it: it holds a safety boundary. */
  readonly operatorOnly?: true;
}

/**
 * The task board's shared settings (design D14; change task-board, 9.0):
 * one entry per key of `BOARD_SETTINGS`, checked by the settings fold's own
 * rule and defaulting to its fallback, so the names, the validators and the
 * defaults each have one source. None is operator-only: they hold no
 * safety boundary and no board content, and they reach a caller as every
 * other store-native setting does.
 */
function boardSettings(): Record<string, StoreNativeSetting> {
  const out: Record<string, StoreNativeSetting> = {};
  for (const { key } of BOARD_SETTINGS) {
    if (!Object.hasOwn(SETTING_RULES, key)) {
      throw new Error(`the board setting ${key} has no rule in the settings fold`);
    }
    const rule = SETTING_RULES[key as SettingKey];
    out[key] = {
      invalid: (value: unknown) => (rule.valid(value) ? null : `${key} must be ${rule.expected}`),
      default: rule.fallback,
    };
  }
  return out;
}

/** The topic settings: what may become a new topic, and when an active one is quiet. */
const TOPIC_SETTINGS = [
  SETTING_TOPIC_MIN_RECORDS,
  SETTING_TOPIC_MIN_SESSIONS,
  SETTING_TOPIC_MIN_NOTES,
  SETTING_TOPIC_MIN_NOTE_SESSIONS,
  SETTING_TOPIC_MIN_NOTE_DAYS,
  SETTING_TOPIC_QUIET_DAYS,
] as const;

/**
 * The topic settings, checked by the settings fold's own rule and
 * defaulting to its fallback. Operator-only: they decide what the dream
 * pass may turn into a topic, and no agent ever wrote them.
 */
function topicSettings(): Record<string, StoreNativeSetting> {
  const out: Record<string, StoreNativeSetting> = {};
  for (const key of TOPIC_SETTINGS) {
    const rule = SETTING_RULES[key];
    out[key] = {
      invalid: (value: unknown) => (rule.valid(value) ? null : `${key} must be ${rule.expected}`),
      default: rule.fallback,
    };
  }
  return out;
}

const NATIVE_SETTINGS: Readonly<Record<string, StoreNativeSetting>> = {
  ...boardSettings(),
  ...topicSettings(),
  // The permissions document of a store-only machine (`_permissions.yaml`
  // once switched): its whole text, validated by the document's own
  // parser. Operator-only: it is the write gate an agent passes through.
  [PERMISSIONS_DOCUMENT_SETTING]: {
    invalid: (value: unknown, warnSink: PermissionWarningSink) => {
      if (typeof value !== "string")
        return `${PERMISSIONS_DOCUMENT_SETTING} must be the YAML text of a permissions document`;
      try {
        parsePermissionsDocumentText(value, PERMISSIONS_DOCUMENT_SETTING, warnSink);
        return null;
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    },
    default: null,
  },
  // The vault map of a store-only machine (`_vault-map.yaml` once
  // switched): the role tokens' folder names, as the file's text.
  // Operator-only, as the file was: an agent never wrote it, and a token
  // pointed elsewhere moves what the note walk and graph import read.
  [VAULT_MAP_SETTING]: {
    invalid: invalidVaultMapValue,
    default: null,
  },
  // Days without evidence of life after which a cohort device counts as
  // retired, so the legacy tree may leave the vault (change
  // stale-device-retirement). Operator-only: lowering it lets a removal
  // pass that the owner did not mean.
  // Whether model-written text for dream waits for a person (change
  // dream-launched-agent, design D7).
  [SETTING_DREAM_APPLY_DRAFTS]: {
    invalid: (value: unknown) =>
      value === "auto" || value === "review"
        ? null
        : `${SETTING_DREAM_APPLY_DRAFTS} must be auto or review`,
    default: "auto",
  },
  // Whether a session on the dream owner's machine starts the day's pass
  // (change dream-session-trigger, design D5).
  [SETTING_DREAM_AUTO]: {
    invalid: (value: unknown) =>
      typeof value === "boolean" ? null : `${SETTING_DREAM_AUTO} must be true or false`,
    default: true,
  },
  [SETTING_SILENT_DEVICE_DAYS]: {
    invalid: (value: unknown) =>
      SETTING_RULES[SETTING_SILENT_DEVICE_DAYS].valid(value)
        ? null
        : `${SETTING_SILENT_DEVICE_DAYS} must be ${SETTING_RULES[SETTING_SILENT_DEVICE_DAYS].expected}`,
    default: SETTING_RULES[SETTING_SILENT_DEVICE_DAYS].fallback,
  },
  // Whether the pulse board reminds agents of the notice rule in later
  // turns (change pulse-notices, design D11): in the session block beside
  // an empty board, and on every prompt that holds no item token. On by
  // default; off, the footer's wording is unchanged and neither is printed.
  [SETTING_PULSE_TURN_REMINDER]: {
    invalid: (value: unknown) =>
      SETTING_RULES[SETTING_PULSE_TURN_REMINDER].valid(value)
        ? null
        : `${SETTING_PULSE_TURN_REMINDER} must be ${SETTING_RULES[SETTING_PULSE_TURN_REMINDER].expected}`,
    default: SETTING_RULES[SETTING_PULSE_TURN_REMINDER].fallback,
  },
  // The owner's order of the projects on the pulse board (change
  // pulse-project-order, design D1): project ids, `outside` for "Outside
  // projects". Operator-only: the owner sets it from the page, with
  // `o2b brain pulse order` or here; an agent never does.
  [SETTING_PULSE_PROJECT_ORDER]: {
    invalid: (value: unknown) =>
      SETTING_RULES[SETTING_PULSE_PROJECT_ORDER].valid(value)
        ? null
        : `${SETTING_PULSE_PROJECT_ORDER} must be ${SETTING_RULES[SETTING_PULSE_PROJECT_ORDER].expected}`,
    default: SETTING_RULES[SETTING_PULSE_PROJECT_ORDER].fallback,
  },
  // The display names of the projects on the pulse board (change
  // pulse-project-names, design D1, D4.1): entries `<key> <name>`, folded
  // per entry. Operator-only: the owner sets them with
  // `o2b brain pulse name`, by an agent's relay of the owner's own words,
  // or here; an agent never does through this table.
  [SETTING_PULSE_PROJECT_NAMES]: {
    invalid: (value: unknown) => {
      const problem = pulseNamesValueProblem(value);
      return problem === null ? null : `${SETTING_PULSE_PROJECT_NAMES} must be ${problem}`;
    },
    default: SETTING_RULES[SETTING_PULSE_PROJECT_NAMES].fallback,
  },
  // How many rules about the person `about-me.md` shows (change about-me).
  [SETTING_VIEW_ABOUT_ME_LIMIT]: {
    invalid: (value: unknown) =>
      SETTING_RULES[SETTING_VIEW_ABOUT_ME_LIMIT].valid(value)
        ? null
        : `${SETTING_VIEW_ABOUT_ME_LIMIT} must be ${SETTING_RULES[SETTING_VIEW_ABOUT_ME_LIMIT].expected}`,
    default: SETTING_RULES[SETTING_VIEW_ABOUT_ME_LIMIT].fallback,
  },
  // From how many strikes an agent's rules about the person need the
  // owner's sentence (change about-me). Operator-only: an agent must not
  // lift the gate that holds it.
  [SETTING_RULES_STRIKE_LIMIT]: {
    invalid: (value: unknown) =>
      SETTING_RULES[SETTING_RULES_STRIKE_LIMIT].valid(value)
        ? null
        : `${SETTING_RULES_STRIKE_LIMIT} must be ${SETTING_RULES[SETTING_RULES_STRIKE_LIMIT].expected}`,
    default: SETTING_RULES[SETTING_RULES_STRIKE_LIMIT].fallback,
  },
  // The kill switch of the content repairs (`repairs/kill-switch.ts`).
  // Operator-only: an agent must not stop the repairs that hide what a
  // test leaked into the store.
  [SETTING_REPAIRS_OFF]: {
    invalid: (value: unknown) =>
      SETTING_RULES[SETTING_REPAIRS_OFF].valid(value)
        ? null
        : `${SETTING_REPAIRS_OFF} must be ${SETTING_RULES[SETTING_REPAIRS_OFF].expected}`,
    default: SETTING_RULES[SETTING_REPAIRS_OFF].fallback,
  },
};

/**
 * The store-native settings, by name (which is also the store key), those
 * only the operator sets marked from the one list of them.
 */
export const STORE_NATIVE_SETTINGS: Readonly<Record<string, StoreNativeSetting>> = Object.freeze(
  Object.fromEntries(
    Object.entries(NATIVE_SETTINGS).map(([name, setting]) => [
      name,
      isOperatorOnlySetting(name) ? { ...setting, operatorOnly: true as const } : setting,
    ]),
  ),
);

function nativeTarget(name: string): SettingTarget | undefined {
  if (!Object.hasOwn(STORE_NATIVE_SETTINGS, name)) return undefined;
  const dot = name.indexOf(".");
  return {
    block: name.slice(0, dot),
    field: name.slice(dot + 1),
    name,
    key: name,
    native: STORE_NATIVE_SETTINGS[name]!,
  };
}

export const KEY_PREFIX = "brain.";
const NAME_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/;

/** The shipped default of `block` or `block.field`, `undefined` when none. */
export function defaultOf(block: string, field: string | undefined): unknown {
  const top = (DEFAULT_BRAIN_CONFIG as unknown as Record<string, unknown>)[block];
  if (field === undefined) return top;
  return top !== null && typeof top === "object"
    ? (top as Record<string, unknown>)[field]
    : undefined;
}

/**
 * Whether `block` holds fields: an object default, or no default at all
 * (every top-level key without a shipped default is a block; a scalar key
 * such as `primary_agent` ships a `null` default).
 */
function isBlockWithFields(block: string): boolean {
  const top = defaultOf(block, undefined);
  if (top !== null && typeof top === "object" && !Array.isArray(top)) return true;
  return top === undefined;
}

/** Resolve and classify a setting name; throws {@link BrainSettingError}. */
export function resolveSettingName(raw: string): SettingTarget {
  const trimmed = raw.trim();
  const name = trimmed.startsWith(KEY_PREFIX) ? trimmed.slice(KEY_PREFIX.length) : trimmed;
  // The `brain.` prefix is accepted for a native setting too, as for every other one.
  const native = nativeTarget(trimmed) ?? nativeTarget(name);
  if (native !== undefined) return native;
  if (!NAME_RE.test(name)) {
    throw new BrainSettingError(
      "unknown_setting",
      `"${raw}" is not a brain setting name; use <block>.<field>, for example dream.candidate_threshold`,
    );
  }
  const dot = name.indexOf(".");
  const block = dot === -1 ? name : name.slice(0, dot);
  const field = dot === -1 ? undefined : name.slice(dot + 1);
  const home = brainKeyHome(block, field);
  if (home === undefined) {
    throw new BrainSettingError("unknown_setting", `"${name}" is not a brain setting`);
  }
  if (home === "drop") {
    throw new BrainSettingError("not_a_setting", `"${name}" is the format version, not a setting`);
  }
  if (home === "device") {
    const configKey = brainConfigKey(block, field);
    throw new BrainSettingError(
      "device_setting",
      `"${name}" is a setting of this machine, not a shared one: add ` +
        `\`${configKey}: <JSON value>\` to the machine config instead`,
      configKey,
    );
  }
  if (home === "command") {
    const configKey = brainConfigKey(block, field);
    throw new BrainSettingError(
      "machine_command",
      `"${name}" names a command, and a machine runs only what is named on it: it is no setting ` +
        `of the brain but the line \`${configKey}\` of this machine's configuration. The owner ` +
        `sets it with \`${setCommandCall({ name })}\` and removes it by deleting that line`,
      configKey,
    );
  }
  if (field === undefined && isBlockWithFields(block)) {
    throw new BrainSettingError(
      "field_required",
      `"${name}" is a block; name one of its fields, for example ${block}.<field>`,
    );
  }
  if (field !== undefined && !isBlockWithFields(block)) {
    throw new BrainSettingError("unknown_setting", `"${block}" takes a single value, not fields`);
  }
  return { block, field, name, key: brainSettingKey(block, field) };
}

/**
 * The device-key refusal, with the value filled in when one is known, and
 * what that value costs where the setting is the tool profile.
 */
export function withDeviceValue(err: unknown, value: unknown): unknown {
  if (!(err instanceof BrainSettingError) || err.code !== "device_setting") return err;
  const said = err.message.replace("<JSON value>", JSON.stringify(value));
  const price =
    err.configKey === brainConfigKey("install", "tool_profile") ? toolProfilePrice(value) : null;
  return new BrainSettingError(
    "device_setting",
    price === null ? said : `${said}. ${price}`,
    err.configKey,
  );
}

/** A CLI value: JSON when it parses, else the bare string. */
export function parseSettingValue(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

function isYamlScalar(value: unknown): boolean {
  return value === null || ["string", "number", "boolean"].includes(typeof value);
}

export function isYamlValue(value: unknown): value is YamlSettingValue {
  return isYamlScalar(value) || (Array.isArray(value) && value.every(isYamlScalar));
}
