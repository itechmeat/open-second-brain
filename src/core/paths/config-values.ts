/**
 * The portable values of the machine configuration: the agent identity,
 * the device-id shape, the answer-quote check vocabulary, the lessons
 * promotion scope key and the skill-rewrite mode, each resolved from an
 * explicit data record and environment record.
 *
 * Nothing here reads a file or the process: the host reader
 * (`core/config.ts`) discovers the file, then delegates to these
 * resolvers with the data and environment it already holds, so a
 * portable caller and the host reader resolve a key to the same value
 * by construction. A resolver that only ever reads (the device id a
 * reader agrees on) lives here whole; a resolver that mints and
 * persists (generating a device id) keeps that half in the host reader.
 */

/** The identity every install writes under until one is configured. */
export const UNCONFIGURED_AGENT_NAME = "agent";

/** Whether an agent identity was actually chosen by an operator, as opposed to being the placeholder. */
export function isConfiguredAgentName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed !== UNCONFIGURED_AGENT_NAME;
}

/**
 * Resolve the agent identity from explicit inputs.
 *
 * Order: the `VAULT_AGENT_NAME` environment value when non-empty, then
 * `agent_name`/`agentName` in the config data, then
 * {@link UNCONFIGURED_AGENT_NAME}.
 */
export function agentNameFrom(
  data: Readonly<Record<string, string>>,
  envAgentName: string | undefined,
): string {
  if (envAgentName) return envAgentName;
  const value = data["agent_name"] ?? data["agentName"];
  if (value) return value;
  return UNCONFIGURED_AGENT_NAME;
}

/** The mark of {@link MachineCommand}; it has no value and no exported name. */
declare const namedByThisMachine: unique symbol;

/**
 * A command line this machine names: read from its own configuration file or
 * its environment. What starts a shell for a configured command takes this
 * type, so a text from anywhere else (the settings of a brain, a record, an
 * argument of a tool) does not type-check there.
 */
export type MachineCommand = string & { readonly [namedByThisMachine]: true };

/**
 * `text` as a command of this machine, `undefined` when it is blank. Only a
 * reader of the machine's configuration or environment calls this;
 * `tests/contract/commands-of-this-machine.test.ts` lists them.
 */
export function machineCommand(text: string | undefined): MachineCommand | undefined {
  const line = text?.trim();
  return line ? (line as MachineCommand) : undefined;
}

/** Device-config key naming the shared vault that remember-writes mirror into. */
export const SHARED_NAMESPACE_KEY = "shared_namespace";

/** The shared-namespace root named in the config data, or null when off. */
export function sharedNamespaceFrom(data: Readonly<Record<string, string>>): string | null {
  const value = data[SHARED_NAMESPACE_KEY]?.trim();
  return value ? value : null;
}

/** The shape of a device id. */
export const DEVICE_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** Names Windows reserves for devices in every path component. */
const WINDOWS_RESERVED_DEVICE_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

/**
 * Whether `value` has the shape of a device id. Platform-independent: it
 * judges data that comes from peers, and every machine must accept the
 * same records or their folds and digests stop matching across
 * platforms.
 */
export function isValidDeviceId(value: string): boolean {
  return DEVICE_ID_RE.test(value) && !value.startsWith("sync-conflict");
}

/** Whether `value` is one of the names Windows reserves for devices. */
export function isWindowsReservedDeviceId(value: string): boolean {
  return WINDOWS_RESERVED_DEVICE_NAME_RE.test(value);
}

/**
 * Whether `value` may be THIS machine's device id on `platform`. An
 * existing configured reserved id is refused only on Windows.
 */
export function isUsableLocalDeviceId(value: string, platform: string): boolean {
  return isValidDeviceId(value) && !(platform === "win32" && isWindowsReservedDeviceId(value));
}

/** Environment variable that overrides the machine config's `device_id`. */
export const DEVICE_ID_ENV = "O2B_DEVICE_ID";

/** Environment variable that names the human view folder, ahead of the config key. */
export const VIEW_TARGET_ENV = "OPEN_SECOND_BRAIN_VIEW_TARGET";

/**
 * The device id a reader resolves from explicit inputs, without minting
 * one: null when the env override opts out (the empty string) or when no
 * valid id is configured yet.
 */
export function deviceIdFrom(
  data: Readonly<Record<string, string>>,
  envDeviceId: string | undefined,
  platform: string,
): string | null {
  if (envDeviceId === "") return null;
  if (envDeviceId !== undefined && isUsableLocalDeviceId(envDeviceId, platform)) return envDeviceId;
  const value = data["device_id"];
  return value !== undefined && isUsableLocalDeviceId(value, platform) ? value : null;
}

/** The answer-quote check modes, in listing order. */
export const ANSWER_QUOTE_CHECK_MODES = Object.freeze(["off", "shadow", "enforce"] as const);

/** Closed union over {@link ANSWER_QUOTE_CHECK_MODES}. */
export type AnswerQuoteCheckMode = (typeof ANSWER_QUOTE_CHECK_MODES)[number];

/** Narrow a mode read back off a payload or a fixture. */
export function isAnswerQuoteCheckMode(value: unknown): value is AnswerQuoteCheckMode {
  return (
    typeof value === "string" && (ANSWER_QUOTE_CHECK_MODES as ReadonlyArray<string>).includes(value)
  );
}

/** The phases the quote check runs on, in their pinned listing order. */
export const ANSWER_QUOTE_CHECK_PHASES = Object.freeze(["recall", "active", "subagent"] as const);

/** Closed union over {@link ANSWER_QUOTE_CHECK_PHASES}. */
export type AnswerQuoteCheckPhase = (typeof ANSWER_QUOTE_CHECK_PHASES)[number];

/** Narrow a phase read back off a payload or a fixture. */
export function isAnswerQuoteCheckPhase(value: unknown): value is AnswerQuoteCheckPhase {
  return (
    typeof value === "string" &&
    (ANSWER_QUOTE_CHECK_PHASES as ReadonlyArray<string>).includes(value)
  );
}

/** The mode every phase resolves to when nothing is configured. */
export const ANSWER_QUOTE_CHECK_DEFAULT: AnswerQuoteCheckMode = "shadow";

/** Environment twin of the lessons promotion scopes key. */
export const LESSONS_PROMOTION_SCOPES_ENV_KEY = "OPEN_SECOND_BRAIN_LESSONS_PROMOTION_SCOPES";

/**
 * The closed rewrite-mode vocabulary. `gated` is one candidate per
 * round; `iterative` reserves the explicitly opted-in bounded edit loop
 * and is accepted but not implemented yet, so it currently resolves to
 * the same single-candidate behavior. Both are gated before a write.
 */
export const SKILL_REWRITE_MODE = Object.freeze({
  gated: "gated",
  iterative: "iterative",
} as const);

export type SkillRewriteMode = (typeof SKILL_REWRITE_MODE)[keyof typeof SKILL_REWRITE_MODE];

/** The mode members, for guard sharing. */
export const SKILL_REWRITE_MODES: ReadonlyArray<SkillRewriteMode> = Object.freeze(
  Object.values(SKILL_REWRITE_MODE),
);

export function isSkillRewriteMode(value: unknown): value is SkillRewriteMode {
  return (
    typeof value === "string" && (SKILL_REWRITE_MODES as ReadonlyArray<string>).includes(value)
  );
}

/** A gate refusal for an unknown rewrite mode. */
export class SkillRewriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillRewriteError";
  }
}

/**
 * Resolve a rewrite mode from a raw value: empty resolves to `gated`, a
 * known mode resolves to itself, anything else is a named refusal.
 */
export function resolveSkillRewriteMode(raw: string | undefined): SkillRewriteMode {
  const value = raw?.trim() ?? "";
  if (value === "") return SKILL_REWRITE_MODE.gated;
  if (isSkillRewriteMode(value)) return value;
  throw new SkillRewriteError(
    `skill rewrite mode '${value}' is unknown (expected one of ${SKILL_REWRITE_MODES.join(", ")})`,
  );
}

/** Machine-config key of the skill rewrite mode. */
export const SKILL_REWRITE_MODE_CONFIG_KEY = "skill_rewrite.mode";
/** Environment twin of {@link SKILL_REWRITE_MODE_CONFIG_KEY}. */
export const SKILL_REWRITE_MODE_ENV_KEY = "OPEN_SECOND_BRAIN_SKILL_REWRITE_MODE";

/**
 * Resolve the rewrite mode from explicit inputs: env twin first, then
 * the config data's flat key.
 */
export function skillRewriteModeFrom(
  data: Readonly<Record<string, string>>,
  envMode: string | undefined,
): SkillRewriteMode {
  const env = envMode?.trim();
  const raw = env || data[SKILL_REWRITE_MODE_CONFIG_KEY]?.trim();
  return resolveSkillRewriteMode(raw);
}
