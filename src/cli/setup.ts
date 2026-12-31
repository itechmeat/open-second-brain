import { createInterface } from "node:readline/promises";
import { refuseBroadVault, searchConfigOperations } from "./helpers.ts";
import { posix, resolve, win32 } from "node:path";

import { configuredVaultKey, defaultConfigPath, discoverConfig } from "../core/config.ts";
import { configuredStore } from "../core/store/read/store-entities.ts";
import { MissingOperationError } from "../core/paths/index.ts";
import { runDoctorSelftest } from "../core/install/doctor-selftest.ts";
import { buildInstallEnv, openInstallBlockReader } from "../core/install/env.ts";
import { assertNotRunnerCache, installOrigin } from "../core/install/origin.ts";
import { HOST_KINDS } from "../core/install/host-kinds.ts";
import { manifestPath, readManifest } from "../core/install/manifest.ts";
import { defaultRegistry } from "../core/install/registry.ts";
import { buildPayload } from "../core/install/payload.ts";
import { payloadAsWritten, serversOf } from "../core/install/payload-host.ts";
import { grokMcpServers } from "../core/install/grok-asset.ts";
import { isInstallTargetId } from "../core/paths/index.ts";
import { resolveConfiguredStoreRoot } from "../core/store/store-paths.ts";
import { hasLegacyTree } from "../core/store/store-only.ts";
import { InstallError, InstallRecordError } from "../core/install/types.ts";
import type {
  ApplyResult,
  ConnectionResult,
  ExpectedTools,
  InstallAdapter,
  InstallEnv,
  McpPayload,
  VerifyResult,
} from "../core/install/index.ts";
import { CliError, parseFlags } from "./argparse.ts";
import {
  INSTALL_EXIT,
  seatChoice,
  seatRefusal,
  triedNow,
  UsageError,
  type SeatChoice,
} from "./install/install.ts";
import { connectionFailed, connectionWord, seatField, type Seated } from "./install/render.ts";
import { copyLines } from "./output.ts";
import { launchPrice } from "./tool-profile-price.ts";
import { cmdInitInteractive } from "./install/init-interactive.ts";
import { restrictToOwner } from "../core/runtime/index.ts";
import { processDirsEnv } from "../core/runtime/index.ts";

/**
 * The dispatcher operations the setup verbs call, handed over by the
 * dispatcher (which holds them statically). Setup runs no part of the
 * dispatcher itself, so it reaches these operations through this
 * bundle instead of importing the dispatcher back.
 */
export interface SetupHive {
  readonly cmdInit: (argv: string[]) => Promise<number>;
  readonly runMcpProbe: (args: {
    vault: string | undefined;
    config: string;
    scope: import("../core/serving/index.ts").ToolScope;
    readOnly?: boolean;
    serverName: string;
    json: boolean;
    capabilityWindow: import("../core/serving/index.ts").RuntimeCapabilityWindow | undefined;
    hostTarget: import("../core/paths/index.ts").InstallTargetId | undefined;
  }) => Promise<number>;
  /** The tools a server of this version lists for given arguments. */
  readonly expectedTools: ExpectedTools;
  readonly runMain: (command: string[]) => Promise<number>;
}

interface SetupStep {
  readonly name: string;
  readonly outcome: string;
  readonly output?: string;
}

interface SetupReport extends Seated {
  readonly target: string;
  readonly steps: ReadonlyArray<SetupStep>;
  readonly writtenPaths: ReadonlyArray<string>;
  /** The copies of the files of the host as they were before; absent when none was changed. */
  readonly copies?: ReadonlyArray<string>;
  readonly registeredCommand: {
    readonly command: string;
    readonly args: ReadonlyArray<string>;
  } | null;
  /** What the profile of the registered command costs; absent when it costs nothing. */
  readonly note?: string;
  readonly verification: ReadonlyArray<{
    readonly name: string;
    readonly status: string;
    readonly details?: ReadonlyArray<string>;
  }>;
  readonly remainingActions: ReadonlyArray<string>;
}

export async function captureStdout<T>(
  operation: () => T | Promise<T>,
): Promise<{ value: T; output: string }> {
  const original = process.stdout.write;
  const chunks: string[] = [];
  const capture = function (
    this: NodeJS.WriteStream,
    chunk: string | Uint8Array,
    encodingOrCallback?: BufferEncoding | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void,
  ): boolean {
    const encoding = typeof encodingOrCallback === "string" ? encodingOrCallback : "utf8";
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString(encoding));
    const done = typeof encodingOrCallback === "function" ? encodingOrCallback : callback;
    done?.();
    return true;
  };
  process.stdout.write = capture as typeof process.stdout.write;
  try {
    const value = await operation();
    return { value, output: chunks.join("") };
  } finally {
    process.stdout.write = original;
  }
}

function usage(message: string, json = false, target = ""): number {
  return refused(INSTALL_EXIT.usage, message, json, target);
}

/** Ends a run that changed nothing: the reason, and the report of it with `--json`. */
function refused(code: number, message: string, json: boolean, target: string): number {
  process.stderr.write(`error: ${message}\n`);
  if (json) {
    process.stdout.write(
      JSON.stringify(
        {
          target,
          steps: [{ name: "validation", outcome: "failed", output: message }],
          writtenPaths: [],
          registeredCommand: null,
          verification: [],
          remainingActions: [],
        },
        null,
        2,
      ) + "\n",
    );
  }
  return code;
}

function payloadFor(target: string, env: InstallEnv): McpPayload {
  return buildPayload({
    vault: env.vault,
    agent_name: env.env["VAULT_AGENT_NAME"] ?? null,
    timezone: env.env["VAULT_TIMEZONE"] ?? null,
    origin: env.origin,
    configPath: env.env["OPEN_SECOND_BRAIN_CONFIG"],
  });
}

export function setupVaultForPayload(
  explicitVault: string | undefined,
  configuredVault: string | null,
  platform: string = process.platform,
): string {
  const path = platform === "win32" ? win32 : posix;
  if (
    explicitVault !== undefined &&
    configuredVault !== null &&
    path.resolve(explicitVault) === path.resolve(configuredVault)
  ) {
    return path.isAbsolute(configuredVault) ? configuredVault : path.resolve(configuredVault);
  }
  return explicitVault !== undefined ? path.resolve(explicitVault) : (configuredVault ?? "");
}

function snippet(payload: McpPayload): string {
  return `${JSON.stringify({ mcpServers: Object.fromEntries(serversOf(payload)) }, null, 2)}\n`;
}

function verifyCode(result: VerifyResult): number {
  switch (result.status) {
    case "ok":
      return INSTALL_EXIT.ok;
    case "drift":
      return INSTALL_EXIT.drift;
    case "mcp-unreachable":
      return INSTALL_EXIT.mcpUnreachable;
    case "not-installed":
      return INSTALL_EXIT.drift;
  }
}

function pathsFromApply(result: ApplyResult, env: InstallEnv): string[] {
  return [
    ...new Set([
      ...(result.manifest.config_path ? [result.manifest.config_path] : []),
      ...(result.manifest.owned_paths ?? []),
      manifestPath(env.vault),
    ]),
  ];
}

/** The registered command, with what its profile costs where it costs something. */
function commandFields(
  registeredCommand: SetupReport["registeredCommand"],
): Pick<SetupReport, "registeredCommand" | "note"> {
  const note = launchPrice(registeredCommand?.args ?? []);
  return { registeredCommand, ...(note === null ? {} : { note }) };
}

function textReport(report: SetupReport): string {
  const lines = [`Open Second Brain setup for ${report.target}`];
  if (report.read_only === true) lines.push("seat: read-only");
  for (const step of report.steps) {
    lines.push(`${step.name}: ${step.outcome}`);
    if (step.output) lines.push(step.output.trimEnd());
  }
  if (report.registeredCommand) {
    lines.push(
      `registered command: ${report.registeredCommand.command} ${report.registeredCommand.args.join(" ")}`,
    );
    if (report.note !== undefined) lines.push(report.note);
  }
  for (const verification of report.verification) {
    lines.push(`verified ${verification.name}: ${verification.status}`);
  }
  for (const path of report.writtenPaths) lines.push(`wrote: ${path}`);
  lines.push(...copyLines(report.copies));
  for (const action of report.remainingActions) lines.push(`remaining: ${action}`);
  return lines.join("\n") + "\n";
}

async function askConsent(): Promise<boolean> {
  const interface_ = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (
      (await interface_.question("Proceed with Open Second Brain setup? [y/N] "))
        .trim()
        .toLowerCase() === "y"
    );
  } finally {
    interface_.close();
  }
}

export async function cmdSetup(argv: string[], hive: SetupHive): Promise<number> {
  const wantsJson = argv.includes("--json");
  let parsed: ReturnType<typeof parseFlags>;
  let seat: SeatChoice | null;
  try {
    parsed = parseFlags(argv, {
      target: { type: "string" },
      vault: { type: "string" },
      "no-vault": { type: "boolean" },
      "agent-name": { type: "string" },
      timezone: { type: "string" },
      config: { type: "string" },
      apply: { type: "boolean" },
      yes: { type: "boolean" },
      "read-only": { type: "boolean" },
      "allow-writes": { type: "boolean" },
      json: { type: "boolean" },
    });
    seat = seatChoice(parsed.flags);
  } catch (error) {
    const named = error instanceof CliError || error instanceof UsageError;
    return usage(named ? error.message : String(error), wantsJson);
  }
  const flags = parsed.flags;
  const json = flags["json"] === true;
  if (parsed.positional.length) return usage(`unexpected argument: ${parsed.positional[0]}`, json);
  const target = flags["target"] as string | undefined;
  if (seat !== null && !target) return usage(seatRefusal(seat, target, undefined)!, json);
  if (!target) {
    if (process.stdin.isTTY)
      return cmdInitInteractive(
        flags["config"] ? ["--config", flags["config"] as string] : [],
        hive.runMain,
      );
    return usage("--target is required without an interactive terminal", json);
  }
  const kind = Object.hasOwn(HOST_KINDS, target)
    ? HOST_KINDS[target as keyof typeof HOST_KINDS]
    : undefined;
  if (!kind)
    return usage(
      `unknown --target: ${target}. Available: ${Object.keys(HOST_KINDS).join(", ")}`,
      json,
      target,
    );
  const adapter: InstallAdapter | undefined = isInstallTargetId(target)
    ? defaultRegistry.get(target)
    : undefined;
  const refusal = seat === null ? null : seatRefusal(seat, target, adapter);
  if (refusal !== null) return usage(refusal, json, target);
  const configPath = resolve((flags["config"] as string | undefined) ?? defaultConfigPath());
  const explicitVault = flags["vault"] as string | undefined;
  const noVault = flags["no-vault"] === true;
  if (explicitVault !== undefined && noVault)
    return usage("--vault and --no-vault cannot be used together", json, target);
  try {
    refuseBroadVault(explicitVault, configPath);
  } catch (error) {
    return usage((error as Error).message, json, target);
  }

  let configuredVault: string | null;
  let config: ReturnType<typeof discoverConfig>;
  try {
    config = discoverConfig(configPath);
    configuredVault = configuredVaultKey(configPath);
    assertNotRunnerCache(installOrigin());
  } catch (error) {
    return usage((error as Error).message, json, target);
  }
  if (
    explicitVault !== undefined &&
    configuredVault &&
    resolve(explicitVault) !== resolve(configuredVault)
  ) {
    return usage(
      `--vault ${explicitVault} contradicts configured vault ${configuredVault}; use o2b init --vault <path> to change it`,
      json,
      target,
    );
  }
  if (noVault && configuredVault)
    return usage(
      `--no-vault contradicts configured vault ${configuredVault}; use o2b init to change it`,
      json,
      target,
    );

  if (target === "aider" && explicitVault === undefined && !configuredVault)
    return usage(
      "Aider reads its context from a file in the vault; pass --vault <path>",
      json,
      target,
    );

  const agentName = flags["agent-name"] as string | undefined;
  const timezone = flags["timezone"] as string | undefined;
  const identityConfigured = Boolean(config.data["agent_name"] && config.data["timezone"]);
  const brainReady =
    configuredStore(configPath) !== null ||
    (configuredVault !== null && hasLegacyTree(configuredVault));
  const machineConfigured = identityConfigured && brainReady;
  if (identityConfigured) {
    if (agentName !== undefined && agentName !== config.data["agent_name"])
      return usage(
        "--agent-name differs from the configured value; use `o2b init --agent-name <name>` to change it",
        json,
        target,
      );
    if (timezone !== undefined && timezone !== config.data["timezone"])
      return usage(
        "--timezone differs from the configured value; use `o2b init --timezone <timezone>` to change it",
        json,
        target,
      );
    if (explicitVault !== undefined && !configuredVault)
      return usage(
        "--vault cannot add a vault to an already configured machine; use `o2b init --vault <path>` to change it",
        json,
        target,
      );
  }
  const missing: string[] = [];
  if (!machineConfigured) {
    if (!identityConfigured && explicitVault === undefined && !noVault && !configuredVault)
      missing.push("--vault or --no-vault");
    if (!agentName && !config.data["agent_name"]) missing.push("--agent-name");
    if (!timezone && !config.data["timezone"]) missing.push("--timezone");
  }
  const apply = flags["apply"] === true;
  const yes = flags["yes"] === true;
  if (apply && missing.length) return usage(`missing required choice ${missing[0]}`, json, target);
  if (apply && !yes && !process.stdin.isTTY) {
    process.stderr.write("error: --apply requires --yes without an interactive terminal\n");
    if (json) {
      process.stdout.write(
        JSON.stringify(
          {
            target,
            steps: [
              {
                name: "consent",
                outcome: "refused",
                output: "--apply requires --yes without an interactive terminal",
              },
            ],
            writtenPaths: [],
            registeredCommand: null,
            verification: [],
            remainingActions: [],
          },
          null,
          2,
        ) + "\n",
      );
    }
    return INSTALL_EXIT.consentRefused;
  }
  if (apply && !yes && !(await askConsent())) {
    if (json)
      process.stdout.write(
        JSON.stringify(
          {
            target,
            steps: [{ name: "consent", outcome: "refused" }],
            writtenPaths: [],
            registeredCommand: null,
            verification: [],
            remainingActions: [],
          },
          null,
          2,
        ) + "\n",
      );
    return INSTALL_EXIT.consentRefused;
  }

  const selectedVault = setupVaultForPayload(explicitVault, configuredVault);
  const environmentWithChoices = {
    ...process.env,
    ...(agentName ? { VAULT_AGENT_NAME: agentName } : {}),
    ...(timezone ? { VAULT_TIMEZONE: timezone } : {}),
  };
  const loadInstallBlockSafe = await openInstallBlockReader();
  const envFor = (vault: string): InstallEnv => ({
    ...buildInstallEnv({ vault, configPath, env: environmentWithChoices, loadInstallBlockSafe }),
    ...(seat && { seat: seat.seat }),
  });
  let env = envFor(selectedVault);
  // Asked before anything is written: a damaged record ends the run here.
  try {
    if (adapter !== undefined) readManifest(env.vault);
  } catch (error) {
    if (!(error instanceof InstallRecordError)) throw error;
    return refused(INSTALL_EXIT.runtimeError, error.message, json, target);
  }
  let payload = payloadFor(target, env);
  const steps: SetupStep[] = [];
  const writtenPaths: string[] = [];
  let copies: ReadonlyArray<string> | undefined;
  const verification: Array<{ name: string; status: string; details?: ReadonlyArray<string> }> = [];
  const remainingActions: string[] = [];
  let wrote = false;
  let exitCode: number = INSTALL_EXIT.ok;
  /** The entries of `current` the program gets, as its seat and the program itself ask for them. */
  const writtenFor = (current: McpPayload): McpPayload =>
    isInstallTargetId(target)
      ? payloadAsWritten(target, current, env, () => adapter?.registeredCommands?.(env) ?? [])
      : current;
  const registeredCommandFor = (current: McpPayload) => {
    const writtenPayload = writtenFor(current);
    const grokCommand =
      target === "grok" ? grokMcpServers(writtenPayload)["open-second-brain"] : undefined;
    return kind.kind === "adapter" && target !== "aider" && target !== "pi"
      ? {
          command: grokCommand?.command ?? writtenPayload.full.command,
          args: grokCommand?.args ?? writtenPayload.full.args,
        }
      : null;
  };

  if (!apply) {
    const registeredCommand = registeredCommandFor(payload);
    steps.push({
      name: "machine and brain",
      outcome: machineConfigured
        ? "already configured"
        : "would configure and initialize the brain store",
    });
    if (kind.kind === "adapter" && adapter) {
      const plan = adapter.plan(payload, env);
      steps.push({ name: "host", outcome: "plan", output: JSON.stringify(plan, null, 2) });
    } else if (kind.kind === "plugin") {
      steps.push({ name: "host", outcome: "manual step", output: kind.step });
      remainingActions.push(kind.step);
    } else {
      steps.push({ name: "host", outcome: "manual merge", output: snippet(writtenFor(payload)) });
      remainingActions.push("merge the printed MCP configuration into the host configuration");
    }
    if (missing.length)
      steps.push({ name: "choices", outcome: `apply needs ${missing.join(", ")}` });
    const report: SetupReport = {
      target,
      ...(adapter && seatField(adapter, env)),
      steps,
      writtenPaths,
      ...commandFields(registeredCommand),
      verification,
      remainingActions,
    };
    process.stdout.write(json ? JSON.stringify(report, null, 2) + "\n" : textReport(report));
    return INSTALL_EXIT.ok;
  }

  if (!machineConfigured) {
    const initArgs = [
      ...(explicitVault !== undefined ? ["--vault", explicitVault] : []),
      "--agent-name",
      agentName ?? config.data["agent_name"]!,
      "--timezone",
      timezone ?? config.data["timezone"]!,
      "--config",
      configPath,
    ];
    const init = await captureStdout(() => hive.cmdInit(initArgs));
    steps.push({
      name: "machine and brain",
      outcome: init.value === 0 ? "configured" : "failed",
      ...(init.output ? { output: init.output } : {}),
    });
    if (init.value !== 0) exitCode = INSTALL_EXIT.runtimeError;
    else {
      wrote = true;
      writtenPaths.push(configPath, resolveConfiguredStoreRoot(configPath).root);
      env = envFor(configuredVaultKey(configPath) ?? "");
      payload = payloadFor(target, env);
    }
  } else {
    steps.push({ name: "machine and brain", outcome: "already configured" });
  }

  const registeredCommand = registeredCommandFor(payload);

  if (exitCode === INSTALL_EXIT.ok && kind.kind === "adapter" && adapter) {
    const before = adapter.verify(env);
    // A seat this run chooses is recorded, also where the entries are right by now.
    const recorded = readManifest(env.vault).installs[target];
    const settled =
      seat === null ||
      (recorded !== undefined && (recorded.read_only === true) === (seat.seat === "read-only"));
    if (before.status === "ok" && settled) {
      steps.push({ name: "host", outcome: "already connected" });
    } else {
      try {
        const plan = adapter.plan(payload, env);
        wrote = true;
        const applied = await captureStdout(() =>
          adapter.apply(plan, payload, env, {
            dryRun: false,
            force: false,
            stdout: process.stdout,
            stderr: process.stderr,
          }),
        );
        writtenPaths.push(...pathsFromApply(applied.value, env));
        copies = applied.value.copies;
        steps.push({
          name: "host",
          outcome: "connected",
          ...(applied.output ? { output: applied.output } : {}),
        });
      } catch (error) {
        if (error instanceof MissingOperationError) throw error;
        if (error instanceof InstallError) copies = error.copies;
        steps.push({ name: "host", outcome: "failed", output: (error as Error).message });
        exitCode =
          error instanceof InstallError && error.kind === "user-modified-block"
            ? INSTALL_EXIT.userModifiedBlock
            : INSTALL_EXIT.runtimeError;
      }
    }
    if (exitCode === INSTALL_EXIT.ok) {
      const checked = adapter.verify(env);
      verification.push({ name: target, status: checked.status, details: checked.details });
      steps.push({ name: "host verification", outcome: checked.status });
      if (checked.status !== "ok") exitCode = verifyCode(checked);
    }
  } else if (exitCode === INSTALL_EXIT.ok && kind.kind === "plugin") {
    steps.push({ name: "host", outcome: "manual step", output: kind.step });
    remainingActions.push(kind.step);
    exitCode = 7;
  } else if (exitCode === INSTALL_EXIT.ok) {
    steps.push({ name: "host", outcome: "manual merge", output: snippet(writtenFor(payload)) });
    remainingActions.push("merge the printed MCP configuration into the host configuration");
    exitCode = 7;
  }

  /** Add the outcome of a connection to the report; one that failed decides the exit code. */
  const tell = (connection: ConnectionResult) => {
    const { entry, detail } = connection;
    const name = entry === null ? "connection" : `connection ${entry}`;
    const word = connectionWord(connection);
    verification.push({ name, status: word === "passed" ? "ok" : word, details: [detail] });
    steps.push({ name, outcome: word, output: detail });
    if (connectionFailed(connection) && exitCode === INSTALL_EXIT.ok) {
      exitCode = INSTALL_EXIT.mcpUnreachable;
    }
  };
  /** Ask a server inside this process for its tools, where no start of a host tells it. */
  const askHere = async () => {
    const probe = await captureStdout(() =>
      hive.runMcpProbe({
        vault: undefined,
        config: configPath,
        scope: "full",
        readOnly: adapter?.readsOnly?.(env) === true,
        serverName: "open-second-brain",
        json: false,
        capabilityWindow: undefined,
        hostTarget: isInstallTargetId(target) ? target : undefined,
      }),
    );
    verification.push({ name: "MCP probe", status: probe.value === 0 ? "ok" : "failed" });
    steps.push({
      name: "MCP probe",
      outcome: probe.value === 0 ? "passed" : "failed",
      ...(probe.output ? { output: probe.output } : {}),
    });
    if (probe.value !== 0 && exitCode === INSTALL_EXIT.ok) exitCode = INSTALL_EXIT.runtimeError;
  };
  if (exitCode !== INSTALL_EXIT.runtimeError && adapter !== undefined && kind.kind === "adapter") {
    const connections = await triedNow(env, [target], hive.expectedTools);
    connections.forEach(tell);
    if (connections.every(({ status }) => status === "not-checked")) await askHere();
  } else if (exitCode !== INSTALL_EXIT.runtimeError) {
    await askHere();
    // The server was asked inside this process; what the host starts was not.
    const detail = "the host keeps its registration in no file Open Second Brain writes";
    tell({ target, entry: null, status: "not-checked", detail });
  }

  if (wrote) {
    // Everything is written by now: a load that fails is a failed step of
    // the report, never the loss of the report.
    let selftest: Pick<Awaited<ReturnType<typeof runDoctorSelftest>>, "ok"> & {
      readonly stages: ReadonlyArray<{
        readonly name: string;
        readonly ok: boolean;
        readonly message: string;
      }>;
    };
    try {
      selftest = await runDoctorSelftest({
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        searchOperations: await searchConfigOperations(defaultConfigPath()),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      selftest = { ok: false, stages: [{ name: "load", ok: false, message }] };
    }
    const failedStages = selftest.stages
      .filter((stage) => !stage.ok)
      .map((stage) => `${stage.name}: ${stage.message}`);
    verification.push({
      name: "store self-test",
      status: selftest.ok ? "ok" : "failed",
      ...(failedStages.length ? { details: failedStages } : {}),
    });
    steps.push({
      name: "store self-test",
      outcome: selftest.ok ? "passed" : "failed",
      ...(failedStages.length ? { output: failedStages.join("\n") } : {}),
    });
    if (!selftest.ok && exitCode === INSTALL_EXIT.ok) exitCode = INSTALL_EXIT.runtimeError;
  } else {
    steps.push({ name: "store self-test", outcome: "self-test skipped (no writes)" });
  }

  const report: SetupReport = {
    target,
    ...(adapter && seatField(adapter, env)),
    steps,
    writtenPaths: [...new Set(writtenPaths)],
    ...(copies && copies.length > 0 && { copies }),
    ...commandFields(registeredCommand),
    verification,
    remainingActions,
  };
  process.stdout.write(json ? JSON.stringify(report, null, 2) + "\n" : textReport(report));
  return exitCode;
}
