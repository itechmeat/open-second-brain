/**
 * The render pass without a manual command (design D7): the end of every
 * dream pass and the session-start hook run it, so the view writer keeps
 * the view current and doctor does not report it silent.
 *
 * The same trigger first runs the automatic transition import of a
 * switched machine, which the entry that starts the pass loads and hands
 * in (the `transition` group of `store-migration/index.ts`).
 *
 * Rules:
 *
 *  - **Only where the store is in use.** No store at the resolved root,
 *    or no device id configured (none is ever minted here), means nothing
 *    runs and `null` is returned, so a machine that never opted in pays one
 *    `stat` and its dream summary is unchanged.
 *  - **Cheap off the writer.** The pass reads the writer records first and
 *    stops there on any other machine (`render.ts`).
 *  - **Throttled from hooks.** The session-start trigger runs at most once
 *    an hour per device; the stamp is written before the pass, so a pass
 *    that dies does not retry at every session start.
 *  - **Bounded.** A trigger may pass a time budget; the pass stops between
 *    pages once it runs out, and the rest wait for the next pass.
 *  - **Fail open.** Every failure of the pass is returned as
 *    `{ status: "error" }`, never thrown: a dream pass or a session start
 *    must not fail because the view could not be rendered. A caller that
 *    passes no pulse operations, or no transition import, is refused by
 *    name before anything runs: a missing host input is a wiring fault,
 *    not a render failure.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readDeviceId, resolveAgentName, resolveVault, VIEW_TARGET_HOST } from "../config.ts";
import { readVaultIdentity } from "../brain/vault-identity.ts";
import { collectBetweenSteps } from "../runtime/collect-garbage.ts";
import { purgeLostBoardHtml } from "../store/partition-leave.ts";
import { inspectStore, openStore, type StoreHandle } from "../store/store-open.ts";
import type { PreferenceBodies, StoreMigrationGroupsOf } from "../store-migration/index.ts";
import { requireMembers } from "../paths/index.ts";
import { resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import { VIEW_AUTO_PASS_FILE, VIEW_AUTO_PASS_INTERVAL_MS, VIEW_STATE_DIR } from "./constants.ts";
import type { BoardPageStep, PulseViewOperations } from "../pulse/view-operations.ts";
import { requirePulseViewOperations } from "../pulse/view-operations.ts";
import { runViewPass, type ViewPassReport } from "./render.ts";
import { resolveViewTarget } from "./target.ts";
import { processFacts } from "../runtime/process-identity.ts";
import { processDirsEnv } from "../runtime/platform-dirs.ts";

/**
 * The import of late legacy writes a pass runs before it renders, and what
 * it takes of the rules module; the entry that starts the pass loads both.
 */
export interface TransitionImport extends Pick<
  StoreMigrationGroupsOf<"transition">,
  "runAutoTransition"
> {
  readonly preferenceText: PreferenceBodies;
}

/** `given`, or a refusal by name before anything runs. */
export function requireTransitionImport(
  given: TransitionImport | null | undefined,
  consumer: string,
): TransitionImport {
  requireMembers(given?.preferenceText, ["preferencePageBody", "withPreferenceProse"], consumer);
  requireMembers(given, ["runAutoTransition"], consumer);
  return given!;
}

/** What started the pass. */
export type AutoViewTrigger = "dream" | "session-start" | "worker";

interface AutoViewPassOptions extends TransitionImport {
  readonly configPath?: string;
  /** Wall clock (default `Date.now`). */
  readonly now?: () => number;
  /** Stop between pages once this many milliseconds have passed. */
  readonly budgetMs?: number;
  /**
   * Called once the store is known to be in use here and the pass is not
   * throttled, before anything is read: a dream pass opens its `view`
   * progress stage there.
   */
  readonly onStart?: () => void;
  /** The pulse board's view and launch operations, supplied by host or entry code. */
  readonly pulse: PulseViewOperations;
}

/**
 * The options of one pass. A dream or worker pass names its board page step:
 * the step as the entry loaded it, or `null` when the entry found no page to
 * refresh. The pass is synchronous and loads nothing itself; a session start
 * has no step.
 */
export type AutoViewOptions = AutoViewPassOptions &
  (
    | { readonly trigger: "session-start"; readonly boardPage?: undefined }
    | { readonly trigger: "dream" | "worker"; readonly boardPage: BoardPageStep | null }
  );

export type AutoViewResult =
  | ViewPassReport
  | { readonly status: "throttled" }
  | { readonly status: "error"; readonly error: string };

function autoPassPath(store: StoreHandle): string {
  return join(store.deviceStateDir, VIEW_STATE_DIR, VIEW_AUTO_PASS_FILE);
}

/** Whether the hourly hook pass ran recently; records this one when not. */
function throttled(store: StoreHandle, nowMs: number): boolean {
  const path = autoPassPath(store);
  try {
    const last = (JSON.parse(readFileSync(path, "utf8")) as { at?: unknown }).at;
    if (
      typeof last === "number" &&
      nowMs - last >= 0 &&
      nowMs - last < VIEW_AUTO_PASS_INTERVAL_MS
    ) {
      return true;
    }
  } catch {
    // never ran, or unreadable: run now
  }
  mkdirSync(join(store.deviceStateDir, VIEW_STATE_DIR), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ at: nowMs })}\n`);
  return false;
}

/** The opened store, or `null` when this machine does not use one. */
function storeInUse(configPath: string | undefined): StoreHandle | null {
  const { root } = resolveConfiguredStoreRoot(configPath);
  if (inspectStore(root) === null) return null;
  const device = readDeviceId(configPath);
  if (device === null) return null;
  return openStore({ root, device });
}

/** One render pass for `options.trigger`; `null` when the store is not in use here. */
export function runAutoViewPass(options: AutoViewOptions): AutoViewResult | null {
  const pulse = requirePulseViewOperations(options.pulse, "runAutoViewPass");
  if (
    options.trigger !== "session-start" &&
    (options.boardPage as BoardPageStep | null | undefined) === undefined
  ) {
    throw new Error(
      "runAutoViewPass: a dream or worker pass takes its board page step from the entry that " +
        "starts it, loaded when the page exists, or null when there is no page",
    );
  }
  const { preferenceText, runAutoTransition } = requireTransitionImport(options, "runAutoViewPass");
  const now = options.now ?? Date.now;
  try {
    // The board's page goes when the private partition is lost, before the
    // store is looked for: no store opens then (task-board, design D20.7).
    purgeLostBoardHtml(
      resolveConfiguredStoreRoot(options.configPath).root,
      resolveVault(options.configPath),
      VIEW_TARGET_HOST,
    );
    const store = storeInUse(options.configPath);
    if (store === null) return null;
    if (options.trigger === "session-start" && throttled(store, now())) {
      return { status: "throttled" };
    }
    // The budget runs from the start of the pass, the transition import
    // below included: the whole pass is synchronous, so nothing else can
    // stop it inside the hook's ceiling. Measured on the pass's own clock.
    options.onStart?.();
    const started = now();
    const vault = resolveVault(options.configPath);
    const agent = resolveAgentName(options.configPath);
    // A switched machine first imports late legacy writes of machines still
    // on an old release (task 2.4), so the view renders them too. It has
    // its own hourly throttle and never fails the render.
    runAutoTransition({
      store,
      vault,
      agent,
      at: { dirs: processDirsEnv(), ...processFacts() },
      vaultId: vault === null ? null : (readVaultIdentity(vault)?.vault_id ?? null),
      trigger: options.trigger,
      preferenceText,
      ...(options.now !== undefined ? { now: options.now } : {}),
    });
    // The import reads the whole store, shard by shard, and keeps little of
    // it; its garbage is collected before the render reads the store again,
    // or the pass's peak memory is the two reads together.
    collectBetweenSteps();
    const target = resolveViewTarget(store.root, options.configPath, vault);
    const budget = options.budgetMs;
    const report = runViewPass(store, {
      target: target?.dir ?? null,
      ...(target !== null ? { targetOrigin: target.origin } : {}),
      vault,
      agent,
      pulse,
      ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
      ...(options.now !== undefined ? { now: options.now } : {}),
      ...(budget !== undefined
        ? { shouldStop: () => now() - started > budget, deadlineMs: started + budget }
        : {}),
    });
    // The board's page, while it exists, at the end of a dream pass or a
    // migration worker's pass, inside what is left of the budget, failing
    // open; never at a session start, whose hook it could take past its
    // time limit on a large board. The entry that started the pass loaded
    // the publisher when the page existed, and handed the step in.
    const left = budget === undefined ? undefined : budget - (now() - started);
    const boardPage = options.boardPage ?? null;
    if (
      options.trigger !== "session-start" &&
      boardPage !== null &&
      (left === undefined || left >= boardPage.minBudgetMs) &&
      boardPage.pageExists(store)
    ) {
      boardPage.refresh({
        store,
        vault,
        now,
        ...(left !== undefined ? { leftMs: left, deadlineMs: started + budget! } : {}),
        ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
      });
    }
    return report;
  } catch (err) {
    return { status: "error", error: err instanceof Error ? err.message : String(err) };
  }
}

/** One line for a report: what the pass did, naming the writer when this is not it. */
export function describeAutoView(result: AutoViewResult): string {
  switch (result.status) {
    case "not-writer":
      return `this machine writes no view page; the view writer is ${result.writer}`;
    case "rendered": {
      const written = result.pages.filter((p) => p.status === "written").length;
      const deferred = result.pages.filter((p) => p.status === "deferred").length;
      const removed = result.pages.filter((p) => p.status === "removed").length;
      return (
        `rendered ${result.pages.length - removed} page(s), ${written} changed` +
        (removed > 0 ? `, ${removed} removed` : "") +
        (deferred > 0 ? `, ${deferred} deferred to the next pass` : "") +
        (result.notice !== undefined ? `. ${result.notice}` : "")
      );
    }
    case "released":
      return `handed the view writer role to ${result.to}`;
    case "error":
      return `the view could not be rendered: ${result.error}`;
    case "incomplete-read":
      return "the view was not rendered: some shards could not be read";
    case "no-writer":
      return "no machine renders the view yet";
    case "waiting-for-claim":
      return "this machine just took the view writer role; it renders from its next pass";
    case "no-target":
      return "no view folder is configured";
    case "throttled":
      return "the view was rendered less than an hour ago";
  }
}

/**
 * The audit line of a pass worth one: `ok` only for a rendered pass whose
 * pages were all written, unchanged or deferred by the budget; the pages
 * that were not written with their reason, and the unreadable shards of an
 * incomplete read, so the line says what to fix.
 */
export function autoViewAudit(result: AutoViewResult): [boolean, Record<string, unknown>] {
  const failed =
    result.status === "rendered"
      ? result.pages
          .filter(
            (p) => p.status !== "written" && p.status !== "unchanged" && p.status !== "removed",
          )
          .map((p) => ({
            page: p.page,
            status: p.status,
            ...(p.detail ? { detail: p.detail } : {}),
          }))
      : [];
  const ok = result.status === "rendered" && failed.every((p) => p.status === "deferred");
  return [
    ok,
    {
      status: result.status,
      summary: describeAutoView(result),
      ...(failed.length > 0 ? { pages: failed } : {}),
      ...(result.status === "incomplete-read" ? { shards: result.shards } : {}),
      ...(result.status === "error" ? { error: result.error } : {}),
    },
  ];
}
