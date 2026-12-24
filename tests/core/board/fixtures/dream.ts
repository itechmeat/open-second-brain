/**
 * Shared fixtures of the board's dream step tests (task-board WP12 12.2,
 * 12.3): one store environment with a home folder for the host roots, the
 * dream owner claimed on this device, the clock moved by days, the step's
 * proposals read back, a live capture whose quote is relayed, and a Claude
 * transcript of a session under the home folder's host root.
 */
import { TEST_BOARD } from "../../../helpers/board-dream.ts";
import { OWN_STORE } from "../../../helpers/own-store.ts";
import { testPlace } from "../../../helpers/dream-place.ts";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setSystemTime } from "bun:test";

import { captureItems } from "../../../../src/core/board/capture.ts";
import { readBoardDreamLogs } from "../../../../src/core/board/dream-reads.ts";
import { configuredBoardStore } from "../../../../src/core/board/read.ts";
import { assertDreamOwner } from "../../../../src/core/dream/owner/gate.ts";
import { claimDreamOwner } from "../../../../src/core/dream/owner/owner.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { switchDevice } from "../../brain/store-only/fixtures.ts";
import { agentCapture } from "./capture.ts";
import { writeClaudeTranscript, type FixtureTurn } from "./intake.ts";
import { boardRecords } from "./projection.ts";

/** The module of the reads before a pass, for a test of a caller that watches what it hands them. */
export * as dreamReads from "../../../../src/core/board/dream-reads.ts";
/** The owner role on a store handle, for tests that hold the store themselves. */
export { assertDreamOwnerOn, lookAtDreamOwner } from "../../../../src/core/dream/owner/gate.ts";
export {
  claimDreamOwner,
  readDreamOwner,
  requestDreamOwner,
} from "../../../../src/core/dream/owner/owner.ts";

export const DAY = 86_400_000;
/** The first day of every test's clock. */
export const T0 = Date.parse("2026-10-01T09:00:00Z");
/** In every card title and in a log's path: never in anything the dream persists or shares. */
export const DREAM_MARKER = "zqdreammarkerzq";

export interface DreamEnv {
  readonly e: StoreEnv;
  readonly home: string;
  readonly host: { readonly home: string; readonly env: Record<string, string> };
  readonly store: () => StoreHandle;
}

/**
 * One store environment at `T0`, with a home folder for the host roots;
 * `switched` makes it a machine switched to the store, where the dream
 * owner gate opens the store (on a vault that keeps its legacy tree it
 * answers `unbound` without looking at the store).
 */
export function dreamEnv(
  prefix: string,
  options: Parameters<typeof makeStoreEnv>[1] & { readonly switched?: boolean } = {},
): DreamEnv {
  setSystemTime(new Date(T0));
  const { switched, ...rest } = options;
  const e = makeStoreEnv(prefix, switched === true ? { legacyTree: false, ...rest } : rest);
  if (switched === true) switchDevice(e.storeRoot);
  const home = join(e.parent, "home");
  mkdirSync(home, { recursive: true });
  return { e, home, host: { home, env: {} }, store: () => configuredBoardStore(OWN_STORE)! };
}

/** The clock `days` days after `T0`. */
export function onDay(days: number): Date {
  const at = new Date(T0 + days * DAY);
  setSystemTime(at);
  return at;
}

/** Claim the dream owner role on this device and settle the claim with one look. */
export function ownDream(e: StoreEnv): void {
  claimDreamOwner(configuredBoardStore(OWN_STORE)!, "claude", {
    writer: "o2b",
    authority: "human",
  });
  try {
    assertDreamOwner(e.vault, { place: testPlace(), live: true });
  } catch {
    // The first look settles the claim; a second answers the owner.
  }
}

/** The `card-proposal` records of this device's board: [card, proposal]. */
export function proposals(e: StoreEnv): Array<[string, string]> {
  return boardRecords(e.storeRoot, "private")
    .filter((r) => r.record.kind === "card-proposal")
    .map((r) => [String(r.record.body["card"]), String(r.record.body["proposal"])]);
}

/** A live request captured in session `session`, its quote relayed; the card's identity. */
export function liveRequest(vault: string, title: string, quote: string, session: string): string {
  const answer = captureItems(
    vault,
    [{ kind: "request", title, quote }],
    agentCapture({ session }),
  );
  const identity = answer.results[0]?.identity;
  if (identity === undefined || identity === null) throw new Error("not captured");
  return identity;
}

/** A Claude transcript of `session` under the home folder's host root; its path. */
export function claudeSession(
  home: string,
  session: string,
  turns: ReadonlyArray<FixtureTurn>,
  folder = "-p",
): string {
  return writeClaudeTranscript(
    join(home, ".claude", "projects", folder, `${session}.jsonl`),
    session,
    turns,
  );
}

/** The step's reads of this machine's logs, as a caller makes them before the pass. */
export async function readsOf(d: DreamEnv) {
  const reads = await readBoardDreamLogs(d.e.vault, { host: d.host, ...TEST_BOARD, leftMs: null });
  if (reads === null) throw new Error("no reads");
  return reads;
}
