/**
 * Names that more than one module spells and that must stay the same in
 * each of them: the form of a schema token and of its compound key, the
 * key of a store setting, the commands that a refusal and a finding
 * both tell the operator to run, what the tool profile `working` costs, the
 * switch of the shared MCP process with the words that turn it on and off,
 * and what an automated run is.
 */

/** The normal form of a schema vocabulary token. */
export function normalizeSchemaToken(raw: string): string {
  return raw.normalize("NFC").trim().toLowerCase();
}

/**
 * The two halves of a compound `type.field` key (the `attributes` and
 * `frontmatter_tiers` entries), split at its first `.`, or `null` when
 * either half would be empty. `rawKey` is the trimmed text before the
 * entry's `=`; the halves are not normalised. The pack parser and the
 * store's per-entry fold of those lists both split here, so they agree on
 * which entries name one key.
 */
export function splitCompoundSchemaKey(rawKey: string): readonly [string, string] | null {
  const dot = rawKey.indexOf(".");
  if (dot <= 0 || dot === rawKey.length - 1) return null;
  return [rawKey.slice(0, dot), rawKey.slice(dot + 1)];
}

/**
 * The store setting key a shared field of the brain settings becomes. The
 * settings table of the policy module and the schema pack store of claims
 * both spell the key through this one function.
 */
export function brainSettingKey(block: string, field?: string): string {
  return field === undefined ? `brain.${block}` : `brain.${block}.${field}`;
}

/**
 * The command that resolves a quote-variant collision of two entity
 * records. The doctor registration of the policy module and the refusal of
 * the entity registry of claims both name it from here.
 */
export const ENTITY_QUOTE_VARIANT_COLLISION_COMMAND = "o2b brain entity archive <name>";

/**
 * The operator exit both write-side trust refusals name: the permissions
 * `show` loop, because the fix for a refusal is editing the policy, which
 * is the operator's act.
 */
export const WRITE_REFUSAL_NEXT_COMMAND = "o2b brain permissions show";

/**
 * What the choice of the tool profile `profile` costs, in one sentence, or
 * null when it costs nothing. An earlier version does not know the profile
 * `working` and refuses it wherever it stands, and no later one can repair
 * that, so every place where a user chooses it says so in these words.
 */
export function toolProfilePrice(profile: unknown): string | null {
  if (profile !== "working") return null;
  return (
    "Open Second Brain 2.7.1 and earlier refuse `working`: set `full` before you return to one " +
    "of them, and keep it out of the `_brain.yaml` of a shared vault while a machine stays on one."
  );
}

/**
 * Whether `CI` names an automated run: set to anything but an empty or false
 * value. No person is in such a run, so the hooks ask nobody there, and
 * neither they nor the shared MCP process leave a watch service behind.
 */
export function automatedRun(env: Readonly<Record<string, string | undefined>>): boolean {
  const raw = env["CI"]?.trim().toLowerCase();
  return raw !== undefined && raw !== "" && raw !== "false" && raw !== "0" && raw !== "no";
}

/**
 * The switch of the shared MCP process, and the environment twin of the
 * machine setting `mcp_shared_server`; it wins over that setting.
 */
export const MCP_SHARED_SERVER_ENV = "OPEN_SECOND_BRAIN_SHARED_SERVER";

/**
 * Whether sessions share one MCP process where neither the variable nor the
 * setting says. The launchers read the switch before any TypeScript is
 * loaded and hold the same default, each in one line:
 * `scripts/_shared-forward.sh`, `scripts/o2b.cmd`, `scripts/o2b-mcp.cmd` and
 * `bin/_launch.js` (`tests/scripts/shared-switch.test.ts` holds them equal).
 */
export const MCP_SHARED_SERVER = Object.freeze({ fallback: false as boolean });

/**
 * A switch's text as a word: `on`, `1`, `true` and `yes` are on, `off`, `0`,
 * `false` and `no` are off, in any letter case, with spaces and tabs around
 * them; anything else is no word and counts as absent. The launchers repeat
 * the rule, so it takes no white space beyond what a batch file can trim.
 */
export function onOffWord(raw: string | undefined): boolean | undefined {
  const word = /^[ \t]*([a-z0-9]+)[ \t]*$/i.exec(raw ?? "")?.[1]?.toLowerCase();
  if (word === "on" || word === "1" || word === "true" || word === "yes") return true;
  if (word === "off" || word === "0" || word === "false" || word === "no") return false;
  return undefined;
}

/**
 * Whether a session joins the shared MCP process (the watch service asks for
 * a forwarder besides, {@link sharedWatchWanted}): the variable; else no,
 * when the machine setting `setting` (`resolveMcpSharedServer` in
 * `src/core/config.ts`) says off; else {@link MCP_SHARED_SERVER}. The setting
 * only turns sharing off: a launcher does not read it, so one that says on
 * could bring no session to share. It lies here because the door of
 * `core/serving` and the session start hook both ask it, and neither loads
 * the other's files.
 */
export function mcpSharedServerWanted(
  env: Readonly<Record<string, string | undefined>>,
  setting?: boolean,
): boolean {
  return onOffWord(env[MCP_SHARED_SERVER_ENV]) ?? (setting !== false && MCP_SHARED_SERVER.fallback);
}

/**
 * The forwarder of a platform below the root of an install, as path segments,
 * or `null` for a platform with none.
 */
export function sharedForwarderPath(
  platform: string,
  arch: string,
): readonly [...folders: string[], file: string] | null {
  const program = platform === "win32" ? "o2b-forward.exe" : "o2b-forward";
  const built =
    platform === "win32"
      ? arch === "x64"
      : (platform === "linux" || platform === "darwin") && (arch === "x64" || arch === "arm64");
  return built ? ["native", "forward", "bin", `${platform}-${arch}`, program] : null;
}

/**
 * Whether the watch service runs as the shared process: {@link mcpSharedServerWanted},
 * and where the variable says no word also a forwarder in the install, which
 * `hasForwarder` looks for. Without one (an install from the repository
 * brings none) every session keeps a server of its own, so a shared process
 * would hold the tools of a server and serve nobody.
 */
export function sharedWatchWanted(
  env: Readonly<Record<string, string | undefined>>,
  setting: boolean | undefined,
  hasForwarder: () => boolean,
): boolean {
  if (!mcpSharedServerWanted(env, setting)) return false;
  return onOffWord(env[MCP_SHARED_SERVER_ENV]) === true || hasForwarder();
}
