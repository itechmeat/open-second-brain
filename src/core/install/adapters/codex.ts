/**
 * Codex CLI adapter — subprocess-driven, with a TOML section merge into
 * `$CODEX_HOME/config.toml` when the `codex` binary is absent.
 *
 * Primary path:
 *   - `codex mcp remove <name>` (best-effort; non-zero is fine when the
 *     server was not registered)
 *   - `codex mcp add <name> [--env K=V ...] -- <command> <args...>`
 *
 * Fallback path:
 *   - upsert the two `[mcp_servers.<name>]` tables into
 *     `$CODEX_HOME/config.toml`, which is where `codex mcp add` persists
 *     them anyway. Every unrelated table - `[plugins."..."]`,
 *     `[marketplaces....]`, a foreign `[mcp_servers.*]` - survives
 *     byte-for-byte.
 *
 * ## Why `verify` asks two different questions of one file
 *
 * Unlike `copilot-cli`, whose subprocess mode leaves NO artifact, both
 * Codex paths end in the same `config.toml`. What differs is who wrote
 * the bytes:
 *
 *   - **fallback mode**: this build serialised the tables, so `verify`
 *     compares them against the payload it would write today. Any edit
 *     is drift.
 *   - **subprocess mode**: the Codex CLI serialised them in its own
 *     layout, which this build has no published grammar for and must not
 *     guess at. `verify` therefore checks that the two tables are still
 *     DECLARED and lets `codex mcp list` answer whether the host is
 *     actually serving them. That is a presence check, not a byte check,
 *     and the detail line says so rather than implying more.
 *
 * ## The Codex home is injected, never ambient
 *
 * `CODEX_HOME` relocates the whole Codex configuration directory, and the
 * Codex CLI REFUSES to start when it points at a path that does not
 * exist. The runner seam therefore takes the resolved home as its first
 * argument and the default runner creates it before spawning: an adapter
 * that resolved `InstallEnv.home` for its own file writes while its
 * subprocess wrote the ambient `~/.codex` would install into two places
 * at once - and would mutate the operator's real machine from a test.
 *
 * Two seams, for the reason `copilot-cli.ts` states: `CodexRunner` owns
 * the commands that CHANGE this host, while `../host-probe.ts` owns the
 * read-only question "what does this host say it has registered",
 * declared once in `RUNTIME_FACTS[codex].hostProbe`. BOTH seams take the
 * injected home - the probe through `hostProbeEnvironment(env)` - so the
 * file half and the handshake half of a `verify` describe one machine.
 * They described two for a release: the file half read the relocated
 * `CODEX_HOME` while `codex mcp list` answered about the operator's real
 * `~/.codex`.
 */

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { HOST_FILE_WRITE, readHostFile, replaceHostFile, withHostCopy } from "../../fs-atomic.ts";
import { codexHome as resolveCodexHome } from "../../runtime/index.ts";
import { INSTALL_TARGET_ID } from "../../paths/index.ts";
import {
  declaresServer,
  hasMcpServers,
  haveComment,
  mcpServerTables,
  ownServerTables,
  parsedServerTables,
  removeMcpServers,
  serverTablesVault,
  upsertMcpServers,
  withHostLines,
  TABLE_HOST_KEYS,
} from "../grok-config.ts";
import type { GrokMcpEntry } from "../grok-config.ts";
import {
  handshakeNote,
  probeHost,
  probeRefutedVerdict,
  probeRefutes,
  HOST_PROBE_RESULT,
} from "../host-probe.ts";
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
  type WrittenPart,
} from "../manifest.ts";
import {
  READ_ONLY_FLAG,
  expectedPayloadFromEnv,
  matchNote,
  ownEntries,
  payloadForHost,
  payloadWithRuntimeIdentity,
  plainEntry,
  readsOnly,
  recordedSeat,
  seatNames,
  serversOf,
  sortedJson,
  startedCommands,
  type PlainEntry,
} from "../payload-host.ts";
import { defaultRegistry } from "../registry.ts";
import {
  InstallError,
  namingCopies,
  type ApplyOpts,
  type ApplyResult,
  type DetectResult,
  type HostPlace,
  type InstallAdapter,
  type InstallEnv,
  type InstallPlan,
  type ManifestEntry,
  type McpPayload,
  type McpServerEntry,
  type OtherBrain,
  type RegisteredCommand,
  type UninstallResult,
  type VerifyResult,
  type SessionPathsResult,
} from "../types.ts";
import { sessionPathsFor } from "../session-paths.ts";

const TARGET = INSTALL_TARGET_ID.codex;
const LABEL = "Codex CLI";
const FIX_HINT = `o2b install --target ${TARGET} --apply`;
const SERVER_NAMES: ReadonlyArray<string> = Object.freeze([O2B_KEY_FULL, O2B_KEY_WRITER]);

/**
 * ChatGPT desktop has no MCP registration of its own: it reads the same
 * `$CODEX_HOME/config.toml` this adapter writes, so the codex
 * registration serves it. It is named in the merge-lane detect note - a
 * note, never a status or a target - because an operator on a machine
 * with only the desktop app reads exactly this line in `o2b install`'s
 * detect output and otherwise has no surface telling them this target is
 * theirs. There is deliberately no ChatGPT install target id: a second
 * target for one config file would claim bytes the codex target owns and
 * report them as drift.
 */
const MERGE_LANE_NOTE =
  "codex CLI not on PATH; registration goes through the config.toml merge, " +
  "the same file ChatGPT desktop reads";

/**
 * Codex's vendor token, combined with the operator's host segment into a
 * host-qualified identity by `../identity.ts` - so a Brain write made
 * through Codex says `codex-<host>-agent` instead of masquerading as the
 * operator's own name, exactly as grok and opencode already do.
 */
export const CODEX_RUNTIME_ID = TARGET;

// ---------- Injectable subprocess runner ----------

export interface CodexRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CodexRunner {
  available(): boolean;
  /** `codex <args>` with `CODEX_HOME` set to `home`, which must exist. */
  run(home: string, args: ReadonlyArray<string>): CodexRunResult;
}

const defaultRunner: CodexRunner = {
  available(): boolean {
    try {
      // The path `run` starts it from, which may have changed since this process began.
      return Bun.which("codex", { PATH: process.env["PATH"] ?? "" }) !== null;
    } catch {
      return false;
    }
  },
  run(home, args) {
    // Codex refuses to load a configuration whose `CODEX_HOME` does not
    // exist, so the directory is created before the spawn rather than
    // letting the operator read that refusal as an O2B failure.
    if (!existsSync(home)) mkdirSync(home, { recursive: true });
    const r = Bun.spawnSync({
      cmd: ["codex", ...args],
      env: { ...process.env, CODEX_HOME: home },
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      exitCode: r.exitCode ?? 1,
      stdout: r.stdout?.toString() ?? "",
      stderr: r.stderr?.toString() ?? "",
    };
  },
};

let activeRunner: CodexRunner = defaultRunner;

export function setCodexRunner(runner: CodexRunner): void {
  activeRunner = runner;
}

export function resetCodexRunner(): void {
  activeRunner = defaultRunner;
}

// ---------- Paths and payload ----------

/**
 * The Codex configuration directory this install is about.
 *
 * Delegated to `../../runtime/host-facts.ts` rather than re-derived: that
 * module already resolves the same `$CODEX_HOME`-or-`~/.codex` rule for
 * the session roots, and two copies of a relocation rule is two answers
 * waiting to disagree.
 */
function codexHome(env: HostPlace): string {
  return resolveCodexHome({ home: env.home, env: env.env });
}

function configPath(env: HostPlace): string {
  return join(codexHome(env), "config.toml");
}

function readFileOrEmpty(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/** The programs our tables start, whoever wrote them. */
function commandsInFile(env: InstallEnv): ReadonlyArray<RegisteredCommand> {
  return startedCommands(
    entriesIn(mcpServerTables(readFileOrEmpty(configPath(env)), SERVER_NAMES)),
  );
}

/** The payload as this host must receive it: host dimensions, then identity. */
function codexPayload(raw: McpPayload, env: InstallEnv): McpPayload {
  const written = payloadForHost(TARGET, raw, env, () => commandsInFile(env));
  return payloadWithRuntimeIdentity(written, CODEX_RUNTIME_ID);
}

/** The same payload rebuilt from the env alone, for the verify path. */
function expectedPayload(env: InstallEnv): McpPayload {
  const expected = expectedPayloadFromEnv(env, TARGET, () => commandsInFile(env));
  return payloadWithRuntimeIdentity(expected, CODEX_RUNTIME_ID);
}

/**
 * The tables to write, in the shape `../grok-config.ts` serialises.
 *
 * That module is reused rather than re-implemented: Codex and grok name
 * the same `[mcp_servers.<name>]` table with the same `command` /
 * `args` / `env` value shapes, and a second line-section TOML editor in
 * this tree would be one more place for the byte-for-byte preservation
 * guarantee to be got wrong.
 */
function tomlEntry(entry: McpServerEntry): GrokMcpEntry {
  return {
    command: entry.command,
    args: [...entry.args],
    ...(entry.env ? { env: { ...entry.env } } : {}),
  };
}

function codexMcpServers(payload: McpPayload): Record<string, GrokMcpEntry> {
  return Object.fromEntries(serversOf(payload).map(([name, entry]) => [name, tomlEntry(entry)]));
}

function declaredServers(toml: string): ReadonlyArray<string> {
  return SERVER_NAMES.filter((name) => declaresServer(toml, name));
}

/**
 * What is wrong with the tables the file declares, whoever wrote them, for
 * the seat of `expected`; null when nothing is. The entry of a program that
 * only reads must also say so: its name alone would hide one that writes.
 */
function wrongTables(toml: string, expected: McpPayload): string | null {
  const names = seatNames(expected.writer === null);
  const missing = names.filter((name) => !declaresServer(toml, name));
  if (missing.length > 0) return `does not declare ${missing.join(", ")}`;
  if (expected.writer !== null) return null;
  const surplus = declaredServers(toml).filter((name) => !names.includes(name));
  if (surplus.length > 0) {
    return `declares ${surplus.join(", ")}, which a read-only seat does not have`;
  }
  return startsReadOnly(toml) ? null : `declares ${O2B_KEY_FULL} without ${READ_ONLY_FLAG}`;
}

/** Whether a server of ours in the file is started for reading alone. */
const startsReadOnly = (toml: string): boolean =>
  startedCommands(entriesIn(mcpServerTables(toml, SERVER_NAMES))).some(({ args }) =>
    args.includes(READ_ONLY_FLAG),
  );

const declaredNote = ({ writer }: McpPayload): string =>
  writer === null ? "declares the one O2B server of a read-only seat" : "declares both O2B servers";

// ---------- Apply helpers ----------

/** The name the hash of our tables is kept under, in the mode that writes the file itself. */
const TABLES = "config.toml";
/** The name the hash of what our tables say is kept under, where the Codex CLI laid them out. */
const ENTRIES = "entries";

/** Our tables as this build writes them. */
function tablesFor(payload: McpPayload): string {
  return mcpServerTables(upsertMcpServers("", codexMcpServers(payload)), SERVER_NAMES);
}

/** What our tables say, whoever laid them out. */
function entriesIn(tables: string): Readonly<Record<string, PlainEntry>> {
  const servers = Object.entries(parsedServerTables(tables, SERVER_NAMES));
  return Object.fromEntries(servers.map(([name, server]) => [name, plainEntry(server)]));
}

/** {@link entriesIn} as one text; the tables themselves where they are no TOML. */
function entriesText(tables: string): string {
  const entries = entriesIn(tables);
  return Object.keys(entries).length === 0 ? tables : sortedJson(entries);
}

/**
 * Our tables in the file for the rule of a hand edit: as text where this
 * build wrote them, by what they say where the Codex CLI did or no record
 * tells. A key the user added to a table counts, since `codex mcp add`
 * would drop it; the lines of the host ({@link withHostLines}) do not,
 * since they are put back.
 */
function tablesPart(
  tables: string,
  payload: McpPayload,
  wrote: ManifestEntry | undefined,
): WrittenPart {
  const next = tablesFor(payload);
  if (wrote !== undefined && wrote.operation !== "subprocess") {
    const ours = () => ownServerTables(tables);
    return { name: TABLES, present: tables, next, ours };
  }
  const ours = () => ownEntries(entriesIn(tables));
  return { name: ENTRIES, present: entriesText(tables), next: entriesText(next), ours };
}

/** `codex mcp add <name> [--env K=V ...] -- <command> <args...>`. */
function addArgs(name: string, entry: McpServerEntry): string[] {
  const args = ["mcp", "add", name];
  for (const [key, value] of Object.entries(entry.env ?? {})) args.push("--env", `${key}=${value}`);
  args.push("--", entry.command, ...entry.args);
  return args;
}

function applyViaCli(
  env: InstallEnv,
  payload: McpPayload,
  stderr: NodeJS.WriteStream | NodeJS.WritableStream,
): boolean {
  const base = codexHome(env);
  for (const name of SERVER_NAMES) activeRunner.run(base, ["mcp", "remove", name]);
  for (const [name, entry] of serversOf(payload)) {
    const result = activeRunner.run(base, addArgs(name, entry));
    if (result.exitCode !== 0) {
      stderr.write(
        `codex mcp add failed for ${name} (exit ${result.exitCode}): ${result.stderr.trim()}\n`,
      );
      return false;
    }
  }
  return true;
}

/**
 * Change the text of the file itself, with the lines of the host that stood
 * in the tables `names` in `before`. Returns the copy of the file as it was.
 */
function rewriteFile(
  path: string,
  before: string,
  names: ReadonlyArray<string>,
  change: (current: string) => string,
): string | null {
  const current = readHostFile(path);
  const next = withHostLines(change(current), before, names);
  return replaceHostFile(path, next, { ...HOST_FILE_WRITE, expectBefore: current });
}

/** The text of the file without our two servers, or null when it holds nothing of them. */
function withoutOurTables(current: string): string | null {
  const next = removeMcpServers(current, SERVER_NAMES);
  if (next === current) return null;
  return next.trimEnd().length > 0 ? `${next.trimEnd()}\n` : "";
}

// ---------- Adapter ----------

export const codexAdapter: InstallAdapter = {
  target: TARGET,
  label: LABEL,
  // Codex starts a server in the `cwd` of its table. An update keeps no such line: it is an edit.
  hostKeys: [...TABLE_HOST_KEYS, "cwd"],
  entriesFile: configPath,

  detect(env: InstallEnv): DetectResult {
    const path = configPath(env);
    const toml = readFileOrEmpty(path);
    const declared = declaredServers(toml);
    const cliNote = activeRunner.available()
      ? "codex CLI present; registration goes through `codex mcp add`"
      : MERGE_LANE_NOTE;
    const reading = readsOnly(TARGET, env, () => commandsInFile(env));
    const names = seatNames(reading);
    if (declared.join() === names.join()) {
      if (reading && !startsReadOnly(toml)) {
        const note = `${O2B_KEY_FULL} is declared without ${READ_ONLY_FLAG}, and the seat is read-only`;
        return { target: TARGET, status: "drift", configPath: path, notes: [cliNote, note] };
      }
      return { target: TARGET, status: "installed", configPath: path, notes: [cliNote] };
    }
    if (declared.length > 0) {
      const note =
        declared.length > names.length
          ? `${declared.join(", ")} are declared, and the seat is read-only`
          : `only ${declared.join(", ")} is declared`;
      return { target: TARGET, status: "drift", configPath: path, notes: [cliNote, note] };
    }
    return { target: TARGET, status: "not-installed", configPath: path, notes: [cliNote] };
  },

  plan(rawPayload: McpPayload, env: InstallEnv): InstallPlan {
    const path = configPath(env);
    // The preview prints the args that will actually be registered, for
    // the reason `_json-mcp.ts` prints them: a plan whose command line
    // differs from the applied one is a plan the operator cannot use to
    // review the change - and the host dimensions this transform adds
    // (`--tool-profile`, `--host-target`) are exactly what a reviewer of
    // a capped host is looking for.
    const payload = codexPayload(rawPayload, env);
    if (activeRunner.available()) {
      const commands = [
        ...SERVER_NAMES.map((name) => `codex mcp remove ${name}`),
        ...serversOf(payload).map(([name, entry]) => `codex ${addArgs(name, entry).join(" ")}`),
      ];
      return {
        target: TARGET,
        steps: [
          {
            kind: "subprocess",
            // Named even though the CLI writes it: this is where the
            // registration lands, and an operator reading a plan is owed
            // the file it will change.
            path,
            preview: `${commands.join("; ")} (persisted to ${path})`,
          },
        ],
        postNotes: [`codex CLI present; CODEX_HOME resolves to ${codexHome(env)}`],
      };
    }
    const tables = Object.entries(codexMcpServers(payload)).map(
      ([name, entry]) => `[mcp_servers.${name}] → ${entry.command} ${entry.args.join(" ")}`,
    );
    const count =
      payload.writer === null ? "one [mcp_servers.*] table" : "two [mcp_servers.*] tables";
    if (payload.writer === null) tables.push(`${O2B_KEY_WRITER} → removed where it is there`);
    return {
      target: TARGET,
      steps: [
        {
          kind: "managed-block",
          path,
          preview: `codex CLI not on PATH; merge the ${count} into ${path}: ` + tables.join("; "),
        },
      ],
      postNotes: [
        "the codex CLI was not detected; using the config.toml merge, which is the same file " +
          "`codex mcp add` would have written",
        "codex loads the MCP servers on its next session start",
      ],
    };
  },

  apply(_plan: InstallPlan, rawPayload: McpPayload, env: InstallEnv, opts: ApplyOpts): ApplyResult {
    assertManifestWritable(env.vault, opts);
    const payload = codexPayload(rawPayload, env);
    const path = configPath(env);
    const current = readHostFile(path);
    const tables = mcpServerTables(current, SERVER_NAMES);
    const stored = readManifest(env.vault).installs[TARGET];
    const entries = writingEntries(env.vault, TARGET, serverTablesVault(tables));
    // The last one is of the brain the tables name, where that is another one.
    const part = tablesPart(tables, payload, entries.at(-1));
    const cli = activeRunner.available();
    const upToDate =
      part.present === part.next &&
      (cli || stored?.operation === "subprocess" || tables === tablesFor(payload));
    // What the tables say does not show a comment, and the CLI would drop it.
    const edited = editedByHand(part, entries) || (!upToDate && haveComment(tables));
    if (!opts.force && tables !== "" && edited) {
      throw new InstallError(
        `${TARGET}: our tables in ${path} were changed by hand after the last ` +
          "install. Refusing to overwrite.",
        TARGET,
        "user-modified-block",
        "re-run with --force to overwrite",
      );
    }

    let viaCli = upToDate && stored ? stored.operation === "subprocess" : cli;
    const copies: string[] = [];
    if (!upToDate && !opts.dryRun) {
      const keep = (copy: string | null): void => {
        if (copy !== null) copies.push(copy);
      };
      // The call of the CLI and our own write are two changes, each with its
      // copy: what the CLI left is not what the user had.
      viaCli = false;
      if (cli) {
        keep(
          withHostCopy(path, () => {
            viaCli = applyViaCli(env, payload, opts.stderr);
          }),
        );
      }
      namingCopies(TARGET, copies, () => {
        const servers = codexMcpServers(payload);
        const names = Object.keys(servers);
        // `codex mcp add` drops the lines of the host,
        // nor does it tell of a removal that failed, which would leave a read-only seat its writer.
        const settle = (text: string): string =>
          payload.writer === null ? removeMcpServers(text, [O2B_KEY_WRITER]) : text;
        if (viaCli) keep(rewriteFile(path, current, names, settle));
        else {
          keep(rewriteFile(path, current, names, (text) => upsertMcpServers(text, servers)));
          opts.stderr.write(`codex: wrote the MCP servers to ${path} (file-fallback mode)\n`);
        }
      });
    }

    // What the CLI laid out is known only from the file it wrote.
    const registered = viaCli ? mcpServerTables(readHostFile(path), SERVER_NAMES) : "";
    const written: ManifestEntry["written"] | "" = viaCli
      ? registered && { [ENTRIES]: writtenHash(entriesText(registered)) }
      : { [TABLES]: writtenHash(tablesFor(payload)) };
    const manifest: ManifestEntry = {
      target: TARGET,
      applied_at: upToDate && stored ? stored.applied_at : env.now.toISOString(),
      operation: viaCli ? "subprocess" : "managed-block",
      config_path: path,
      owned_keys: serversOf(payload).map(([name]) => name),
      ...(viaCli ? {} : { fallback_file: path }),
      ...(written && { written }),
      ...recordedSeat(payload),
    };
    if (!opts.dryRun) namingCopies(TARGET, copies, () => recordEntry(env, manifest));
    return {
      target: TARGET,
      manifest,
      steps_executed: opts.dryRun || upToDate ? 0 : 1,
      ...(copies.length > 0 && { copies }),
    };
  },

  uninstall(env: InstallEnv, opts: ApplyOpts & { fromSnippet?: boolean }): UninstallResult {
    assertManifestWritable(env.vault, opts);
    const stored = readManifest(env.vault).installs[TARGET];
    if (!stored && !opts.fromSnippet) {
      throw new InstallError(
        `${TARGET}: no install manifest entry found`,
        TARGET,
        "manifest-missing",
        `o2b uninstall --target ${TARGET} --apply --force-from-snippet`,
      );
    }
    const removed_keys: string[] = [];
    const removed_paths: string[] = [];
    const skipped: Array<readonly [string, string]> = [];
    const path = configPath(env);
    let copy: string | null = null;
    // A skip is not a failure. "No O2B tables declared" means there was
    // nothing left to remove, which is a completed uninstall; only a
    // removal this build attempted and could not carry out may keep the
    // manifest entry alive. Tracked apart from `skipped` for that reason.
    let failed = false;

    if (stored?.operation === "subprocess" && activeRunner.available()) {
      const before = declaredServers(readHostFile(path));
      if (opts.dryRun) {
        // A dry run must not touch the host's registry; report what the
        // removals would take out.
        removed_keys.push(...before);
      } else {
        copy = withHostCopy(path, () => {
          for (const name of SERVER_NAMES) {
            const result = activeRunner.run(codexHome(env), ["mcp", "remove", name]);
            // The file decides: a name that was never there may be refused or
            // not, and an exit code of 0 is no proof that a table is gone.
            if (!declaredServers(readHostFile(path)).includes(name)) {
              if (before.includes(name)) removed_keys.push(name);
              continue;
            }
            const why = `codex mcp remove exited ${result.exitCode} and left the server`;
            skipped.push([name, why]);
            failed = true;
          }
        });
      }
    } else {
      // Also the repair path for a subprocess install whose CLI has since
      // left the machine: the registration is in a file either way. The
      // file is reported as a touched path, exactly as grok reports its
      // hooks file - an uninstall that changed a file and named none left
      // the operator nothing to check.
      const current = readHostFile(path);
      const next = withoutOurTables(current);
      if (next === null) skipped.push([path, "no O2B tables declared"]);
      else {
        if (!opts.dryRun) {
          copy = replaceHostFile(path, next, { ...HOST_FILE_WRITE, expectBefore: current });
        }
        removed_keys.push(...declaredServers(current));
        removed_paths.push(path);
      }
    }

    // Dropping the manifest entry after a FAILED removal is what makes the
    // retry impossible: the next `o2b uninstall` finds no entry, throws
    // `manifest-missing` and demands `--force-from-snippet` for a server
    // that is still registered. grok already guards this; codex did not.
    const copies = copy === null ? [] : [copy];
    if (!opts.dryRun && !failed) {
      namingCopies(TARGET, copies, () => removeEntry(env.vault, TARGET));
    }
    return {
      target: TARGET,
      removed_keys,
      removed_paths,
      skipped,
      ...(copies.length > 0 && { copies }),
    };
  },

  registeredCommands: commandsInFile,

  readsOnly: (env: InstallEnv): boolean => readsOnly(TARGET, env, () => commandsInFile(env)),

  otherBrain(env: InstallEnv): OtherBrain | undefined {
    const tables = mcpServerTables(readFileOrEmpty(configPath(env)), SERVER_NAMES);
    return otherBrain(env.vault, TARGET, serverTablesVault(tables));
  },

  verify(env: InstallEnv): VerifyResult {
    const stored = readManifest(env.vault).installs[TARGET];
    if (!stored) {
      return {
        target: TARGET,
        status: "not-installed",
        details: ["no install manifest entry"],
        fix_hint: FIX_HINT,
      };
    }
    const path = configPath(env);
    const toml = readFileOrEmpty(path);
    const expected = expectedPayload(env);
    const probe = probeHost(TARGET, env, seatNames(expected.writer === null));
    const wrong = wrongTables(toml, expected);

    if (stored.operation === "subprocess") {
      // The Codex CLI owns these bytes, so the host's own answer is the
      // strongest evidence available and is taken first. That is only
      // sound because the probe is asked about the SAME home this adapter
      // resolved - `probeHost` spawns under `hostProbeEnvironment(env)`,
      // so a relocated `CODEX_HOME` cannot be verified against the
      // operator's ambient `~/.codex`. The file is consulted only where
      // that answer is absent or negative - and it is consulted for
      // PRESENCE, because this build has no published grammar for the
      // layout the CLI writes and will not guess one.
      if (probe.kind === HOST_PROBE_RESULT.answered) {
        // The host tells names only, and an entry that writes has the same
        // name as the one of a read-only seat: there the file is asked too.
        const settled = expected.writer !== null || wrong === null;
        if (!probeRefutes(probe) && settled) {
          return { target: TARGET, status: "ok", details: [handshakeNote(probe)], fix_hint: null };
        }
        const verdict = probeRefutedVerdict({
          target: TARGET,
          label: LABEL,
          artifactMatches: wrong === null,
        });
        return {
          target: TARGET,
          status: verdict.status,
          details: [
            wrong === null
              ? `${path}: ${declaredNote(expected)}, but ${handshakeNote(probe)}`
              : `${path}: ${wrong} (${handshakeNote(probe)})`,
          ],
          fix_hint: verdict.fixHint,
        };
      }
      if (wrong !== null) {
        return {
          target: TARGET,
          status: "drift",
          details: [`${path}: ${wrong} (${handshakeNote(probe)})`],
          fix_hint: FIX_HINT,
        };
      }
      return {
        target: TARGET,
        status: "ok",
        details: [
          `${path}: ${expected.writer === null ? "the one O2B server of a read-only seat" : "both O2B servers"} ` +
            "declared, in the layout the codex CLI wrote " +
            `(${handshakeNote(probe)})`,
        ],
        fix_hint: null,
      };
    }

    // File-fallback mode: this build wrote the bytes, so it compares
    // them. A probe that answers cannot substitute for that - it reports
    // which names are registered and nothing about the command, the
    // arguments or the environment behind them.
    if (!hasMcpServers(toml, codexMcpServers(expected))) {
      return {
        target: TARGET,
        status: "drift",
        details: [
          wrong === null
            ? `${path}: the O2B tables differ from the canonical payload`
            : `${path}: ${wrong}`,
        ],
        fix_hint: FIX_HINT,
      };
    }
    if (probeRefutes(probe)) {
      const verdict = probeRefutedVerdict({
        target: TARGET,
        label: LABEL,
        artifactMatches: true,
      });
      return {
        target: TARGET,
        status: verdict.status,
        details: [`${path}: matches the canonical payload, but ${handshakeNote(probe)}`],
        fix_hint: verdict.fixHint,
      };
    }
    return {
      target: TARGET,
      status: "ok",
      details: [`${path}: ${matchNote(expected, "table")} (${handshakeNote(probe)})`],
      fix_hint: null,
    };
  },

  /**
   * Where this runtime keeps session logs, from the one declaration.
   * `Codex has moved its rollout files between four subdirectories of $CODEX_HOME across releases; all four are declared.`
   */
  sessionPaths(env: InstallEnv): SessionPathsResult | null {
    return sessionPathsFor(TARGET, env);
  },
};

defaultRegistry.register(codexAdapter);
