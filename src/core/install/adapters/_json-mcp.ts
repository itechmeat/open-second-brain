/**
 * Shared adapter body for runtimes that consume MCP servers via a JSON
 * config file with a top-level object (default `mcpServers`). Cursor,
 * kiro, Gemini CLI follow the default shape; opencode reuses the same
 * body with a custom top-level key and entry shape. What stands under our
 * two names is judged by what it says (`../json-merge.ts`): current, ours
 * and stale, or changed by hand and kept until `--force`.
 *
 * Per-target specifics (config path, top-level key, post-install notes)
 * are injected via `JsonMcpAdapterSpec`. The body itself owns
 * idempotency, drift detection and manifest I/O, and it keeps the bytes
 * of the file from before each change (`replaceHostFile`).
 *
 * What `verify` here can and cannot prove: it compares the on-disk config
 * against the canonical payload. It does not, and cannot from this side,
 * establish that the runtime loaded the entry - see the comment on the
 * `ok` return, where a declared-but-never-implemented MCP probe seam used
 * to make that ambiguity invisible.
 */

import { HOST_FILE_WRITE, hostFileExists, readHostFile, replaceHostFile } from "../../fs-atomic.ts";
import { renderUnifiedDiff } from "../../diff.ts";
import { redactStructured } from "../../redactor.ts";
import type { InstallTargetId } from "../../paths/index.ts";
import { handshakeNote, probeHost, probeRefutedVerdict, probeRefutes } from "../host-probe.ts";
import {
  ENTRIES,
  entriesPart,
  isThere,
  mergeMcpServers,
  naming,
  parseRoot,
  plainEntries,
  removeMcpServers,
  serversIn,
  serversOnDisk,
  O2B_KEY_FULL,
  O2B_KEY_WRITER,
  type MergeOpts,
} from "../json-merge.ts";
import {
  expectedPayloadFromEnv,
  payloadForHost,
  payloadWithRuntimeIdentity,
  matchNote,
  previewOf,
  recordedSeat,
  readsOnly,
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
  type ManifestEntry,
  type McpPayload,
  type OtherBrain,
  type RegisteredCommand,
  type SessionPathsResult,
  type UninstallResult,
  type VerifyResult,
} from "../types.ts";
import { sessionPathsFor } from "../session-paths.ts";

/** The top-level key, the shape of an entry and the keys of the host in it are those of the merge. */
export interface JsonMcpAdapterSpec extends MergeOpts {
  /** The runtime this spec installs into; becomes `InstallAdapter.target`. */
  readonly target: InstallTargetId;
  readonly label: string;
  /** Resolves the absolute path to the runtime's config file. */
  resolveConfigPath(place: HostPlace): string;
  /** Extra notes attached to `detect.notes` / plan output. */
  readonly notes?: ReadonlyArray<string>;
  /** Plan-level post-install reminders (e.g. "restart Cursor app"). */
  readonly postNotes?: ReadonlyArray<string>;
  /** Fix-hint text for `verify` when drift detected. */
  readonly fixHintForDrift?: string;
  /**
   * When set, stamp this runtime's own id (`target`) as `VAULT_AGENT_NAME` so
   * its Brain writes attribute to itself rather than inheriting the shared
   * operator name. Opt-in: only real runtime integrations set it; the generic
   * "other MCP host" adapters leave the operator name untouched.
   */
  readonly runtimeIdentity?: boolean;
}

/** Apply the runtime-identity rule to the payload when the spec opted in. */
function identifyPayload(spec: JsonMcpAdapterSpec, payload: McpPayload): McpPayload {
  return spec.runtimeIdentity ? payloadWithRuntimeIdentity(payload, spec.target) : payload;
}

/** The programs our entries in the file of the host start; none when it cannot be read. */
function commandsInFile(
  spec: JsonMcpAdapterSpec,
  env: InstallEnv,
): ReadonlyArray<RegisteredCommand> {
  const found = serversOnDisk(spec, spec.resolveConfigPath(env));
  return "problem" in found ? [] : startedCommands(plainEntries(found.servers, spec));
}

/**
 * The payload as this target's config file must hold it: the host's own
 * dimensions (tool profile, host id) then the runtime-identity rule.
 *
 * Both transforms are pure functions of the spec and the `InstallEnv`,
 * and every path that touches the file - plan, apply, verify - goes
 * through this one function. That is what keeps re-construction honest:
 * a transform applied on apply but not on verify would report drift
 * against bytes this adapter had just written itself.
 */
function payloadForSpec(
  spec: JsonMcpAdapterSpec,
  payload: McpPayload,
  env: InstallEnv,
): McpPayload {
  return identifyPayload(
    spec,
    payloadForHost(spec.target, payload, env, () => commandsInFile(spec, env)),
  );
}

/**
 * The same composition as {@link payloadForSpec}, rebuilt from the
 * `InstallEnv` alone - the verify side of re-construction. It exists so
 * the two sides cannot be assembled in different orders by accident:
 * `verify` once applied the identity rule and not the host rule, which
 * made every runtime-identity adapter report drift against the file it
 * had just written.
 */
function expectedPayloadForSpec(spec: JsonMcpAdapterSpec, env: InstallEnv): McpPayload {
  return identifyPayload(
    spec,
    expectedPayloadFromEnv(env, spec.target, () => commandsInFile(spec, env)),
  );
}

/**
 * Redact one side of the plan diff before it renders. The consent
 * preview must never carry a secret VALUE from the surrounding config:
 * a minified settings file puts every other server's `env` block on the
 * changed lines, and the plan (plain and `--json`) goes to the invoking
 * agent's transcript. Both sides go through `redactStructured` -
 * credential-named keys lose their values, and both sides re-serialize
 * through the same canonical form so the diff still shows exactly the
 * shape change the merge makes. Redaction here is a preview concern
 * only: `apply` keeps writing the untouched bytes.
 */
function redactDiffSide(text: string): string {
  return JSON.stringify(redactStructured(parseRoot(text)).value, null, 2);
}

/**
 * The file-level half of the plan preview (t_b6bcd984): read the
 * on-disk config, run the exact merge `apply` will run - pure, no
 * write - and render the unified diff the consent flow shows the
 * operator. `null` when nothing would change, or when the file cannot be
 * read or is not the valid JSON object the merge parses: that case is
 * the drift guard's refusal in `apply`, not a diff this preview can
 * honestly draw. Compute-before-write: `apply` re-reads and re-merges
 * on its own path and stays unchanged here.
 */
function planDiff(
  spec: JsonMcpAdapterSpec,
  payload: McpPayload,
  path: string,
): { diff: string } | null {
  let raw: string;
  let merged: string;
  try {
    raw = readHostFile(path);
    merged = mergeMcpServers(raw, payload, spec);
  } catch {
    // `apply` names the file and the reason.
    return null;
  }
  if (merged === raw) return null;
  return { diff: renderUnifiedDiff(redactDiffSide(raw), redactDiffSide(merged), path) };
}

export function createJsonMcpAdapter(spec: JsonMcpAdapterSpec): InstallAdapter {
  const topKey = spec.topLevelKey ?? "mcpServers";
  const readingSeat = (env: InstallEnv): boolean =>
    readsOnly(spec.target, env, () => commandsInFile(spec, env));

  return {
    target: spec.target,
    label: spec.label,
    ...(spec.hostKeys && { hostKeys: spec.hostKeys }),
    entriesFile: (place: HostPlace) => spec.resolveConfigPath(place),
    readsOnly: readingSeat,

    detect(env: InstallEnv): DetectResult {
      const path = spec.resolveConfigPath(env);
      const baseNotes = [...(spec.notes ?? [])];
      if (!isThere(path)) {
        return {
          target: spec.target,
          status: "not-installed",
          configPath: path,
          notes: [...baseNotes, "config file missing"],
        };
      }
      const found = serversOnDisk(spec, path);
      if ("problem" in found) {
        return {
          target: spec.target,
          status: "drift",
          configPath: path,
          notes: [...baseNotes, found.problem],
        };
      }
      const hasFull = Object.hasOwn(found.servers, O2B_KEY_FULL);
      const hasWriter = Object.hasOwn(found.servers, O2B_KEY_WRITER);
      if (!hasFull && !hasWriter) {
        return {
          target: spec.target,
          status: "not-installed",
          configPath: path,
          notes: baseNotes,
        };
      }
      const { whole, note } = seatNote(readingSeat(env), hasFull, hasWriter, topKey);
      return {
        target: spec.target,
        status: whole ? "installed" : "drift",
        configPath: path,
        notes: [...baseNotes, note],
      };
    },

    plan(rawPayload: McpPayload, env: InstallEnv): InstallPlan {
      const path = spec.resolveConfigPath(env);
      // The PREVIEW prints the args that will actually be written, not
      // the un-transformed canonical ones: a plan whose command line
      // differs from the applied one is a plan the operator cannot use
      // to review the change.
      const payload = payloadForSpec(spec, rawPayload, env);
      const keys = payload.writer === null ? "one key" : "two keys";
      const preview = `json-merge ${keys} into ${topKey} at ${path}: ${previewOf(payload)}`;
      const diff = planDiff(spec, payload, path);
      return {
        target: spec.target,
        steps: [{ kind: "json-merge", path, preview, ...(diff && { diff: diff.diff }) }],
        postNotes: [...(spec.postNotes ?? [])],
      };
    },

    apply(
      _plan: InstallPlan,
      rawPayload: McpPayload,
      env: InstallEnv,
      opts: ApplyOpts,
    ): ApplyResult {
      assertManifestWritable(env.vault, opts);
      const path = spec.resolveConfigPath(env);
      const payload = payloadForSpec(spec, rawPayload, env);
      const raw = readHostFile(path);
      const servers = naming(path, () => serversIn(raw, spec));
      const part = entriesPart(ENTRIES, servers, payload, spec);
      const named = vaultNamedBy(Object.values(plainEntries(servers, spec)));
      const existing = readManifest(env.vault).installs[spec.target];
      if (!opts.force && partEdited(env.vault, spec.target, named, part)) {
        throw keptByUser(spec.target, existing !== undefined, [path]);
      }

      const merged = mergeMcpServers(raw, payload, spec);
      const contentChanged = merged !== raw;
      const copy = opts.dryRun
        ? null
        : replaceHostFile(path, merged, { ...HOST_FILE_WRITE, expectBefore: raw });
      const copies = copy === null ? [] : [copy];

      const manifest: ManifestEntry = {
        target: spec.target,
        // The moment of the last write, which a run that writes nothing leaves.
        applied_at: !contentChanged && existing ? existing.applied_at : env.now.toISOString(),
        operation: "json-merge",
        config_path: path,
        owned_keys: serversOf(payload).map(([name]) => `${topKey}.${name}`),
        written: { [ENTRIES]: writtenHash(part.next) },
        ...recordedSeat(payload),
      };
      if (!opts.dryRun) namingCopies(spec.target, copies, () => recordEntry(env, manifest));

      return {
        target: spec.target,
        manifest,
        steps_executed: opts.dryRun || !contentChanged ? 0 : 1,
        ...(copies.length > 0 && { copies }),
      };
    },

    uninstall(env: InstallEnv, opts: ApplyOpts & { fromSnippet?: boolean }): UninstallResult {
      assertManifestWritable(env.vault, opts);
      const path = spec.resolveConfigPath(env);
      const stored = readManifest(env.vault).installs[spec.target];
      const skipped: Array<readonly [string, string]> = [];
      const removed_keys: string[] = [];
      const removed_paths: string[] = [];

      if (!stored && !opts.fromSnippet) {
        throw new InstallError(
          `${spec.target}: no install manifest entry found. ` +
            `Pass --force-from-snippet to remove based on the canonical payload.`,
          spec.target,
          "manifest-missing",
          "o2b uninstall --target " + spec.target + " --apply --force-from-snippet",
        );
      }

      if (!hostFileExists(path)) {
        skipped.push([path, "config file no longer present"]);
        if (!opts.dryRun) removeEntry(env.vault, spec.target);
        return { target: spec.target, removed_keys, removed_paths, skipped };
      }

      const raw = readHostFile(path);
      const next = naming(path, () => removeMcpServers(raw, spec));
      const copy = opts.dryRun
        ? null
        : replaceHostFile(path, next, { ...HOST_FILE_WRITE, expectBefore: raw });
      const copies = copy === null ? [] : [copy];
      const were = next === raw ? null : serversIn(raw, spec);
      for (const key of [O2B_KEY_FULL, O2B_KEY_WRITER]) {
        if (were !== null && Object.hasOwn(were, key)) removed_keys.push(`${topKey}.${key}`);
      }
      if (!opts.dryRun) {
        namingCopies(spec.target, copies, () => removeEntry(env.vault, spec.target));
      }
      return {
        target: spec.target,
        removed_keys,
        removed_paths,
        skipped,
        ...(copies.length > 0 && { copies }),
      };
    },

    otherBrain(env: InstallEnv): OtherBrain | undefined {
      const found = serversOnDisk(spec, spec.resolveConfigPath(env));
      if ("problem" in found) return undefined;
      const named = vaultNamedBy(Object.values(plainEntries(found.servers, spec)));
      return otherBrain(env.vault, spec.target, named);
    },

    registeredCommands(env: InstallEnv) {
      return commandsInFile(spec, env);
    },

    /**
     * Read off `RUNTIME_FACTS`, not off the spec. Every JSON-MCP host's
     * session store is already declared there, and a `sessionRoots` field
     * on {@link JsonMcpAdapterSpec} would be a second place to spell it.
     */
    sessionPaths(env: InstallEnv): SessionPathsResult | null {
      return sessionPathsFor(spec.target, env);
    },

    verify(env: InstallEnv): VerifyResult {
      const path = spec.resolveConfigPath(env);
      const stored = readManifest(env.vault).installs[spec.target];
      if (!stored) {
        return {
          target: spec.target,
          status: "not-installed",
          details: ["no install manifest entry"],
          fix_hint: null,
        };
      }
      const drift = (detail: string, edited = false): VerifyResult => ({
        target: spec.target,
        status: "drift",
        details: [detail],
        fix_hint:
          (spec.fixHintForDrift ?? `o2b install --target ${spec.target} --apply`) +
          (edited ? " --force" : ""),
      });
      if (!isThere(path)) return drift(`config file missing: ${path}`);
      const found = serversOnDisk(spec, path);
      if ("problem" in found) return drift(found.problem);
      const expected = expectedPayloadForSpec(spec, env);
      const names = seatNames(expected.writer === null);
      const missing = names.filter((key) => !Object.hasOwn(found.servers, key));
      const part = entriesPart(ENTRIES, found.servers, expected, spec);
      const named = vaultNamedBy(Object.values(plainEntries(found.servers, spec)));
      // What an install without --force refuses.
      const edited = partEdited(env.vault, spec.target, named, part);
      if (missing.length > 0) {
        return drift(missing.map((key) => `${key} key missing`).join("; "), edited);
      }
      if (part.present !== part.next) {
        return drift(`${path}: O2B keys differ from canonical payload`, edited);
      }
      // The config matches. What that is EVIDENCE of depends on the host,
      // and the fact table is what decides: a target whose `RUNTIME_FACTS`
      // row declares a `hostProbe` gets asked, and the answer - or the
      // named reason there is none - replaces the blanket note. Nothing in
      // this body spawns a runtime's own MCP server to speak a handshake
      // to itself: that would prove WE can run `o2b`, not that Cursor
      // loaded the entry. It asks the host's own CLI what it has
      // registered, which is the only question a host can answer about
      // itself, and no row in this body's population declares one today -
      // so they keep the blanket note, and keep it honestly.
      const probe = probeHost(spec.target, env, names);
      if (probeRefutes(probe)) {
        // The file was just compared and matches, so the shared rule reads
        // this as a host that has not reloaded it - never as a lost
        // registration.
        const verdict = probeRefutedVerdict({
          target: spec.target,
          label: spec.label,
          artifactMatches: true,
        });
        return {
          target: spec.target,
          status: verdict.status,
          details: [`${path}: matches the canonical payload, but ${handshakeNote(probe)}`],
          fix_hint: verdict.fixHint,
        };
      }
      return {
        target: spec.target,
        status: "ok",
        details: [`${path}: ${matchNote(expected, "key")} (${handshakeNote(probe)})`],
        fix_hint: null,
      };
    },
  };
}
