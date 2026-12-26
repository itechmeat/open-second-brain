/**
 * Install-owned custom maintenance lane tasks.
 *
 * An install can put its own upkeep under the lane's window, busy,
 * pressure, lease and streak gates by declaring a shell command in the
 * MACHINE config file, as flat keys:
 *
 *   maintenance_custom_tasks: true                  # master switch, default off
 *   maintenance_custom_<name>: <command>
 *   maintenance_custom_<name>_cwd: /absolute/dir    # optional, default the home directory
 *   maintenance_custom_<name>_timeout_seconds: 300  # optional, default 120
 *
 * Never the vault: the vault syncs between devices and is writable through
 * the MCP write tools, so a command stored there would let a synced edit or
 * an agent plant code the lane then runs. No MCP parameter can add, edit or
 * read a command either; a caller can only name `custom:<name>` to retry.
 *
 * The identity is `custom:<name>` with `<name>` matching
 * {@link CUSTOM_TASK_NAME_PATTERN}. A colon never occurs in an `OPERATION`
 * value, so a custom identity cannot collide with a built-in task, and the
 * name bans underscores so the `_cwd` and `_timeout_seconds` suffixes are
 * unambiguous.
 *
 * Every bad declaration is an error string naming its key, never a silent
 * skip; the valid declarations still resolve. A custom task never calls a
 * model and records no spend receipt: the lane cannot police spend or side
 * effects inside an operator's own command, and it does not pretend to.
 */

import { isAbsolute } from "node:path";

import {
  CUSTOM_TASK_MAX,
  discoverConfigAt,
  requireOperationFacts,
  requirePolicyOperations,
} from "../../paths/index.ts";
import { machineCommand, type MachineCommand } from "../../paths/index.ts";
import { isSecretKeyName, redactRawOutput } from "../../redactor.ts";
import type { CustomTaskOutcome, CustomTaskRunner, CustomTaskSettingsPort } from "../ports.ts";
import { SafeguardAbortError, SafeguardTimeoutError } from "../../brain/policy/index.ts";
import { LANE_ERROR_MAX_BYTES, MAINTENANCE_LEASE_TTL_MS, type MaintenanceTask } from "./lane.ts";
import {
  CUSTOM_TASK_NAME_PATTERN,
  CUSTOM_TASK_PREFIX,
  type CustomLaneTask,
} from "./custom-task-id.ts";

export {
  CUSTOM_TASK_NAME_PATTERN,
  CUSTOM_TASK_PREFIX,
  type CustomLaneTask,
  isCustomLaneTask,
} from "./custom-task-id.ts";

/**
 * Time the maintenance lease keeps for the four built-in tasks. The lease
 * is acquired once per pass and not renewed, so whatever the custom tasks
 * may spend comes out of the same 1800 s.
 */
export const BUILT_IN_TASKS_LEASE_MARGIN_SECONDS = 600;

/**
 * The most the declared custom timeouts may add up to: the lease length
 * minus {@link BUILT_IN_TASKS_LEASE_MARGIN_SECONDS}, 1200 s. A per-task
 * bound alone does not keep the lease: eight tasks just under it would
 * hold the lane for hours after the lease expired, and a second pass
 * would start beside the first.
 */
export const CUSTOM_TASK_TOTAL_TIMEOUT_BUDGET_SECONDS =
  MAINTENANCE_LEASE_TTL_MS / 1000 - BUILT_IN_TASKS_LEASE_MARGIN_SECONDS;

/** Sized so the full {@link CUSTOM_TASK_MAX} tasks fit the budget at their default. */
export const CUSTOM_TASK_TIMEOUT_DEFAULT_SECONDS = 120;

export interface CustomTaskSpec {
  readonly name: string;
  readonly id: CustomLaneTask;
  readonly command: MachineCommand;
  /** Absent = the running user's home directory. */
  readonly cwd?: string;
  readonly timeoutSeconds: number;
}

export interface CustomTaskResolution {
  /** The master switch, as resolved (env over config). */
  readonly enabled: boolean;
  /** Which source decided {@link enabled}: the env override, the config key, or neither. */
  readonly switchSource: "env" | "config" | "unset";
  /** Valid declarations, sorted by name; empty while the switch is off. */
  readonly specs: ReadonlyArray<CustomTaskSpec>;
  /** One named reason per refused declaration; empty while the switch is off. */
  readonly errors: ReadonlyArray<string>;
  /** Distinct task names declared in the config, valid or not, switch on or off. */
  readonly declared: number;
  /** What `status` says of declared tasks the switch keeps off, naming that switch; else null. */
  readonly offNotice: string | null;
}

const KEY_PREFIX = "maintenance_custom_";
const CWD_SUFFIX = "_cwd";
const TIMEOUT_SUFFIX = "_timeout_seconds";

interface Declaration {
  command?: string;
  cwd?: string;
  timeout?: string;
}

/** Refuses by name when `settings` lacks the switch or one of its names. */
export function requireCustomTaskSettings(
  settings: CustomTaskSettingsPort | undefined,
  consumer: string,
): void {
  requirePolicyOperations(settings, ["resolveMaintenanceCustomTasksSwitch"], consumer);
  requireOperationFacts(
    settings,
    ["MAINTENANCE_CUSTOM_TASKS_CONFIG_KEY", "MAINTENANCE_CUSTOM_TASKS_ENV"],
    consumer,
  );
}

/**
 * The custom tasks the config at `configPath` declares, with every refused
 * declaration named. `settings` says whether the master switch is on, and
 * names it. Reads the flat config through the shared loader, so an
 * unreadable config file raises its named `ConfigReadError` here rather
 * than resolving to "nothing declared".
 */
export function resolveCustomTasks(
  configPath: string,
  settings: CustomTaskSettingsPort,
): CustomTaskResolution {
  requireCustomTaskSettings(settings, "resolveCustomTasks");
  const switchKey = settings.MAINTENANCE_CUSTOM_TASKS_CONFIG_KEY;
  const data = discoverConfigAt(configPath).data;
  const declarations = new Map<string, Declaration>();
  for (const [key, value] of Object.entries(data)) {
    if (!key.startsWith(KEY_PREFIX)) continue;
    // The master switch shares the prefix; it is not a task named "tasks".
    if (key === switchKey) continue;
    const rest = key.slice(KEY_PREFIX.length);
    let name = rest;
    let field: keyof Declaration = "command";
    if (rest.endsWith(TIMEOUT_SUFFIX)) {
      name = rest.slice(0, -TIMEOUT_SUFFIX.length);
      field = "timeout";
    } else if (rest.endsWith(CWD_SUFFIX)) {
      name = rest.slice(0, -CWD_SUFFIX.length);
      field = "cwd";
    }
    const entry = declarations.get(name) ?? {};
    entry[field] = value.trim();
    declarations.set(name, entry);
  }
  const declared = declarations.size;
  const { enabled, source: switchSource } = settings.resolveMaintenanceCustomTasksSwitch(
    configPath,
    data,
  );
  if (!enabled) {
    const off =
      switchSource === "env"
        ? `${settings.MAINTENANCE_CUSTOM_TASKS_ENV} turns them off`
        : `${switchKey} is off`;
    const offNotice = declared === 0 ? null : `custom tasks declared but ${off}`;
    return { enabled, switchSource, specs: [], errors: [], declared, offNotice };
  }

  const budget = CUSTOM_TASK_TOTAL_TIMEOUT_BUDGET_SECONDS;
  let committed = 0;
  const specs: CustomTaskSpec[] = [];
  const errors: string[] = [];
  for (const name of [...declarations.keys()].toSorted()) {
    const decl = declarations.get(name)!;
    const key = `${KEY_PREFIX}${name}`;
    if (decl.command === undefined) {
      // A `_cwd`/`_timeout_seconds` key whose command is missing: either a
      // typo in the command key or a leftover after removing it. Each
      // dangling key is named, not only the first.
      if (decl.cwd !== undefined)
        errors.push(`${key}${CWD_SUFFIX}: no ${key} command is declared for it`);
      if (decl.timeout !== undefined) {
        errors.push(`${key}${TIMEOUT_SUFFIX}: no ${key} command is declared for it`);
      }
      continue;
    }
    if (!CUSTOM_TASK_NAME_PATTERN.test(name)) {
      errors.push(
        `${key}: task name "${name}" does not match ${CUSTOM_TASK_NAME_PATTERN.source} ` +
          `(lowercase letters, digits and hyphens, starting with a letter, at most 32)`,
      );
      continue;
    }
    const command = machineCommand(decl.command);
    if (command === undefined) {
      errors.push(`${key}: the command is empty`);
      continue;
    }
    let timeoutSeconds = CUSTOM_TASK_TIMEOUT_DEFAULT_SECONDS;
    if (decl.timeout !== undefined) {
      const parsed = /^\d+$/.test(decl.timeout) ? Number(decl.timeout) : Number.NaN;
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > budget) {
        errors.push(
          `${key}${TIMEOUT_SUFFIX}: "${decl.timeout}" is not a whole number of seconds ` +
            `from 1 to ${budget} (the custom timeouts together stay within ${budget} s ` +
            `of the ${MAINTENANCE_LEASE_TTL_MS / 1000} s maintenance lease)`,
        );
        continue;
      }
      timeoutSeconds = parsed;
    }
    if (decl.cwd !== undefined && (decl.cwd === "" || !isAbsolute(decl.cwd))) {
      errors.push(`${key}${CWD_SUFFIX}: "${decl.cwd}" is not an absolute path`);
      continue;
    }
    if (specs.length >= CUSTOM_TASK_MAX) {
      errors.push(
        `${key}: more than ${CUSTOM_TASK_MAX} custom tasks are declared; this one is not run`,
      );
      continue;
    }
    if (committed + timeoutSeconds > budget) {
      errors.push(
        `${key}: its ${timeoutSeconds} s timeout takes the custom timeouts to ` +
          `${committed + timeoutSeconds} s, over the ${budget} s budget of the ` +
          `${MAINTENANCE_LEASE_TTL_MS / 1000} s maintenance lease; this one is not run`,
      );
      continue;
    }
    committed += timeoutSeconds;
    specs.push({
      name,
      id: `${CUSTOM_TASK_PREFIX}${name}`,
      command,
      ...(decl.cwd !== undefined ? { cwd: decl.cwd } : {}),
      timeoutSeconds,
    });
  }
  return { enabled, switchSource, specs, errors, declared, offNotice: null };
}

/**
 * The notice `status` gives when custom tasks are declared but not run,
 * naming the switch that turned them off; `null` when there is nothing to
 * say. One definition for the CLI verb and the MCP tool.
 */
export function customTasksOffNotice(resolution: CustomTaskResolution): string | null {
  return resolution.offNotice;
}

/**
 * Variables the child always keeps, even if a secret-name check matched
 * them. Compared upper-cased, because Windows env names are
 * case-insensitive (`Path`).
 */
const CHILD_ENV_KEEP: ReadonlySet<string> = new Set([
  "PATH",
  "HOME",
  "LANG",
  "TZ",
  "TMPDIR",
  "O2B_VAULT",
]);
const CHILD_ENV_KEEP_PREFIX = "LC_";

/**
 * The child's environment: the variables of `source` minus every one whose
 * NAME declares a credential ({@link isSecretKeyName}: `*_API_KEY`,
 * `*_TOKEN`, `*_SECRET`, `*PASSWORD*`, ...), plus `O2B_VAULT`. The
 * provider keys the lane itself holds are not the operator command's to
 * read; a command that needs one reads it from its own configuration.
 */
export function customTaskEnv(
  vault: string,
  source: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const upper = name.toUpperCase();
    const kept = CHILD_ENV_KEEP.has(upper) || upper.startsWith(CHILD_ENV_KEEP_PREFIX);
    if (!kept && isSecretKeyName(name)) continue;
    env[name] = value;
  }
  env["O2B_VAULT"] = vault;
  return env;
}

/**
 * The lane task that runs one declared command.
 *
 * The runner starts the command, ends it past its time limit or on an
 * aborted signal, and says how it ended
 * (`src/core/runtime/custom-task-host.ts`). This side decides what the
 * command may see and what is kept of it: the environment is
 * {@link customTaskEnv}, exit 0 resolves with no receipt (a custom task
 * never calls a model on the lane's behalf and has no spend to account
 * for), and a non-zero exit throws `exit <N>: <stderr tail>`, the tail
 * redacted BEFORE it is capped so a secret cannot straddle the cut, at
 * most {@link LANE_ERROR_MAX_BYTES} in all.
 *
 * The time limit is the task's own, not the `OPERATION`-keyed safeguard's
 * (a custom identity is not an operation). Past it the task throws
 * {@link SafeguardTimeoutError}, so the journal row carries
 * `timed_out: true` exactly as a built-in's does - and, for a custom
 * identity, that row counts toward the failure streak. An aborted `signal`
 * throws {@link SafeguardAbortError}.
 */
export function createCustomLaneTask(
  spec: CustomTaskSpec,
  ctx: {
    readonly vault: string;
    readonly runner: CustomTaskRunner;
    readonly signal?: AbortSignal;
  },
): MaintenanceTask {
  const { runner } = ctx;
  requirePolicyOperations(runner, ["environment", "run"], "createCustomLaneTask");
  return {
    name: spec.id,
    run: async () => {
      const outcome = await runner.run(spec.id, {
        env: customTaskEnv(ctx.vault, runner.environment()),
        ...(ctx.signal !== undefined ? { signal: ctx.signal } : {}),
      });
      const failure = taskFailure(spec, outcome);
      if (failure !== null) throw failure;
    },
  };
}

/** The error a task ends with, or null when its command ended well. */
function taskFailure(spec: CustomTaskSpec, outcome: CustomTaskOutcome): Error | null {
  switch (outcome.status) {
    case "aborted":
      return new SafeguardAbortError(spec.id);
    case "timed-out":
      return new SafeguardTimeoutError(spec.id, outcome.timeoutMs);
    case "no-home":
      return new Error(
        `custom task ${spec.name}: the home directory, its default working directory, ` +
          `cannot be resolved; set ${KEY_PREFIX}${spec.name}${CWD_SUFFIX}`,
      );
    case "not-started":
      return new Error(outcome.error);
    case "exited": {
      if (outcome.code === 0) return null;
      const head =
        outcome.code !== null
          ? `exit ${outcome.code}`
          : `killed by ${outcome.signal ?? "an unknown signal"}`;
      return new Error(failureMessage(head, outcome.stderr));
    }
  }
}

/** `<head>: <redacted stderr tail>`, at most {@link LANE_ERROR_MAX_BYTES}. */
function failureMessage(head: string, stderr: string): string {
  const redacted = redactRawOutput(stderr, {
    redactTokens: true,
    redactUrlCredentials: true,
  }).trim();
  if (redacted === "") return `${head}: (no stderr)`;
  const prefix = `${head}: `;
  const budget = LANE_ERROR_MAX_BYTES - Buffer.byteLength(prefix, "utf8");
  if (Buffer.byteLength(redacted, "utf8") <= budget) return `${prefix}${redacted}`;
  const marker = "[stderr truncated, tail follows]\n";
  return `${prefix}${marker}${utf8Tail(redacted, budget - Buffer.byteLength(marker, "utf8"))}`;
}

/** The last `maxBytes` of `text`, cut on a character boundary. */
function utf8Tail(text: string, maxBytes: number): string {
  const chars = [...text];
  let bytes = 0;
  let start = chars.length;
  while (start > 0) {
    const size = Buffer.byteLength(chars[start - 1]!, "utf8");
    if (bytes + size > maxBytes) break;
    bytes += size;
    start -= 1;
  }
  return chars.slice(start).join("");
}
