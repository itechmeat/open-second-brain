/**
 * grok adapter - native MCP + hooks registration for Grok Build.
 *
 * Verified against live grok 0.2.45 (debug log of a real session): grok loads
 * MCP from `~/.grok/config.toml` `[mcp_servers.*]` (its primary, highest-
 * priority source) and hooks from `~/.grok/hooks/*.json` (its native,
 * always-trusted dir), spawning each with a restricted PATH. A bundled plugin
 * was tried first but does NOT work: its `.mcp.json` is lower priority and a
 * bare `o2b` command is not on grok's session-spawn PATH (ENOENT, zero tools),
 * and plugin-provided hooks are not discovered in-session. So this adapter:
 *
 *   - writes the two Open Second Brain servers into `~/.grok/config.toml`
 *     with an absolute command (`bun run <repo>/src/cli/deps-bootstrap.ts mcp …`);
 *   - writes the lifecycle hooks into `~/.grok/hooks/open-second-brain.json`
 *     with absolute bun commands.
 *
 * Both are grok-native sources (not Claude-compat). `GROK_HOME` overrides the
 * `~/.grok` base dir.
 *
 * What was changed in either by hand since the install stays, and is named,
 * until the user asks for `--force` (`../manifest.ts`). The other file is
 * written all the same.
 *
 * A `config.toml` is not checked before our tables are added. The built-in
 * TOML parser refuses files grok loads (a 64-bit integer; a date on the
 * oldest supported Bun), so its refusal is no proof that the file is broken.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { HOST_FILE_WRITE, readHostFile, replaceHostFile } from "../../fs-atomic.ts";
import { UnsupportedPlatformError } from "../../paths/index.ts";
import type { InstallTargetId } from "../../paths/index.ts";
import { GROK_HOOKS_FILENAME, grokHooksJson, grokMcpServers, ownHooks } from "../grok-asset.ts";
import {
  declaresServer,
  hasMcpServers,
  mcpServerTables,
  ownServerTables,
  parsedServerTables,
  removeMcpServers,
  serverTablesVault,
  upsertMcpServers,
  TABLE_HOST_KEYS,
} from "../grok-config.ts";
import { O2B_KEY_FULL, O2B_KEY_WRITER } from "../json-merge.ts";
import {
  assertManifestWritable,
  editedByHand,
  otherBrain,
  readManifest,
  recordEntry,
  removeEntry,
  writingEntries,
  writtenHash,
} from "../manifest.ts";
import {
  READ_ONLY_FLAG,
  expectedPayloadFromEnv,
  payloadForHost,
  plainEntry,
  readsOnly,
  recordedSeat,
  serversOf,
  startedCommands,
} from "../payload-host.ts";
import { defaultRegistry } from "../registry.ts";
import { installSettingsSource, resolveInstallHookTimeoutSeconds } from "../settings.ts";
import { InstallError, namingCopies } from "../types.ts";
import type {
  ApplyOpts,
  ApplyResult,
  DetectResult,
  HostPlace,
  InstallEnv,
  InstallPlan,
  ManifestEntry,
  McpPayload,
  OtherBrain,
  RegisteredCommand,
  UninstallResult,
  VerifyResult,
  SessionPathsResult,
} from "../types.ts";
import { sessionPathsFor } from "../session-paths.ts";

const TARGET: InstallTargetId = "grok";
const LABEL = "Grok Build";
const FIX_HINT = "o2b install --target grok --apply";
const SERVER_NAMES = [O2B_KEY_FULL, O2B_KEY_WRITER] as const;

function grokHome(env: HostPlace): string {
  const override = env.env["GROK_HOME"];
  return override && override.length > 0 ? override : join(env.home, ".grok");
}

function configPath(env: HostPlace): string {
  return join(grokHome(env), "config.toml");
}

function hooksPath(env: InstallEnv): string {
  return join(grokHome(env), "hooks", GROK_HOOKS_FILENAME);
}

function readFileOrEmpty(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/** The brain our tables in `toml` name. */
function namedVault(toml: string): string | undefined {
  return serverTablesVault(mcpServerTables(toml, SERVER_NAMES));
}

/** The programs our tables start. */
function commandsInFile(env: InstallEnv): ReadonlyArray<RegisteredCommand> {
  const tables = mcpServerTables(readFileOrEmpty(configPath(env)), SERVER_NAMES);
  const servers = Object.entries(parsedServerTables(tables, SERVER_NAMES));
  return startedCommands(
    Object.fromEntries(servers.map(([name, server]) => [name, plainEntry(server)])),
  );
}

interface DesiredState {
  /** The entries of the seat, with the dimensions of the host. */
  readonly payload: McpPayload;
  readonly nextToml: string;
  readonly currentToml: string;
  readonly hooksContent: string;
  readonly currentHooks: string;
}

/**
 * The resolved `install.hook_timeout_seconds` for this env.
 *
 * Read on BOTH the apply and the verify path, from the same
 * `InstallEnv`, because verification here is re-construction: a value
 * only one of the two could see would make a fresh apply report drift.
 * An unreadable `<vault>/Brain/_brain.yaml` raises out of here rather
 * than resolving the default - the refusal this generator owes an
 * operator whose settings exist and are not in force.
 */
function hookTimeoutSeconds(env: InstallEnv): number {
  return resolveInstallHookTimeoutSeconds(installSettingsSource(env)).value;
}

/** Compute the target config.toml + hooks content for the current env/payload. */
function desired(rawPayload: McpPayload, env: InstallEnv): DesiredState {
  const currentToml = readHostFile(configPath(env));
  const currentHooks = readHostFile(hooksPath(env));
  // The same host transform `syncState` re-computes from the env alone,
  // so an applied install is in sync with what verification expects.
  const payload = payloadForHost(TARGET, rawPayload, env, () => commandsInFile(env));
  return {
    payload,
    currentToml,
    nextToml: upsertMcpServers(currentToml, grokMcpServers(payload)),
    hooksContent: grokHooksJson(payload, hookTimeoutSeconds(env)),
    currentHooks,
  };
}

/** The names the hashes of our two texts are kept under. */
const TABLES = "config.toml";
const HOOKS = "hooks";

/** How much later than the install the write of the hooks file itself may have happened. */
const WRITE_ALLOWANCE_MS = 60_000;

/** Which of our two texts were changed or taken out by hand since they were written. */
function editedParts(
  state: DesiredState,
  env: InstallEnv,
  entries: ReadonlyArray<ManifestEntry>,
): ReadonlySet<string> {
  const tables = mcpServerTables(state.currentToml, SERVER_NAMES);
  // Nothing of ours is left: the install begins anew.
  if (tables === "" && state.currentHooks === "") return new Set();
  const begins = entries.length === 0;
  const changedLater = () =>
    !begins &&
    statSync(hooksPath(env)).mtimeMs >
      Math.max(...entries.map((entry) => Date.parse(entry.applied_at))) + WRITE_ALLOWANCE_MS;
  const parts = [
    {
      name: TABLES,
      present: tables,
      next: mcpServerTables(state.nextToml, SERVER_NAMES),
      ours: () => ownServerTables(tables),
    },
    {
      name: HOOKS,
      present: state.currentHooks,
      next: state.hooksContent,
      ours: () => ownHooks(state.currentHooks, state.hooksContent, changedLater),
    },
  ];
  // Without a record a text that is not there was not written yet, not taken out.
  const there = parts.filter((part) => !begins || part.present !== "");
  return new Set(there.filter((part) => editedByHand(part, entries)).map((part) => part.name));
}

/** The refusal that names each kept file; the other one is up to date by then. */
function keptError(
  edited: ReadonlySet<string>,
  env: InstallEnv,
  removed: boolean,
  copies: ReadonlyArray<string>,
): InstallError {
  const files = [
    ...(edited.has(TABLES) ? [configPath(env)] : []),
    ...(edited.has(HOOKS) ? [hooksPath(env)] : []),
  ];
  return new InstallError(
    `${TARGET}: ${files.join(" and ")} ${files.length > 1 ? "were" : "was"} changed or removed ` +
      "by hand after the last install. Refusing to overwrite.",
    TARGET,
    "user-modified-block",
    `keep hooks of your own in another file of ${dirname(hooksPath(env))}, and ` +
      (removed
        ? `run \`o2b install --target ${TARGET} --apply --force\` to register the servers again`
        : "re-run with --force to write ours again"),
    copies,
  );
}

/** mcp = in sync when our tables are present verbatim; hooks = file matches. */
function syncState(env: InstallEnv): { mcpOk: boolean; hooksOk: boolean; anyPresent: boolean } {
  const toml = readFileOrEmpty(configPath(env));
  const hooks = readFileOrEmpty(hooksPath(env));
  const payload = expectedPayloadFromEnv(env, TARGET, () => commandsInFile(env));
  const mcpOk = hasMcpServers(toml, grokMcpServers(payload));
  const hooksOk = hooks === grokHooksJson(payload, hookTimeoutSeconds(env));
  const anyMcp = mcpServerTables(toml, SERVER_NAMES) !== "";
  return { mcpOk, hooksOk, anyPresent: anyMcp || hooks.length > 0 };
}

export const grokAdapter = {
  target: TARGET,
  label: LABEL,
  // The switch of a server, as `grok mcp disable` writes it.
  hostKeys: TABLE_HOST_KEYS,
  entriesFile: configPath,

  /**
   * The status vocabulary has a member for "this machine is not one this
   * build has a layout for", and `detect` owes it rather than a throw.
   *
   * The reachable path to that condition is new: `syncState` resolves the
   * hook timeout, which resolves the machine-local config path, which
   * refuses on a platform with no `$HOME/.config` convention and no
   * operator override. Before this adapter read a setting, `detect` could
   * not fail that way; after it, an unsupported platform turned a
   * read-only status query into an exception that also took down
   * `detectAll`'s other nine targets.
   */
  detect(env: InstallEnv): DetectResult {
    let state: { mcpOk: boolean; hooksOk: boolean; anyPresent: boolean };
    try {
      state = syncState(env);
    } catch (exc) {
      if (exc instanceof UnsupportedPlatformError) {
        return {
          target: TARGET,
          status: "unsupported-on-this-platform",
          configPath: null,
          notes: [exc.message],
        };
      }
      throw exc;
    }
    const { mcpOk, hooksOk, anyPresent } = state;
    const status = !anyPresent ? "not-installed" : mcpOk && hooksOk ? "installed" : "drift";
    return { target: TARGET, status, configPath: configPath(env), notes: [] };
  },

  readsOnly: (env: InstallEnv): boolean => readsOnly(TARGET, env, () => commandsInFile(env)),

  plan(_payload: McpPayload, env: InstallEnv): InstallPlan {
    const servers = readsOnly(TARGET, env, () => commandsInFile(env))
      ? `register the one open-second-brain MCP server of a read-only seat (${READ_ONLY_FLAG}) in ` +
        `${configPath(env)} (absolute bun command); ${O2B_KEY_WRITER} → removed where it is there`
      : `register the open-second-brain MCP servers in ${configPath(env)} (absolute bun command)`;
    return {
      target: TARGET,
      steps: [
        {
          kind: "managed-block",
          path: configPath(env),
          preview: servers,
        },
        {
          kind: "file-copy",
          path: hooksPath(env),
          preview: `write the lifecycle hooks to ${hooksPath(env)}`,
        },
      ],
      postNotes: [
        "grok loads the MCP servers and hooks on the next session start (or press r in the /mcps and /hooks modals).",
      ],
    };
  },

  apply(_plan: InstallPlan, payload: McpPayload, env: InstallEnv, opts: ApplyOpts): ApplyResult {
    assertManifestWritable(env.vault, opts);
    const state = desired(payload, env);
    const entries = writingEntries(env.vault, TARGET, namedVault(state.currentToml));
    const edited = new Set(opts.force ? [] : editedParts(state, env, entries));
    // An update gives no tables to a file without one; the hooks are still ours to write.
    const removed =
      env.recordedFiles === true && mcpServerTables(state.currentToml, SERVER_NAMES) === "";
    if (removed) edited.add(TABLES);
    const written = {
      [TABLES]: writtenHash(mcpServerTables(state.nextToml, SERVER_NAMES)),
      [HOOKS]: writtenHash(state.hooksContent),
    };

    const copies: string[] = [];
    let steps = 0;
    const replace = (path: string, before: string, next: string, write = HOST_FILE_WRITE) => {
      if (opts.dryRun || next === before) return;
      const copy = replaceHostFile(path, next, { ...write, expectBefore: before });
      if (copy !== null) copies.push(copy);
      steps += 1;
    };
    // The hashes of the texts that are in place while the other one is not.
    const recordPart = (names: ReadonlyArray<string>): void => {
      // Without a record of its own the brain goes on from the one that wrote the text.
      const [before] = entries;
      const fresh = Object.entries(written).filter(([name]) => names.includes(name));
      if (!opts.dryRun && before && fresh.some(([name, hash]) => before.written?.[name] !== hash)) {
        // The rest of the entry stays: the kept text is judged by the install that wrote it.
        const hashes = { ...before.written, ...Object.fromEntries(fresh) };
        // The seat is that of the tables, and stays as it was while they do.
        const { read_only, ...rest } = before;
        const seat = names.includes(TABLES)
          ? {
              owned_keys: serversOf(state.payload).map(([name]) => name),
              ...recordedSeat(state.payload),
            }
          : { read_only };
        recordEntry(env, { ...rest, ...seat, written: hashes });
      }
    };
    namingCopies(TARGET, copies, () => {
      if (!edited.has(TABLES)) replace(configPath(env), state.currentToml, state.nextToml);
      try {
        // The product's own file, not the host's: uninstall deletes it whole.
        if (!edited.has(HOOKS)) replace(hooksPath(env), state.currentHooks, state.hooksContent, {});
      } catch (exc) {
        if (!edited.has(TABLES)) recordPart([TABLES]);
        throw exc;
      }
      if (edited.size === 0) return;
      recordPart([TABLES, HOOKS].filter((name) => !edited.has(name)));
      throw keptError(edited, env, removed, copies);
    });

    const stored = readManifest(env.vault).installs[TARGET];
    const entry: ManifestEntry = {
      target: TARGET,
      applied_at: steps === 0 && stored ? stored.applied_at : env.now.toISOString(),
      operation: "managed-block",
      config_path: configPath(env),
      owned_keys: serversOf(state.payload).map(([name]) => name),
      owned_paths: [hooksPath(env)],
      written,
      ...recordedSeat(state.payload),
    };
    if (!opts.dryRun) namingCopies(TARGET, copies, () => recordEntry(env, entry));
    return {
      target: TARGET,
      manifest: entry,
      steps_executed: steps,
      ...(copies.length > 0 && { copies }),
    };
  },

  verify(env: InstallEnv): VerifyResult {
    const installed = TARGET in readManifest(env.vault).installs;
    const { mcpOk, hooksOk, anyPresent } = syncState(env);
    if (!installed && !anyPresent) {
      return { target: TARGET, status: "not-installed", details: [], fix_hint: FIX_HINT };
    }
    const details: string[] = [];
    if (!mcpOk) details.push(`config.toml is missing or differs from the canonical MCP servers`);
    if (!hooksOk) details.push(`${hooksPath(env)} is missing or differs from the bundled hooks`);
    if (details.length > 0) {
      return { target: TARGET, status: "drift", details, fix_hint: FIX_HINT };
    }
    return { target: TARGET, status: "ok", details: [], fix_hint: null };
  },

  otherBrain(env: InstallEnv): OtherBrain | undefined {
    return otherBrain(env.vault, TARGET, namedVault(readFileOrEmpty(configPath(env))));
  },

  registeredCommands: commandsInFile,

  uninstall(env: InstallEnv, opts: ApplyOpts & { fromSnippet?: boolean }): UninstallResult {
    assertManifestWritable(env.vault, opts);
    const removedKeys: string[] = [];
    const removedPaths: string[] = [];
    const skipped: Array<readonly [string, string]> = [];
    const copies: string[] = [];
    const keep = (copy: string | null): void => {
      if (copy !== null) copies.push(copy);
    };

    const cfg = configPath(env);
    const currentToml = readHostFile(cfg);
    const rest = removeMcpServers(currentToml, SERVER_NAMES);
    if (rest !== currentToml) {
      const next = rest.trimEnd() + "\n";
      if (!opts.dryRun) {
        const write = { ...HOST_FILE_WRITE, expectBefore: currentToml };
        keep(replaceHostFile(cfg, next === "\n" ? "" : next, write));
      }
      const declared = SERVER_NAMES.filter((name) => declaresServer(currentToml, name));
      // Only tables below ours were left: the file changed all the same.
      removedKeys.push(
        ...(declared.length > 0 ? declared : ["mcp_servers: the tables below ours"]),
      );
    }

    const hp = hooksPath(env);
    if (existsSync(hp)) {
      try {
        if (!opts.dryRun) keep(replaceHostFile(hp, null));
        removedPaths.push(hp);
      } catch (e) {
        skipped.push([hp, `could not remove: ${(e as Error).message}`]);
      }
    }

    if (!opts.dryRun && skipped.length === 0) {
      namingCopies(TARGET, copies, () => removeEntry(env.vault, TARGET));
    }
    return {
      target: TARGET,
      removed_keys: removedKeys,
      removed_paths: removedPaths,
      skipped,
      ...(copies.length > 0 && { copies }),
    };
  },

  /**
   * Where this runtime keeps session logs, from the one declaration.
   * `Grok persists one ACP update stream per session under $GROK_HOME/sessions/<encoded-cwd>/<id>/.`
   */
  sessionPaths(env: InstallEnv): SessionPathsResult | null {
    return sessionPathsFor(TARGET, env);
  },
};

defaultRegistry.register(grokAdapter);
