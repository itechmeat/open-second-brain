/**
 * What an operator actually owns, stated without the counterexamples.
 *
 * The sentence this module exists to print is "every memory is a Markdown
 * file in your own vault; copy it elsewhere, delete it and the brain is
 * gone; there is no service to cancel". As written it is FALSE in four
 * places, and a claim with a known counterexample is precisely the
 * misleading output this release removes:
 *
 *   1. The bundled opencode plugin appends raw conversation turns to
 *      `~/.local/share/open-second-brain/opencode/`, and nothing prunes
 *      them. On a machine using that integration, memory content lives
 *      outside the vault.
 *   2. `installation_secret` in the machine config keys the
 *      `vault://<hex>` identity every MCP tool returns, so a vault copied
 *      without it silently stops resolving those references.
 *   3. The search index can be relocated out of the vault by
 *      `OPEN_SECOND_BRAIN_SEARCH_DB` / `search_db_path`.
 *   4. "No service to cancel" is a blanket claim, and it is false for an
 *      operator who configured any outbound integration - vault text has
 *      been sent to a third party this tool does not manage.
 *
 * So the statement is COMPOSED rather than written, and every clause it
 * prints is either measured at the moment it is printed or worded so that
 * it is true without measuring. Which of the two applies is not left to
 * the reader:
 *
 *   MEASURED, per run - the resolved vault path; the filesystem-backing
 *   verdict, which is allowed to say `undetermined`; where the search
 *   index actually resolved and whether that is inside the vault
 *   ({@link SearchIndexVerdict}); and the state of each
 *   {@link OUTBOUND_SERVICES} row, which is allowed to say `unchecked`
 *   with the reason the check could not run.
 *
 *   NOT MEASURED, and therefore worded as a catalogue - {@link
 *   OUT_OF_VAULT_STATE}. These rows are printed unconditionally, so the
 *   statement says what this tool CAN leave outside the vault and what
 *   creates each one, never that any of them is present on this machine.
 *   An earlier version printed the same static list under "these N things
 *   live outside it", which is a measurement claim the composer never
 *   made; the rows now carry {@link OutOfVaultState.created_by} and
 *   {@link OutOfVaultState.removed_by} so the reader can settle presence
 *   and cleanup per row instead.
 *
 * {@link OUT_OF_VAULT_STATE} is a real list rather than prose because
 * `tests/core/install/ownership.test.ts` sweeps the tree for modules that
 * BUILD a path rooted outside the vault - home, XDG, temp - and demands
 * each be attributed to an entry here or excused in {@link
 * OUT_OF_VAULT_SWEEP_EXCLUSIONS}. It sweeps path construction rather than
 * write calls because a module that computes such a path and hands it to
 * something else to write is invisible to a call-site matcher, and because
 * the write-call form was blind to this repository's own atomic-write
 * helper and to the whole `fs/promises` family. What that sweep still
 * cannot see is enumerated in {@link SOURCES_INVISIBLE_TO_THE_SWEEP}: a
 * location whose root arrives from config, from an env override or from
 * the working directory carries no anchor token to match on.
 *
 * Pure: nothing here reads the environment or the filesystem, except the
 * backing probe when a verdict is not injected. The vault path, the search
 * index verdict, the installable adapter targets and the outbound-service
 * states are all parameters - so the statement a test asserts on is the
 * statement an operator gets. The measuring half lives in
 * `ownership-measure.ts`, once, for both callers.
 */

import { probeVaultBacking, VAULT_BACKING, type VaultBackingVerdict } from "../vault-backing.ts";
import { describeBaseDir } from "../runtime/index.ts";

/** Locations below are printed for the platform that reads them. */
const WINDOWS = process.platform === "win32";

// ----- The enumeration ------------------------------------------------------

/** One durable thing that can live outside the vault. */
export interface OutOfVaultState {
  /** Stable slug; the machine-readable handle for this row. */
  readonly id: string;
  /** What it is, as a noun phrase the statement can print. */
  readonly label: string;
  /** Where it lives, written the way an operator would find it. */
  readonly location: string;
  /**
   * True when this location can hold MEMORY CONTENT rather than plumbing.
   * The whole point of the field: the unqualified ownership sentence is
   * false exactly on the rows where this is true.
   */
  readonly carries_memory: boolean;
  /**
   * What has to have happened for this to exist at all.
   *
   * The rows are a catalogue, not a scan, so this field is what keeps the
   * catalogue from reading as a report about this machine: an operator who
   * never ran the command named here knows the row does not apply to them.
   */
  readonly created_by: string;
  /**
   * How the operator removes it.
   *
   * Named per row because `o2b uninstall` removes two of them and nothing
   * else, and a closing sentence that offered one verb for the whole list
   * was the over-claim this field replaces.
   */
  readonly removed_by: string;
  /** Why it is out there, and what its absence costs on a copy. */
  readonly note: string;
  /**
   * Repo-relative modules that own this path. A trailing `/` matches a
   * directory prefix. The census attributes swept path-builders through
   * this field, so an anchor that rots fails a test rather than silently
   * orphaning a location.
   */
  readonly sources: ReadonlyArray<string>;
}

/**
 * The row whose `location` is completed from the live adapter registry.
 * Named so {@link buildDataOwnership} cannot drift from the entry it
 * rewrites.
 */
const RUNTIME_CONFIG_BLOCKS_ID = "runtime_config_blocks";

/**
 * Everything durable this tool can leave outside the vault.
 *
 * Ordered memory-bearing first: the enumeration is read as a correction to
 * the ownership claim, and the correction that matters most is the one
 * that holds conversation text.
 */
export const OUT_OF_VAULT_STATE: ReadonlyArray<OutOfVaultState> = Object.freeze([
  {
    id: "opencode_session_spool",
    label: "opencode session spool",
    location: WINDOWS
      ? "%O2B_OPENCODE_SPOOL_DIR% if set, else (%XDG_DATA_HOME% if set, else %LOCALAPPDATA%)\\open-second-brain\\opencode\\"
      : "${O2B_OPENCODE_SPOOL_DIR:-${XDG_DATA_HOME:-~/.local/share}}/open-second-brain/opencode/",
    carries_memory: true,
    created_by: "the bundled opencode plugin, on every opencode session it observes",
    removed_by: "deleting that directory yourself - no verb in this tool prunes or removes it",
    note:
      "Raw conversation turns and tool calls, appended by the bundled opencode plugin before " +
      "anything is distilled into the vault. Nothing in this tool prunes them, so on a machine " +
      "using that integration this is memory content living outside your vault.",
    sources: ["plugins/opencode/open-second-brain.ts", "src/core/brain/sessions/opencode.ts"],
  },
  {
    id: "relocated_search_index",
    label: "relocated search index",
    location: "OPEN_SECOND_BRAIN_SEARCH_DB, or the search_db_path config key, when either is set",
    carries_memory: true,
    created_by: "setting either of those, then running `o2b search index`",
    removed_by: "deleting that file; `o2b search index` rebuilds it from the vault",
    note:
      "Derived and rebuildable, so no memory is LOST by deleting it - but with the override " +
      "pointed outside the vault, a copy of every indexed chunk lives at that path. The first " +
      "line above says where this run resolved it.",
    sources: ["src/core/store/index-location.ts"],
  },
  {
    id: "session_capture_outbox",
    label: "session capture outbox",
    location: WINDOWS
      ? `(${describeBaseDir("state", "win32")})\\open-second-brain\\stores\\capture-outbox\\`
      : "${XDG_STATE_HOME:-~/.local/state}/open-second-brain/stores/capture-outbox/",
    carries_memory: true,
    created_by: "the session-capture and answer-quote-check hooks, for their background worker",
    removed_by:
      "the worker, which deletes an event's file once it is captured, and one that waits or was " +
      "set aside 14 days after it was recorded; of those set aside it keeps the newest 256. " +
      "Deleting the folder yourself drops the events still in it",
    note:
      "One file per event, readable by you alone: the fields a capture reads, with credentials " +
      "hidden, and the settings the capture needs. It normally lives for a second. It stays while " +
      "the brain cannot be written, and in `parked/` after three failed captures, where " +
      "`o2b brain doctor` counts it. The worker also removes what earlier versions left: " +
      "o2b-capture-* files in the temp directory and the anticipatory-queue folder beside this one.",
    sources: [
      "hooks/lib/capture-leftovers.ts",
      "src/core/delivery/anticipatory-queue.ts",
      "src/core/delivery/capture-entry.ts",
    ],
  },
  {
    id: "dedup_index_cache",
    label: "signal dedup index cache",
    location: WINDOWS
      ? `%OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR%, else (${describeBaseDir("cache", "win32")})\\open-second-brain\\dedup-index\\<vault-digest>.json`
      : "$OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR, else ${XDG_CACHE_HOME:-~/.cache}/open-second-brain/dedup-index/<vault-digest>.json",
    carries_memory: true,
    created_by:
      "any capture that deduplicates signals (session import, inline scan, session capture, " +
      "signal extraction), once per vault; OPEN_SECOND_BRAIN_DEDUP_CACHE=0 turns it off",
    removed_by: "deleting that file; the next capture rebuilds it from the vault",
    note:
      "Per signal file: its name, size, modification time, id and dedup hash. No principle " +
      "text, but every signal id embeds its topic slug. Stat data is per machine, which is why " +
      "it is not kept in the vault a sync tool shares.",
    sources: ["src/core/audit/dedup-index-cache.ts"],
  },
  {
    id: "machine_config",
    label: "machine-local plugin config",
    location: WINDOWS
      ? `%OPEN_SECOND_BRAIN_CONFIG%, else (${describeBaseDir("config", "win32")})\\open-second-brain\\config.yaml`
      : "$OPEN_SECOND_BRAIN_CONFIG, else ${XDG_CONFIG_HOME:-~/.config}/open-second-brain/config.yaml",
    carries_memory: false,
    created_by: "`o2b init`, and any verb that writes a config key",
    removed_by: "`o2b uninstall --apply-local`",
    note:
      "Holds the pointer to this vault, any embedding_api_key, the device_id your log shards are " +
      "attributed to, and the installation_secret that keys every vault://<hex> reference MCP " +
      "tools have already handed out. A vault copied without it keeps every memory and loses " +
      "those references.",
    sources: [
      "src/core/config.ts",
      "src/core/paths/config-file.ts",
      "src/core/runtime/platform-dirs.ts",
      "src/core/paths/platform-dirs.ts",
    ],
  },
  {
    id: "vault_profiles",
    label: "vault profiles registry",
    location: "profiles.json, beside the config file above",
    carries_memory: false,
    created_by: "`o2b vault profile create <name> <vault>`, and `o2b vault profile switch`",
    removed_by: "`o2b uninstall --apply-local`, which removes the directory it sits in",
    note:
      "The name and absolute path of every registered vault, plus which one is active. Deleting " +
      "a vault leaves its entry here.",
    sources: ["src/core/brain/portability/profiles.ts"],
  },
  {
    id: RUNTIME_CONFIG_BLOCKS_ID,
    label: "managed blocks in each agent's own config",
    location: "each installed runtime's own config file",
    carries_memory: false,
    created_by: "`o2b install --target <t> --apply`, once per runtime you install",
    removed_by: "`o2b uninstall --target <t> --apply`",
    note:
      "They point at this vault; they hold none of it. Which runtimes are installed on this " +
      "machine is not read here - `o2b install --check` answers that.",
    sources: ["src/core/install/adapters/", "src/core/install/grok-asset.ts", "src/cli/aider.ts"],
  },
  {
    id: "host_file_copies",
    label: "copies of an agent's changed config files",
    location:
      "<file>.bak.<milliseconds> beside each config or instruction file, and beside the file a " +
      "link of that name leads to; the same name for a plugin entry of opencode that was moved " +
      "aside, and beside the skill folder of Pi for a folder that stood where our link goes",
    carries_memory: false,
    created_by:
      "`o2b install --apply`, `o2b setup --apply`, `o2b update`, `o2b uninstall --apply`, " +
      "`o2b bootstrap`, `o2b brain lessons approve --apply` and `o2b brain lessons " +
      "refresh-blocks --apply`, each time one of them changes such a file",
    removed_by: "deleting the copies yourself - nothing in this tool prunes them",
    note:
      "A copy is the file as it was before the change, with everything in it, a key of another " +
      "server included, so only its owner can read it (mode 0600). Copying it back undoes the " +
      "change. What was moved aside is the entry or the folder itself and keeps its own " +
      "permissions.",
    sources: ["src/core/install/adapters/", "src/core/install/rules-block.ts"],
  },
  {
    id: "cli_symlinks",
    label: "CLI entries and the launcher",
    location: WINDOWS
      ? "%USERPROFILE%\\.local\\bin\\o2b.cmd, vault-log.cmd, o2b-hook.cmd, o2b-mcp.cmd (.cmd launchers, not symlinks), leading to the launcher %LOCALAPPDATA%\\open-second-brain\\launcher (o2b.cmd, o2b-hook.cmd, o2b-mcp.cmd, vault-log.cmd and its pointer file) when the install is a Claude Code plugin cache"
      : "~/.local/bin/o2b, ~/.local/bin/vault-log, ~/.local/bin/o2b-hook, ~/.local/bin/o2b-mcp, leading to the launcher ${XDG_DATA_HOME:-~/.local/share}/open-second-brain/launcher (o2b, o2b-hook, o2b-mcp, vault-log and its pointer file) when the install is a Claude Code plugin cache",
    carries_memory: false,
    created_by:
      "`o2b install-cli`; the SessionStart hook keeps the launcher's pointer and entries of a plugin-cache install",
    removed_by: "`o2b uninstall --remove-cli` (the entries first, then the launcher folder)",
    note:
      "The launcher holds one pointer naming the version folder to run; the entries follow that pointer, " +
      "which only the installed version moves (a session of an earlier version leaves it), so a plugin " +
      "update never leaves them dangling. A checkout or registry install links the entries to its own " +
      "scripts and uses no launcher.",
    sources: [
      "src/cli/install-cli.ts",
      "src/cli/install-cli-windows.ts",
      "src/cli/launcher.ts",
      "src/cli/launcher-entries.ts",
      "src/cli/launcher-layout.ts",
      "src/core/install/launcher-layout.ts",
      "src/core/install/launcher-entry-state.ts",
      "src/core/install/launcher-check.ts",
      "hooks/active-inject.ts",
    ],
  },
  {
    id: "pulse_watch_unit",
    label: "pulse board watch service unit",
    location: WINDOWS
      ? "none on Windows: a scheduled task you create yourself (docs/cli-reference.md)"
      : "${XDG_CONFIG_HOME:-~/.config}/systemd/user/open-second-brain-pulse-watch.service on " +
        "Linux, ~/Library/LaunchAgents/open-second-brain.pulse-watch.plist on macOS",
    carries_memory: false,
    created_by:
      "`o2b install --target <t> --apply` and `o2b update`, on a machine on the brain store that " +
      "serves the pulse board's web page or writes its Markdown page",
    removed_by:
      "`o2b uninstall --apply-local`, or the next `o2b install --apply` or `o2b update` once the " +
      "machine needs the service no more (or OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO=false is set)",
    note:
      "The operating-system service that starts `o2b brain pulse watch` at login and restarts it " +
      "on failure. It holds the installed command, the machine config's path and a PATH, never " +
      "vault text.",
    sources: ["src/core/pages/pulse/watch-unit.ts", "src/cli/install/pulse-watch-unit.ts"],
  },
  {
    id: "network_server_files",
    label: "network server's record, service definition and log",
    location: WINDOWS
      ? "none on Windows: `o2b mcp http` runs on Linux and macOS"
      : "${XDG_STATE_HOME:-~/.local/state}/open-second-brain/mcp-http/ (server.json, start.json; on macOS also " +
        "the service definition and server.log)",
    carries_memory: false,
    created_by: "`o2b mcp http start`",
    removed_by: "`o2b mcp http stop` (all but the log), `o2b uninstall --apply-local` (all of it)",
    note:
      "What the server started in the background says about itself: process, version, address, and " +
      "the arguments, folder, location variables, access rules, drain deadline and PATH it was " +
      "started with. No key, token or " +
      "passphrase, and no vault text. On Linux its log is in the user journal instead.",
    sources: ["src/core/serving/network-server.ts", "src/cli/mcp-http.ts"],
  },
  {
    id: "codex_instruction_fence",
    label: "managed instruction fence in Codex's config",
    location: "~/.codex/config.toml",
    carries_memory: false,
    created_by: "`o2b brain protect --target codex`",
    removed_by: "`o2b brain unprotect --target codex`",
    note:
      "The same verb's claudecode target writes inside the vault instead, so this row is about " +
      "the codex target only.",
    sources: ["src/cli/brain/verbs/protect.ts"],
  },
  {
    id: "host_settings_backups",
    label: "host settings backups",
    location:
      "a .o2b-backups/ folder beside each protected settings file - e.g. " +
      "~/.claude/.o2b-backups/ for the user-level Claude settings - holding one " +
      "folder per protected file name, each run a stamped backup file inside it",
    carries_memory: false,
    created_by:
      "the opt-in PreToolUse host-backup hook, each time it allows an agent write to a " +
      "protected settings file by taking the snapshot first",
    removed_by:
      "deleting the stamped files yourself - the hook only ever adds them and never prunes",
    note:
      "A point-in-time copy of the client's own settings file, kept so a badly advised agent " +
      "write can be undone by hand. It holds the host client's configuration, never vault " +
      "memory, and it sits beside the file it protects so it is findable where the damage " +
      "would have been.",
    sources: ["hooks/pretool-host-backup.ts", "src/core/install/pretool-host-backup.ts"],
  },
  {
    id: "hook_reminder_markers",
    label: "hook reminder markers",
    location: "${O2B_REMINDER_STATE_DIR:-$TMPDIR/o2b-reminder-markers}",
    carries_memory: false,
    created_by: "the post-write reminder hook, once per session id",
    removed_by: "the hook itself, which prunes markers older than 48 hours",
    note:
      "One empty file per session id. It records that a reminder was shown; it records nothing " +
      "that was said.",
    sources: ["hooks/post-write-reminder.ts"],
  },
  {
    id: "reground_take_failed_markers",
    label: "re-grounding failed-take markers",
    location: "$TMPDIR/o2b-reground-take-failed-<hash>, one per vault and session id",
    carries_memory: false,
    created_by:
      "the reground-deliver hook, the first time a take from the re-grounding queue fails in an epoch",
    removed_by:
      "the OS temp cleanup, or deleting the file yourself - nothing in this tool prunes it",
    note:
      "Holds only the queue epoch whose failure was already audited (a start source and a " +
      "timestamp), so the audit line is written once per epoch. It lives in the temp directory " +
      "because the failing hook-state tree in the vault cannot hold it.",
    sources: ["hooks/reground-deliver.ts"],
  },
  {
    id: "cron_recipe_artifacts",
    label: "cron recipe scripts and their stamps",
    location:
      "~/.local/bin/<job>.sh, plus ${XDG_STATE_HOME:-~/.local/state}/open-second-brain/ for the " +
      "codegraph resync stamp, and ~/.config/systemd/user/<job>.service and <job>.timer when the " +
      "recipe was printed with `--format systemd`",
    carries_memory: false,
    created_by:
      "you, following a recipe printed by a `--cron-template` verb - this tool installs none of it",
    removed_by:
      "deleting the script and the stamp, and removing the crontab line yourself, or for a " +
      "systemd recipe `systemctl --user disable --now <job>.timer` and deleting both unit files",
    note:
      "The recipes are text on stdout: every write in them is a shell command your own crontab " +
      "runs on your own host. Nothing in this tool creates, updates or removes them.",
    sources: [
      "src/cli/cron-recipe.ts",
      "src/cli/partner-codegraph-cron.ts",
      "src/cli/search-cron-template.ts",
      "src/cli/maintenance-cron.ts",
    ],
  },
  {
    id: "bench_run_artifacts",
    label: "benchmark run artifacts",
    location: ".open-second-brain/bench-runs, resolved against the working directory",
    carries_memory: false,
    created_by: "`o2b brain bench`, in whichever directory you ran it from",
    removed_by: "deleting that directory yourself",
    note:
      "Written against the CWD rather than the vault - so they are outside it whenever that " +
      "command was run from anywhere else.",
    sources: ["src/cli/brain/verbs/bench.ts"],
  },
  {
    id: "decision_model_tuning_marks",
    label: "decision-model tuning marks",
    location: WINDOWS
      ? `(${describeBaseDir("state", "win32")})\\open-second-brain\\decision-model\\tuning-marks\\<profile>\\<use>.json`
      : "${XDG_STATE_HOME:-~/.local/state}/open-second-brain/decision-model/tuning-marks/<profile>/<use>.json",
    carries_memory: false,
    created_by: "`o2b decision-model eval run`, when a preregistered eval's verdict is promote",
    removed_by:
      "deleting that directory yourself; the machine re-marks a pair only when the eval runs and promotes again",
    note:
      "The machine-side gate input that lets an untuned use run enforce, keyed by threshold profile " +
      "and decision use. It carries hashes, counts and error rates under the eval spec's hash - never " +
      "vault text - and it is validated against the installed spec on every read, so deleting one " +
      "merely puts that use back in shadow until the eval promotes it again.",
    sources: [
      "src/core/decision-model/eval/mark.ts",
      "src/core/runtime/platform-dirs.ts",
      "src/core/paths/platform-dirs.ts",
    ],
  },
  {
    id: "dream_trigger_records",
    label: "dream day records",
    location: WINDOWS
      ? `(${describeBaseDir("state", "win32")})\\open-second-brain\\dream-trigger\\<key>.json`
      : "${XDG_STATE_HOME:-~/.local/state}/open-second-brain/dream-trigger/<key>.json",
    carries_memory: false,
    created_by:
      "a session start, an MCP server's first call of a day, or the end of a live dream pass on this machine",
    removed_by:
      "deleting the file yourself; the next session start reads the brain again and writes a new one",
    note:
      "One small record per configured store root (the key is a hash of that root): whether today's " +
      "dream pass closed the day, the last run and its outcome, the retry time, and what this machine " +
      "last read about the dream owner. A claim file beside it exists only while a dream worker the " +
      "trigger started runs. It carries days, times, counts, device and agent names and the names of " +
      "waiting work - never vault text.",
    sources: ["src/core/dream/trigger/record.ts"],
  },
  {
    id: "decision_model_thresholds",
    label: "decision-model thresholds",
    location: WINDOWS
      ? `the directory %OPEN_SECOND_BRAIN_CONFIG% names, else (${describeBaseDir("config", "win32")})\\open-second-brain\\decision-thresholds.json`
      : "beside $OPEN_SECOND_BRAIN_CONFIG, else ${XDG_CONFIG_HOME:-~/.config}/open-second-brain/decision-thresholds.json",
    carries_memory: false,
    created_by: "`o2b decision-model thresholds fit`, or `thresholds set` by hand",
    removed_by: "deleting the file yourself; the kept history in it goes with it",
    note:
      "Per-use enforce thresholds keyed by the model id the server reports, so a self-hosted " +
      "server that swaps models never inherits the previous model's numbers. Entries of every " +
      "model ever tuned are kept across switches, with an optional per-vault override. It " +
      "carries numbers, names and timestamps - never vault text.",
    sources: ["src/core/decision-model/thresholds.ts", "src/core/decision-model/config.ts"],
  },
  {
    id: "brain_store",
    label: "brain store",
    location: WINDOWS
      ? `%OPEN_SECOND_BRAIN_STORE_ROOT%, else the store_root config key, else <vault>\\.open-second-brain-store\\ with a vault, else (${describeBaseDir("data", "win32")})\\open-second-brain\\store\\`
      : "${OPEN_SECOND_BRAIN_STORE_ROOT:-the store_root config key, else <vault>/.open-second-brain-store with a vault, else ${XDG_DATA_HOME:-~/.local/share}/open-second-brain/store}/",
    carries_memory: true,
    created_by:
      "the first brain store dual write, only while the store_dual_write setting (a phase 1 trial, off by default) is on",
    removed_by: "deleting that directory yourself; it is the store's only copy on this machine",
    note:
      "The documented append-only store of Open Second Brain machine data (FORMAT.md inside it). " +
      "With a vault it lives by default in the vault's reserved hidden folder, so a sync of the " +
      "vault that carries hidden folders carries it (Obsidian Sync does not); no other root " +
      "inside the vault is allowed. A root set elsewhere is synced partition by partition. " +
      "A 2.0.0 store moved into the vault leaves its old folder as an inactive recovery copy " +
      "with relocated.json in it.",
    sources: ["src/core/store/store-paths.ts", "src/core/store/store-location.ts"],
  },
  {
    id: "human_view",
    label: "human view pages",
    location: WINDOWS
      ? "the folder %OPEN_SECOND_BRAIN_VIEW_TARGET% names, else the view_target config key; none when neither is set"
      : "the folder ${OPEN_SECOND_BRAIN_VIEW_TARGET:-the view_target config key} names; none when neither is set",
    carries_memory: true,
    created_by:
      "a render pass on the view writer device (o2b view render, the end of a dream pass, or the " +
      "session-start hook at most once an hour), only when a view folder is configured; " +
      "pulse.md also after a change of the pulse board on that device",
    removed_by:
      "deleting the pages yourself; the next render on the view writer writes them again from " +
      "the store, and edits already rendered are kept as store records",
    note:
      "Readable Markdown pages (about-me.md, decisions.md, history/) rendered from the brain " +
      "store by the one view writer device. The folder may be inside the vault or anywhere else; " +
      "a folder inside the store is refused. Edits made to a page become human records in the " +
      "store, except pulse.md, the pulse board's read-only page, whose edits are " +
      "overwritten and never read.",
    sources: ["src/core/paths/view-target.ts"],
  },
  {
    id: "brain_store_device_state",
    label: "brain store device-local state",
    location: WINDOWS
      ? `(${describeBaseDir("state", "win32")})\\open-second-brain\\stores\\`
      : "${XDG_STATE_HOME:-~/.local/state}/open-second-brain/stores/",
    carries_memory: true,
    created_by:
      "the first write to a brain store from this machine, the first search index build while a " +
      "brain store is in use, the first failed or skipped dual write (dual-write.json), the " +
      "first pulse board call or session start that reads the board (pulse/), the first write " +
      "staged for review while its owner asks for a report (pending-interest/), the " +
      "first automatic store migration attempt for a vault (auto-migration/<vault key>/), or the " +
      "first secret set, imported or confirmed on this machine (confirmed-secrets.json)",
    removed_by:
      "deleting that directory yourself while nothing writes to the store; locks and the clock " +
      "are recreated, the dual-write failure and skip counters the doctor reports start again " +
      "from zero, and `o2b search index` rebuilds the search index. A vault's " +
      "auto-migration/<vault key>/ folder empties itself once its migration succeeded and the " +
      "session start showed the notice; deleting it by hand drops a failure's cooldown and an " +
      "unshown notice, nothing else; deleting pending-interest/ drops reports of settled writes " +
      "nobody was told of yet; deleting capture-outbox/ drops the session events in it, which " +
      "nothing brings back; deleting confirmed-secrets.json makes each secret that needs a " +
      "confirmation here ask for it again",
    note:
      "Append locks, blob temp files, the persisted hybrid logical clock of this device and, " +
      "while a brain store is in use, the search index (index/<vault key>/ under the store id, " +
      "a copy of every indexed chunk), in one directory per store id, plus dual-write.json, the " +
      "counter of failed or skipped dual writes the doctor reports, and the human view writer's " +
      "state (render intents, page stats, the hourly hook stamp) with the hook audit of fail-open " +
      "paths, the pulse board's snapshot (pulse/board.json, the folded board, rebuilt " +
      "from the store when it is missing) and the index of its item spellings beside it " +
      "(pulse/spellings.json, written with the snapshot), and its locks (pulse/write for numbers and " +
      "appends, pulse/refresh for the snapshot), on a machine whose config names an " +
      "pulse_command the change command's files (pulse/trigger-pending.json, the queue " +
      "of changes not yet sent; pulse/trigger-state.json, which dispatcher runs; " +
      "pulse/trigger.log, its failures, last 200 lines; pulse/trigger-run.log, the " +
      "dispatcher's own error output), the watch service's files (pulse/watch-state.json, " +
      "which service runs and where its web page is; pulse/watch.log, its last 200 lines; " +
      "pulse/watch-run.log, its error output when started in the background; pulse/wake, its " +
      "wake channel; pulse/web-secret, mode 0600, the secret its port proof uses; " +
      "pulse/web-port, the port it bound last), " +
      "and, per vault, the automatic store migration's worker lock, the record of its last " +
      "failed or waiting attempt and its one-time success notice (auto-migration/<vault key>/), " +
      "and the task board's ledger of the session logs the dream offered (board/scanned.json: " +
      "paths, turn numbers and hashes, no text) and the last day the session start needed no " +
      "read of the board for its quiet questions (board/quiet-notice-day: a date, nothing else, " +
      "removed when a quiet question can open or the private partition is left), and the " +
      "record of each session whose work the board follows (board/observed-work/: identities, " +
      "times, the paths of the transcript and of changed files, no text of a request; mode " +
      "0600, removed seven days after its last change or when the private partition is left), " +
      "and the " +
      "board's HTML page with its open stamp, lock and staging folder (board/board.html, " +
      "board/html-opened.json, board/html-open.lock, board/html-stage/: the whole local board, " +
      "mode 0600, removed when the private partition is left or lost), and the staged writes " +
      "an agent waits to hear of (pending-interest/<vault key>/<agent key>/: lane, a digest of " +
      "the entry's id, time and, unless private, the target path; mode 0600, removed by " +
      "a start of that agent with the reports on: once reported, or after 90 days without a " +
      "verdict), and the record of what a stored secret may start on this machine " +
      "(confirmed-secrets.json: the names of the secrets, digests and times, never a value; mode " +
      "0600). It is never " +
      "synced and never " +
      "lives inside the store, so another machine never sees a lock or a clock of this one.",
    sources: [
      "src/core/store/store-paths.ts",
      "src/core/runtime/platform-dirs.ts",
      "src/core/paths/platform-dirs.ts",
      "src/core/store/index-location.ts",
      "src/core/view/auto-render.ts",
      "src/core/store-migration/auto-state.ts",
      "src/core/board/scan-ledger.ts",
      "src/core/board/quiet-notice-day.ts",
      "src/core/board/observed-record.ts",
      "src/core/pages/render-html.ts",
      "src/core/pages/html-state.ts",
      "src/core/brain/secrets/store.ts",
    ],
  },
  {
    id: "shared_mcp_socket_folder",
    label: "shared MCP process socket folder",
    location:
      "${XDG_RUNTIME_DIR}/open-second-brain/, else ${TMPDIR:-/tmp}/open-second-brain-<uid>/ " +
      "(Windows: %LOCALAPPDATA%\\open-second-brain\\run\\)",
    carries_memory: false,
    created_by:
      "the stdio forwarder, at the first session in an install that has the forwarder, where " +
      "sharing is switched on (OPEN_SECOND_BRAIN_SHARED_SERVER=on, off by default), " +
      "for each code root, version and config it serves; the pulse watch " +
      "service makes it too when it runs as the shared process",
    removed_by:
      "the shared process removes its socket when it exits (after a hand-over, the socket of " +
      "its own name, s-<digest>.h<pid>.sock); the lock, start-lock and log files " +
      "(s-<digest>.lock, .start, .log, on Windows also s-<digest>.sock.<pid>.tmp, an address never " +
      "put in place) stay until o2b update removes those no process holds, " +
      "o2b uninstall --apply-local removes them, or a runtime folder is emptied at logout or " +
      "restart",
    note:
      "A folder only this user can enter (mode 0700; on Windows this user, the system and the " +
      "administrators): the shared MCP process's Unix socket (on Windows a file with the name of " +
      "its pipe and a random word), its " +
      "single-instance lock, the forwarders' start lock and its log, one line per start, " +
      "connection, refusal and stop (connection ids, scopes, harnesses and working folders; no " +
      "tool arguments or results).",
    sources: ["src/core/serving/shared-socket.ts"],
  },
]);

/**
 * Modules the out-of-vault sweep finds that leave no location behind, each
 * with the reason it is not a place an operator will ever find state.
 *
 * The sweep enrols every module that BUILDS a path rooted outside the
 * vault, so this map is larger than the write-call version it replaces and
 * covers three shapes: a module that only reads such a path, a module that
 * computes one and hands it to an attributed writer, and a module whose
 * only such path is created and removed inside the call that made it.
 * Anything an operator could still discover on their machine afterwards
 * belongs in {@link OUT_OF_VAULT_STATE} instead, no matter how small.
 */
export const OUT_OF_VAULT_SWEEP_EXCLUSIONS: ReadonlyMap<string, string> = new Map([
  [
    "hooks/lib/capture-worker.ts",
    "it names the home folder only as the working folder of a child whose recorded folder is " +
      "gone; what it captures goes to the vault or the brain store, and the outbox it takes " +
      "events from is built in src/core/delivery/anticipatory-queue.ts",
  ],
  [
    "hooks/lib/capture-observed.ts",
    "it reads the home folder only to hand it to the board's project resolver, which refuses " +
      "it as a project; the records of observed work are written by src/core/board/observed-record.ts",
  ],
  [
    "hooks/lib/capture-start.ts",
    "it names the home folder only as the folder an event is recorded under when the working " +
      "folder is gone; the outbox it writes to is built in src/core/delivery/anticipatory-queue.ts",
  ],
  [
    "src/cli/install/install.ts",
    "it hands the home folder to the check of a connection, for `o2b setup` too, which starts " +
      "the registered server there as the host would; it builds no path from it and writes nothing there",
  ],
  [
    "src/core/fs/repository-root.ts",
    "it names the temp folders only as places whose folders are no project of the owner; " +
      "it builds no path from it and writes nothing",
  ],
  [
    "src/core/paths/host-memory-facts.ts",
    "it resolves the `~` of an import in a CLAUDE.md only to learn which file Claude Code reads " +
      "there; that file is read and compared, and nothing outside the vault is written",
  ],
  [
    "src/core/serving/shared/protocol.ts",
    "it names the XDG variables only in the lists of environment a shared session carries or " +
      "keeps private, and builds no path; the shared process's socket folder is built in " +
      "src/core/serving/shared-socket.ts, the source of the shared socket row",
  ],
  [
    "src/core/brain/project-identity.ts",
    "it names the home folder and the temp roots only to compare a repository's folder with " +
      "them, so a dotfiles home or a scratch folder names no project; it reads a repository's " +
      "git config to learn its remote and writes nothing, inside the vault or outside it",
  ],
  [
    "src/cli/argparse.ts",
    "it names the home folder only to read the tilde at the start of the `--vault` a caller " +
      "gives, so the flag means the folder the user meant; the path it returns is the vault the " +
      "command works on, and it reads and writes nothing itself",
  ],
  [
    "src/core/serving/shared/server.ts",
    "it names the home folder only to read the tilde at the start of a session's `--vault` as a " +
      "process of its own would; the path is that session's vault, and the server's own socket " +
      "folder is built in src/core/serving/shared-socket.ts, the source of the shared socket row",
  ],
  [
    "src/cli/helpers.ts",
    "it names the home folder and the temp roots only to compare the brain's own places with " +
      "them, so a command of the owner runs without ceremony on a scratch brain alone; it reads " +
      "the configuration and creates, changes and removes nothing outside the vault",
  ],
  [
    "src/mcp/brain/owner-quote.ts",
    "it reads the home folder only to find the calling session's own log, where it looks for " +
      "the owner's sentence a rule about the person quotes in raw; it reads that log and writes " +
      "nothing outside the vault or the brain store",
  ],
  [
    "src/mcp/brain/reach-readable.ts",
    "it compares the start of a recorded source with the home folder's short form only to tell " +
      "that the source names no page of the vault; it builds no path from it and writes nothing",
  ],
  [
    "src/core/maintenance/pulse-operations.ts",
    "it hands the pulse board the home folder only to compare a working folder with it, so a " +
      "dotfiles home names no project; it writes nothing outside the vault or the brain store",
  ],
  [
    "src/mcp/brain/pulse-tools.ts",
    "it reads the home folder only to find the calling session's own log for a relayed rename " +
      "of the pulse board (design D3), whose quote it looks for; it reads that log and writes " +
      "nothing outside the vault or the brain store",
  ],
  [
    "src/mcp/stale-server.ts",
    "it reads the home folder only to hand it to the pulse board's naming helpers, which compare " +
      "a refused server's working folder with it so the outgoing mark says `~` or nothing " +
      "instead of the user's name; it creates, changes and removes nothing outside the vault " +
      "and the brain store",
  ],
  [
    "src/core/board/obsidian.ts",
    "it only checks whether the per-user obsidian.json exists in its known places (XDG_CONFIG_HOME, " +
      "the home folder), to tell whether Obsidian is present (task-board design D11.2); it reads " +
      "no file's contents and writes nothing outside the vault",
  ],
  [
    "src/cli/brain/verbs/board.ts",
    "it reads the home folder only to hand it to the board's project resolver, which refuses " +
      "it as a project (task-board design D27.3); it writes nothing outside the vault",
  ],
  [
    "src/mcp/brain/board-tools.ts",
    "it reads the home folder only to hand it to the board's project resolver, which refuses " +
      "it as a project (task-board design D27.3); it writes nothing outside the vault",
  ],
  [
    "hooks/lib/agent-context-blocks.ts",
    "it reads the home folder only to hand it to the board's project resolver, which refuses " +
      "it as a project (task-board design D27.3); it writes nothing outside the vault",
  ],
  [
    "scripts/link-ratchet.ts",
    "a repository check: it builds a fixture brain and runs itself again with one temp-rooted " +
      "scratch directory as its home, so its metrics stay there, and removes that directory on " +
      "every exit path; it never runs on a user's machine as part of the product",
  ],
  [
    "scripts/pack-manifest.ts",
    "a maintainer and CI script: it unpacks a release tarball into a temp-rooted scratch " +
      "directory to check its file list and removes that directory; it never runs on a user's " +
      "machine as part of the product",
  ],
  [
    "scripts/pulse-shot.ts",
    "a maintainer script: it names the temp variable only in the hint of an error message, where " +
      "a browser did not start; the one file it writes is the picture, at the path given on its " +
      "command line, and it never runs on a user's machine as part of the product",
  ],
  [
    "scripts/pulse-web-icons.ts",
    "a maintainer script: it renders the pulse page's application icons in one temp-rooted " +
      "scratch directory, writes them into the repository's own source folder and removes the " +
      "scratch directory; it never runs on a user's machine as part of the product",
  ],
  [
    "scripts/registry-smoke.ts",
    "a release workflow script: it installs the published package into one temp-rooted scratch " +
      "directory with a scratch home and removes it by its exact path; it is not part of the " +
      "installed product's runtime",
  ],
  [
    "scripts/scratch-environment.ts",
    "it only BUILDS the environment that points a child process at a caller-supplied scratch " +
      "root (home, XDG and Bun directories inside it) for the smoke script and the packed " +
      "install tests; it writes nothing itself and names no real per-user location",
  ],
  [
    "scripts/store-golden.ts",
    "a repository check run by the contract tests and by maintainers: it runs the golden store " +
      "scenario in one temp-rooted scratch directory whose home and XDG directories it points " +
      "the run at, and removes that directory on every exit path; it never runs on a user's " +
      "machine as part of the product",
  ],
  [
    "scripts/released-store-fixture.ts",
    "a maintainer script: it unpacks a released tag and runs its scenario in one temp-rooted " +
      "scratch directory with a scratch home and XDG directories, writes the fixture into the " +
      "repository's own tests folder and removes the scratch directory on every exit path; it " +
      "never runs on a user's machine as part of the product",
  ],
  [
    "scripts/stopped-migration-fixture.ts",
    "a maintainer script: it runs an unpacked release's migration in one temp-rooted scratch " +
      "directory with a scratch home and XDG directories, writes the fixture into the " +
      "repository's own tests folder and removes the scratch directory on every exit path; it " +
      "never runs on a user's machine as part of the product",
  ],
  [
    "scripts/test-selection-audit.ts",
    "a CI script of the daily audit: it replays failed tests in one scratch directory under " +
      "RUNNER_TEMP or the temp root, and its replayer removes that directory on every exit " +
      "path; it never runs on a user's machine as part of the product",
  ],
  [
    "scripts/verification/runner.ts",
    "a repository check run by CI and by maintainers: each model check runs in one temp-rooted " +
      "scratch directory that the same run removes, and the Apalache download Quint keeps in " +
      "QUINT_HOME is a maintainer's tool cache; it never runs on a user's machine as part of " +
      "the product",
  ],
  [
    "scripts/boundaries/revision-tree.ts",
    "a repository check run by CI and by maintainers: it writes the tracked files of a git " +
      "revision into one temp-rooted scratch directory for a measurement of that revision and " +
      "removes that directory on every exit path; it never runs on a user's machine as part " +
      "of the product",
  ],
  [
    "src/core/discipline/legacy-jobs.ts",
    "it resolves the old job-file location only to read and identify entries left by a removed " +
      "installer; it changes no Hermes scheduler state and writes no path outside the vault",
  ],
  [
    "src/core/install/integrations.ts",
    "it resolves the Hermes plugin directory only to test whether the adapter is installed; it " +
      "reads no plugin files and creates or changes no path outside the vault",
  ],
  [
    "src/core/install/payload.ts",
    "it computes the default config path only to COMPARE it with the configured one, so a host " +
      "registration carries an explicit config path exactly when the launched server would not " +
      "find it by default; it builds no out-of-vault path that it or anything else writes to",
  ],
  [
    "src/mcp/brain/device-path.ts",
    "the remote-reach redaction only names this machine's roots (home, temp, vault, store, " +
      "device state, config) to recognise them inside tool results and rewrite them; it builds " +
      "no path it or anything else writes to",
  ],
  [
    "src/core/install/doctor-selftest.ts",
    "the doctor self-test builds one temp-rooted scratch vault per run (its store database is " +
      "pinned inside it) and removes the whole tree on every exit path, so nothing it creates " +
      "outlives the run outside the vault",
  ],
  [
    "src/core/brain/sessions/import.ts",
    "it reads the home root once per import only to hand it to the session mining run, which " +
      "replaces it with a `~` prefix inside a mined path key, so a session transcript can never " +
      "mint a host-absolute path with the operator's username into the ledger; it builds no " +
      "out-of-vault path from it to write, read or create",
  ],
  [
    "src/mcp/error-redaction.ts",
    "it reads the home and temp roots only to REDACT them out of error prose sent to a remote " +
      "MCP caller; it builds no path to write, read or create, so it leaves nothing on the " +
      "machine outside the vault",
  ],
  [
    "scripts/hermes-plugin-scan.ts",
    "a repository check run by CI and by maintainers, never by an install; its only temp-rooted " +
      "write is one `mkdtempSync` scratch directory (the fetched scanner and the exported tree) " +
      "that the same run removes, so nothing it creates outlives the run",
  ],
  [
    "src/core/snapshots/snapshot.ts",
    "its only home- or temp-rooted write is an `mkdtempSync` staging directory that the same " +
      "call removes; the archives it stages are written under Brain/.snapshots inside the vault, " +
      "so nothing it creates outlives the run outside the vault",
  ],
  [
    "src/core/search/link-ratchet.ts",
    "its only temp-rooted write is an `mkdtempSync` scratch directory removed by the same call. " +
      "The ratchet state it actually persists lives inside the vault, so this module leaves " +
      "nothing behind on the machine",
  ],
  [
    "src/core/runtime/owner-acl.ts",
    "it reads which home folder the system records for this account, so a brain can be told " +
      "from a scratch one; it returns that path and creates, changes and removes nothing there",
  ],
  [
    "src/core/runtime/custom-task-host.ts",
    "it reads the home directory only to start a declared custom command in it when the " +
      "declaration names no directory; it builds no path to write, and whatever the operator's " +
      "own command does there is that command's state, not this program's",
  ],
  [
    "src/core/upkeep/maintenance/custom-tasks.ts",
    "it names the environment variables a declared custom task may see, the temporary folder's " +
      "among them; it builds no path to write, and whatever the operator's own command does " +
      "there is that command's state, not this program's",
  ],
  [
    "src/core/install/ownership.ts",
    "this module IS the enumeration: the home- and XDG-rooted strings in it are the `location` " +
      "fields the statement prints, and it writes nothing at all - it takes the vault, the " +
      "backing verdict and the measurements as parameters and returns text",
  ],
  [
    "src/core/install/settings.ts",
    "the only out-of-vault path it builds is the machine-local config.yaml already enumerated " +
      "by the machine_config row, and it builds that path only to READ the third tier of the " +
      "install-settings ladder. It resolves the location from the adapter's own InstallEnv " +
      "rather than from process.env so apply and verify reconstruct from the same inputs; it " +
      "creates no file and removes none",
  ],
  [
    "src/core/install/host-probe.ts",
    "it builds no path at all: the only home it touches is `InstallEnv.home`, copied into the " +
      "environment of a read-only `<host> mcp list` subprocess so the host answers about the " +
      "machine being verified rather than the ambient one. The probe starts no model turn, needs " +
      "no key, writes nothing, and whatever the host reads under that home belongs to the " +
      "runtime_config_blocks row the adapters already declare",
  ],
  [
    "src/mcp/wiring-tools.ts",
    "the only out-of-vault path it handles is `InstallEnv.home`, and it handles it in order to " +
      "REMOVE it: `foldHostHome` folds that prefix out of the adapter sentences before they reach " +
      "an MCP payload. The tool reads install state and writes nothing anywhere",
  ],
  [
    "src/core/install/env.ts",
    "the only out-of-vault path it builds is `InstallEnv.home`, which it hands to the adapters; " +
      "every file written from it belongs to the runtime_config_blocks row, and this constructor " +
      "writes nothing at all. It is where the `o2b install` verb used to resolve the home, moved " +
      "here so the MCP wiring view verifies the same machine the CLI does",
  ],
  [
    "src/cli/install/init-interactive.ts",
    "same shape as the install verb: it resolves the home directory only to build the InstallEnv " +
      "the adapters receive, and the files that appear from it are the runtime_config_blocks row " +
      "written by those adapters",
  ],
  [
    "src/cli/uninstall.ts",
    "it only removes: the machine-local config directory (the machine_config row, behind a " +
      "name-and-shape guard) and, with --remove-cli, the cli_symlinks row. The home-rooted " +
      "strings in it are the instructions it prints about those two rows",
  ],
  [
    "src/core/install/doctor-readiness.ts",
    "it reads `process.env['HOME']` only to build the `InstallEnv` each adapter's own `verify` " +
      "is called with, and every probe in it is read-only by contract - the doctor establishes " +
      "state, it never creates any",
  ],
  [
    "src/core/brain/claude-memory-paths.ts",
    "it resolves and safety-checks the `~/.claude/projects/<slug>/memory` directory this tool " +
      "IMPORTS FROM, refusing any path outside it. The import writes into the vault; nothing " +
      "here creates or touches anything under that home-rooted path",
  ],
  [
    "src/core/discipline/transcripts/claude-code.ts",
    "a read-only transcript scanner: it locates the runtime's own session logs under the home " +
      "directory and reads them. The runtime wrote those files and owns them; this module " +
      "creates nothing and deletes nothing there",
  ],
  [
    "src/core/discipline/transcripts/codex.ts",
    "a read-only transcript scanner: it locates the runtime's own session logs under the home " +
      "directory and reads them. The runtime wrote those files and owns them; this module " +
      "creates nothing and deletes nothing there",
  ],
  [
    "src/core/discipline/transcripts/cursor.ts",
    "a read-only transcript scanner: it locates the runtime's own session logs and workspace " +
      "state under the home directory and reads them. The runtime wrote those files and owns " +
      "them; this module creates nothing and deletes nothing there",
  ],
  [
    "src/cli/brain/verbs/export.ts",
    "the transcript export streams each redacted record to a spool as it is produced rather " +
      "than building the corpus in memory, and the spool sits beside --out so the finish is a " +
      "rename on one filesystem; only when the operator named no destination does it fall back " +
      "to the temp directory, and either way the file is renamed into place or unlinked before " +
      "the command returns. Nothing durable is left outside the vault",
  ],
  [
    "src/core/install/board-host.ts",
    "it names this machine's home folder only as a value the task board asks its host for: the " +
      "context of the session roots `host-facts.ts` declares, whose logs the board reads before a " +
      "pass and the agent runtimes own, and the Obsidian presence check of show the board, which " +
      "checks a file's existence. It builds no path and writes nothing",
  ],
  [
    "src/core/install/session-paths.ts",
    "it answers `InstallAdapter.sessionPaths` by resolving the session roots `host-facts.ts` " +
      "declares against the home and environment already carried on `InstallEnv`. The agent " +
      "runtimes wrote those logs and own them; this module opens nothing and writes nothing",
  ],
  [
    "hooks/lib/detect.ts",
    "it resolves the Codex session roots `host-facts.ts` declares against HOME, USERPROFILE or " +
      "the home directory only to compare a hook payload's `transcript_path` against them as " +
      "strings when it infers the runtime. It opens, creates and deletes nothing at those roots, " +
      "which belong to the agent runtime that wrote them",
  ],
  [
    "src/core/rules/gates/durability.ts",
    "the temp-directory tokens in it are a REFUSAL list: the gate matches a candidate vault path " +
      "against them so a vault on volatile storage is rejected before anything is written. It " +
      "builds no path and writes nothing anywhere",
  ],
  [
    "src/core/runtime/secret-invocation.ts",
    "TMPDIR appears in the environment allow-list handed to a spawned command, so the child gets " +
      "a usable temp directory. This module builds no path from it, and what a spawned command " +
      "writes into its own temp directory is that command's business, not a location this tool leaves",
  ],
]);

/**
 * Declared sources of {@link OUT_OF_VAULT_STATE} rows that the sweep
 * cannot enrol, each with the reason its path carries no anchor to match.
 *
 * This map exists because the docblock above claims the census makes a new
 * out-of-vault location impossible to ship unnoticed, and that claim is
 * true only for paths built from a home-, XDG- or temp-rooted token. A
 * root that arrives from a config key, an env override or the working
 * directory looks like any other relative path in the source, so these
 * rows are held true by their own tests and by review, not by the sweep -
 * and saying which is which is the difference between a census and a
 * claim about a census.
 */
export const SOURCES_INVISIBLE_TO_THE_SWEEP: ReadonlyMap<string, string> = new Map([
  [
    "src/core/delivery/anticipatory-queue.ts",
    "the outbox is `stateRootDir(source)` from src/core/paths/platform-dirs.ts plus fixed " +
      "names, and the folders arrive from the caller",
  ],
  [
    "src/core/serving/network-server.ts",
    "the folder is `mcp-http` below `stateRootDir(dirs)` of core/paths/platform-dirs.ts (swept through " +
      "core/runtime/platform-dirs.ts); this module builds no root of its own",
  ],
  [
    "src/cli/launcher.ts",
    "the launcher folder is `launcherDir(dirs)` of src/core/install/launcher-layout.ts and the bin folder is " +
      "`userBinDir(dirs)` of core/runtime/platform-dirs.ts (swept); this module builds no root of its own, " +
      "so it carries no home or XDG token to match on",
  ],
  [
    "src/cli/launcher-entries.ts",
    "it moves and classifies entries of the bin directory its caller hands it and writes the " +
      "launcher's `.cmd` entry form beside them; the folder's root arrives from the caller, so " +
      "there is no home or XDG token in this file's own source",
  ],
  [
    "src/core/install/launcher-entry-state.ts",
    "it classifies entries of the bin directory its caller hands it and reads back the launcher's " +
      "`.cmd` entry form; the folder's root arrives from the caller, so there is no home or XDG " +
      "token in this file's own source",
  ],
  [
    "src/cli/launcher-layout.ts",
    "it reads and extends the list of bin folders inside the launcher folder its caller hands it; " +
      "the folder's root arrives from the caller, so there is no home or XDG token in this file's own source",
  ],
  [
    "src/core/install/launcher-layout.ts",
    "the launcher folder is `join(dataBaseDir(dirs), ...)` of core/runtime/platform-dirs.ts, which IS swept " +
      "and holds the XDG tokens; this module only appends the product's folder names to that root",
  ],
  [
    "src/core/install/rules-block.ts",
    "the copy is made beside the instruction file its caller hands it, in the folder of that file; " +
      "the folder's root arrives from the caller, so there is no home or XDG token in this file's own source",
  ],
  [
    "src/core/pages/render-html.ts",
    "writes under the per-store device state through `deviceStateDirFor`, whose root the sweep " +
      "resolves from the store",
  ],
  [
    "src/core/pages/html-state.ts",
    "writes under the per-store device state through `deviceStateDirFor`, whose root the sweep " +
      "resolves from the store",
  ],
  [
    "src/core/board/scan-ledger.ts",
    "writes under the per-store device state through `deviceStateDirFor`, whose root the sweep " +
      "resolves from the store",
  ],
  [
    "src/core/board/observed-record.ts",
    "writes under the per-store device state through `deviceStateDirFor`, whose root the sweep " +
      "resolves from the store",
  ],
  [
    "src/core/board/quiet-notice-day.ts",
    "writes and removes the quiet notice's day state under the per-store device state through " +
      "`deviceStateDirFor`, whose root the sweep resolves from the store",
  ],
  [
    "src/core/store-migration/auto-state.ts",
    "the state, lock, notice and worker log of the automatic migration sit below " +
      "`storesStateDir(dirs)` from src/core/store/store-paths.ts, whose folders arrive from the " +
      "caller and are built by src/core/paths/platform-dirs.ts, which IS swept, so no home or " +
      "XDG token appears in this file's own source",
  ],
  [
    "src/core/dream/trigger/record.ts",
    "the root of the trigger record comes from the platform folders the caller hands over, so there " +
      "is no home or XDG token in this file for the sweep to match on",
  ],
  [
    "src/core/view/auto-render.ts",
    "the view writer's hook stamp sits below " +
      "`deviceStateDirFor(<store id>)` from `store/store-paths.ts`, so there is no home or XDG " +
      "token in this file for the sweep to match on",
  ],
  [
    "src/cli/maintenance-cron.ts",
    "the maintenance lane recipe takes its script path from `operatorScriptPath()` in " +
      "`cli/cron-recipe.ts` and its systemd unit paths from the shared renderer there, so there " +
      "is no home or XDG token in this file for the sweep to match on",
  ],
  [
    "src/core/audit/dedup-index-cache.ts",
    "the cache root comes from `cacheBaseDir()` in `core/runtime/platform-dirs.ts`, or from " +
      "OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR, so there is no home or XDG token in this file for the " +
      "sweep to match on",
  ],
  [
    "src/cli/install-cli.ts",
    "it writes the launchers and, for a plugin-cache install, calls `keepLauncher` in src/cli/launcher.ts " +
      "(attributed to the `cli_symlinks` row), but the bin directory it writes into comes from " +
      "`userBinDir()` in `core/runtime/platform-dirs.ts` (so POSIX and native Windows agree on it), which " +
      "leaves no home or `.local` token in this file for the sweep to match on",
  ],
  [
    "src/cli/install-cli-windows.ts",
    "the native-Windows half of `install-cli`: it writes `.cmd` launchers into whichever bin " +
      "directory its caller hands it and builds no root of its own, so there is no home or XDG " +
      "token in the source to match on",
  ],
  [
    "src/core/store/index-location.ts",
    "the store index path is `join(store.deviceStateDir, ...)`: the device-local state directory " +
      "arrives from `deviceStateDirFor()` in src/core/store/store-paths.ts, which IS swept, so " +
      "no home or XDG token appears in this file's own source; " +
      "the relocated index path comes from OPEN_SECOND_BRAIN_SEARCH_DB or search_db_path, an " +
      "operator-supplied absolute path; there is no home or XDG token in the source to match on. " +
      "Where it actually resolved IS measured per run and printed on the first line",
  ],
  [
    "src/cli/aider.ts",
    "the wrapper still writes the aider sidecar, but it no longer builds the home path it writes " +
      "under: `InstallEnv` now arrives from `core/install/env.ts`, the one constructor the MCP " +
      "wiring view shares, so there is no root token left in this file to match on",
  ],
  [
    "src/cli/brain/verbs/bench.ts",
    "the bench directory is a relative path resolved against the working directory, so it carries " +
      "no root token at all. A CWD-rooted write is invisible to this sweep by construction and " +
      "this row is the only one of its kind",
  ],
  [
    "src/core/brain/sessions/opencode.ts",
    "the spool root is read from O2B_OPENCODE_SPOOL_DIR when set; the plugin that writes the " +
      "turns (plugins/opencode/open-second-brain.ts) does carry the XDG token and IS swept, so " +
      "the location is covered even though this reader is not",
  ],
  [
    "src/core/install/grok-asset.ts",
    "it writes through the install env's injected home rather than naming a root itself; the " +
      "adapter directory it belongs to is swept and attributed to the same row, so the location " +
      "is covered by its sibling",
  ],
  [
    "src/core/brain/portability/profiles.ts",
    "the registry is written beside whatever config file it was handed - `dirname(configPath)` - " +
      "so the root arrives as an argument and no home or XDG token appears in the source. The " +
      "config path itself is built by src/core/config.ts, which IS swept",
  ],
  [
    "src/core/decision-model/thresholds.ts",
    "the thresholds file is `join(dirname(configPath), DECISION_THRESHOLDS_FILE)` - the root " +
      "arrives as an argument and no home or XDG token appears in the source. The config path " +
      "itself is built by src/core/config.ts, which IS swept; the location this file writes is " +
      "the decision_model_thresholds row",
  ],
  [
    "src/core/decision-model/config.ts",
    "the store path arrives from the resolved config path - `decisionThresholdsPath(configPath)` " +
      "derives `dirname(configPath)` for the store in src/core/decision-model/thresholds.ts - so " +
      "no home or XDG token appears in this file's own source; the location it gates on is the " +
      "decision_model_thresholds row",
  ],
  [
    "hooks/active-inject.ts",
    "it keeps the launcher of a plugin-cache install by calling `keepCliLauncher` in " +
      "src/cli/install-cli.ts, which hands over to src/cli/launcher.ts (both attributed to this " +
      "same row); the hook names no path of its own, so the location is covered by the modules " +
      "that build it",
  ],
  [
    "src/cli/search-cron-template.ts",
    "the script path it recommends is built by src/cli/cron-recipe.ts, which is swept; this " +
      "module only supplies the job name and body, so it names no root of its own",
  ],
  [
    "src/core/decision-model/eval/mark.ts",
    "the tuning-mark root arrives from `decisionModelStateDir()` in `src/core/runtime/platform-dirs.ts`, " +
      "which the sweep already enrols and the machine_config row already attributes, so no home or " +
      "XDG token appears in this file's own source; the location it writes is the " +
      "decision_model_tuning_marks row",
  ],
]);

// ----- The measured half ----------------------------------------------------

/**
 * Where the search index turned out to be, relative to the vault.
 *
 * A closed vocabulary rather than a boolean because "could not be
 * established" is a real answer and must not be spelled as `false`: the
 * first line of the statement used to assert the index was "in the same
 * vault" with nothing measured at all, two lines above a row saying it may
 * not be.
 */
export const SEARCH_INDEX_LOCATION = Object.freeze({
  insideVault: "inside_vault",
  outsideVault: "outside_vault",
  unchecked: "unchecked",
} as const);

export type SearchIndexLocationState =
  (typeof SEARCH_INDEX_LOCATION)[keyof typeof SEARCH_INDEX_LOCATION];

export interface SearchIndexVerdict {
  readonly state: SearchIndexLocationState;
  /** The resolved path; null exactly when the state is `unchecked`. */
  readonly path: string | null;
  /** Why it could not be established; null exactly when it was. */
  readonly reason: string | null;
}

/**
 * The state of one outbound integration, as this run found it.
 *
 * `unchecked` carries the reason the check could not run, so a config that
 * will not resolve is reported rather than silently reading as "not
 * configured" - the direction that would print an unqualified "nothing to
 * cancel" on the strength of a check that never happened.
 */
export const OUTBOUND_STATE = Object.freeze({
  configured: "configured",
  absent: "absent",
  unchecked: "unchecked",
} as const);

export type OutboundState = (typeof OUTBOUND_STATE)[keyof typeof OUTBOUND_STATE];

/**
 * The id of every outbound integration this build has.
 *
 * Spelled as a frozen literal map rather than read back off
 * {@link OUTBOUND_SERVICES} so the ids stay a UNION rather than widening
 * to `string`: it is that union which makes {@link
 * DataOwnershipInput.outbound} a total record, and a total record is what
 * stops a fifth integration shipping unmeasured.
 */
export const OUTBOUND_SERVICE = Object.freeze({
  embedding: "embedding_provider",
  rerank: "cross_encoder_rerank",
  telegram: "telegram_capture",
  research: "web_research",
} as const);

/** The id of every row in {@link OUTBOUND_SERVICES}, as a union. */
export type OutboundServiceId = (typeof OUTBOUND_SERVICE)[keyof typeof OUTBOUND_SERVICE];

/** One integration that sends data off this machine once it is configured. */
export interface OutboundService {
  readonly id: OutboundServiceId;
  /** What it is, as the statement prints it. */
  readonly label: string;
  /** What leaves this machine when it is on. */
  readonly sends: string;
  /** The settings that turn it on, named so the operator can find them. */
  readonly settings: string;
}

/**
 * Every outbound integration in this build, as the statement checks them.
 *
 * The blanket "no account, no server, no sync endpoint: nothing to cancel"
 * was qualified by exactly one of these before, so an operator running the
 * cross-encoder reranker - which POSTs the query AND the candidate
 * document text under an API key - read a printed inventory that did not
 * include it. Each row here is measured per run, and the statement says
 * that these are the ones it checked rather than that they are everything
 * that could ever be wired up.
 */
export const OUTBOUND_SERVICES: ReadonlyArray<OutboundService> = Object.freeze([
  {
    id: OUTBOUND_SERVICE.embedding,
    label: "networked embedding endpoint",
    sends: "the text of every indexed chunk, and every semantic query",
    settings: "embedding_provider / embedding_base_url",
  },
  {
    id: OUTBOUND_SERVICE.rerank,
    label: "cross-encoder reranker",
    sends: "each query and the full text of the candidate documents it ranks",
    settings: "search_rerank_enabled / search_rerank_base_url / search_rerank_env_key",
  },
  {
    id: OUTBOUND_SERVICE.telegram,
    label: "Telegram capture bot",
    sends:
      "long-polling requests carrying your bot token, and it captures messages that have " +
      "already passed through Telegram's servers",
    settings: "TELEGRAM_BOT_TOKEN / telegram_bot_token",
  },
  {
    id: OUTBOUND_SERVICE.research,
    label: "web research providers",
    sends: "the search queries the research verbs issue, to whichever provider key is set",
    settings: "TAVILY_API_KEY / BRAVE_API_KEY",
  },
]);

/** One outbound row plus the state this run measured for it. */
export interface OutboundServiceStatus extends OutboundService {
  readonly state: OutboundState;
  /** Why the check could not run; null unless the state is `unchecked`. */
  readonly reason: string | null;
  /** The resolved endpoint, when there was one to resolve; null otherwise. */
  readonly endpoint: string | null;
}

// ----- The composed statement ----------------------------------------------

export interface DataOwnershipInput {
  /** The vault as the canonical resolver answered it, never a raw config key. */
  readonly vault: string;
  /** Where the search index resolved, measured by the caller. */
  readonly searchIndex: SearchIndexVerdict;
  /** Targets the install registry knows, so a new adapter is covered by construction. */
  readonly adapterTargets: ReadonlyArray<string>;
  /**
   * One entry per {@link OUTBOUND_SERVICES} row. A total record rather
   * than a partial one: a fifth integration added to that catalogue stops
   * every caller compiling until it is measured too, which is the property
   * that kept the old single-boolean version from ever being noticed.
   */
  readonly outbound: Readonly<Record<OutboundServiceId, OutboundMeasurement>>;
  /** Injected for tests; probed from {@link vault} when omitted. */
  readonly backing?: VaultBackingVerdict;
}

/** What a caller measured about one outbound integration. */
export interface OutboundMeasurement {
  readonly state: OutboundState;
  /** Required when the state is `unchecked`; ignored otherwise. */
  readonly reason?: string;
  /**
   * The endpoint the configured integration talks to, when the caller
   * resolved one.
   *
   * Printed instead of classifying the host, because classifying it is
   * where the previous version went wrong in the other direction: the
   * provider KIND was read as proof of a third party, so an
   * OpenAI-compatible server on the operator's own loopback address was
   * announced as an account they neither own nor cancel. Naming the
   * endpoint and saying this tool does not run it is true either way, and
   * the operator can see which case they are in.
   */
  readonly endpoint?: string;
}

/**
 * The machine-readable half. It is the same value the human sentence is
 * rendered from - see {@link renderDataOwnership} - so the two surfaces
 * cannot be added separately, which is how the install verb's JSON and
 * human outputs drifted before anything tested either.
 */
export interface DataOwnership {
  readonly vault: string;
  readonly backing: VaultBackingVerdict;
  readonly search_index: SearchIndexVerdict;
  readonly outside_vault: ReadonlyArray<OutOfVaultState>;
  readonly outbound_services: ReadonlyArray<OutboundServiceStatus>;
}

/** Fill the adapter-derived row from the live registry. */
function withAdapterTargets(
  entry: OutOfVaultState,
  targets: ReadonlyArray<string>,
): OutOfVaultState {
  if (entry.id !== RUNTIME_CONFIG_BLOCKS_ID || targets.length === 0) return entry;
  // "installable" rather than "installed": this is the registry's target
  // list, which says what this build CAN write a block into. Reading it as
  // the set of runtimes that hold one is exactly the over-claim the row's
  // `created_by` now prevents.
  return {
    ...entry,
    location: `${entry.location} (installable targets: ${[...targets].toSorted().join(", ")})`,
  };
}

/** Attach the measured state to each outbound row, in catalogue order. */
function outboundStatuses(
  measured: Readonly<Record<OutboundServiceId, OutboundMeasurement>>,
): ReadonlyArray<OutboundServiceStatus> {
  return OUTBOUND_SERVICES.map((service) => {
    const m = measured[service.id];
    return {
      ...service,
      state: m.state,
      reason: m.state === OUTBOUND_STATE.unchecked ? (m.reason ?? UNCHECKED_WITHOUT_REASON) : null,
      endpoint: m.endpoint ?? null,
    };
  });
}

/**
 * What an `unchecked` state says when its caller supplied no reason.
 *
 * Not an empty string and not a silent drop to "not configured": a check
 * that did not run is the one state this statement must never round down,
 * so a caller that forgets the reason still prints a sentence the operator
 * can act on.
 */
const UNCHECKED_WITHOUT_REASON = "the check did not run and reported no reason";

export function buildDataOwnership(input: DataOwnershipInput): DataOwnership {
  return {
    vault: input.vault,
    backing: input.backing ?? probeVaultBacking(input.vault),
    search_index: input.searchIndex,
    outside_vault: OUT_OF_VAULT_STATE.map((entry) =>
      withAdapterTargets(entry, input.adapterTargets),
    ),
    outbound_services: outboundStatuses(input.outbound),
  };
}

/**
 * What the backing verdict lets the statement say about survival.
 *
 * Exhaustive over {@link VaultBackingState} with no default arm: a fifth
 * state added to that vocabulary fails this file to build rather than
 * inheriting whichever sentence happened to be the fallback.
 */
function survivalLine(backing: VaultBackingVerdict): string {
  switch (backing.state) {
    case VAULT_BACKING.durable:
      return `That path is on ${backing.filesystem}, which survives this process and a reboot.`;
    case VAULT_BACKING.volatile:
      return (
        `That path is on ${backing.filesystem}, which is memory-backed: everything in it is ` +
        "gone at reboot. Move the vault to disk before you rely on it."
      );
    case VAULT_BACKING.layered:
      return (
        `That path is on ${backing.filesystem}, a container union mount. Whether it survives ` +
        "this container exiting is not something the host reports, so treat it as unproven."
      );
    case VAULT_BACKING.undetermined:
      return (
        `Whether that path survives this process could not be established: ${backing.detail}. ` +
        "This is stated rather than assumed either way."
      );
  }
}

/**
 * What the measured index location lets the statement say about the index.
 *
 * Exhaustive over {@link SearchIndexLocationState} with no default arm,
 * for the reason {@link survivalLine} has none: the clause this replaces
 * asserted the inside-the-vault arm unconditionally.
 */
function searchIndexLine(index: SearchIndexVerdict): string {
  switch (index.state) {
    case SEARCH_INDEX_LOCATION.insideVault:
      return (
        `The search index is at ${index.path}, inside that vault: a rebuildable SQLite file ` +
        "that travels with a copy of it."
      );
    case SEARCH_INDEX_LOCATION.outsideVault:
      return (
        `The search index is NOT in that vault - it resolved to ${index.path}. It is derived ` +
        "and rebuildable, so no memory is lost by leaving it behind, but a copy of the vault " +
        "does not include it and a copy of every indexed chunk stays at that path."
      );
    case SEARCH_INDEX_LOCATION.unchecked:
      return (
        `Where the search index lives could not be established: ${index.reason}. It is normally ` +
        "inside the vault and can be relocated by OPEN_SECOND_BRAIN_SEARCH_DB or search_db_path, " +
        "so this run cannot tell you which is the case."
      );
  }
}

/** What one outbound row says once its state is known. */
function outboundLine(service: OutboundServiceStatus): string {
  switch (service.state) {
    case OUTBOUND_STATE.configured:
      return (
        `${service.label}: CONFIGURED (${service.settings}) - it sends ${service.sends}` +
        `${service.endpoint === null ? "" : `, to ${service.endpoint}`}. This tool does not run ` +
        "that endpoint and cannot cancel it for you."
      );
    case OUTBOUND_STATE.absent:
      return `${service.label}: not configured (${service.settings})`;
    case OUTBOUND_STATE.unchecked:
      return `${service.label}: NOT CHECKED - ${service.reason} (${service.settings})`;
  }
}

/**
 * Render the statement an operator reads.
 *
 * This is the ONE place the structured value becomes prose, following
 * `renderRuntimeNotices`: the machine-readable field and the sentence a
 * person reads are two views of one record rather than two hand-written
 * copies.
 */
export function renderDataOwnership(ownership: DataOwnership): string {
  const carriers = ownership.outside_vault.filter((e) => e.carries_memory);
  const lines: string[] = [
    "Your data, and where it is:",
    `  Your brain is ${ownership.vault}. Every memory this tool writes is a Markdown file under it.`,
    `  ${searchIndexLine(ownership.search_index)}`,
    `  ${survivalLine(ownership.backing)}`,
    "",
    "  Nothing here is a subscription: this tool has no account of its own, no server it phones home to, no sync endpoint and no update check. What can send your text off this machine is an integration you configure, and these are the ones this run checked:",
  ];
  for (const service of ownership.outbound_services) {
    lines.push(`    - ${outboundLine(service)}`);
  }
  lines.push(
    "  That is what was checked, not a proof that nothing else can reach the network: anything you wire up yourself - your own MCP server, your own hook - is outside what this statement can see.",
  );
  lines.push(
    "",
    `  Copy the vault and the memory in it goes with the copy. This tool can also leave ${ownership.outside_vault.length} kinds of state OUTSIDE the vault, which never travel in a copy. What follows is the catalogue of what it can leave - not a scan of this machine - so each row says what creates it and what removes it:`,
  );
  for (const entry of ownership.outside_vault) {
    lines.push(`    - ${entry.label} — ${entry.location}`);
    lines.push(`      created by: ${entry.created_by}`);
    lines.push(`      removed by: ${entry.removed_by}`);
    lines.push(`      ${entry.note}`);
  }
  if (carriers.length > 0) {
    lines.push(
      "",
      `  ${carriers.length} of those can hold memory content rather than plumbing, which is why the first line says what this tool WRITES rather than everything you have ever said to it.`,
    );
  }
  lines.push(
    "",
    `  Deleting the vault deletes every memory inside it, and nothing else. It does not touch the ${ownership.outside_vault.length} kinds of state above - ${carriers.length} of which can hold memory content - and no single verb removes them all: each row names the one that removes it.`,
    "",
  );
  return lines.join("\n");
}
