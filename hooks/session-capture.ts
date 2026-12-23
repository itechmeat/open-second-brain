#!/usr/bin/env -S bun
/**
 * Runtime lifecycle hook: capture prompt/tool/session observations into
 * Brain without writing hook output back to the runtime. Failures are
 * intentionally silent so a hook problem never blocks the agent.
 *
 * Three modes:
 *
 *   - HOOK (default): reads the host payload from stdin. An event whose
 *     capture may need the signal dedup index (see
 *     `lifecycleEventNeedsDedup`) is handed to a detached worker and the
 *     hook returns at once; every other event is captured inline. The
 *     dedup walk reads every `sig-*.md`, which on a slow mount (WSL 9p)
 *     could take longer than the host's 10 s timeout. When it does run
 *     inline (hand-off disabled or failed) it runs under a cooperative
 *     deadline equal to the ceiling (`ceilingSafeguard`), checked between
 *     files, so it stops and the hook exits cleanly before the host kills
 *     it.
 *   - WORKER (`--deferred <spool>`): reads the spooled payload, deletes the
 *     spool, and captures with no host deadline. Workers for one vault run
 *     one at a time, so two deferred events cannot both miss each other's
 *     signal in the dedup index.
 *   - REFRESH WORKER (`--anticipate`): no host waits on it either. The
 *     hook mode, when the hand-off is enabled, does not refresh the
 *     anticipatory context cache inline (most of an ordinary prompt's
 *     wait on a large store, and no hook reads that cache): it puts the
 *     request on the vault's device-local queue
 *     (`src/core/delivery/anticipatory-queue.ts`) and starts this worker,
 *     which drains the queue oldest first under the queue's worker lock
 *     and rebuilds the cache per request (`queuedRefresh`). When the
 *     queue refuses the request, the hook refreshes inline; when the
 *     worker cannot be started, the hook drains the queue itself under
 *     its own deadline, so nothing is dropped. The worker is started
 *     whenever a request was enqueued, also when the capture failed on a
 *     later line.
 *
 * `OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER=0` disables both hand-offs:
 * every event is captured inline, and the anticipatory refresh stays
 * inline too (the pre-1.58.1 behaviour).
 */

import { permissionWarningSinkFor } from "../src/core/runtime/permission-warnings.ts";
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defaultConfigPath, readDeviceId, resolveAgentName } from "../src/core/config.ts";
import { selfCommand, spawnSelfDetached } from "../src/core/maintenance/o2b-command.ts";
import {
  type CaptureMarkersPort,
  captureSessionLifecycleEvent,
  lifecycleEventNeedsDedup,
} from "../src/core/brain/session-lifecycle.ts";
import { hookAuditDir } from "../src/core/state/machine-state-paths.ts";
import { removeStaleLockSync } from "../src/core/brain/sync-lockfile.ts";
import { refreshAnticipatoryCache } from "../src/core/delivery/anticipatory-cache.ts";
import {
  ANTICIPATORY_WORKER_CEILING_MS,
  type AnticipatoryRefresh,
  type AnticipatoryRefreshRequest,
  anticipatoryWorkerWanted,
  drainAnticipatoryQueue,
  enqueueAnticipatoryRefresh,
} from "../src/core/delivery/anticipatory-queue.ts";
import { SafeguardTimeoutError, type Safeguard } from "../src/core/brain/policy/index.ts";
import {
  flushVerifiedPrefixes,
  trustVerifiedPrefixes,
} from "../src/core/store/verified-prefixes.ts";
import {
  armProcessCeiling,
  ceilingSafeguard,
  resolveHookCeilingMs,
} from "./lib/process-ceiling.ts";
import { appendAuditRecord } from "../src/core/reliability/audit.ts";
import { recordSkippedWrite } from "../src/core/store/store-write.ts";
import { normalizeHookPayload, readHookInput } from "./lib/stdin.ts";
import {
  packStampOperations,
  resolveHookTarget,
  searchConfigOperations,
} from "./lib/hook-vault.ts";
import { armHookLockWait, hookLockClassOf } from "./lib/lock-wait.ts";
import { restrictToOwner } from "../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../src/core/runtime/platform-dirs.ts";

const DEFERRED_FLAG = "--deferred";
const ANTICIPATE_FLAG = "--anticipate";
/** A deferred worker has no host deadline, but it must still end. */
const WORKER_CEILING_MS = 10 * 60_000;
/** How long a worker waits for its vault's previous worker. */
const WORKER_LOCK_WAIT_MS = 5 * 60_000;
/** A lock older than this belongs to a worker that died; it is taken over. */
const WORKER_LOCK_STALE_MS = WORKER_CEILING_MS + 60_000;
/**
 * How far in front of the hook's own ceiling the fallback drain of the
 * anticipatory queue must be done: the drain cannot be interrupted
 * inside one refresh, so it stops starting requests this early and the
 * hook still exits before the ceiling.
 */
const FALLBACK_DRAIN_MARGIN_MS = 2_000;

function audit(vault: string | null, action: string, details: Record<string, unknown>): void {
  if (vault === null) return;
  try {
    appendAuditRecord(hookAuditDir(vault), {
      timestamp: new Date().toISOString(),
      actor: "session-capture",
      action,
      target: "session-capture",
      ok: action !== "hook_ceiling_exceeded",
      details: { hook: "session-capture", ...details },
    });
  } catch {
    // best-effort
  }
}

function deferEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env["OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER"]?.trim() !== "0";
}

/**
 * Spool the payload and start a detached worker on it. Returns false when
 * the hand-off could not be made, so the caller captures inline instead of
 * dropping the event.
 */
function handOff(payload: unknown): boolean {
  let spool: string | undefined;
  try {
    spool = join(tmpdir(), `o2b-capture-${process.pid}-${randomBytes(6).toString("hex")}.json`);
    writeFileSync(spool, JSON.stringify(payload), { mode: 0o600 });
    // This hook's own file, under the runtime that runs it
    // (`spawnSelfDetached`): detached, streams ignored, the live env.
    spawnSelfDetached([...selfCommand(import.meta.path), DEFERRED_FLAG, spool]);
    return true;
  } catch {
    if (spool !== undefined) {
      try {
        unlinkSync(spool);
      } catch {
        // nothing to clean
      }
    }
    return false;
  }
}

/**
 * The anticipatory refresh as the refresh worker runs it: the real one
 * with its `queued` flag, so the cache the queue leaves is never staler
 * than the inline order would have left it (never debounced, never moved
 * back in event time).
 */
async function queuedRefresh(): Promise<AnticipatoryRefresh> {
  const stampReads = await packStampOperations();
  const searchOperations = await searchConfigOperations(defaultConfigPath());
  return async (vault, request) => {
    await refreshAnticipatoryCache(
      vault,
      {
        stampReads,
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        ...request,
        queued: true,
      },
      defaultConfigPath(),
    );
  };
}

function lockPath(vault: string): string {
  const key = createHash("sha256").update(vault).digest("hex").slice(0, 16);
  return join(tmpdir(), `o2b-capture-${key}.lock`);
}

/** Whether a worker lock is older than {@link WORKER_LOCK_STALE_MS}. */
function workerLockAbandoned(st: { readonly mtimeMs: bigint }): boolean {
  return Date.now() - Number(st.mtimeMs) > WORKER_LOCK_STALE_MS;
}

/**
 * Take the per-vault worker lock; returns its release, or null on timeout.
 *
 * A lock older than {@link WORKER_LOCK_STALE_MS} is removed through
 * `removeStaleLockSync`, so of two waiters that both judged it abandoned
 * only one removes it, and the other never removes the lock the first then
 * takes. The release removes the lock only while it is still the file this
 * worker created.
 */
async function acquireWorkerLock(vault: string): Promise<(() => void) | null> {
  const path = lockPath(vault);
  const deadline = Date.now() + WORKER_LOCK_WAIT_MS;
  for (;;) {
    let fd = -1;
    try {
      fd = openSync(path, "wx");
    } catch {
      removeStaleLockSync(path, workerLockAbandoned);
    }
    if (fd >= 0) {
      let mine: { readonly dev: bigint; readonly ino: bigint } | null = null;
      try {
        mine = fstatSync(fd, { bigint: true });
      } catch {
        // unknown identity: release falls back to removing the name
      } finally {
        closeSync(fd);
      }
      return () => {
        try {
          const now = lstatSync(path, { bigint: true });
          if (mine !== null && mine.ino !== 0n && (now.dev !== mine.dev || now.ino !== mine.ino)) {
            return; // taken over and re-acquired by another worker: theirs now
          }
          unlinkSync(path);
        } catch {
          // already gone
        }
      };
    }
    if (Date.now() >= deadline) return null;
    // oxlint-disable-next-line no-await-in-loop -- polling a lock, sequential by design
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * The hand-off of one anticipatory refresh request: it answers whether it
 * took the request (false makes the capture refresh inline).
 */
type AnticipatoryRefreshHandoff = (request: AnticipatoryRefreshRequest) => boolean;

/** The marker operations the hand-off decision and the capture read, through the notes door. */
async function markerOperations(): Promise<CaptureMarkersPort> {
  const notes = await (
    await import("../src/core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("markers");
  return {
    discoverMarkersDetailed: notes.discoverMarkersDetailed,
    isFeedbackMarker: notes.isFeedbackMarker,
  };
}

/**
 * Capture one event. With `deferRefresh`, the anticipatory cache refresh
 * is handed to it instead of running inline: it receives the request and
 * answers whether it took it (false makes the capture refresh inline).
 * The capture's own errors (other than the cooperative deadline) leave
 * this function, as they left it before.
 */
async function capture(
  vault: string,
  payload: unknown,
  safeguard: Safeguard,
  deferRefresh?: AnticipatoryRefreshHandoff,
): Promise<void> {
  // Normalize grok's camelCase payload to the internal snake_case shape so the
  // lifecycle capture reads the same fields it does for Claude Code and Codex.
  const { openPolicy } = await import("../src/core/brain/policy/index.ts");
  const policyHandle = openPolicy({ vault, configPath: defaultConfigPath() });
  try {
    const policy = { ...(await policyHandle.rulePolicy()), ...(await markerOperations()) };
    await captureSessionLifecycleEvent(vault, normalizeHookPayload(payload), {
      policy,
      stampReads: await packStampOperations(),
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      warn: permissionWarningSinkFor(vault),
      protectToOwner: restrictToOwner,
      agent: resolveAgentName(),
      configPath: defaultConfigPath(),
      env: process.env,
      safeguard,
      ...(deferRefresh === undefined ? {} : { deferAnticipatoryRefresh: deferRefresh }),
      // A signal whose write is refused (the hook's lock budget spent, a
      // store failure) is counted where every skipped hook write is, and
      // the capture goes on to the lifecycle log and the audit.
      onWriteRefused: recordSkippedWrite,
      searchOperations: await searchConfigOperations(defaultConfigPath()),
    });
  } catch (err) {
    // The cooperative deadline tripped inside synchronous work (the dedup
    // walk): the same verdict the ceiling timer records, reached from the
    // inside. Nothing was written past the checkpoint.
    if (err instanceof SafeguardTimeoutError) {
      audit(vault, "hook_ceiling_exceeded", { cooperative: true });
      return;
    }
    throw err;
  } finally {
    policyHandle.close();
  }
}

async function runWorker(spool: string): Promise<void> {
  let payload: unknown = null;
  try {
    payload = JSON.parse(readFileSync(spool, "utf8"));
  } catch {
    payload = null;
  } finally {
    try {
      unlinkSync(spool);
    } catch {
      // already consumed
    }
  }
  // With no vault the capture lands in the brain store (design D14, task 2.10).
  const target = resolveHookTarget();
  if (target === null || payload === null) return;
  const { vault } = target;
  const disarm = armProcessCeiling({
    ceilingMs: WORKER_CEILING_MS,
    onExpire: () => audit(vault, "hook_ceiling_exceeded", { mode: "deferred" }),
  });
  const safeguard = ceilingSafeguard(WORKER_CEILING_MS);
  const release = await acquireWorkerLock(vault);
  try {
    // The dedup worker is nobody's continuation of the prompt: its
    // refresh runs inline, as the capture always did.
    await capture(vault, payload, safeguard);
  } finally {
    // What this run verified is kept now, not at exit: a worker killed
    // at its ceiling keeps it.
    flushVerifiedPrefixes();
    release?.();
    disarm();
  }
}

async function runHook(): Promise<void> {
  // Every lock this run waits for shares one small budget, the hook's; the
  // workers below arm none and keep each lock's own wait.
  armHookLockWait();
  // Arm the process self-watchdog so a hung capture (stalled read, slow
  // continuity append) self-terminates at the ceiling instead of orphaning
  // the hook process or blocking the host agent.
  let auditVault: string | null = null;
  const ceilingMs = resolveHookCeilingMs();
  const ceilingAt = Date.now() + ceilingMs;
  const disarm = armProcessCeiling({
    ceilingMs,
    onExpire: () => audit(auditVault, "hook_ceiling_exceeded", {}),
  });
  const safeguard = ceilingSafeguard(ceilingMs);
  // Set by the capture the moment a refresh request is on the queue.
  // Kept outside the capture, so a capture that throws after that moment
  // still leaves it set.
  let enqueued = false;
  let workerVault: string | undefined;
  const startWorker = async (): Promise<void> => {
    if (!enqueued || workerVault === undefined || !anticipatoryWorkerWanted(workerVault)) return;
    try {
      // This hook's own file, under the runtime that runs it
      // (`spawnSelfDetached`): detached, streams ignored, the live env.
      spawnSelfDetached([...selfCommand(import.meta.path), ANTICIPATE_FLAG]);
    } catch {
      // The worker could not start: drain the queue here, under this
      // hook's own deadline, so the request is not left for a worker
      // that never comes and the hook still ends before the ceiling.
      await drainAnticipatoryQueue(workerVault, await queuedRefresh(), {
        deadline: ceilingAt - FALLBACK_DRAIN_MARGIN_MS,
      });
    }
  };
  try {
    // With no vault the capture lands in the brain store (design D14, task 2.10).
    const target = resolveHookTarget();
    if (target === null) return;
    const { vault } = target;
    auditVault = vault;
    let payload: unknown;
    try {
      payload = await readHookInput();
    } catch {
      payload = null;
    }
    const normalized = normalizeHookPayload(payload);
    // At the end of a turn or a session the host may stop this hook any
    // moment: its lock waits share the smaller budget.
    armHookLockWait(
      hookLockClassOf((normalized as { hook_event_name?: unknown } | null)?.hook_event_name),
    );
    if (
      deferEnabled() &&
      lifecycleEventNeedsDedup(normalized, await markerOperations()) &&
      handOff(normalized)
    ) {
      return;
    }
    workerVault = vault;
    // Enqueue BEFORE looking at the worker lock (the queue's ordering
    // guarantee): a worker about to exit finds the request in its last look.
    const deferRefresh: AnticipatoryRefreshHandoff | undefined = deferEnabled()
      ? (request) => {
          enqueued = enqueueAnticipatoryRefresh(vault, request);
          return enqueued;
        }
      : undefined;
    await capture(vault, normalized, safeguard, deferRefresh);
  } finally {
    // The request is on disk from the moment it was enqueued: a worker
    // is started for it also when the capture failed on a later line.
    try {
      await startWorker();
    } finally {
      // What this run verified is kept now, not at exit: a hook killed
      // at the host's time limit keeps it.
      flushVerifiedPrefixes();
      disarm();
    }
  }
}

/**
 * The refresh worker (`--anticipate`): drain the vault's anticipatory
 * refresh queue under its worker lock, rebuilding the cache per request.
 * Returns at once when another worker holds the lock; the ceiling is the
 * queue's own, and the drain's default deadline sits inside it.
 */
async function runRefreshWorker(): Promise<void> {
  const target = resolveHookTarget();
  if (target === null) return;
  const { vault } = target;
  const disarm = armProcessCeiling({
    ceilingMs: ANTICIPATORY_WORKER_CEILING_MS,
    onExpire: () => audit(vault, "hook_ceiling_exceeded", { mode: "anticipate" }),
  });
  try {
    await drainAnticipatoryQueue(vault, await queuedRefresh());
  } finally {
    // What this run verified is kept now, not at exit: a worker killed
    // at its ceiling keeps it.
    flushVerifiedPrefixes();
    disarm();
  }
}

async function main(): Promise<void> {
  const deferredFlag = process.argv.indexOf(DEFERRED_FLAG);
  const spool = deferredFlag >= 0 ? process.argv[deferredFlag + 1] : undefined;
  if (spool !== undefined) await runWorker(spool);
  else if (process.argv.includes(ANTICIPATE_FLAG)) await runRefreshWorker();
  else await runHook();
}

// The hook and its workers trust what this machine verified of the store
// before (`verified-prefixes.ts`): the capture's reads cost most of an
// ordinary prompt's wait on a large store.
trustVerifiedPrefixes();
main().catch(() => {
  // Never block the runtime on lifecycle capture failures.
});
