/**
 * Names of the brain store that the store engine does not read: where the
 * store lies, its setting keys, the record kinds and fields of the features
 * that write to it, and the windows of its digests. The names of the format
 * itself (files, folders, streams, partitions, envelope fields, limits) are
 * declared in the engine and offered by its door. This file imports nothing
 * from the engine, so a hook that reads one setting key loads none of it.
 *
 * The `FORMAT.md` doc test checks that the shipped format document names
 * each record kind, so the code and the public format cannot drift apart
 * silently.
 */

/** Machine-config key that sets the store root. */
export const STORE_ROOT_CONFIG_KEY = "store_root";

/** Environment variable that sets the store root, ahead of the config key. */
export const STORE_ROOT_ENV = "OPEN_SECOND_BRAIN_STORE_ROOT";

/** Directory name of the default store root under the per-user data directory. */
export const STORE_DEFAULT_DIR = "store";

/**
 * The command a person runs, with the agent sessions closed, to move a
 * store that 2.0.0 left at the per-user default into the vault's reserved
 * folder (`store-migration/move-into-vault.ts`). Nothing runs it by itself.
 */
export const MOVE_INTO_VAULT_COMMAND = "o2b store move-into-vault";

/** File in a store root while its store is being relocated: writers wait. */
export const STORE_RELOCATING_FILE = "relocating.json";

/** Directory under the tool's state root that holds one device-local directory per store id. */
export const STORE_STATE_DIR = "stores";

/**
 * Directory beside those of the stores that holds the captured events
 * waiting for their capture (`core/delivery/anticipatory-queue.ts`).
 */
export const CAPTURE_OUTBOX_DIR = "capture-outbox";

/** Directory inside {@link CAPTURE_OUTBOX_DIR} of the events whose capture was given up. */
export const CAPTURE_PARKED_DIR = "parked";

// ---------------------------------------------------------------------------
// Folds of mutable entities and state digests (tasks 1.6 and 1.7, design D4
// and D6). One block, so it merges cleanly beside other additions.
// ---------------------------------------------------------------------------

/**
 * Body field every dual-written record carries: the id of the vault the
 * legacy write went to (`Brain/vault-id.json`), or `null` when that vault
 * has no identity marker or the caller named no vault.
 */
export const VAULT_ID_FIELD = "vault_id";

/** The body field an imported record names its legacy item in. */
export const MIGRATED_FIELD = "migrated";

/**
 * The field of a preference or signal record carrying the caller-supplied
 * expiration (`../brain/expiration.ts` reads and judges it). A persisted
 * field name, so storage owns it: the operation privacy reads it as an
 * opaque stamp without importing the expiry feature.
 */
export const EXPIRATION_DATE_FIELD = "expiration_date";

/**
 * Who decided a mutable-entity record, from the strongest to the weakest:
 * the user, an agent, a decision model. A stronger authority always beats
 * a weaker one; within one authority the later clock wins.
 */
export const AUTHORITIES = Object.freeze(["human", "agent", "model"] as const);
export type Authority = (typeof AUTHORITIES)[number];

/** Preference records (`events` stream): a field update, a removal, evidence. */
export const PREFERENCE_SET_KIND = "preference-set";
export const PREFERENCE_REMOVE_KIND = "preference-remove";
export const PREFERENCE_EVIDENCE_KIND = "preference-evidence";

/** Pinned context records (`events` stream): a replacement and a clear. */
export const PINNED_SET_KIND = "pinned-set";
export const PINNED_CLEAR_KIND = "pinned-clear";

/** The pinned note of one project (`events` stream): a replacement and a clear. */
export const PINNED_PROJECT_SET_KIND = "pinned-project-set";
export const PINNED_PROJECT_CLEAR_KIND = "pinned-project-clear";

/** Shared setting records (`settings` stream): a value and its removal. */
export const SETTING_SET_KIND = "setting-set";
export const SETTING_UNSET_KIND = "setting-unset";
/**
 * One entry of a list setting added or removed (`settings` stream): a list
 * setting folds per entry, so concurrent edits on two devices both apply.
 */
export const SETTING_ENTRY_KIND = "setting-entry";

/** A published state digest (`digests` stream). */
export const STATE_DIGEST_KIND = "state-digest";

/** Results an evidence record may carry. */
export const EVIDENCE_RESULTS = Object.freeze(["applied", "violated", "outdated"] as const);
export type EvidenceResult = (typeof EVIDENCE_RESULTS)[number];

/**
 * Preference counters derived in the fold from evidence records. They are
 * never written back: a `preference-set` that names one is ignored for it.
 */
export const PREFERENCE_COUNTER_FIELDS = Object.freeze([
  "applied_count",
  "violated_count",
  "outdated_count",
] as const);

/**
 * Setting keys this version knows and validates. Other keys fold as plain
 * JSON values, among them `view.language`, which an earlier release read
 * for the language of the human view: every fixed word is English now, so
 * a stored value of it is read and has no effect.
 */
export const SETTING_TOPIC_MIN_RECORDS = "topics.new_min_records";
export const SETTING_TOPIC_MIN_SESSIONS = "topics.new_min_sessions";
export const SETTING_TOPIC_QUIET_DAYS = "topics.quiet_days";
/**
 * The bar a group passes before a new topic is asked about: its notes and
 * decision events (rule signals never count) number at least
 * `topics.new_min_notes`, come from at least `topics.new_min_note_sessions`
 * sessions on at least `topics.new_min_note_days` distinct UTC days, and
 * the newest of them is no older than `topics.quiet_days`.
 */
export const SETTING_TOPIC_MIN_NOTES = "topics.new_min_notes";
export const SETTING_TOPIC_MIN_NOTE_SESSIONS = "topics.new_min_note_sessions";
export const SETTING_TOPIC_MIN_NOTE_DAYS = "topics.new_min_note_days";
/**
 * Days without evidence of life after which a migration cohort device that
 * has not switched counts as retired (change stale-device-retirement); 0
 * turns the rule off.
 */
export const SETTING_SILENT_DEVICE_DAYS = "migration.silent_device_days";
/**
 * Whether text a model wrote for dream is applied by the next pass
 * (`auto`, the default) or waits for a person (`review`): change
 * `dream-launched-agent`, design D7.
 */
export const SETTING_DREAM_APPLY_DRAFTS = "dream.apply_drafts";
/**
 * Whether a session on the dream owner's machine starts the day's pass by
 * itself (`true`, the default) or never does (`false`): change
 * `dream-session-trigger`, design D5.
 */
export const SETTING_DREAM_AUTO = "dream.auto";
/**
 * The board's shared settings (change task-board, design D14): `on` or
 * `off` switches and integers, each with its default and range in
 * `fold-settings.ts`. `board.vault_board` is `off` by default (design L5).
 */
export const SETTING_BOARD_CAPTURE = "board.capture";
export const SETTING_BOARD_SESSION_CARDS = "board.session_cards";
export const SETTING_BOARD_VAULT_BOARD = "board.vault_board";
export const SETTING_BOARD_VAULT_NOTES = "board.vault_notes";
export const SETTING_BOARD_VAULT_CAP = "board.vault_cap";
export const SETTING_BOARD_OBLIGATION_LEAD_DAYS = "board.obligation_lead_days";
export const SETTING_BOARD_DUE_SOON_DAYS = "board.due_soon_days";
export const SETTING_BOARD_INBOX_EXPIRY_DAYS = "board.inbox_expiry_days";
export const SETTING_BOARD_QUIET_DAYS = "board.quiet_days";
export const SETTING_BOARD_DONE_WINDOW_DAYS = "board.done_window_days";
export const SETTING_BOARD_TRIGGER_DAILY_CAP = "board.trigger_daily_cap";
/**
 * Whether the pulse board reminds agents of the notice rule in later
 * turns (change pulse-notices, design D11): in the session block beside
 * an empty board, and on every prompt that holds no item token. On
 * (the default), the duty reaches a session that the server instructions
 * no longer cover; off, neither is printed, and the session block's
 * footer keeps its wording.
 */
export const SETTING_PULSE_TURN_REMINDER = "pulse.turn_reminder";
/**
 * The owner's order of the projects on the pulse board: a list of project
 * ids, `outside` for "Outside projects" (change pulse-project-order,
 * design D1). Operator-only.
 */
export const SETTING_PULSE_PROJECT_ORDER = "pulse.project_order";
/**
 * The display names of the projects on the pulse board: a list of entries
 * `<key> <name>`, folded per entry with the key as its slot (change
 * pulse-project-names, design D1). Operator-only.
 */
export const SETTING_PULSE_PROJECT_NAMES = "pulse.project_names";
/**
 * The pulse board's settings only the owner writes (change
 * pulse-project-names, design D4.1): the settings fold rejects every
 * record of them whose authority is not `human`, `brain_settings` refuses
 * them, and the write gate denies their shell forms. One list, so the
 * fold, the settings table and the gate cannot disagree.
 */
/**
 * How many rules about the owner as a person `about-me.md` shows, the
 * strongest first; the page's last line names how many more there are
 * and where (change about-me, design point 2).
 */
export const SETTING_VIEW_ABOUT_ME_LIMIT = "view.about_me_limit";
/**
 * From how many strikes within 30 days an agent's rules about the person
 * are accepted only with the owner's own sentence in `raw`
 * (`src/core/rules/rule-subject.ts`).
 */
export const SETTING_RULES_STRIKE_LIMIT = "rules.strike_limit";
/**
 * The kill switch of the content repairs (`src/core/repairs/kill-switch.ts`):
 * `all`, or the ids of the repair rules that must not run, separated by
 * commas or spaces. Operator-only. Default `none`.
 */
export const SETTING_REPAIRS_OFF = "repairs.off";
export const PULSE_OWNER_SETTINGS: ReadonlySet<string> = Object.freeze(
  new Set([SETTING_PULSE_PROJECT_ORDER, SETTING_PULSE_PROJECT_NAMES]),
);
/**
 * The settings of the store itself only the owner writes, besides those of
 * the brain configuration: the settings fold ignores a record of another
 * authority ({@link countsOwnersRecordsOnly}), `brain_settings` refuses it to an agent
 * (`operator_only_setting`), and the write gate denies an agent's shell
 * run of `o2b brain settings set` or `unset` of it. Besides the board's
 * two: the kill switch of the content repairs and the strike limit of the
 * rules about the person, which an agent must not loosen for itself.
 */
export const OWNER_SETTINGS: ReadonlySet<string> = Object.freeze(
  new Set([...PULSE_OWNER_SETTINGS, SETTING_REPAIRS_OFF, SETTING_RULES_STRIKE_LIMIT]),
);
/**
 * Every setting only the operator (human authority) sets or unsets: each
 * holds a safety or privacy boundary an agent must not lower for itself.
 * The one list: `brain_settings` refuses an agent's write of one in both
 * modes, whether or not the operator ever set it
 * (`src/core/brain/policy/settings-write.ts`), the table of the store's own
 * settings takes its mark from here (`settings-names.ts` there), and `o2b
 * brain settings set` and `unset` of one are the owner's call
 * ({@link OWNER_VERBS}). The other fields of these blocks
 * (`guardrails.derived_fact_synthesis`, a field a later release adds) stay
 * agent-writable unless listed; only the blocks of
 * {@link OPERATOR_ONLY_BLOCKS} are the operator's as a whole.
 *
 *  - `integrity.*`: the owner-scope delivery and write gates, the
 *    embedding ABI gate and the pack staleness window.
 *  - `notes.read_paths`: which user folders the agent may read.
 *  - `vault.ignore_paths` / `vault.include_paths`: what is indexed and so
 *    reaches search and recall.
 *  - `write_binding.path_prefixes`: where a caller-named write may land.
 *  - `sessions.*_patterns`: which sessions and messages the capture
 *    boundary keeps out of the brain.
 *  - `guardrails.*` (the seven named): the dream pass self-approval
 *    thresholds, the instruction-file ceiling and the trust and
 *    owner-scope toggles.
 *  - `decision_model.enabled`: the operator's opt-out of decision-model
 *    calls, a safety switch an agent must not turn back on.
 *  - `permissions.document`, `vault_map.document`: the write gate and the
 *    folders the role tokens name.
 *  - `topics.*`: what the dream pass may turn into a topic.
 *  - `migration.silent_device_days`: when a legacy tree may be removed.
 *  - {@link OWNER_SETTINGS}.
 *
 * The settings fold ignores an agent's record of all but two of them
 * ({@link countsOwnersRecordsOnly}).
 */
export const OPERATOR_ONLY_SETTINGS: ReadonlySet<string> = Object.freeze(
  new Set([
    "integrity.owner_scope_delivery",
    "integrity.owner_scope_writes",
    "integrity.embedding_abi",
    "integrity.pack_validity_seconds",
    "notes.read_paths",
    "vault.ignore_paths",
    "vault.include_paths",
    "write_binding.path_prefixes",
    "sessions.ignore_patterns",
    "sessions.stateless_patterns",
    "sessions.ignore_message_patterns",
    "guardrails.promotion_min_signals",
    "guardrails.promotion_min_distinct_agents",
    "guardrails.promotion_min_age_days",
    "guardrails.instruction_file_max_lines",
    "guardrails.untrusted_source_delimiting",
    "guardrails.provenance_trust_ordering",
    "guardrails.owner_scoped_facts",
    "guardrails.ambient_writeback",
    "decision_model.enabled",
    "permissions.document",
    "vault_map.document",
    SETTING_TOPIC_MIN_RECORDS,
    SETTING_TOPIC_MIN_SESSIONS,
    SETTING_TOPIC_MIN_NOTES,
    SETTING_TOPIC_MIN_NOTE_SESSIONS,
    SETTING_TOPIC_MIN_NOTE_DAYS,
    SETTING_TOPIC_QUIET_DAYS,
    SETTING_SILENT_DEVICE_DAYS,
    SETTING_DREAM_APPLY_DRAFTS,
    ...OWNER_SETTINGS,
  ]),
);
/** Blocks every field of which is operator-only, including fields a later release adds. */
const OPERATOR_ONLY_BLOCKS: ReadonlySet<string> = Object.freeze(new Set(["integrity"]));
/** The prefix the settings command accepts before every setting name. */
const SETTING_NAME_PREFIX = "brain.";

/** Whether a word of the settings command names one of them: with or without `brain.`, trimmed as the command trims it. */
export function isOperatorOnlySetting(word: string): boolean {
  const name = settingName(word.trim());
  return OPERATOR_ONLY_SETTINGS.has(name) || OPERATOR_ONLY_BLOCKS.has(name.split(".", 1)[0]!);
}

/**
 * The settings that name a command this machine runs. The settings command
 * writes them to the machine's own configuration and never to the brain
 * (`brain/policy/settings-keys.ts`, home `command`), and only for the owner:
 * whoever sets one decides what runs here. They stand apart from
 * {@link OPERATOR_ONLY_SETTINGS}, which judges records of the store.
 */
export const MACHINE_COMMAND_SETTINGS: ReadonlySet<string> = Object.freeze(
  new Set(["hygiene.resolver_cmd"]),
);

/** Whether a word of the settings command names a setting the owner alone sets, of the brain or of this machine. */
function isOwnersSetting(word: string): boolean {
  return isOperatorOnlySetting(word) || MACHINE_COMMAND_SETTINGS.has(settingName(word.trim()));
}

/** A setting's name without the prefix; a setting of the brain configuration is stored with it. */
function settingName(given: string): string {
  return given.startsWith(SETTING_NAME_PREFIX) ? given.slice(SETTING_NAME_PREFIX.length) : given;
}

/**
 * The settings only the operator sets of which the settings fold still
 * counts an agent's record: released versions let agents set them, so a
 * store may hold such a value, and one may be stricter than the default
 * (`dream.apply_drafts: review`).
 */
export const AGENT_VALUES_KEPT: ReadonlySet<string> = Object.freeze(
  new Set(["guardrails.ambient_writeback", SETTING_DREAM_APPLY_DRAFTS]),
);

/** The blocks that hold a setting only the operator sets. */
const BLOCKS_OF_OPERATOR_SETTINGS: ReadonlySet<string> = Object.freeze(
  new Set([...OPERATOR_ONLY_SETTINGS].map((name) => name.split(".", 1)[0]!)),
);

/**
 * Whether the settings fold counts a record of the stored setting `key`
 * only when it carries the owner's authority: every setting only the
 * operator sets but those of {@link AGENT_VALUES_KEPT}, and a whole block
 * that holds such a setting. No command writes a block, but a record of one
 * sets every field it names while no single field of the block has one.
 */
export function countsOwnersRecordsOnly(key: string): boolean {
  const name = settingName(key);
  if (BLOCKS_OF_OPERATOR_SETTINGS.has(name)) return true;
  return isOperatorOnlySetting(key) && !AGENT_VALUES_KEPT.has(name);
}

/** The flag with which the owner states that a call is their own, where no terminal shows it. */
export const OWNER_STATEMENT_FLAG = "--as-owner";

/** How the owner makes such a call, for the help of each command that is the owner's. */
export const OWNER_CALL_HELP =
  "This is the owner's command. It runs at the owner's own terminal. Where there is none, in a\n" +
  "script or a timer of the owner's or behind the shell prefix of an agent's session, and in a\n" +
  `terminal an agent's program opened, the owner adds ${OWNER_STATEMENT_FLAG} (before a --). The flag is\n` +
  "the owner's statement that the owner makes the call: an agent never writes it, it gives the\n" +
  "owner the command to type. A child session is refused with it too.\n";

/** A command that is the owner's alone. */
export interface OwnerVerb {
  /** The words after the program: for each place, every word that may stand there. */
  readonly words: ReadonlyArray<ReadonlyArray<string>>;
  /** Set when the command takes flags before the last of them. */
  readonly flagsBeforeLast?: true;
  /** What the first operand after them must be, where they alone do not decide. */
  readonly operand?: (word: string) => boolean;
  /** The flag, one that takes no value, with which alone the command is the owner's. */
  readonly onlyWith?: string;
  /** The flag without which the command writes nothing: a preview. */
  readonly writesWith?: string;
  /** Set when {@link writesWith} takes no value here, though it does in another of these commands. */
  readonly writesWithSwitch?: true;
  /** Set when the command writes nothing with `--dry-run`. The others refuse the flag. */
  readonly dryRun?: true;
  /** What an agent does instead, where it can do something itself. */
  readonly agent?: string;
}

/**
 * The guarded commands of the owner: each records their own authority or
 * widens who may read or write the brain. The one table for the two that
 * guard them: the program, which refuses such a call when
 * nothing shows that the owner makes it (`ownerCall` in
 * `src/cli/helpers.ts`), and the pre-tool hook, which refuses it in an
 * agent's shell when it is written out (`hooks/lib/detect.ts`). A new one is
 * one more entry here; both read it, and both write their answers from it.
 */
export const OWNER_VERBS: ReadonlyArray<OwnerVerb> = Object.freeze([
  {
    words: [
      ["brain"],
      ["pulse"],
      "answer done withdraw reopen checkpoint rename name order adopt move".split(" "),
    ],
    agent: "writes the board with brain_pulse",
  },
  {
    words: [["brain"], ["settings"], ["set", "unset"]],
    operand: isOwnersSetting,
  },
  { words: [["view"], ["accept"]], writesWith: "--apply" },
  {
    words: [["brain"], ["rules"], ["classify"]],
    flagsBeforeLast: true,
    agent: "classifies rules with brain_rules",
  },
  {
    words: [["brain"], ["rules"], ["restore"]],
    flagsBeforeLast: true,
    writesWith: "--apply",
    writesWithSwitch: true,
    agent: "shows the plan without --apply",
  },
  {
    words: [["brain"], ["forget-source"]],
    onlyWith: "--folder",
    writesWith: "--confirm",
    agent: "shows the plan without --confirm",
  },
  // Before `undo`: a call that holds both words is judged as the one with no form that writes nothing.
  { words: [["brain"], ["repair"], ["withdraw"]], flagsBeforeLast: true },
  { words: [["brain"], ["repair"], ["undo"]], flagsBeforeLast: true, dryRun: true },
  { words: [["brain"], ["standing-rules"], ["set", "clear"]] },
  // What is hidden is the owner's to say, and what is shown again too.
  { words: [["brain"], ["redaction"], ["add", "remove"]] },
  { words: [["dream"], ["queue"], ["approve", "reject"]], flagsBeforeLast: true },
  // What a stored secret may start on this machine.
  {
    words: [["brain"], ["secret"], ["confirm"]],
    flagsBeforeLast: true,
    agent: "shows what a secret may start with `o2b brain secret list`",
  },
  { words: [["brain"], ["schema"], ["apply"]], onlyWith: "--adopt-unattested", dryRun: true },
  {
    words: [["brain"], ["bank-import"]],
    onlyWith: "--trusted-restore",
    agent: "imports a bundle without --trusted-restore",
  },
  // Each can give its caller an access to the network server; `revoke` gives nobody one.
  { words: [["mcp"], ["token"], ["mint", "limit", "rotate"]] },
  { words: [["bootstrap"]], onlyWith: "--token" },
  { words: [["bootstrap"]], onlyWith: "--rotate" },
  // Each gives a program that only reads the brain the tools that write it.
  {
    words: [["install"]],
    onlyWith: "--allow-writes",
    writesWith: "--apply",
    writesWithSwitch: true,
    dryRun: true,
    agent: "installs with --read-only or without either flag",
  },
  {
    words: [["setup"]],
    onlyWith: "--allow-writes",
    writesWith: "--apply",
    writesWithSwitch: true,
    agent: "sets up with --read-only or without either flag",
  },
]);

/**
 * The flags of these commands, and of the ones that share a subcommand's
 * place with them, that take no value. Any other flag takes the word behind
 * it. `tests/contract/owner-verbs.test.ts` holds the list to the commands.
 */
export const OWNER_VERB_SWITCHES: ReadonlySet<string> = Object.freeze(
  new Set([
    "--json",
    "--dry-run",
    "--worker",
    "--clear",
    "--stdin",
    "--here",
    "--force",
    "--adopt-unattested",
    "--trusted-restore",
    "--token",
    "--rotate",
    "--check",
    "--folder",
    "--confirm",
    "--include-originals",
    "--strict",
    "--yes",
    "--friction",
    "--no-vault",
    "--read-only",
    "--allow-writes",
    "--replace",
    OWNER_STATEMENT_FLAG,
  ]),
);

/** One of {@link OWNER_VERBS} found in the words after the program. */
export interface OwnerVerbFound {
  readonly entry: OwnerVerb;
  /** The verb as it was written: `brain pulse done`, with the flag that makes it the owner's. */
  readonly name: string;
  /** How many words it takes, the ones before its last word included. */
  readonly length: number;
  /** Whether it may write: not as a preview, a dry run or a question for its help. */
  readonly writes: boolean;
  /** Where the words state that the owner makes the call: the places of the flag. */
  readonly statedAt: ReadonlyArray<number>;
}

/** Whether a word is a flag of `entry` that takes the word behind it as its value. */
const takesNextWord = (entry: OwnerVerb, word: string | null | undefined): boolean =>
  typeof word === "string" &&
  word.startsWith("--") &&
  word !== "--" &&
  !word.includes("=") &&
  !OWNER_VERB_SWITCHES.has(word) &&
  !(entry.writesWithSwitch && word === entry.writesWith);

/**
 * The places of `words` where the command reads the flag `name` as a flag:
 * before a `--`, and not as the value of the flag in front. A word its
 * reader does not know, behind such a flag, may be empty and leave the flag
 * this one.
 */
function placesOfFlag(
  entry: OwnerVerb,
  words: ReadonlyArray<string | null>,
  name: string,
): number[] {
  const end = words.indexOf("--");
  return words.flatMap((word, at) => {
    if (word !== name || (end !== -1 && at > end)) return [];
    return takesNextWord(entry, words[at - 1] === null ? words[at - 2] : words[at - 1]) ? [] : [at];
  });
}

/** Whether the command `entry` with these words may write. */
function mayWrite(entry: OwnerVerb, words: ReadonlyArray<string | null>): boolean {
  // No command of the table knows `--help` among its flags: each refuses the call.
  if (placesOfFlag(entry, words, "--help").length > 0) return false;
  if (entry.dryRun && placesOfFlag(entry, words, "--dry-run").length > 0) return false;
  const { writesWith } = entry;
  return (
    writesWith === undefined ||
    words.some((word) => word === writesWith || word?.startsWith(`${writesWith}=`))
  );
}

/**
 * Whether the first operand of `words` from `from` on is one that `test`
 * takes. Flags and their values are no operand. Behind a word its reader
 * does not know, which may be any number of words, a later one may be it.
 */
function operandIs(
  entry: OwnerVerb,
  words: ReadonlyArray<string | null>,
  from: number,
  test: (word: string) => boolean,
): boolean {
  let at = from;
  while (at < words.length) {
    const word = words[at] ?? null;
    if (word === null) return words.slice(at).some((later) => later !== null && test(later));
    if (word === "--") return operandIs(entry, words, at + 1, test);
    if (!word.startsWith("--")) return test(word);
    at += takesNextWord(entry, word) ? 2 : 1;
  }
  return false;
}

const isOneOf = (names: ReadonlyArray<string>, word: string | null | undefined): boolean =>
  typeof word === "string" && names.includes(word);

/**
 * The owner's verb that `words`, the ones after the program, run, or null.
 * `null` stands for a word its reader does not know, which is no word of a
 * verb. `valuesMaySplit` says that the reader dropped the quotes, so that
 * the value of a flag may be several of the words, or none.
 */
export function ownerVerbIn(
  words: ReadonlyArray<string | null>,
  valuesMaySplit = false,
): OwnerVerbFound | null {
  for (const entry of OWNER_VERBS) {
    const last = entry.words.length - 1;
    const names = entry.words[last]!;
    if (!entry.words.slice(0, last).every((place, at) => isOneOf(place, words[at]))) continue;
    // The first word that is no flag and no flag's value is the subcommand itself: nothing behind
    // it can be. Behind a word its reader does not know, a flag's value too, any later one may be.
    let place = last;
    while (entry.flagsBeforeLast && words[place]?.startsWith("--")) {
      const valued = takesNextWord(entry, words[place]);
      if (valued && (valuesMaySplit || words[place + 1] === null)) break;
      place += valued ? 2 : 1;
    }
    const open = entry.flagsBeforeLast && (words[place] === null || words[place]?.startsWith("--"));
    const end = words.findIndex(
      (word, at) => (at === place || (at > place && open)) && isOneOf(names, word),
    );
    if (end === -1) continue;
    const { onlyWith, operand } = entry;
    if (onlyWith !== undefined && !words.includes(onlyWith)) continue;
    if (operand && !operandIs(entry, words, end + 1, operand)) continue;
    return {
      entry,
      name: [...words.slice(0, last), words[end], ...(onlyWith ? [onlyWith] : [])].join(" "),
      length: end + 1,
      writes: mayWrite(entry, words),
      statedAt: placesOfFlag(entry, words, OWNER_STATEMENT_FLAG),
    };
  }
  return null;
}
export const SETTING_KEYS = Object.freeze([
  SETTING_TOPIC_MIN_RECORDS,
  SETTING_TOPIC_MIN_SESSIONS,
  SETTING_TOPIC_QUIET_DAYS,
  SETTING_TOPIC_MIN_NOTES,
  SETTING_TOPIC_MIN_NOTE_SESSIONS,
  SETTING_TOPIC_MIN_NOTE_DAYS,
  SETTING_SILENT_DEVICE_DAYS,
  SETTING_DREAM_APPLY_DRAFTS,
  SETTING_DREAM_AUTO,
  SETTING_BOARD_CAPTURE,
  SETTING_BOARD_SESSION_CARDS,
  SETTING_BOARD_VAULT_BOARD,
  SETTING_BOARD_VAULT_NOTES,
  SETTING_BOARD_VAULT_CAP,
  SETTING_BOARD_OBLIGATION_LEAD_DAYS,
  SETTING_BOARD_DUE_SOON_DAYS,
  SETTING_BOARD_INBOX_EXPIRY_DAYS,
  SETTING_BOARD_QUIET_DAYS,
  SETTING_BOARD_DONE_WINDOW_DAYS,
  SETTING_BOARD_TRIGGER_DAILY_CAP,
  SETTING_PULSE_TURN_REMINDER,
  SETTING_PULSE_PROJECT_ORDER,
  SETTING_PULSE_PROJECT_NAMES,
  SETTING_VIEW_ABOUT_ME_LIMIT,
  SETTING_RULES_STRIKE_LIMIT,
  SETTING_REPAIRS_OFF,
] as const);
export type SettingKey = (typeof SETTING_KEYS)[number];

/** The folds a state digest hashes, in the order the digest body lists them. */
export const STATE_DIGEST_FOLDS = Object.freeze([
  "preferences",
  "pinned",
  "settings",
  "topics",
  "pinned-projects",
] as const);
export type StateDigestFold = (typeof STATE_DIGEST_FOLDS)[number];

/**
 * The folds every digest carries. `topics` and `pinned-projects` came
 * later: a digest an older release published lacks their hashes, and a pair
 * of digests is compared on a fold only when both carry it.
 */
export const STATE_DIGEST_REQUIRED_FOLDS: ReadonlyArray<StateDigestFold> = Object.freeze([
  "preferences",
  "pinned",
  "settings",
]);

/** One day in milliseconds, for the day-based windows below. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Roster window: devices with records in the partition during the last N days. */
export const DIGEST_ROSTER_WINDOW_DAYS = 30;

/** A roster device that has published no digest for N days is reported as silent. */
export const DIGEST_SILENCE_DAYS = 7;

/** Doctor compares the digests published during the last N days. */
export const DIGEST_COMPARE_WINDOW_DAYS = 7;

// ---------------------------------------------------------------------------
// Dual writes (task 1.11, design D13 phase 1): the legacy writers also append
// the equivalent store record while the flag is on.
// ---------------------------------------------------------------------------

/** Machine-config key of the dual-write flag (default off). */
export const STORE_DUAL_WRITE_CONFIG_KEY = "store_dual_write";

/** Environment variable that sets the dual-write flag, ahead of the config key. */
export const STORE_DUAL_WRITE_ENV = "OPEN_SECOND_BRAIN_STORE_DUAL_WRITE";

/** A signal written by a legacy signal writer (`events` stream). */
export const SIGNAL_KIND = "signal";

/** One event of the legacy Brain log (`log` stream). */
export const LOG_EVENT_KIND = "log-event";

/** One row of a legacy append-only ledger (`ledgers/<name>` stream). */
export const LEDGER_ROW_KIND = "ledger-row";

/** Record kinds the dual writes define, beside the fold kinds they reuse. */
export const DUAL_WRITE_RECORD_KINDS = Object.freeze([
  SIGNAL_KIND,
  LOG_EVENT_KIND,
  LEDGER_ROW_KIND,
] as const);

/**
 * Device-local file (under the tool's state root, beside the per-store
 * directories) that counts dual writes that failed or were skipped, so
 * doctor can report them.
 */
export const DUAL_WRITE_STATUS_FILE = "dual-write.json";

/** The agent a store operation of a person names when no agent name resolves. */
export const FALLBACK_AGENT_NAME = "o2b-migrate-store";

/**
 * Group C — derived fields that get a `_` prefix in the on-disk
 * shape (dream-rewritten state, see §24). Parser accepts both
 * `name` and `_name`; writer always emits `_name`. Listed once so
 * both `parsePreference`, `parseRetired`, and the migration helper
 * share the same list — a follow-up adding a derived field updates
 * exactly this constant.
 */
export const DERIVED_FIELDS: ReadonlyArray<string> = Object.freeze([
  "status",
  "confirmed_at",
  "last_evidence_at",
  "applied_count",
  "violated_count",
  "confidence",
  "confidence_value",
  "evidenced_by",
  "contradicted_by",
  "lifecycle",
  "revision",
  "content_hash",
]);
