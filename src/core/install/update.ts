import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { Writable } from "node:stream";

import { bunStartFlags, MissingOperationError } from "../paths/index.ts";
import type { Registry } from "./registry.ts";
import { buildPayload } from "./payload.ts";
import { payloadAsWritten } from "./payload-host.ts";
import { InstallError } from "./types.ts";
import type {
  ApplyOpts,
  DetectResult,
  InstallAdapter,
  InstallEnv,
  InstallStepKind,
  ManifestEntry,
  McpPayload,
  VerifyResult,
} from "./types.ts";
import { readManifest, recordEntry } from "./manifest.ts";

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
}

export interface UpdateResult {
  readonly targets: ReadonlyArray<UpdateTargetResult>;
}

export interface UpdateOptions {
  readonly dryRun: boolean;
  readonly force: boolean;
  readonly target: string | null;
}

function sortedReplacer(_key: string, value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).toSorted()) {
      out[key] = (value as Record<string, unknown>)[key];
    }
    return out;
  }
  return value;
}

function computePayloadHash(payload: McpPayload): string {
  return createHash("sha256").update(JSON.stringify(payload, sortedReplacer)).digest("hex");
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

/** Whether an update would leave the registration as it is because it was changed by hand. */
function keptByHand(adapter: InstallAdapter, env: InstallEnv): boolean {
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const opts: ApplyOpts = { dryRun: true, force: false, stdout: silent, stderr: silent };
  try {
    // A dry run writes nothing and refuses what a real one refuses.
    adapter.apply({ target: adapter.target, steps: [], postNotes: [] }, payloadOf(env), env, opts);
    return false;
  } catch (exc) {
    if (exc instanceof InstallError) return exc.kind === "user-modified-block";
    throw exc;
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
 * named only while its commands lack the start flags.
 */
export function driftedRegistrations(
  registry: Registry,
  env: InstallEnv,
): ReadonlyArray<DriftedRegistration> {
  const { installs } = readManifest(env.vault);
  return registry.list().flatMap((adapter) => {
    if (installs[adapter.target] === undefined || hostAbsent(adapter.detect(env).status)) return [];
    const other = adapter.otherBrain?.(env);
    if (other !== undefined) {
      if (!startsWithoutFlags(other.entry)) return [];
      const reason = `works with the brain at ${other.vault}`;
      return [
        { target: adapter.target, reason, byHand: false, unprotected: true, brain: other.vault },
      ];
    }
    const reason = registrationDrift(adapter, installs[adapter.target], env);
    if (reason === null) return [];
    const byHand = keptByHand(adapter, env);
    const unprotected = byHand && startsWithoutFlags(installs[adapter.target]);
    return [{ target: adapter.target, reason, byHand, unprotected }];
  });
}

export function runUpdate(registry: Registry, env: InstallEnv, opts: UpdateOptions): UpdateResult {
  const manifest = readManifest(env.vault);
  const results: UpdateTargetResult[] = [];

  for (const adapter of targetList(registry, opts.target)) {
    const detect = adapter.detect(env);

    if (hostAbsent(detect.status)) {
      results.push({
        target: adapter.target,
        status: "skipped",
        reason: `${adapter.label} is ${detect.status}`,
        postNotes: detect.notes.length > 0 ? detect.notes : undefined,
      });
      continue;
    }

    const other = adapter.otherBrain?.(env);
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
    // `--check` was simultaneously reporting drift.
    let currentHash: string;
    try {
      currentHash = computePayloadHash(payloadAsWritten(adapter.target, payload, env));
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
    if (
      previous?.operation !== "subprocess" &&
      previous?.payload_hash === currentHash &&
      !drifted &&
      !opts.force
    ) {
      results.push({ target: adapter.target, status: "up-to-date", reason: "payload unchanged" });
      continue;
    }
    // A subprocess host owns registration bytes we cannot compare with the
    // generated payload. Its verification proves presence only, so refresh it.
    if (
      previous?.origin?.kind === "registry" &&
      previous.operation !== "subprocess" &&
      previous.payload_hash === undefined &&
      !opts.force &&
      adapter.verify(env).status === "ok"
    ) {
      results.push({
        target: adapter.target,
        status: "up-to-date",
        reason: "registry registration verified",
      });
      continue;
    }
    const plan = adapter.plan(payload, env);

    if (opts.dryRun) {
      results.push({ target: adapter.target, status: "would-apply", postNotes: plan.postNotes });
      continue;
    }

    const applyOpts: ApplyOpts = {
      dryRun: false,
      force: opts.force,
      stdout: process.stdout,
      stderr: process.stderr,
    };

    try {
      const applyResult = adapter.apply(plan, payload, env, applyOpts);
      recordEntry(env, { ...applyResult.manifest, payload_hash: currentHash });
    } catch (exc) {
      if (exc instanceof InstallError) {
        const open = exc.kind === "user-modified-block" && startsWithoutFlags(previous);
        results.push({
          target: adapter.target,
          status: "error",
          error: open ? `${exc.message} ${UNPROTECTED_NOTE}` : exc.message,
          hint: exc.hint,
          kind: exc.kind === "user-modified-block" ? "user-modified-block" : undefined,
        });
      } else {
        results.push({ target: adapter.target, status: "error", error: (exc as Error).message });
      }
      continue;
    }

    results.push({ target: adapter.target, status: "applied", postNotes: plan.postNotes });
  }

  return { targets: results };
}

export type { VerifyResult };
