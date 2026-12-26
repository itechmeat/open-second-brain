import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { Writable } from "node:stream";

import { bunStartFlags, MissingOperationError } from "../paths/index.ts";
import type { Registry } from "./registry.ts";
import { buildPayload } from "./payload.ts";
import { payloadAsWritten, sortedJson } from "./payload-host.ts";
import { InstallError, namingCopies } from "./types.ts";
import type {
  ApplyOpts,
  DetectResult,
  InstallAdapter,
  InstallEnv,
  InstallStepKind,
  ManifestEntry,
  McpPayload,
  RegisteredCommand,
  VerifyResult,
} from "./types.ts";
import { readManifest, recordEntry } from "./manifest.ts";

/** What {@link runUpdate} throws where it cannot read the install record. */
export { InstallRecordError } from "./types.ts";

export interface UpdateTargetResult {
  readonly target: string;
  readonly status: "applied" | "up-to-date" | "skipped" | "would-apply" | "error";
  readonly reason?: string;
  readonly postNotes?: ReadonlyArray<string>;
  readonly error?: string;
  readonly hint?: string;
  readonly kind?: InstallStepKind | "user-modified-block";
  /** The brain the host works with, when the update leaves the host to it. */
  readonly brain?: string;
  /** The copies of the host's files as they were before, absolute; absent when no file changed. */
  readonly copies?: ReadonlyArray<string>;
}

export interface UpdateResult {
  readonly targets: ReadonlyArray<UpdateTargetResult>;
}

export interface UpdateOptions {
  readonly dryRun: boolean;
  readonly force: boolean;
  readonly target: string | null;
}

function computePayloadHash(payload: McpPayload): string {
  return createHash("sha256").update(sortedJson(payload)).digest("hex");
}

function targetList(registry: Registry, target: string | null): ReadonlyArray<InstallAdapter> {
  if (target) {
    const adapter = registry.get(target);
    return adapter ? [adapter] : [];
  }
  return registry.list();
}

/**
 * What differs in the registration of `adapter` when it is not the one
 * this version writes, else null. A host asked through its own command
 * line (`subprocess`) is not judged: its answer proves presence only.
 */
function registrationDrift(
  adapter: InstallAdapter,
  recorded: ManifestEntry | undefined,
  env: InstallEnv,
): string | null {
  if (recorded === undefined || recorded.operation === "subprocess") return null;
  const { status, details } = adapter.verify(env);
  return status === "drift" ? details.join("; ") : null;
}

/** Whether an update leaves the host alone: it is not on this machine, or not for this platform. */
function hostAbsent(status: DetectResult["status"]): boolean {
  return status === "not-installed" || status === "unsupported-on-this-platform";
}

function payloadOf(env: InstallEnv): McpPayload {
  return buildPayload({
    vault: env.vault,
    agent_name: env.env["VAULT_AGENT_NAME"] ?? null,
    timezone: env.env["VAULT_TIMEZONE"] ?? null,
    origin: env.origin,
    configPath: env.env["OPEN_SECOND_BRAIN_CONFIG"],
  });
}

/** What an update of `adapter` would record, without writing: it refuses what a real one refuses. */
function dryRunOf(adapter: InstallAdapter, env: InstallEnv, force = false): ManifestEntry {
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const opts: ApplyOpts = { dryRun: true, force, stdout: silent, stderr: silent };
  const plan = { target: adapter.target, steps: [], postNotes: [] };
  return adapter.apply(plan, payloadOf(env), env, opts).manifest;
}

/** Whether an update would leave the registration as it is because it was changed by hand. */
function keptByHand(adapter: InstallAdapter, env: InstallEnv): boolean {
  try {
    dryRunOf(adapter, env);
    return false;
  } catch (exc) {
    if (exc instanceof InstallError) return exc.kind === "user-modified-block";
    throw exc;
  }
}

/**
 * Keep the hash of a registration that is up to date, where an earlier
 * version kept none. Without it the registration is judged as before, so one
 * that cannot be kept is no error of the host: the next update tries again.
 */
function recordMissingHash(
  adapter: InstallAdapter,
  previous: ManifestEntry,
  env: InstallEnv,
  opts: UpdateOptions,
): void {
  if (opts.dryRun || previous.written !== undefined) return;
  try {
    const { written } = dryRunOf(adapter, env);
    if (written !== undefined) recordEntry(env, { ...previous, written });
  } catch (exc) {
    if (exc instanceof MissingOperationError) throw exc;
  }
}

/** A registration that is not the one this version writes. */
export interface DriftedRegistration {
  readonly target: string;
  readonly reason: string;
  /** Changed by hand, so an update keeps it. */
  readonly byHand: boolean;
  /** Kept, and a command in it starts Bun without the flags of `bunStartFlags`. */
  readonly unprotected: boolean;
  /** The brain the host works with, when it is another one with a record of its own. */
  readonly brain?: string;
  /** The programs a registration kept as the user changed it starts; absent for one an update writes. */
  readonly commands?: ReadonlyArray<RegisteredCommand>;
  /** The file of the host could not be read, so nothing is known of its registration. */
  readonly unreadable?: boolean;
}

/** From `run` to the file of ours it starts, in a hook command and in a list of arguments. */
const START_RE =
  /["'\s]run(?=["'\s])((?:(?!["'\s]run["'\s])[\s\S]){0,4000}?)[\\/](?:src[\\/]+cli[\\/]+(?:main|deps-bootstrap)\.ts|bin[\\/]+o2b\.js|hooks[\\/]+[a-z-]+\.ts)["'\s]/g;

/** Whether a file of the registration starts Bun on a file of ours without the start flags. */
function startsWithoutFlags(entry: ManifestEntry | undefined): boolean {
  const flags = bunStartFlags("", process.platform).map((flag) => flag.split("=")[0]!);
  const files = [entry?.config_path, entry?.fallback_file, ...(entry?.owned_paths ?? [])];
  return files.some((file) => {
    let text: string;
    try {
      // A folder starts nothing, and a pipe would never answer.
      if (!statSync(file ?? "").isFile()) return false;
      text = readFileSync(file!, "utf8").replace(/^\s*#.*$/gm, "");
    } catch {
      return false;
    }
    return [...text.matchAll(START_RE)].some(([, words]) =>
      flags.some((flag) => !words!.includes(flag)),
    );
  });
}

/** What the update says of a kept registration that {@link startsWithoutFlags}. */
const UNPROTECTED_NOTE =
  "What stays there still starts commands that read the settings files of the project you are in.";

/**
 * Every host registered from `env.vault` whose registration drifted
 * ({@link registrationDrift}): an update writes it again, or keeps it
 * because the user changed it. A host that works with another brain now is
 * named only while its commands lack the start flags. A host whose file
 * cannot be read is named with the reason and hides nothing of the others.
 */
export function driftedRegistrations(
  registry: Registry,
  given: InstallEnv,
): ReadonlyArray<DriftedRegistration> {
  const env = { ...given, recordedFiles: true };
  const { installs } = readManifest(env.vault);
  const judged = (adapter: InstallAdapter): DriftedRegistration[] => {
    if (installs[adapter.target] === undefined || hostAbsent(adapter.detect(env).status)) return [];
    const other = adapter.otherBrain?.(env);
    if (other !== undefined) {
      if (!startsWithoutFlags(other.entry)) return [];
      const reason = `works with the brain at ${other.vault}`;
      return [
        { target: adapter.target, reason, byHand: false, unprotected: true, brain: other.vault },
      ];
    }
    const commands = adapter.registeredCommands?.(env) ?? [];
    const drift = registrationDrift(adapter, installs[adapter.target], env);
    // One made through the command line of the host may still be read in its file.
    const readable = installs[adapter.target]!.operation === "subprocess" && commands.length > 0;
    if (drift === null && !readable) return [];
    const byHand = keptByHand(adapter, env);
    if (drift === null && !byHand) return [];
    const reason = drift ?? "our entries were changed by hand";
    const unprotected = byHand && startsWithoutFlags(installs[adapter.target]);
    return [{ target: adapter.target, reason, byHand, unprotected, ...(byHand && { commands }) }];
  };
  return registry.list().flatMap((adapter): DriftedRegistration[] => {
    try {
      return judged(adapter);
    } catch (exc) {
      if (exc instanceof MissingOperationError) throw exc;
      const reason = (exc as Error).message;
      return [
        { target: adapter.target, reason, byHand: false, unprotected: false, unreadable: true },
      ];
    }
  });
}

export function runUpdate(
  registry: Registry,
  given: InstallEnv,
  opts: UpdateOptions,
): UpdateResult {
  const env = { ...given, recordedFiles: true };
  const manifest = readManifest(env.vault);
  const results: UpdateTargetResult[] = [];

  for (const adapter of targetList(registry, opts.target)) {
    let detect: DetectResult;
    let other: ReturnType<NonNullable<InstallAdapter["otherBrain"]>>;
    try {
      detect = adapter.detect(env);
      other = hostAbsent(detect.status) ? undefined : adapter.otherBrain?.(env);
    } catch (exc) {
      if (exc instanceof MissingOperationError) throw exc;
      results.push({
        target: adapter.target,
        status: "error",
        error: `Failed to look at ${adapter.target}: ${(exc as Error).message}`,
      });
      continue;
    }

    if (hostAbsent(detect.status)) {
      results.push({
        target: adapter.target,
        status: "skipped",
        reason: `${adapter.label} is ${detect.status}`,
        postNotes: detect.notes.length > 0 ? detect.notes : undefined,
      });
      continue;
    }

    if (other !== undefined) {
      const { target } = adapter;
      const left = `works with the brain at ${other.vault}, and this update leaves it there`;
      results.push(
        startsWithoutFlags(other.entry)
          ? { target, status: "error", error: `${left}. ${UNPROTECTED_NOTE}`, brain: other.vault }
          : { target, status: "skipped", reason: left, brain: other.vault },
      );
      continue;
    }

    let payload: McpPayload;
    try {
      payload = payloadOf(env);
    } catch (exc) {
      results.push({
        target: adapter.target,
        status: "error",
        error: `Failed to build payload: ${(exc as Error).message}`,
      });
      continue;
    }

    // Hashed over the payload as this TARGET receives it, not the
    // canonical one. `buildPayload` answers "what does this vault, agent
    // name and timezone produce"; the adapter then adds the host
    // dimensions (`--tool-profile`, `--host-target`) before writing. A
    // hash of the first is blind to every change in the second, which is
    // how "up-to-date, payload unchanged" was reported for a target whose
    // `install.tool_profile` had just changed in `_brain.yaml` and whose
    // `--check` was simultaneously reporting drift. The seat is one of
    // them: a read-only one keeps its one entry through every update.
    let currentHash: string;
    try {
      currentHash = computePayloadHash(
        payloadAsWritten(
          adapter.target,
          payload,
          env,
          () => adapter.registeredCommands?.(env) ?? [],
        ),
      );
    } catch (exc) {
      if (exc instanceof MissingOperationError) throw exc;
      results.push({
        target: adapter.target,
        status: "error",
        error: `Failed to resolve the payload for ${adapter.target}: ${(exc as Error).message}`,
      });
      continue;
    }
    const previous = manifest.installs[adapter.target];
    // Neither short cut below holds for a registration that is no longer
    // the one this version writes: the hash covers the payload, and an
    // adapter may add to the command what the payload does not show.
    let drifted: boolean;
    try {
      drifted = registrationDrift(adapter, previous, env) !== null;
    } catch (exc) {
      if (exc instanceof MissingOperationError) throw exc;
      results.push({
        target: adapter.target,
        status: "error",
        error: `Failed to check the registration of ${adapter.target}: ${(exc as Error).message}`,
      });
      continue;
    }
    const upToDate = (reason: string): void => {
      results.push({ target: adapter.target, status: "up-to-date", reason });
    };
    try {
      if (previous !== undefined && previous.operation !== "subprocess" && !opts.force) {
        if (previous.payload_hash === currentHash && !drifted) {
          recordMissingHash(adapter, previous, env, opts);
          upToDate("payload unchanged");
          continue;
        }
        if (
          previous.origin?.kind === "registry" &&
          previous.payload_hash === undefined &&
          adapter.verify(env).status === "ok"
        ) {
          recordMissingHash(adapter, previous, env, opts);
          upToDate("registry registration verified");
          continue;
        }
      }
      // A subprocess host owns registration bytes we cannot compare with the
      // generated payload. Its verification proves presence only, so refresh it.
      const plan = adapter.plan(payload, env);
      const { postNotes } = plan;
      if (opts.dryRun) {
        dryRunOf(adapter, env, opts.force);
        results.push({ target: adapter.target, status: "would-apply", postNotes });
        continue;
      }
      const applyOpts: ApplyOpts = {
        dryRun: false,
        force: opts.force,
        stdout: process.stdout,
        stderr: process.stderr,
      };
      const { steps_executed, copies, ...applied } = adapter.apply(plan, payload, env, applyOpts);
      namingCopies(adapter.target, copies ?? [], () =>
        recordEntry(env, { ...applied.manifest, payload_hash: currentHash }),
      );
      if (steps_executed === 0) upToDate("nothing to change");
      else {
        const done = { target: adapter.target, status: "applied", postNotes } as const;
        results.push(copies === undefined ? done : { ...done, copies });
      }
    } catch (exc) {
      if (exc instanceof MissingOperationError) throw exc;
      if (exc instanceof InstallError) {
        const open = exc.kind === "user-modified-block" && startsWithoutFlags(previous);
        results.push({
          target: adapter.target,
          status: "error",
          error: open ? `${exc.message} ${UNPROTECTED_NOTE}` : exc.message,
          hint: exc.hint,
          kind: exc.kind === "user-modified-block" ? "user-modified-block" : undefined,
          ...(exc.copies !== undefined && exc.copies.length > 0 && { copies: exc.copies }),
        });
      } else {
        results.push({ target: adapter.target, status: "error", error: (exc as Error).message });
      }
    }
  }

  return { targets: results };
}

export type { VerifyResult };
