/**
 * The classification of every `_brain.yaml` key (design D14 item 3), a
 * leaf module: it imports nothing, so both the migration's settings import
 * (`../../store-migration/brain-settings.ts`, which re-exports it) and the
 * settings reader (`./settings-source.ts`) use one table without an import
 * cycle.
 *
 *  - `shared`: every machine must agree on it, so the migration writes it
 *    as a `setting-set` record in the `settings` stream of `shared`, under
 *    the setting key `brain.<block>.<field>` (`brain.<key>` for a scalar).
 *  - `device`: it is about one machine (its install, its host, its
 *    caches, snapshots and index). It lives in the machine config as
 *    `brain_<block>_<field>: <JSON value>`.
 *  - `command`: it names a command Open Second Brain runs, and a machine runs
 *    only what is named on it. The machine config line `brain_<block>_<field>`
 *    counts, on every machine; in the settings of a brain the key is known
 *    and has no effect, and nothing copies it from there to the config.
 *  - `drop`: not a setting (the file's own schema version).
 *
 * The classification is by block, with per-field overrides; the census
 * test (`tests/core/store-migration/brain-settings.test.ts`) fails when the
 * validator reads a key this table does not classify, or when the table
 * names a key the validator does not read.
 */

export type BrainKeyHome = "shared" | "device" | "command" | "drop";

export interface BrainKeyRule {
  readonly home: BrainKeyHome;
  readonly reason: string;
  /** Per-field homes that differ from the block's. */
  readonly fields?: Readonly<Record<string, BrainKeyHome>>;
}

const SHARED = (reason: string, fields?: BrainKeyRule["fields"]): BrainKeyRule => ({
  home: "shared",
  reason,
  ...(fields !== undefined ? { fields } : {}),
});
const DEVICE = (reason: string): BrainKeyRule => ({ home: "device", reason });

/** Every top-level `_brain.yaml` key, classified. */
export const BRAIN_YAML_KEYS: Readonly<Record<string, BrainKeyRule>> = Object.freeze({
  schema_version: { home: "drop", reason: "the version of the file's own format, not a setting" },
  primary_agent: SHARED("which agent owns the brain is one answer for every machine"),
  dream: SHARED("dream thresholds decide which rules exist, so every machine must agree"),
  retire: SHARED("retirement rules shape the shared preference fold"),
  confidence: SHARED("confidence bands label shared preferences"),
  rollup: SHARED("rollup thresholds decide shared consolidation"),
  cross_topic: SHARED("cross-topic promotion creates shared rules"),
  vault: SHARED("vault-relative ignore and include paths are the same in every copy"),
  active: SHARED("the injected digest budget is the same brain on every machine"),
  lessons: SHARED("the lessons digest is rendered from shared records"),
  guardrails: SHARED("promotion guardrails decide shared rules"),
  link_graph: SHARED("link-graph thresholds audit the shared vault"),
  temporal: SHARED("stale windows and week alignment describe the shared timeline"),
  notes: SHARED("note read paths are vault-relative, the same in every copy"),
  write_binding: SHARED("write binding prefixes are vault-relative, the same in every copy"),
  sessions: SHARED("capture boundaries decide what becomes a shared record"),
  health: SHARED("semantic-health thresholds judge the shared brain"),
  schema: SHARED("the record vocabulary must be one vocabulary"),
  feedback: SHARED("the default feedback scope labels shared signals"),
  recall: SHARED("recall degradation policy is one policy for the brain"),
  recall_inject: SHARED("which slices reach an agent is one policy for the brain"),
  quote_check: SHARED("how the answer-time quote check treats a reply is one policy for the brain"),
  context: SHARED("the context window budget is one budget for the brain"),
  integrity: SHARED("integrity policy guards shared records"),
  // Endpoints, providers, model names and key env names are machine
  // config; a vault only says which uses are enabled (and their
  // thresholds), which every machine must agree on.
  decision_model: {
    home: "device",
    reason: "decision-model endpoints, providers, models and key names belong to one machine",
    fields: { enabled: "shared" },
  },
  discipline_report: SHARED("the discipline report reads the shared timeline", {
    timezone: "device",
  }),
  hygiene: SHARED("deduplication thresholds decide shared records", { resolver_cmd: "command" }),
  install: DEVICE("hook timeouts and the tool profile belong to one machine's install"),
  maintenance: DEVICE("the host-pressure gate measures one machine"),
  snapshots: DEVICE("snapshots are device-local after the migration (design D14 item 9)"),
  storage: DEVICE("storage caps measure one machine's disk"),
  anticipatory: DEVICE("the anticipatory cache lives in one machine's state"),
  embeddings: DEVICE("the embedding index is device-local"),
});

export { brainSettingKey } from "../../text/index.ts";

/** The machine-config key a device field maps to. */
export function brainConfigKey(block: string, field?: string): string {
  return field === undefined ? `brain_${block}` : `brain_${block}_${field}`;
}

/**
 * Where `block` (and `field` of it, when given) lives, or `undefined` for a
 * key the table does not classify. The settings reader
 * (`brain/policy/settings-source.ts`) asks the same question when it reads
 * these records back.
 */
export function brainKeyHome(block: string, field?: string): BrainKeyHome | undefined {
  if (!Object.hasOwn(BRAIN_YAML_KEYS, block)) return undefined;
  const rule = BRAIN_YAML_KEYS[block]!;
  return field !== undefined ? (rule.fields?.[field] ?? rule.home) : rule.home;
}

/** A setting that names a command, and the machine-config key that counts. */
export interface BrainCommandSetting {
  readonly block: string;
  readonly field: string;
  /** `<block>.<field>`, the name the settings command takes. */
  readonly name: string;
  readonly configKey: string;
}

/** Every setting of the table that names a command. */
export const BRAIN_COMMAND_SETTINGS: ReadonlyArray<BrainCommandSetting> = Object.freeze(
  Object.entries(BRAIN_YAML_KEYS).flatMap(([block, rule]) =>
    Object.entries(rule.fields ?? {})
      .filter(([, home]) => home === "command")
      .map(([field]) => ({
        block,
        field,
        name: `${block}.${field}`,
        configKey: brainConfigKey(block, field),
      })),
  ),
);

/**
 * The call with which the owner names the command of `setting` on this
 * machine. A command with arguments is one text, so the call shows quotes.
 */
export function setCommandCall(setting: Pick<BrainCommandSetting, "name">): string {
  return `o2b brain settings set ${setting.name} "<command>"`;
}
