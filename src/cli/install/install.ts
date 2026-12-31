/**
 * `o2b install` CLI verb.
 *
 *   o2b install                          # detect-only table
 *   o2b install --json                   # detect-only as JSON
 *   o2b install --target X               # plan-only
 *   o2b install --target X --apply       # execute the plan
 *   o2b install --target X --check       # verify
 *   o2b install --check                  # verify every known target
 *   o2b install --target X --read-only           # register the one server that only reads
 *   o2b install --target X --allow-writes        # give the writer back
 *   o2b install --target generic --out <p|->     # generic adapter only
 *   o2b install --target generic --format json|yaml
 *   o2b install --friction                       # capability matrix, every runtime
 *   o2b install --friction --target X            # one runtime
 *   o2b install --friction --base A --compare B  # only what differs
 *
 * Exit codes ({@link INSTALL_EXIT}):
 *   0  success / no drift
 *   1  I/O / runtime error
 *   2  usage error (unknown target, bad flag)
 *   3  --check found drift
 *   4  user-modified-block conflict on apply (use --force to override)
 *   5  --check found a runtime it proved unreachable, or a registered
 *      server that does not answer with every tool
 *   6  apply refused for want of consent in non-interactive mode (use --yes)
 *
 * An apply also keeps the machine's unit of the pulse board's watch
 * service (`pulse-watch-unit.ts`, design D10.1), a step of the plan the
 * operator consents to: one line of the run (the `pulse_watch_unit` field
 * under `--json`), never the exit code. A run that names its config with
 * `--config` leaves the machine's unit alone and says so.
 *
 * Code 5 exists because 0 was wrong. `--check` used to exit 0 for both
 * `not-installed` and `mcp-unreachable`, so `o2b install --check` reported
 * success for a runtime whose own adapter had just failed to reach it -
 * the one verify state backed by a live query rather than a file read.
 * The two are not the same answer and no longer share a code.
 */

import { parseFlags, type ParsedArgs } from "../argparse.ts";
import {
  assertDestinationOutsideView,
  refuseBroadVault,
  searchConfigOperations,
} from "../helpers.ts";
import { copyLines, ok, tellCopies } from "../output.ts";
import { readSingleLine } from "../brain/rollback-prompt.ts";
import type { LaneConsentVerdict } from "../../core/brain/policy/index.ts";
import { defaultConfigPath, discoverConfig, resolveVault } from "../../core/config.ts";
import { defaultRegistry } from "../../core/install/registry.ts";
import {
  VAULT_NOT_CONFIGURED_REASON,
  buildInstallEnv,
  openInstallBlockReader,
} from "../../core/install/env.ts";
import { assertNotRunnerCache } from "../../core/install/origin.ts";
import type { ConnectionResult, ExpectedTools } from "../../core/install/index.ts";
// The canonical adapter set registers itself into `defaultRegistry` at
// module-load time via this barrel (single source of the adapter list).
import "../../core/install/adapters/all.ts";

import { buildPayload, PayloadError } from "../../core/install/payload.ts";
import {
  buildFrictionMatrix,
  diffFrictionRows,
  FRICTION_DIMENSIONS,
  frictionRowFor,
} from "../../core/install/friction.ts";
import type { FrictionInput } from "../../core/install/index.ts";
import {
  MissingOperationError,
  isInstallTargetId,
  type InstallTargetId,
} from "../../core/paths/index.ts";
import { renderDataOwnership } from "../../core/install/ownership.ts";
import type { DataOwnership } from "../../core/install/index.ts";
import { measureDataOwnership } from "../../core/install/ownership-measure.ts";
import { InstallError, InstallRecordError } from "../../core/install/types.ts";
import type { InstallPlan, InstallStep } from "../../core/install/index.ts";
import type {
  ApplyOpts,
  InstallAdapter,
  InstallEnv,
  VerifyResult,
} from "../../core/install/index.ts";
import {
  applyInstructionBlock,
  instructionBlockTargetFor,
  instructionStepNoPrecedenceReason,
  planInstructionBlock,
} from "../../core/install/instruction-block.ts";
import type { InstructionBlockPlan } from "../../core/install/index.ts";
import { RULES_BLOCK_ERROR_KIND, RulesBlockError } from "../../core/install/rules-block.ts";
import {
  appliedFields,
  connectionFailed,
  renderApplyJson,
  type ApplyInstructionBlockOutcome,
  renderApplyResult,
  renderConnections,
  renderDetectJson,
  renderDetectTable,
  renderFrictionDiff,
  renderFrictionDiffJson,
  renderFrictionJson,
  renderFrictionTable,
  renderPlan,
  renderPlanJson,
  renderVerifyJson,
  renderVerifyTable,
  seatField,
  type SeatedPlan,
  type SeatedVerify,
} from "./render.ts";
import { assertDestinationOutsideGatedVault } from "../../core/migration-gate.ts";
import {
  describePulseWatchUnit,
  planPulseWatchUnit,
  PULSE_WATCH_UNIT_LEFT_FOR_CONFIG,
  pulseWatchUnitLeftAlone,
  pulseWatchUnitUpkeep,
} from "./pulse-watch-unit.ts";
import { processDirsEnv, restrictToOwner } from "../../core/runtime/index.ts";

/**
 * Every code this verb can return, named once so the docblock above, the
 * returns below and the tests all read the same table.
 */
export const INSTALL_EXIT = Object.freeze({
  ok: 0,
  runtimeError: 1,
  usage: 2,
  drift: 3,
  userModifiedBlock: 4,
  mcpUnreachable: 5,
  consentRefused: 6,
} as const);

interface ParsedInstallArgs {
  readonly target: string | null;
  readonly apply: boolean;
  readonly yes: boolean;
  readonly check: boolean;
  readonly friction: boolean;
  readonly seat: SeatChoice | null;
  readonly base: string | null;
  readonly compare: string | null;
  readonly dryRun: boolean;
  readonly force: boolean;
  readonly json: boolean;
  readonly out: string | null;
  readonly format: "json" | "yaml" | null;
  readonly vault: string | null;
  readonly config: string;
  /** Whether `--config` named the config: the machine's own unit is then left alone. */
  readonly configExplicit: boolean;
}

/** The seat a run chooses for its program, with the flag that says so. */
export interface SeatChoice {
  readonly flag: string;
  readonly seat: NonNullable<InstallEnv["seat"]>;
}

const SEAT_CHOICES: Readonly<Record<string, SeatChoice>> = Object.freeze({
  "read-only": { flag: "--read-only", seat: "read-only" },
  "allow-writes": { flag: "--allow-writes", seat: "writing" },
});

/** The seat `flags` of this verb or of `o2b setup` choose, or null. */
export function seatChoice(flags: ParsedArgs["flags"]): SeatChoice | null {
  const [choice = null, other] = Object.entries(SEAT_CHOICES).flatMap(([name, given]) =>
    flags[name] === true ? [given] : [],
  );
  if (other !== undefined) {
    throw new UsageError(`${choice!.flag} and ${other.flag} cannot be used together`);
  }
  return choice;
}

/** Why no seat can be chosen for `target`, which `adapter` serves, or null. */
export function seatRefusal(
  { flag }: SeatChoice,
  target: string | null | undefined,
  adapter: InstallAdapter | undefined,
): string | null {
  if (!target) return `${flag} needs --target <program>`;
  if (adapter?.readsOnly !== undefined) return null;
  return `${flag} cannot be used with --target ${target}: there is no server entry of ${target} it could change`;
}

function parseInstallArgs(argv: string[]): ParsedInstallArgs {
  const { flags } = parseFlags(argv, {
    target: { type: "string" },
    apply: { type: "boolean" },
    yes: { type: "boolean" },
    check: { type: "boolean" },
    friction: { type: "boolean" },
    "read-only": { type: "boolean" },
    "allow-writes": { type: "boolean" },
    base: { type: "string" },
    compare: { type: "string" },
    "dry-run": { type: "boolean" },
    force: { type: "boolean" },
    json: { type: "boolean" },
    out: { type: "string" },
    format: { type: "string" },
    vault: { type: "string" },
    config: { type: "string" },
  });
  const fmtRaw = flags["format"] as string | undefined;
  let format: "json" | "yaml" | null = null;
  if (fmtRaw) {
    if (fmtRaw !== "json" && fmtRaw !== "yaml") {
      throw new UsageError(`--format must be json or yaml, got: ${fmtRaw}`);
    }
    format = fmtRaw;
  }
  return {
    target: (flags["target"] as string | undefined) ?? null,
    apply: Boolean(flags["apply"]),
    yes: Boolean(flags["yes"]),
    check: Boolean(flags["check"]),
    friction: Boolean(flags["friction"]),
    seat: seatChoice(flags),
    base: (flags["base"] as string | undefined) ?? null,
    compare: (flags["compare"] as string | undefined) ?? null,
    dryRun: Boolean(flags["dry-run"]),
    force: Boolean(flags["force"]),
    json: Boolean(flags["json"]),
    out: (flags["out"] as string | undefined) ?? null,
    format,
    vault: (flags["vault"] as string | undefined) ?? null,
    config: (flags["config"] as string | undefined) ?? defaultConfigPath(),
    configExplicit: flags["config"] !== undefined,
  };
}

export class UsageError extends Error {}

/**
 * The vault this verb installs FOR, resolved through the one chain the
 * rest of the CLI uses.
 *
 * `--vault` comes first because it is the operator naming the directory in
 * the same breath as the command; everything below it is
 * {@link resolveVault} verbatim - `VAULT_DIR`, the project pointer, the
 * active profile, then the config `vault` key - so the path written into
 * an agent's MCP entry is the path every other verb operates on.
 *
 * This verb used to carry its own chain (`--vault` then the config key
 * then `VAULT_DIR`), which put `VAULT_DIR` LAST where the canonical
 * resolver puts it FIRST and consulted neither pointers nor profiles. On a
 * machine with both settings the installer wrote one vault into the MCP
 * config while `o2b status` read another, and nothing reported the split.
 *
 * The absent case stays the empty string rather than `null`: every caller
 * here refuses it by name (`runCheck`, {@link loadPayload}) and an
 * `InstallEnv.vault` is typed `string`.
 */
export function resolveInstallVault(explicitVault: string | null, configPath: string): string {
  return explicitVault ?? resolveVault(configPath) ?? "";
}

/**
 * The `InstallEnv` this run's adapters see.
 *
 * The construction itself lives in `core/install/env.ts`, shared with
 * the MCP `second_brain_wiring` hosts view so the two surfaces cannot
 * describe different machines. This wrapper is the CLI's argument
 * resolution: `--vault` then the canonical resolver, and the `--config`
 * the whole run is parameterised by.
 */
async function installEnvForArgs(args: ParsedInstallArgs): Promise<InstallEnv> {
  const env = buildInstallEnv({
    vault: resolveInstallVault(args.vault, args.config),
    configPath: args.config,
    loadInstallBlockSafe: await openInstallBlockReader(),
  });
  return args.seat === null ? env : { ...env, seat: args.seat.seat };
}

async function buildApplyOpts(
  args: ParsedInstallArgs,
  stdout: NodeJS.WriteStream,
  stderr: NodeJS.WriteStream,
): Promise<ApplyOpts> {
  // A destination the caller names is no way past a migration gate.
  if (args.out !== null) {
    assertDestinationOutsideGatedVault(args.out);
    await assertDestinationOutsideView(args.out, "file", [], args.config);
  }
  return {
    dryRun: args.dryRun,
    force: args.force,
    stdout,
    stderr,
    ...(args.out !== null ? { outPath: args.out } : {}),
    ...(args.format !== null ? { format: args.format } : {}),
  };
}

function loadPayload(args: ParsedInstallArgs, env: InstallEnv) {
  const cfg = discoverConfig(args.config).data;
  // `env.vault` is already {@link resolveInstallVault}'s answer, and that
  // chain ends on the same `vault` config key this used to re-read as a
  // fallback. Keeping the second read would mean an empty `env.vault`
  // could still produce a payload built against a key the canonical
  // resolver had just declined - a third precedence, in one function.
  const vault = env.vault;
  if (!vault) {
    throw new UsageError(
      "o2b install: vault not configured. Pass --vault <path>, set VAULT_DIR, or run `o2b init`.",
    );
  }
  return buildPayload({
    vault,
    agent_name: cfg["agent_name"] ?? process.env["VAULT_AGENT_NAME"] ?? null,
    timezone: cfg["timezone"] ?? process.env["VAULT_TIMEZONE"] ?? null,
    origin: env.origin,
    configPath: args.config,
  });
}

/**
 * The data-ownership close, for a run that established something.
 *
 * Built here rather than inside a renderer so BOTH surfaces consume one
 * value: the human block and the `data_ownership` JSON field are two views
 * of this record, which is what stops them being added separately - the
 * failure mode the install verb already had, where the human `--check`
 * table is pinned byte-for-byte against the install documents and the JSON
 * twin was pinned by nothing.
 *
 * Every measurement the statement needs is taken by
 * {@link measureDataOwnership}, which the onboarding checklist calls too -
 * the two surfaces cannot disagree about where the index landed or which
 * outbound integrations are configured, because they ask the same
 * function. This verb supplies only what it alone owns: the resolved vault
 * and the live adapter registry.
 */
async function ownershipMeasure(
  configPath: string,
): Promise<(env: InstallEnv) => Promise<DataOwnership>> {
  const { resolveSearchConfig } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .config();
  const searchOperations = await searchConfigOperations(configPath);
  return (env) =>
    measureDataOwnership(
      {
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        vault: env.vault,
        configPath,
        adapterTargets: defaultRegistry.targets(),
        searchOperations,
      },
      { resolveSearchConfig },
    );
}

/** What the dispatcher hands to the verb. */
export interface InstallVerbOperations {
  /** The tools a server of this version lists for given arguments. */
  readonly expectedTools: ExpectedTools;
}

export async function cmdInstall(
  argv: string[],
  operations: InstallVerbOperations,
): Promise<number> {
  let args: ParsedInstallArgs;
  try {
    args = parseInstallArgs(argv);
  } catch (e) {
    if (e instanceof UsageError) {
      process.stderr.write(`error: ${e.message}\n`);
      return INSTALL_EXIT.usage;
    }
    throw e;
  }

  // A seat is chosen where a program is installed, and nowhere else.
  const elsewhere = args.friction ? "--friction" : args.check ? "--check" : null;
  if (args.seat !== null && elsewhere !== null) {
    process.stderr.write(`error: ${args.seat.flag} cannot be used with ${elsewhere}\n`);
    return INSTALL_EXIT.usage;
  }

  // `--friction` is a report over the registry rather than an operation
  // on one target, so it is settled before `--target` is read as "act on
  // this runtime".
  if (args.friction) return await namingDamagedRecord(() => runFriction(args));

  // `--check` is its own mode — runs verify per target.
  if (args.check) return await namingDamagedRecord(() => runCheck(args, operations));

  const adapter = args.target === null ? undefined : defaultRegistry.get(args.target);
  // A name nobody registered is refused as such, in `runTarget`.
  if (args.seat !== null && (args.target === null || adapter !== undefined)) {
    const refusal = seatRefusal(args.seat, args.target, adapter);
    if (refusal !== null) {
      process.stderr.write(`error: ${refusal}\n`);
      return INSTALL_EXIT.usage;
    }
  }

  // No --target → detect-only mode.
  if (!args.target) return namingDamagedRecord(() => runDetect(args));

  // --target X with or without --apply: the entry keeps the vault it names.
  refuseBroadVault(args.vault, args.config);
  return await namingDamagedRecord(() => runTarget(args));
}

/** What `run` returns; an install record it cannot read is one line and no other seat. */
async function namingDamagedRecord(run: () => Promise<number>): Promise<number> {
  try {
    return await run();
  } catch (e) {
    if (!(e instanceof InstallRecordError)) throw e;
    process.stderr.write(`error: ${e.message}\n`);
    return INSTALL_EXIT.runtimeError;
  }
}

async function runDetect(args: ParsedInstallArgs): Promise<number> {
  const env = await installEnvForArgs(args);
  const results = defaultRegistry.detectAll(env);
  if (args.json) {
    process.stdout.write(renderDetectJson(results));
  } else {
    process.stdout.write(renderDetectTable(results));
  }
  return INSTALL_EXIT.ok;
}

/**
 * Refuse a runtime nobody registered, by name and with the spelling.
 *
 * One function because three flags now accept a target, and an operator
 * who mistyped one is owed the same answer whichever they mistyped.
 */
function refuseUnknownTarget(flag: string, value: string): number {
  process.stderr.write(
    `error: unknown ${flag}: ${value}. Available: ${defaultRegistry.targets().join(", ")}\n`,
  );
  return INSTALL_EXIT.usage;
}

/**
 * The registered target `value` names, or `null`.
 *
 * Both halves are required: the registry answers whether an adapter
 * exists, the guard answers whether the id is a member of the closed
 * vocabulary the fact table is keyed by. A value that passes one and not
 * the other is the contradiction
 * `tests/core/architecture/host-facts-census.test.ts` exists to prevent,
 * and it is refused here rather than indexed into the table.
 */
function resolveTarget(value: string): InstallTargetId | null {
  if (defaultRegistry.get(value) === undefined) return null;
  return isInstallTargetId(value) ? value : null;
}

/**
 * `o2b install --friction` - what each host costs, side by side.
 *
 * A report, so it never returns a non-zero code for what it FOUND: the
 * matrix has no notion of a bad answer, only of an honest one. The only
 * refusals are usage refusals, and each one names the flag and the
 * spelling it wanted.
 */
async function runFriction(args: ParsedInstallArgs): Promise<number> {
  const wantsDiff = args.base !== null || args.compare !== null;
  if (wantsDiff && args.target !== null) {
    process.stderr.write(
      "error: --friction takes either --target <t> or --base <a> --compare <b>, not both\n",
    );
    return INSTALL_EXIT.usage;
  }
  if (wantsDiff && (args.base === null || args.compare === null)) {
    const missing = args.base === null ? "--base" : "--compare";
    process.stderr.write(
      `error: --friction diff needs both --base and --compare; ${missing} is missing\n`,
    );
    return INSTALL_EXIT.usage;
  }
  for (const [flag, value] of [
    ["--target", args.target],
    ["--base", args.base],
    ["--compare", args.compare],
  ] as const) {
    if (value !== null && resolveTarget(value) === null) return refuseUnknownTarget(flag, value);
  }

  const env = await installEnvForArgs(args);
  let payload;
  try {
    payload = loadPayload(args, env);
  } catch (e) {
    if (e instanceof UsageError || e instanceof PayloadError) {
      process.stderr.write(`error: ${e.message}\n`);
      return INSTALL_EXIT.usage;
    }
    throw e;
  }
  const input: FrictionInput = { env, payload, adapters: defaultRegistry.list() };

  if (wantsDiff) {
    const diff = diffFrictionRows(
      frictionRowFor(resolveTarget(args.base!)!, input),
      frictionRowFor(resolveTarget(args.compare!)!, input),
    );
    process.stdout.write(args.json ? renderFrictionDiffJson(diff) : renderFrictionDiff(diff));
    return INSTALL_EXIT.ok;
  }

  const matrix =
    args.target === null
      ? buildFrictionMatrix(input)
      : {
          dimensions: FRICTION_DIMENSIONS,
          rows: [frictionRowFor(resolveTarget(args.target)!, input)],
        };
  process.stdout.write(args.json ? renderFrictionJson(matrix) : renderFrictionTable(matrix));
  return INSTALL_EXIT.ok;
}

/**
 * The instruction step a target's plan gains, or null when the target
 * installs no agent-instruction file (a named skip renders as a
 * postNote instead, see {@link augmentPlanWithInstructionStep}).
 *
 * The step rides the same `runTarget` lane the adapter writes do - one
 * plan render, ONE consent verdict above both writes, one apply - so
 * there is nothing new to consent to twice (t_ba41a78a B3). The kind is
 * the existing `managed-block` member; no new step vocabulary.
 */
function instructionStepFor(
  env: InstallEnv,
  target: InstallTargetId,
): { step: InstallStep; plan: InstructionBlockPlan } | null {
  if (instructionBlockTargetFor(target) === null) return null;
  const plan = planInstructionBlock(env, target);
  const preview =
    plan.changed === true
      ? `install the Open Second Brain write-gate managed block in ${plan.path}` +
        (plan.note === null ? "" : ` (${plan.note})`)
      : `${plan.path} already carries the current write-gate managed block (no change)`;
  const step: InstallStep = {
    kind: "managed-block",
    path: plan.path,
    preview,
    ...(plan.diff !== "" ? { diff: plan.diff } : {}),
  };
  return { step, plan };
}

/**
 * Append the instruction step (or its named skip) to a rendered plan.
 * Pure over the given plan: the original plan still goes to the adapter,
 * and the augmented copy is what the operator consents to.
 */
function augmentPlanWithInstructionStep(
  plan: InstallPlan,
  target: InstallTargetId,
  step: InstallStep | null,
): InstallPlan {
  if (step === null) {
    return {
      ...plan,
      postNotes: [
        ...plan.postNotes,
        `instruction block: skipped for ${target} - the host reads no agent-instruction file in HOST_INSTRUCTION_PRECEDENCE`,
      ],
    };
  }
  return { ...plan, steps: [...plan.steps, step] };
}

async function runTarget(args: ParsedInstallArgs): Promise<number> {
  const adapter = defaultRegistry.get(args.target!);
  if (!adapter) return refuseUnknownTarget("--target", args.target!);
  const env = await installEnvForArgs(args);
  if (args.apply) {
    try {
      assertNotRunnerCache(env.origin);
    } catch (e) {
      process.stderr.write(`error: ${(e as Error).message}\n`);
      return INSTALL_EXIT.usage;
    }
  }
  let payload;
  try {
    payload = loadPayload(args, env);
  } catch (e) {
    if (e instanceof UsageError) {
      process.stderr.write(`error: ${e.message}\n`);
      return INSTALL_EXIT.usage;
    }
    if (e instanceof PayloadError) {
      process.stderr.write(`error: ${e.message}\n`);
      return INSTALL_EXIT.usage;
    }
    throw e;
  }

  const opts = await buildApplyOpts(
    args,
    process.stdout as NodeJS.WriteStream,
    process.stderr as NodeJS.WriteStream,
  );

  const plan = adapter.plan(payload, env);

  // t_ba41a78a B3: the instruction step rides this lane. The pure plan
  // computes now (reads only); the apply below re-derives it from the
  // live disk and refuses if the bytes moved since this render, so what
  // the operator consents to is exactly what gets written. A refusal at
  // plan time (a symbolic link, malformed markers, an unreadable file)
  // must be the named error, never an unhandled rejection: nothing has
  // been consented to or written yet, so the run ends here with the
  // named message and the runtime exit.
  let instruction: ReturnType<typeof instructionStepFor>;
  try {
    instruction = instructionStepFor(env, args.target as InstallTargetId);
  } catch (e) {
    if (e instanceof RulesBlockError) {
      process.stderr.write(`error: ${e.message}\n`);
      return INSTALL_EXIT.runtimeError;
    }
    throw e;
  }
  const withInstruction =
    instruction === null
      ? augmentPlanWithInstructionStep(plan, args.target as InstallTargetId, null)
      : augmentPlanWithInstructionStep(plan, args.target as InstallTargetId, instruction.step);
  // The machine's unit of the pulse board's watch service and its listener
  // (design D10.1) are steps of the plan the operator consents to; a run
  // that names its config with --config leaves the unit alone.
  const unitPlan = args.configExplicit
    ? { step: null, note: `pulse watch service: ${PULSE_WATCH_UNIT_LEFT_FOR_CONFIG}` }
    : await planPulseWatchUnit(args.config);
  const renderedPlan: SeatedPlan = {
    ...withInstruction,
    ...seatField(adapter, env),
    steps: [...withInstruction.steps, ...(unitPlan.step === null ? [] : [unitPlan.step])],
    postNotes: [...withInstruction.postNotes, ...(unitPlan.note === null ? [] : [unitPlan.note])],
  };

  // Plan-only (no --apply, no --check) — print and return.
  if (!args.apply) {
    if (args.json) {
      process.stdout.write(renderPlanJson(renderedPlan));
    } else {
      process.stdout.write(renderPlan(renderedPlan));
    }
    return INSTALL_EXIT.ok;
  }

  // t_b6bcd984: fail-closed consent above the write lane, the canonical
  // ladder of `brain upgrade --apply`. Without --yes, a --json or
  // non-TTY run refuses before anything is written (the drift guard
  // below still fires on an explicit yes); an interactive run sees the
  // plan with the file diff and is asked once. A consent gate sits
  // above the write guard and never gates dry runs - this path only
  // runs with --apply.
  if (!args.yes) {
    if (args.json || !process.stdin.isTTY) {
      const refusal =
        `error: o2b install --target ${args.target} --apply requires --yes in ` +
        "non-interactive mode (--json or non-TTY stdin); nothing was written";
      // M4: under --json the refusal is a JSON envelope on the payload
      // stream carrying the reserved `headless-refused` verdict, so a
      // headless consumer reads the answer from the channel it parses.
      if (args.json) {
        process.stdout.write(
          JSON.stringify(
            { consent: "headless-refused", written: false, error: refusal.replace(/^error: /, "") },
            null,
            2,
          ) + "\n",
        );
      } else {
        process.stderr.write(refusal + "\n");
      }
      return INSTALL_EXIT.consentRefused;
    }
    // M15: the consent-time plan renders to stderr, where the prompt
    // already rides - stdout is the payload stream, and for
    // `--target generic --out -` the plan prefixed the snippet made it
    // unparsable. The header drops the dry-run wording: this render is
    // asking for apply consent, not previewing a dry run. The plain
    // print-only plan (no --apply) keeps its stdout dry-run render
    // below.
    process.stderr.write(renderPlan(renderedPlan, { consent: true }));
    process.stderr.write("Proceed? [y/N] ");
    const ans = await readSingleLine();
    if (ans.toLowerCase() !== "y" && ans.toLowerCase() !== "yes") {
      ok("install cancelled");
      return INSTALL_EXIT.consentRefused;
    }
  }

  // M3: the verdict is derived from what happened, not hard-coded - a
  // `--yes` consent and an interactive yes stay distinguishable, in the
  // same vocabulary protect/unprotect/doctor record.
  const consent: LaneConsentVerdict = args.yes ? "yes-flag" : "interactive-yes";

  let instructionApply: ReturnType<typeof applyInstructionBlock> | null = null;
  // What a failed run already replaced is named beside its error.
  let copies: ReadonlyArray<string> | undefined;
  try {
    // Loaded before anything is written: a failed load leaves the machine
    // untouched instead of losing the receipt of a finished install.
    const measureOwnership = await ownershipMeasure(args.config);
    const result = adapter.apply(plan, payload, env, opts);
    copies = result.copies;
    // t_ba41a78a B3: the instruction write runs after the adapter apply,
    // under the SAME consent verdict - the prompt above covered both
    // writes. A refusal here (hand-edited block, preview drift, symlink)
    // leaves the adapter write in place and exits non-zero; a re-run
    // converges because the step is idempotent and bound to a fresh
    // plan. The approved binding is the plan this run rendered.
    if (instruction !== null) {
      instructionApply = applyInstructionBlock(env, {
        dryRun: opts.dryRun,
        force: opts.force,
        approved: instruction.plan,
      });
    }
    // The machine's unit of the pulse board's watch service (design
    // D10.1): kept while the machine needs the service, removed when it
    // does not. One line of the run; it never changes the exit code. A
    // dry run writes and runs nothing.
    const watchUnit = args.configExplicit
      ? pulseWatchUnitLeftAlone()
      : await pulseWatchUnitUpkeep({ configPath: args.config, dryRun: opts.dryRun });
    // An apply that returned changed the machine, so the close fires
    // unconditionally here - unlike verify, where exit 0 also covers a
    // runtime nobody installed.
    const ownership = await measureOwnership(env);
    // A dry run changed no file, so the one of the host tells the price of another profile.
    const fields = opts.dryRun ? seatField(adapter, env) : appliedFields(adapter, env);
    const told = { ...result, ...fields };
    if (args.json) {
      // The instruction-block outcome rides the apply payload (the
      // uninstall payload has carried the same-named field since its step
      // shipped): a headless consumer that consented to a plan whose JSON
      // showed the managed-block step reads what that step did from the
      // receipt on the stream it parses, not only from the human line.
      const instructionBlock: ApplyInstructionBlockOutcome =
        instruction === null
          ? {
              file: null,
              created: false,
              changed: false,
              backup_path: null,
              skipped_reason: instructionStepNoPrecedenceReason(args.target as InstallTargetId),
            }
          : {
              file: instruction.plan.path,
              created: instructionApply?.created ?? false,
              changed: instructionApply?.changed ?? false,
              backup_path: instructionApply?.backupPath ?? null,
              skipped_reason: null,
            };
      process.stdout.write(renderApplyJson(told, ownership, consent, instructionBlock, watchUnit));
    } else {
      process.stdout.write(renderApplyResult(told, consent));
      // The instruction write is invisible in the adapter's own summary
      // (its step count is the adapter's), so one line says what this
      // lane did with the operator's consent. The line is derived from
      // what the apply actually did - a first install CREATES the file
      // and takes no backup, so `backupPath` alone cannot tell created
      // from already-current, and claiming "already carries" right after
      // creating would be false.
      if (instructionApply !== null && !opts.dryRun) {
        const path = instruction?.plan.path ?? "";
        process.stdout.write(
          instructionApply.created
            ? `instruction block: ${path} created with the write-gate block\n`
            : instructionApply.changed
              ? `instruction block: ${path} now carries the write-gate block\n`
              : `instruction block: ${path} already carries the current write-gate block\n`,
        );
        const { backupPath } = instructionApply;
        for (const line of copyLines(backupPath === null ? [] : [backupPath])) {
          process.stdout.write(`${line}\n`);
        }
      }
      process.stdout.write(`${describePulseWatchUnit(watchUnit)}\n`);
      process.stdout.write(renderDataOwnership(ownership));
    }
    return INSTALL_EXIT.ok;
  } catch (e) {
    // Those of the step that failed stand in its error.
    tellCopies(copies);
    if (e instanceof InstallError) tellCopies(e.copies);
    const rules = instructionApply?.backupPath ?? null;
    if (rules !== null) tellCopies([rules]);
    if (e instanceof InstallError) {
      process.stderr.write(`error: ${e.message}\n`);
      if (e.hint) process.stderr.write(`hint: ${e.hint}\n`);
      return e.kind === "user-modified-block"
        ? INSTALL_EXIT.userModifiedBlock
        : INSTALL_EXIT.runtimeError;
    }
    // The instruction step's refusals ride the same exit vocabulary: a
    // hand-edited block IS a user-modified-block (exit 4, --force is the
    // documented override); every other kind is a named runtime error.
    if (e instanceof RulesBlockError) {
      process.stderr.write(`error: ${e.message}\n`);
      return e.kind === RULES_BLOCK_ERROR_KIND.userModifiedBlock
        ? INSTALL_EXIT.userModifiedBlock
        : INSTALL_EXIT.runtimeError;
    }
    process.stderr.write(`error: ${(e as Error).message}\n`);
    return INSTALL_EXIT.runtimeError;
  }
}

async function runCheck(
  args: ParsedInstallArgs,
  { expectedTools }: InstallVerbOperations,
): Promise<number> {
  const env = await installEnvForArgs(args);
  // `verify()` reads the per-vault sidecar manifest. With an unset vault,
  // every adapter would silently report "not-installed" off a bogus path
  // and the operator gets no signal that the vault is unconfigured.
  if (!env.vault) {
    process.stderr.write(`error: ${VAULT_NOT_CONFIGURED_REASON}\n`);
    return INSTALL_EXIT.usage;
  }
  const targets = args.target
    ? defaultRegistry.get(args.target)
      ? [defaultRegistry.get(args.target)!]
      : []
    : defaultRegistry.list();
  if (args.target && targets.length === 0) {
    process.stderr.write(
      `error: unknown --target: ${args.target}. ` +
        `Available: ${defaultRegistry.targets().join(", ")}\n`,
    );
    return INSTALL_EXIT.usage;
  }
  const results: SeatedVerify[] = targets.map((a) => ({
    ...a.verify(env),
    ...seatField(a, env),
  }));
  const installed = results.filter((r) => r.status !== "not-installed").map((r) => r.target);
  const connections = installed.length === 0 ? [] : await triedNow(env, installed, expectedTools);
  // Exit 0 is NOT the trigger. `not-installed` is also 0, deliberately -
  // the operator never asked for that runtime - so a close fired on the
  // code would be the entire output of a run where the install did
  // nothing, congratulating an operator on a brain nothing points at.
  let ownership: DataOwnership | null = null;
  let unmeasured = false;
  if (results.some((r) => r.status === "ok")) {
    try {
      ownership = await (await ownershipMeasure(args.config))(env);
    } catch (exc) {
      // The verify results stand on their own: they are still shown.
      unmeasured = true;
      process.stderr.write(
        `error: the data ownership could not be measured: ${(exc as Error).message ?? exc}\n`,
      );
    }
  }
  if (args.json) {
    process.stdout.write(renderVerifyJson(results, ownership, connections));
  } else {
    process.stdout.write(renderVerifyTable(results));
    process.stdout.write(renderConnections(connections));
    if (ownership !== null) process.stdout.write(renderDataOwnership(ownership));
  }
  const code = exitCodeForVerify(results, connections);
  return unmeasured && code === INSTALL_EXIT.ok ? INSTALL_EXIT.runtimeError : code;
}

/**
 * Try the connections of `targets` with the time a person waits for them. A
 * check that breaks off is a failed connection of each: what else the run has
 * found out is still told.
 */
export async function triedNow(
  env: Pick<InstallEnv, "vault" | "home">,
  targets: ReadonlyArray<string>,
  expectedTools: ExpectedTools,
): Promise<ReadonlyArray<ConnectionResult>> {
  try {
    // Loaded by the check alone: no other form of the verb starts a program of a host.
    const { openInstall } = await import("../../core/install/index.ts");
    const { CONNECTION_TIMEOUT_MS, checkConnections, connectionDeadline } =
      await openInstall().connection();
    return await checkConnections({
      vault: env.vault,
      targets,
      env: process.env,
      home: env.home,
      deadlineMs: connectionDeadline(CONNECTION_TIMEOUT_MS),
      expectedTools,
    });
  } catch (e) {
    if (e instanceof MissingOperationError) throw e;
    const detail = `the check broke off: ${(e as Error).message}`;
    return targets.map((target) => ({ target, entry: null, status: "failed", detail }));
  }
}

/**
 * The exit code a `--check` run over `results` and `connections` earns.
 *
 * Drift outranks unreachable deliberately, and the order is the operator's
 * repair order rather than a severity ranking: a runtime may be unreachable
 * BECAUSE its config drifted, so re-running `--apply` is the first move and
 * a liveness verdict taken over a wrong config means nothing. `not-installed`
 * stays 0 - the operator never asked for that runtime - which is exactly the
 * bucket `mcp-unreachable` was wrongly sharing. A connection that failed or
 * stayed silent is unreachable too; one that was not tried changes nothing.
 *
 * Exported for the exit-code tests: `mcp-unreachable` is reachable only from
 * an adapter that shells out to a runtime CLI, which a CLI-level test cannot
 * stage without also staging that runtime.
 */
export function exitCodeForVerify(
  results: ReadonlyArray<VerifyResult>,
  connections: ReadonlyArray<ConnectionResult> = [],
): number {
  if (results.some((r) => r.status === "drift")) return INSTALL_EXIT.drift;
  if (results.some((r) => r.status === "mcp-unreachable") || connections.some(connectionFailed)) {
    return INSTALL_EXIT.mcpUnreachable;
  }
  return INSTALL_EXIT.ok;
}
