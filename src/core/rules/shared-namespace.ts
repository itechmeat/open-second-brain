/**
 * Cross-agent shared memory namespace (Agent Write Contract Suite,
 * t_936a1a61).
 *
 * Opt-in: the `shared_namespace` device-config key names a second
 * vault root. When set, explicit remember-writes (feedback signals and
 * narrative notes) MIRROR there after the primary write succeeds, so
 * facts learned by one agent become visible to every agent sharing the
 * namespace. Attribution is carried twice: the existing `agent` field
 * plus `origin_vault` (basename of the primary vault), which
 * `parseSignal` reads back and the agent-source provider surfaces.
 *
 * Mirror semantics are FAIL-SOFT by contract: a mirror failure must never
 * break, delay, or alter the primary write. Fail-soft is not the same as
 * mute, and it used to be (a-label-is-not-a-boundary, U5): both writes sat
 * behind a bare `catch { return "failed" }`, so a permissions problem, a
 * missing shared vault, a full disk and a schema violation reached the
 * operator as one indistinguishable bit - on the one path they cannot
 * observe by any other means. Every outcome that is not `ok` now carries
 * the reason that produced it.
 *
 * Unlike the cross-vault union, the reason here carries the underlying
 * message: the shared vault is the operator's OWN configured path on their
 * OWN machine, not a foreign index whose location is a disclosure.
 *
 * One-way by design: the shared vault's own dream pass treats mirrored
 * records as ordinary first-class signals. Reading it back is a separate
 * mechanism - it is enumerated as a search origin by
 * `portability/origins.ts`.
 *
 * The brain store (task 3.12, design D19 item 3): the namespace gets no
 * store of its own. A write to a vault that is store-only on this machine
 * lands in this machine's brain store, which every store-only agent of
 * every machine of the store reads, so a store-only namespace IS that
 * store. The mirror writes there only when the origin record is not in it
 * already: the origin vault still writes the legacy layout here and dual
 * writes are off. It refuses, before any I/O, on a switched machine, for a
 * store-only origin vault, with dual writes on (each would put the record
 * into the store a second time), and when there is no store at all.
 *
 * The outcome table, the refusal checks, the note mirror and the report
 * composer live in `brain/log.ts`, the appender the note mirror writes
 * through, so a note takes them without this file and the signal writer
 * it imports. This file holds the signal mirror and the resolver of the
 * namespace root.
 */

import { basename } from "node:path";

import {
  requireDeviceIdReader,
  resolveSharedNamespaceWith,
  type PlatformDirsEnv,
} from "../paths/index.ts";
import { failureReason, mirrorRefusal, OK, type MirrorReport } from "../brain/log.ts";
import { writeSignal, type WriteSignalInput, type WriteSignalOptions } from "./signal.ts";

/** Shared-namespace root from explicit host inputs (see core/paths). */
export function resolveSharedNamespace(
  platformDirsEnv: PlatformDirsEnv,
  configPath?: string | null,
): string | null {
  return resolveSharedNamespaceWith(platformDirsEnv, configPath);
}

/**
 * Mirror a feedback signal into the shared vault. The record is the
 * same signal with `origin_vault` attribution; slug collisions resolve
 * through the normal allocator. `configPath` is the caller's machine
 * config: the refusal checks read it. The signal writer resolves its own
 * config from the host's platform directories in `options`, as the origin
 * write did.
 */
export function mirrorSignal(
  sharedVault: string,
  originVault: string,
  input: WriteSignalInput,
  options: WriteSignalOptions,
  configPath?: string | null,
): MirrorReport {
  // A failed mirror is a reason in the report; a forgotten input is not.
  requireDeviceIdReader(options?.readDeviceId, "mirrorSignal");
  const refused = mirrorRefusal(sharedVault, originVault, configPath ?? undefined);
  if (refused !== null) return refused;
  try {
    writeSignal(sharedVault, { ...input, origin_vault: basename(originVault) }, options);
    return OK;
  } catch (exc) {
    return failureReason(exc);
  }
}
