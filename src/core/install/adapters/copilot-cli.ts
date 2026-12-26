/**
 * GitHub Copilot CLI adapter — subprocess-driven, with JSON-file
 * fallback when `copilot` CLI is missing or its `mcp add` errors out.
 *
 * Primary path:
 *   - `copilot mcp remove <name>` (best-effort; non-zero is ok if the
 *     server wasn't registered)
 *   - `copilot mcp add <name> --command <cmd> --arg <arg> ... [--env K=V ...]`
 *
 * Fallback path:
 *   - JSON-merge into `${XDG_CONFIG_HOME:-$HOME/.config}/github-copilot/mcp.json`.
 *     The exact fallback path is the one Copilot CLI consults at startup
 *     when its CLI is not used to register the server.
 *
 * Servers that are registered already stay on the path they were found on.
 * The file is judged and copied like the file of every JSON host. What the
 * CLI registered it cannot read back, so that is registered anew each time
 * and no copy exists.
 *
 * The subprocess seam is injectable via `setCopilotRunner` so tests
 * can drive both branches deterministically.
 *
 * Two seams, not one, and the split is deliberate: `CopilotRunner` owns
 * the commands that CHANGE this host (`mcp add`, `mcp remove`) and the
 * presence check that decides which path apply takes, while
 * `src/core/install/host-probe.ts` owns the read-only question "what does
 * this host say it has registered". The read is declared once, in
 * `RUNTIME_FACTS[copilot-cli].hostProbe`, so `verify` asks the same
 * question every other probe-bearing target will be asked, in the same
 * words - see the note that used to be blanket in `_json-mcp.ts`.
 */

import { callerEnv } from "../../runtime/index.ts";
import { INSTALL_TARGET_ID, MissingOperationError } from "../../paths/index.ts";
import { join, resolve } from "node:path";

import { HOST_FILE_WRITE, hostFileExists, readHostFile, replaceHostFile } from "../../fs-atomic.ts";
import {
  handshakeNote,
  hostProbeEnvironment,
  HOST_PROBE_RESULT,
  probeHost,
  probeRefutedVerdict,
  probeRefutes,
} from "../host-probe.ts";
import {
  ENTRIES,
  entriesPart,
  isThere,
  mergeMcpServers,
  naming,
  plainEntries,
  removeMcpServers,
  serversIn,
  serversOnDisk,
  O2B_KEY_FULL,
  O2B_KEY_WRITER,
  type EntryForm,
} from "../json-merge.ts";
import {
  READ_ONLY_FLAG,
  expectedPayloadFromEnv,
  payloadForHost,
  matchNote,
  readsOnly,
  recordedSeat,
  seatNames,
  seatNote,
  serversOf,
  startedCommands,
  vaultNamedBy,
} from "../payload-host.ts";
import {
  assertManifestWritable,
  otherBrain,
  partEdited,
  recordEntry,
  readManifest,
  removeEntry,
  writtenHash,
} from "../manifest.ts";
import { defaultRegistry } from "../registry.ts";
import {
  InstallError,
  keptByUser,
  namingCopies,
  type ApplyOpts,
  type ApplyResult,
  type DetectResult,
  type HostPlace,
  type InstallAdapter,
  type InstallEnv,
  type InstallPlan,
  type McpPayload,
  type McpServerEntry,
  type OtherBrain,
  type UninstallResult,
  type VerifyResult,
  type SessionPathsResult,
} from "../types.ts";
import { sessionPathsFor } from "../session-paths.ts";

const TARGET = INSTALL_TARGET_ID.copilotCli;
const LABEL = "GitHub Copilot CLI";
const FIX_HINT = `o2b install --target ${TARGET} --apply`;
const SERVER_NAMES: ReadonlyArray<string> = [O2B_KEY_FULL, O2B_KEY_WRITER];

/**
 * An entry of the file. The keys are those of "Local server configuration
 * fields" that are not ours:
 * https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference
 */
const ENTRY_FORM: EntryForm = {
  hostKeys: [
    "type",
    "tools",
    "cwd",
    "timeout",
    "deferTools",
    "disableToolCache",
    "slowConnectionThresholdMs",
  ],
};

// ---------- Injectable subprocess runner ----------

export interface CopilotRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * What `detect` needs from the host: which O2B names it reports, or that
 * it could not be asked. `verify` does NOT read this - it asks
 * {@link probeHost} directly, so the reason a probe was skipped survives
 * into the verdict instead of collapsing into `ok: false`.
 */
export interface CopilotListResult {
  readonly ok: boolean;
  readonly names: ReadonlyArray<string>;
}

export interface CopilotRunner {
  available(): boolean;
  /**
   * `copilot <args>` against the host `env` describes.
   *
   * The environment is a parameter for the same reason `list` takes one:
   * `mcp add` persists into Copilot's own configuration root, and an
   * `apply` that wrote to the ambient machine while `verify` asked the
   * injected one would report drift against a registration it had just
   * made.
   */
  run(args: ReadonlyArray<string>, env: InstallEnv): CopilotRunResult;
  /**
   * Ask the host named by `env` what it has registered. The environment is
   * a parameter for the reason the probe seam takes one: Copilot derives
   * its own `${XDG_CONFIG_HOME:-$HOME/.config}/github-copilot` root, and a
   * question asked of the ambient process is a question about a different
   * machine than the one `fallbackPath(env)` writes to.
   */
  list(env: InstallEnv): CopilotListResult;
}

const defaultRunner: CopilotRunner = {
  available(): boolean {
    try {
      const r = Bun.spawnSync({
        cmd: ["copilot", "--version"],
        stdout: "pipe",
        stderr: "pipe",
        // The path `run` starts it from, which may have changed since this
        // process began; the session's in the shared MCP process.
        env: { ...callerEnv() },
      });
      return r.exitCode === 0;
    } catch {
      return false;
    }
  },
  run(args, env) {
    const r = Bun.spawnSync({
      cmd: ["copilot", ...args],
      // The machine `env` describes, plus a PATH. `PATH` is not part of
      // "which machine's configuration" - it is how the `copilot`
      // executable was located in the first place, and `available()`
      // above locates it with the ambient one - so an `InstallEnv` that
      // carries no PATH must not make the very binary this runner just
      // confirmed present unspawnable. Everything that decides WHICH
      // configuration root Copilot writes (`HOME`, `XDG_CONFIG_HOME`)
      // comes from `env`, so apply and verify address one machine.
      env: {
        PATH: process.env["PATH"] ?? "",
        ...hostProbeEnvironment(env),
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      exitCode: r.exitCode ?? 1,
      stdout: r.stdout?.toString() ?? "",
      stderr: r.stderr?.toString() ?? "",
    };
  },
  list(env: InstallEnv): CopilotListResult {
    // One implementation of "ask copilot what it has registered", shared
    // with `verify` through the declared `RUNTIME_FACTS` probe rather
    // than spelled a second time here.
    const outcome = probeHost(TARGET, env);
    if (outcome.kind !== HOST_PROBE_RESULT.answered) return { ok: false, names: [] };
    return { ok: true, names: outcome.registered };
  },
};

let activeRunner: CopilotRunner = defaultRunner;

export function setCopilotRunner(r: CopilotRunner): void {
  activeRunner = r;
}

export function resetCopilotRunner(): void {
  activeRunner = defaultRunner;
}

// ---------- helpers ----------

function fallbackPath(env: HostPlace): string {
  const xdg = env.env["XDG_CONFIG_HOME"];
  const base = xdg && xdg.length > 0 ? xdg : join(env.home, ".config");
  return join(base, "github-copilot", "mcp.json");
}

/** Our entries in the file; none when it cannot be read. */
function entriesInFile(env: InstallEnv) {
  const found = serversOnDisk(ENTRY_FORM, fallbackPath(env));
  return "problem" in found ? {} : plainEntries(found.servers, ENTRY_FORM);
}

/**
 * Whether the servers are, or are to be, registered through the CLI. A file
 * that holds them, or that cannot be read, keeps the file path.
 */
function usesCli(env: InstallEnv): boolean {
  if (!activeRunner.available()) return false;
  const recorded = readManifest(env.vault).installs[TARGET]?.operation === "subprocess";
  if (recorded && activeRunner.list(env).names.length > 0) return true;
  const found = serversOnDisk(ENTRY_FORM, fallbackPath(env));
  return "servers" in found && Object.keys(plainEntries(found.servers, ENTRY_FORM)).length === 0;
}

function addArgs(name: string, entry: McpServerEntry): string[] {
  const args = ["mcp", "add", name, "--command", entry.command];
  for (const a of entry.args) args.push("--arg", a);
  if (entry.env) {
    for (const [k, v] of Object.entries(entry.env)) args.push("--env", `${k}=${v}`);
  }
  return args;
}

/** Whether the names the CLI tells are not those of the seat, one of them at least being there. */
const namesDiffer = (listed: ReadonlyArray<string>, reading: boolean): boolean =>
  listed.length > 0 && listed.toSorted().join() !== seatNames(reading).toSorted().join();

function applyViaCli(
  env: InstallEnv,
  payload: McpPayload,
  stderr: NodeJS.WriteStream | NodeJS.WritableStream,
): boolean {
  // best-effort remove
  const removeBoth = (): void => {
    for (const name of SERVER_NAMES) activeRunner.run(["mcp", "remove", name], env);
  };
  removeBoth();
  for (const [name, entry] of serversOf(payload)) {
    const r = activeRunner.run(addArgs(name, entry), env);
    if (r.exitCode !== 0) {
      stderr.write(`copilot mcp add failed for ${name} (exit ${r.exitCode}): ${r.stderr.trim()}\n`);
      // The file gets them all: one left here would outlive its uninstall.
      removeBoth();
      return false;
    }
  }
  stderr.write(
    "copilot-cli: registered through `copilot mcp add`; what was registered before cannot be " +
      "read, so no copy of it was made\n",
  );
  return true;
}

/** Whether this run names the seat or a record of the host does. */
const seatIsTold = (env: InstallEnv): boolean =>
  env.seat !== undefined || readManifest(env.vault).installs[TARGET] !== undefined;

/**
 * Whether the CLI has the server of a read-only seat and no record tells of
 * one. It names what it has and not what it says, and a full server without
 * the writer is what such a seat leaves: a run that says nothing of the seat
 * does not widen it. `listed` is what the CLI named, where the caller asked.
 */
function listsReaderAlone(env: InstallEnv, listed?: ReadonlyArray<string>): boolean {
  if (seatIsTold(env)) return false;
  if (listed === undefined && !activeRunner.available()) return false;
  const names = listed ?? activeRunner.list(env).names;
  return names.includes(O2B_KEY_FULL) && !names.includes(O2B_KEY_WRITER);
}

const readingSeat = (env: InstallEnv, listed?: ReadonlyArray<string>): boolean =>
  readsOnly(TARGET, env, () => startedCommands(entriesInFile(env))) ||
  listsReaderAlone(env, listed);

/** `env` with the seat of the host in it. */
const seated = (env: InstallEnv, listed?: ReadonlyArray<string>): InstallEnv =>
  readingSeat(env, listed) ? { ...env, seat: "read-only" } : env;

/** The payload the check compares with, for the seat of the host. */
const expectedPayload = (env: InstallEnv): McpPayload =>
  expectedPayloadFromEnv(seated(env), TARGET, () => startedCommands(entriesInFile(env)));

/** Whether the file holds entries of ours that an install without --force refuses. */
function fileEdited(env: InstallEnv): boolean {
  const found = serversOnDisk(ENTRY_FORM, fallbackPath(env));
  if ("problem" in found) return false;
  const part = entriesPart(ENTRIES, found.servers, expectedPayload(env), ENTRY_FORM);
  const named = vaultNamedBy(Object.values(plainEntries(found.servers, ENTRY_FORM)));
  return partEdited(env.vault, TARGET, named, part);
}

/**
 * Merge the servers into the file. Refuses entries that were changed by
 * hand unless forced, and writes nothing over ones that are current.
 */
function applyViaFile(env: InstallEnv, payload: McpPayload, opts: ApplyOpts): ApplyResult {
  const path = fallbackPath(env);
  const raw = readHostFile(path);
  const servers = naming(path, () => serversIn(raw));
  const part = entriesPart(ENTRIES, servers, payload, ENTRY_FORM);
  const named = vaultNamedBy(Object.values(plainEntries(servers, ENTRY_FORM)));
  const stored = readManifest(env.vault).installs[TARGET];
  if (!opts.force && partEdited(env.vault, TARGET, named, part)) {
    throw keptByUser(TARGET, stored !== undefined, [path]);
  }
  const merged = mergeMcpServers(raw, payload, ENTRY_FORM);
  const changed = merged !== raw;
  let copy: string | null = null;
  if (changed && !opts.dryRun) {
    copy = replaceHostFile(path, merged, { ...HOST_FILE_WRITE, expectBefore: raw });
    opts.stderr.write(`copilot-cli: wrote MCP config to ${path} (file-fallback mode)\n`);
  }
  return {
    target: TARGET,
    manifest: {
      target: TARGET,
      applied_at: !changed && stored ? stored.applied_at : env.now.toISOString(),
      operation: "json-merge",
      config_path: path,
      fallback_file: path,
      owned_keys: serversOf(payload).map(([name]) => `mcpServers.${name}`),
      written: { [ENTRIES]: writtenHash(part.next) },
      ...recordedSeat(payload),
    },
    steps_executed: opts.dryRun || !changed ? 0 : 1,
    ...(copy !== null && { copies: [copy] }),
  };
}

/**
 * Remove both servers from the host's own registry.
 *
 * `failed` is reported apart from the removed names because the manifest
 * entry may only be dropped when nothing was left behind - see the guard
 * in `uninstall`. `unsure` names a server no record tells of and of which the
 * CLI does not say whether it is still there.
 */
function uninstallViaCli(
  env: InstallEnv,
  owned: ReadonlyArray<string>,
): {
  removed: string[];
  failures: Array<readonly [string, string]>;
  unsure: Array<readonly [string, string]>;
} {
  const removed: string[] = [];
  const failures: Array<readonly [string, string]> = [];
  const unsure: Array<readonly [string, string]> = [];
  for (const name of [O2B_KEY_FULL, O2B_KEY_WRITER]) {
    const r = activeRunner.run(["mcp", "remove", name], env);
    if (r.exitCode === 0) {
      removed.push(name);
      continue;
    }
    // A name that was never registered may be refused, and is no failure.
    const left = activeRunner.list(env);
    if (left.ok ? left.names.includes(name) : owned.includes(name)) {
      failures.push([name, `copilot mcp remove exited ${r.exitCode}`]);
    } else if (!left.ok) {
      const why =
        `copilot mcp remove exited ${r.exitCode}, and the CLI did not say what it has; ` +
        `if it is still there, run \`copilot mcp remove ${name}\``;
      unsure.push([name, why]);
    }
  }
  return { removed, failures, unsure };
}

function uninstallViaFile(
  env: InstallEnv,
  dryRun: boolean,
): { path: string; keys: ReadonlyArray<string>; copy: string | null } {
  const path = fallbackPath(env);
  if (!hostFileExists(path)) return { path, keys: [], copy: null };
  const current = readHostFile(path);
  const next = naming(path, () => removeMcpServers(current));
  const copy = dryRun
    ? null
    : replaceHostFile(path, next, { ...HOST_FILE_WRITE, expectBefore: current });
  const were = next === current ? null : serversIn(current);
  const keys = SERVER_NAMES.filter((name) => were !== null && Object.hasOwn(were, name));
  return { path, keys, copy };
}

// ---------- adapter ----------

export const copilotCliAdapter: InstallAdapter = {
  target: TARGET,
  label: LABEL,
  hostKeys: ENTRY_FORM.hostKeys,
  entriesFile: fallbackPath,

  detect(env: InstallEnv): DetectResult {
    const cliAvailable = activeRunner.available();
    let answered = false;
    if (cliAvailable) {
      const lst = activeRunner.list(env);
      answered = lst.ok;
      if (lst.ok) {
        const names = SERVER_NAMES.filter((name) => lst.names.includes(name));
        if (names.length > 0) {
          const reading = readingSeat(env, names);
          const whole = !namesDiffer(names, reading);
          const [right, wrong] = reading
            ? [
                "the one O2B MCP server of a read-only seat registered",
                `${names.join(", ")} registered, and the seat is read-only`,
              ]
            : ["both O2B MCP servers registered", "only one of the two O2B MCP servers registered"];
          return {
            target: TARGET,
            status: whole ? "installed" : "drift",
            configPath: null,
            notes: [`copilot CLI present; ${whole ? right : wrong}`],
          };
        }
      }
    }
    const fb = fallbackPath(env);
    const found = serversOnDisk(ENTRY_FORM, fb);
    if ("problem" in found) {
      // The CLI has neither and no record names this host: it was never registered.
      const unknown = answered && !(TARGET in readManifest(env.vault).installs);
      const status = unknown ? "not-installed" : "drift";
      return { target: TARGET, status, configPath: fb, notes: [found.problem] };
    }
    const present = SERVER_NAMES.filter((name) => Object.hasOwn(found.servers, name));
    if (present.length > 0) {
      const [hasFull, hasWriter] = SERVER_NAMES.map((name) => present.includes(name));
      const { whole, note } = seatNote(readingSeat(env), hasFull!, hasWriter!, "mcpServers");
      return {
        target: TARGET,
        status: whole ? "installed" : "drift",
        configPath: fb,
        notes: [`file-fallback: ${note}`],
      };
    }
    return {
      target: TARGET,
      status: "not-installed",
      configPath: cliAvailable ? null : fb,
      notes: cliAvailable ? [] : ["copilot CLI not available; will use file fallback"],
    };
  },

  readsOnly: (env: InstallEnv): boolean => readingSeat(env),

  plan(_payload: McpPayload, env: InstallEnv): InstallPlan {
    const reading = readingSeat(env);
    // What stands behind the words of a plan that name no entry.
    const seat = reading
      ? `; one entry, which only reads (${READ_ONLY_FLAG}); ${O2B_KEY_WRITER} → removed where it is there`
      : "";
    const removed = SERVER_NAMES.map((name) => `copilot mcp remove ${name}`);
    const added = seatNames(reading).map(
      (name) => `copilot mcp add ${name} ...${reading ? ` --arg ${READ_ONLY_FLAG} ...` : ""}`,
    );
    const file = serversOnDisk(ENTRY_FORM, fallbackPath(env));
    if ("problem" in file) {
      const preview = `nothing is changed: ${file.problem}`;
      return {
        target: TARGET,
        steps: [{ kind: "json-merge", path: fallbackPath(env), preview }],
        postNotes: activeRunner.available() ? ["copilot CLI present"] : [],
      };
    }
    if (usesCli(env)) {
      return {
        target: TARGET,
        steps: [
          {
            kind: "subprocess",
            path: null,
            preview: [...removed, ...added].join("; "),
          },
        ],
        postNotes: ["copilot CLI present"],
      };
    }
    if (activeRunner.available()) {
      const path = fallbackPath(env);
      return {
        target: TARGET,
        steps: [
          {
            kind: "json-merge",
            path,
            preview: `write to ${path}, where the servers are registered${seat}`,
          },
        ],
        postNotes: ["copilot CLI present"],
      };
    }
    return {
      target: TARGET,
      steps: [
        {
          kind: "json-merge",
          path: fallbackPath(env),
          preview: `copilot CLI not on PATH; write to fallback file ${fallbackPath(env)}${seat}`,
        },
      ],
      postNotes: [
        "copilot CLI was not detected; using file-fallback path",
        "install the copilot CLI for the recommended subprocess-driven flow",
      ],
    };
  },

  apply(_plan: InstallPlan, rawPayload: McpPayload, env: InstallEnv, opts: ApplyOpts): ApplyResult {
    assertManifestWritable(env.vault, opts);
    // Same transform `verify` re-computes below, so a fresh install
    // compares against the bytes it just registered.
    // Asked once: what chose the seat is what the warning below speaks of.
    const asked = seatIsTold(env) || !activeRunner.available() ? null : activeRunner.list(env);
    const payload = payloadForHost(TARGET, rawPayload, seated(env, asked?.names), () =>
      startedCommands(entriesInFile(env)),
    );
    let result: ApplyResult | null = null;
    const viaCli = usesCli(env);
    if (viaCli) {
      const stored = readManifest(env.vault).installs[TARGET];
      const recorded = stored?.operation === "subprocess";
      // The CLI names what it has and not what it says: other names than an
      // install of the recorded seat left are the only change by hand that
      // can be seen.
      const listed = recorded && !opts.force ? activeRunner.list(env).names : [];
      if (namesDiffer(listed, stored?.read_only === true)) {
        throw keptByUser(TARGET, recorded, ["the registry of the copilot CLI"]);
      }
      // The CLI takes away what it has before it registers anew, and the file
      // is the way out when it refuses: one of no use stops the run before
      // that. What stands in its entries is judged when they are written.
      const path = fallbackPath(env);
      naming(path, () => serversIn(readHostFile(path)));
      if (payload.writer !== null && asked?.ok === false) {
        opts.stderr.write(
          "copilot-cli: the CLI did not say what it has registered; this host gets the server " +
            "that writes too. For one that may only read, install again with --read-only\n",
        );
      }
      if (opts.dryRun || applyViaCli(env, payload, opts.stderr)) {
        result = {
          target: TARGET,
          manifest: {
            target: TARGET,
            applied_at: env.now.toISOString(),
            operation: "subprocess",
            config_path: null,
            fallback_file: null,
            ...recordedSeat(payload),
          },
          steps_executed: opts.dryRun ? 0 : 1,
        };
      }
    }
    try {
      result ??= applyViaFile(env, payload, opts);
    } catch (exc) {
      if (!viaCli || exc instanceof MissingOperationError) throw exc;
      const { message, kind, hint, copies } =
        exc instanceof InstallError
          ? exc
          : new InstallError((exc as Error).message, TARGET, "other");
      const lost = "The copilot CLI refused to register our servers, so it has none of them now.";
      // An uninstall goes by the record, which names the CLI, and leaves the file as it is.
      const way =
        kind === "user-modified-block"
          ? `re-run with --force to overwrite, or take our entries out of ${fallbackPath(env)} first`
          : hint;
      throw new InstallError(`${message} ${lost}`, TARGET, kind, way, copies);
    }
    const { manifest, copies = [] } = result;
    if (!opts.dryRun) namingCopies(TARGET, copies, () => recordEntry(env, manifest));
    if (!activeRunner.available() || payload.writer !== null || opts.dryRun) return result;
    // The CLI may keep a server it was told to remove, also where the file got
    // ours in the end, and this seat has no writer.
    const left = activeRunner.list(env);
    if (!left.ok) {
      opts.stderr.write(
        "copilot-cli: the CLI did not say what it has registered. This host can still write if " +
          `it has ${O2B_KEY_WRITER}: \`copilot mcp remove ${O2B_KEY_WRITER}\` takes it away\n`,
      );
    }
    if (left.names.includes(O2B_KEY_WRITER)) {
      throw new InstallError(
        `the copilot CLI still has ${O2B_KEY_WRITER}, so this host can write`,
        TARGET,
        "other",
        `run \`copilot mcp remove ${O2B_KEY_WRITER}\` and install again`,
        copies,
      );
    }
    return result;
  },

  uninstall(env: InstallEnv, opts: ApplyOpts & { fromSnippet?: boolean }): UninstallResult {
    assertManifestWritable(env.vault, opts);
    const stored = readManifest(env.vault).installs[TARGET];
    const removed_keys: string[] = [];
    const removed_paths: string[] = [];
    const skipped: Array<readonly [string, string]> = [];
    const copies: string[] = [];

    if (!stored && !opts.fromSnippet) {
      throw new InstallError(
        "copilot-cli: no install manifest entry found",
        TARGET,
        "manifest-missing",
        "o2b uninstall --target copilot-cli --apply --force-from-snippet",
      );
    }

    // A skip is not a failure: an unchanged fallback file means there was
    // nothing left to remove. Only a removal this build attempted and
    // could not carry out may keep the manifest entry alive.
    let failed = false;
    const viaCli = stored?.operation === "subprocess";
    const owned = seatNames(stored?.read_only === true);
    if (viaCli) {
      if (opts.dryRun) {
        // Dry-run must not touch the runtime's MCP registry. Simulate
        // the removals so the operator sees what would happen.
        removed_keys.push(...owned);
      } else {
        const { removed, failures, unsure } = uninstallViaCli(env, owned);
        for (const r of removed) removed_keys.push(r);
        for (const f of [...failures, ...unsure]) skipped.push(f);
        failed = failures.length > 0;
      }
    } else {
      const { path, keys, copy } = uninstallViaFile(env, opts.dryRun);
      if (copy !== null) copies.push(copy);
      removed_keys.push(...keys.map((name) => `mcpServers.${name}`));
      if (keys.length === 0) skipped.push([path, "fallback file unchanged"]);
      const recorded = stored?.fallback_file ?? stored?.config_path;
      if (recorded && resolve(recorded) !== resolve(path)) {
        skipped.push([
          recorded,
          "recorded, but not the file Copilot CLI reads here; left as it is",
        ]);
      }
    }
    // Dropping the manifest entry after a FAILED removal makes the retry
    // impossible: the next `o2b uninstall` finds no entry, throws
    // `manifest-missing` and demands `--force-from-snippet` for a server
    // the host still has. grok already guards this; this adapter did not.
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

  /** Only of the file: the CLI lists names, not what it starts. */
  otherBrain(env: InstallEnv): OtherBrain | undefined {
    return otherBrain(env.vault, TARGET, vaultNamedBy(Object.values(entriesInFile(env))));
  },

  registeredCommands(env: InstallEnv) {
    return startedCommands(entriesInFile(env));
  },

  verify(env: InstallEnv): VerifyResult {
    const stored = readManifest(env.vault).installs[TARGET];
    if (!stored) {
      return {
        target: TARGET,
        status: "not-installed",
        details: ["no install manifest entry"],
        fix_hint: null,
      };
    }
    // The host's own answer, or the named reason there is none. Asked
    // before the branch because BOTH modes are owed it: the subprocess
    // mode has nothing else to compare, and the file mode has a
    // comparison that cannot establish the host ever loaded the file.
    const expected = expectedPayload(env);
    const reading = expected.writer === null;
    const probe = probeHost(TARGET, env, seatNames(reading));
    if (stored.operation === "subprocess") {
      // In this mode the host CLI IS the registry - there is no file to
      // fall back on - so a probe that could not run leaves nothing
      // verified, and says which of the two obstacles it hit.
      if (probe.kind !== HOST_PROBE_RESULT.answered) {
        return {
          target: TARGET,
          status: "mcp-unreachable",
          details: [handshakeNote(probe)],
          fix_hint:
            "put the copilot CLI on PATH and authenticate it - in subprocess mode it holds the " +
            "only record of this registration",
        };
      }
      if (!probeRefutes(probe)) {
        return {
          target: TARGET,
          status: "ok",
          details: [handshakeNote(probe)],
          fix_hint: null,
        };
      }
      // Subprocess mode leaves no artifact, so `artifactMatches` is false
      // and the shared rule returns DRIFT rather than unreachable: the
      // host was reached, the host IS the record, and it reported the
      // registration itself as incomplete. Re-applying is what repairs it.
      const verdict = probeRefutedVerdict({
        target: TARGET,
        label: LABEL,
        artifactMatches: false,
      });
      return {
        target: TARGET,
        status: verdict.status,
        details: [handshakeNote(probe)],
        // Other names than those of the seat are an edit to `apply`; with none left it goes by the file.
        fix_hint:
          namesDiffer(probe.registered, stored.read_only === true) || fileEdited(env)
            ? `${FIX_HINT} --force`
            : verdict.fixHint,
      };
    }
    // file-fallback path
    const path = fallbackPath(env);
    const drift = (detail: string, edited = false): VerifyResult => ({
      target: TARGET,
      status: "drift",
      details: [detail],
      fix_hint: edited ? `${FIX_HINT} --force` : FIX_HINT,
    });
    if (!isThere(path)) return drift(`fallback file missing: ${path}`);
    const found = serversOnDisk(ENTRY_FORM, path);
    if ("problem" in found) return drift(found.problem);
    const part = entriesPart(ENTRIES, found.servers, expected, ENTRY_FORM);
    const edited = fileEdited(env);
    if (!seatNames(reading).every((name) => Object.hasOwn(found.servers, name))) {
      return drift(`${path}: missing O2B keys`, edited);
    }
    if (part.present !== part.next) {
      return drift(`${path}: O2B keys differ from canonical payload`, edited);
    }
    // The file is right. Whether the host READ it is the probe's
    // question, and a host that answers and does not list the servers
    // has not loaded the file the operator just verified.
    if (probeRefutes(probe)) {
      const verdict = probeRefutedVerdict({ target: TARGET, label: LABEL, artifactMatches: true });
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
      details: [
        `${path}: ${reading ? matchNote(expected, "key") : "both keys present"} ` +
          `(${handshakeNote(probe)})`,
      ],
      fix_hint: null,
    };
  },

  /**
   * Where this runtime keeps session logs, from the one declaration.
   * `GitHub Copilot CLI keeps no transcript store this build can locate, so the declaration is empty and the answer is null.`
   */
  sessionPaths(env: InstallEnv): SessionPathsResult | null {
    return sessionPathsFor(TARGET, env);
  },
};

defaultRegistry.register(copilotCliAdapter);
