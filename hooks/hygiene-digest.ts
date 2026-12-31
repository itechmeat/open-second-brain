#!/usr/bin/env -S bun
import { defaultConfigPath } from "../src/core/config.ts";
import { requirePolicyOperations, MissingOperationError } from "../src/core/paths/index.ts";
/**
 * Stop hook: surfaces pending Brain hygiene findings as ONE line,
 * once per change, behind the opt-in `hygiene_digest_enabled` flag
 * (context-injection-pipeline, lane B, task B3).
 *
 * The line folds the default detector sweep plus the index-backed
 * dangling-link count into counts per detector (composer:
 * hooks/lib/hygiene-digest-text.ts). Silence is the steady state: zero
 * eligible findings, an unmeasurable scan, a state the vault-level
 * hash ledger already emitted, or a runtime with no non-blocking
 * channel all exit 0 with no output.
 *
 * Gates, in cost order:
 *
 *   1. Unreadable payload -> silent.
 *   2. `stop_hook_active === true` -> silent (the once-per-turn guard;
 *      this hook never continues a turn itself, and a continued turn
 *      must not re-run the sweep).
 *   3. Flag off -> silent. Checked BEFORE vault resolution, and before
 *      every module but the config, the stdin reader and the lock wait
 *      ({@link loadParts}); the detectors and the search index load
 *      later still, after every gate. A default-off run pays one config
 *      read.
 *   4. Runtime without a non-blocking Stop channel -> silent. Only
 *      Claude Code gets the line: the hook hands it over to the async
 *      `stop-advisory-deliver` hook (hooks/lib/stop-advisory-handover.ts),
 *      whose `additionalContext` reaches the model with the next user
 *      message, unprinted and without a turn of its own. Everywhere else a
 *      Stop block
 *      (`decision: "block"`) is a forced continuation turn, and an
 *      opt-in digest must never buy one - so Codex, Grok Build and
 *      unrecognised runtimes exit here, before any transcript work.
 *   5. No transcript, unreadable transcript, or a turn that wrote no
 *      artifact -> silent. "Once per change" means once per
 *      artifact-writing turn (`summarizeTurn` hadArtifact, the
 *      stop-log-guardrail gate) - an artifact write anywhere, code
 *      included, counts; the sweep is not vault-scoped.
 *   6. `resolveHookVault()` null -> silent.
 *
 * Change detection is a hash ledger,
 * `<vault>/.open-second-brain/hygiene-digest.hash`
 * (hooks/lib/hygiene-digest-state.ts): hash differs -> deliver, then
 * write; hash equal -> nothing. The write lands AFTER the line was handed
 * over (or printed), so a crash in between loses the dedupe and the next
 * eligible turn emits again - lose-not-duplicate.
 *
 * Delivery. This hook is synchronous: the sweep and the ledger write
 * happen here. With the default `stop_advisory_delivery: "async"` it prints
 * nothing and hands the line to the async `stop-advisory-deliver` hook; a
 * one-shot `claude -p` run that kills that hook loses only the line. With
 * `"sync"` it prints the line as a synchronous Stop `additionalContext`,
 * which Claude Code shows as "Stop hook says: ..." and answers with one
 * more turn. The Stop guardrail (hooks/stop-log-guardrail.ts) keeps its
 * portable block shape on the runtimes without a non-blocking channel - it
 * is always-on and its continuation is the point there.
 *
 * Crashes exit 0 - never deadlock.
 */

import { writeSync } from "node:fs";

import { promptMemoryDeferred, resolveHygieneDigestEnabled } from "../src/core/config.ts";
import { childSession } from "./lib/child-session.ts";
import { asHookPayload, type HookPayloadBase, readHookInput } from "./lib/stdin.ts";
import { armHookLockWait } from "./lib/lock-wait.ts";

/** What the hook works with once the flag is on: a default-off run loads none of it. */
async function loadParts() {
  const [detect, ceiling, text, state, handover, transcript, hookVault, ownerAcl, platformDirs] =
    await Promise.all([
      import("./lib/detect.ts"),
      import("./lib/host-context-ceiling.ts"),
      import("./lib/hygiene-digest-text.ts"),
      import("./lib/hygiene-digest-state.ts"),
      import("./lib/stop-advisory-handover.ts"),
      import("./lib/transcript.ts"),
      import("./lib/hook-vault.ts"),
      import("../src/core/runtime/owner-acl.ts"),
      import("../src/core/runtime/platform-dirs.ts"),
    ]);
  return {
    summarizeTurn: detect.summarizeTurn,
    detectHookRuntime: ceiling.detectHookRuntime,
    fitHostContextFor: ceiling.fitHostContextFor,
    composeHygieneDigest: text.composeHygieneDigest,
    computeHygieneDigestHash: state.computeHygieneDigestHash,
    hygieneDigestHashMatches: state.hygieneDigestHashMatches,
    writeHygieneDigestHash: state.writeHygieneDigestHash,
    stopAdvisoryHandsOver: handover.stopAdvisoryHandsOver,
    writeStopAdvisoryHandover: handover.writeStopAdvisoryHandover,
    readTranscript: transcript.readTranscript,
    resolveHookVault: hookVault.resolveHookVault,
    searchConfigOperations: hookVault.searchConfigOperations,
    restrictToOwner: ownerAcl.restrictToOwner,
    processDirsEnv: platformDirs.processDirsEnv,
  };
}

type Parts = Awaited<ReturnType<typeof loadParts>>;

async function main(): Promise<void> {
  armHookLockWait("end");
  let payload;
  try {
    payload = asHookPayload(await readHookInput());
  } catch {
    return;
  }

  if (payload.stop_hook_active === true) return;

  // Off is the default and this runs after every turn: one config read,
  // no vault resolution, no heavy imports.
  if (!resolveHygieneDigestEnabled() || promptMemoryDeferred()) return;
  if ((await childSession()) !== null) return;
  const parts = await loadParts();
  const { detectHookRuntime, fitHostContextFor, stopAdvisoryHandsOver, writeStopAdvisoryHandover } =
    parts;

  // Claude Code only: there the line reaches the model through the async
  // `stop-advisory-deliver` hook, with the next user message. On every
  // other runtime a Stop block forces a continuation turn, and an opt-in
  // digest must never do that. Payload-shape
  // detection only, so a silent runtime pays nothing further.
  if (detectHookRuntime(payload) !== "claudecode") return;

  // The default async delivery: the sweep and the ledger write happen here,
  // in the synchronous hook, and only the line goes to the async
  // `stop-advisory-deliver` hook. `stop_advisory_delivery: "sync"` prints
  // it here instead, as a synchronous Stop `additionalContext`.
  const handsOver = await stopAdvisoryHandsOver(payload);
  let digest: HygieneDigest | null = null;
  let handedOver = false;
  try {
    digest = await computeDigest(parts, payload);
  } finally {
    // Past the gates the deliver hook waits for this producer, so the
    // hand-over is written on every path, "nothing" and a crash included.
    if (handsOver) {
      handedOver = writeStopAdvisoryHandover(payload, "hygiene-digest", digest?.line ?? null);
    }
  }
  if (digest === null) return;
  // A hand-over that never landed is a line never delivered: no ledger write.
  if (handsOver && !handedOver) return;

  if (!handsOver) {
    // One blocking write to fd 1, not process.stdout.write: a write error
    // must surface HERE, before the ledger write below. Bun and Node
    // deliver stdout errors asynchronously, which would resolve main,
    // record this state as emitted while the line never landed, and crash
    // with a stderr banner. The synchronous write throws into main's
    // fail-soft catch instead and the next eligible turn re-emits - the
    // lose-not-duplicate order made real, not just ordered.
    writeSync(
      1,
      `${JSON.stringify({ hookSpecificOutput: { hookEventName: "Stop", additionalContext: fitHostContextFor(payload, digest.line) } })}\n`,
    );
  }
  // Lose-not-duplicate: the ledger records the state only after the line
  // was printed or handed over, so a crash in between re-emits rather than
  // going silent.
  digest.commit();
}

/** A digest line to deliver, and the ledger write that records it as delivered. */
interface HygieneDigest {
  readonly line: string;
  readonly commit: () => void;
}

/** The sweep: the digest line for this turn, or null when there is nothing new. */
async function computeDigest(
  {
    summarizeTurn,
    composeHygieneDigest,
    computeHygieneDigestHash,
    hygieneDigestHashMatches,
    writeHygieneDigestHash,
    readTranscript,
    resolveHookVault,
    searchConfigOperations,
    restrictToOwner,
    processDirsEnv,
  }: Parts,
  payload: HookPayloadBase,
): Promise<HygieneDigest | null> {
  const transcriptPath = payload.transcript_path;
  if (typeof transcriptPath !== "string" || transcriptPath.length === 0) return null;

  let signal;
  try {
    signal = readTranscript(transcriptPath);
  } catch {
    return null;
  }

  const summary = summarizeTurn(signal.toolCalls, signal.bashCommands);
  if (!summary.hadArtifact) return null;

  const vault = resolveHookVault();
  if (vault === null) return null;

  // Heavy imports, only past every gate: the detector sweep and the
  // search index are the whole cost of this hook.
  // The scan comes from its own file: this hook has no room for the door
  // and the opener of upkeep.
  const { runHygieneScan } = await import("../src/core/upkeep/hygiene/scan.ts");
  const operations = {
    ...(await (await import("../src/core/rules/index.ts")).openRules().groups("upkeepScan")),
    ...(await (await import("../src/core/claims/index.ts")).openClaims().groups("upkeepScan")),
  };
  const { resolveSearchConfig, SEARCH_CONFIG_MEMBERS } = await (
    await import("../src/core/search/index.ts")
  )
    .openSearch()
    .config();
  const { measureFromIndex } = await (
    await import("../src/core/search/index.ts")
  )
    .openSearch()
    .ratchet();
  // The ledger is machine state: the vault before the switch, the
  // device-local state once store-only (nothing written into the vault).
  const { machineStateRoot } = await import("../src/core/state/machine-state.ts");

  const searchOperations = await searchConfigOperations(defaultConfigPath());
  requirePolicyOperations(searchOperations, SEARCH_CONFIG_MEMBERS.always, "hygiene-digest");
  const report = runHygieneScan(vault, {
    now: new Date(),
    configPath: defaultConfigPath(),
    operations,
  });
  // The dangling-link measurement must never fail the digest: resolving
  // the search config itself can throw (a bad `search_chunk_size` env or
  // config value), and an index that cannot be measured is unmeasured.
  // Both degrade to `null` here, never flattened into a zero - the same
  // composition the hygiene tool makes (measured:false with a reason).
  let danglingLinks: number | null = null;
  try {
    const measurement = await measureFromIndex(
      resolveSearchConfig({
        configPath: defaultConfigPath(),
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        vault,
        searchOperations,
      }),
    );
    danglingLinks = measurement.measurable ? measurement.dangling : null;
  } catch (e) {
    if (e instanceof MissingOperationError) throw e;
    // Absorbed: the count is unmeasured, the findings still surface.
  }

  const line = composeHygieneDigest({ findings: report.findings, danglingLinks });
  if (line === null) return null;

  const hash = computeHygieneDigestHash({ findings: report.findings, danglingLinks });
  const stateRoot = machineStateRoot(vault);
  if (hygieneDigestHashMatches(stateRoot, hash)) return null;
  return { line, commit: () => writeHygieneDigestHash(stateRoot, hash) };
}

main().catch((error: unknown) => {
  // Never deadlock on a hook crash. An installation that lacks an operation
  // is named, since silence reads as "nothing to report".
  if (error instanceof MissingOperationError) {
    process.stderr.write(`hygiene-digest: ${error.message}\n`);
  }
});
