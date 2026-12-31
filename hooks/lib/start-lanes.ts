/**
 * The lanes of a session start beside the rules (change
 * lighter-faster-context, design D8): the notices, the pulse block, the
 * topic heads, the pinned context and the board's ready titles. A main
 * session gets all of them; a declared child session gets none, and nothing
 * is read for it.
 *
 * The order and the shares are those of `hooks/active-inject.ts`, which
 * delivers them: the notices ride whole or not at all, the pulse block is
 * charged before the heads and the pinned context are sized, and the board
 * takes what those two leave. Each lane records on the meter what it says.
 */
import { renderRuntimeNotices } from "../../src/core/brain/runtime-notices.ts";
import { pendingDreamDigest, type DreamDigestBrief } from "../../src/core/delivery/digest-brief.ts";
import type { BoardStoreSource } from "../../src/core/board/index.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import {
  agentContextLimits,
  joinBlocks,
  separated,
  SOURCE_SESSION_NOTICES,
  type InjectionLimits,
} from "./active-context.ts";
import { buildAgentContextBlocks, buildPulseBlock } from "./agent-context-blocks.ts";
import { sessionStartBoard, type SessionStartBoard } from "./board-session.ts";
import type { HostMeasure } from "./host-context-ceiling.ts";
import { decisionWaitMs, resolveHookCeilingMs } from "./process-ceiling.ts";
import { LANE_BUDGETED, LANE_UNBUDGETED, type InjectionMeter } from "./standing-block.ts";

/** A line of the session's own notices, without a next command. */
export interface SessionNotice {
  readonly code: string;
  readonly severity: "info";
  readonly message: string;
}

export interface StartLanes {
  /** The notices block as delivered, or "". */
  readonly digestBlock: string;
  /** The same block without the dream digest, or "". */
  readonly noteOnlyBlock: string;
  readonly pulseBlock: string;
  readonly headsBlock: string;
  readonly pinnedBlock: string;
  readonly boardBlock: string;
  /** The ceiling the lanes were sized to: the roomy one, or the tight one where the pulse block took more. */
  readonly ceiling: number;
  /** The digest that waited for this start, whether or not it fit. */
  readonly pendingDigest: DreamDigestBrief | null;
  readonly startBoard: SessionStartBoard | null;
}

export const NO_LANES: Omit<StartLanes, "ceiling"> = {
  digestBlock: "",
  noteOnlyBlock: "",
  pulseBlock: "",
  headsBlock: "",
  pinnedBlock: "",
  boardBlock: "",
  pendingDigest: null,
  startBoard: null,
};

export interface StartLanesInput {
  readonly vault: string;
  readonly workspaceDir: string;
  /** A session start, not another event the operator registered the hook on. */
  readonly startsEpoch: boolean;
  readonly startedAtMs: number;
  readonly limits: InjectionLimits;
  readonly meter: InjectionMeter;
  readonly measure: HostMeasure;
  /** The host's ceiling less what a payload keeps free for the whole note at its end. */
  readonly ceiling: number;
  /**
   * The same with the short note: what the notices and the pulse block may
   * fill, which are delivered whole or not at all and go before that note.
   */
  readonly tightCeiling: number;
  /** The payload will be split, so no ceiling holds for the whole of it. */
  readonly splits: boolean;
  /** The text ahead of every lane. */
  readonly opening: string;
  readonly scopedBlock: string;
  readonly boardStore: () => Promise<BoardStoreSource>;
  /** The notices beside the dream digest, in their order. */
  readonly notices: ReadonlyArray<SessionNotice>;
}

/** The lanes of a main session. */
export async function mainSessionLanes(input: StartLanesInput): Promise<StartLanes> {
  const { vault, workspaceDir, startsEpoch, limits, meter, measure, splits, tightCeiling } = input;
  const { opening, scopedBlock } = input;
  // This device's board, read once and only where the notice or the block can show it.
  const startBoard = startsEpoch ? await sessionStartBoard(vault, await input.boardStore()) : null;
  const sessionBoard = startBoard?.board;
  const pendingDigest = startsEpoch
    ? pendingDreamDigest(vault, undefined, TRANSPORT_REACH.local, sessionBoard)
    : null;
  const renderNotices = (withDigest: boolean): string => {
    const notices = [
      ...(withDigest && pendingDigest !== null
        ? [{ code: "dream-digest", severity: "info" as const, message: pendingDigest.text }]
        : []),
      ...input.notices,
    ];
    return notices.length === 0 ? "" : renderRuntimeNotices(notices);
  };
  const candidateDigestBlock = renderNotices(true);
  const fits = (block: string): boolean =>
    block.length > 0 && separated(measure(joinBlocks([opening, block]))) <= tightCeiling;
  // The digest and the day note share one notices block; a digest too
  // long for the room left still lets the one-line note through.
  const noteOnlyBlock = renderNotices(false);
  const digestBlock = fits(candidateDigestBlock)
    ? candidateDigestBlock
    : fits(noteOnlyBlock)
      ? noteOnlyBlock
      : "";
  if (digestBlock.length > 0) {
    meter.sources.unshift({
      // Its own id: this block rides the payload beside the memory
      // context, not inside it, so it is not one of the memory
      // sub-bodies the injection ledger's attribution joins over.
      name: SOURCE_SESSION_NOTICES,
      text: digestBlock,
      lane: LANE_UNBUDGETED,
      outsideBoundary: false,
    });
  }
  // The pulse block of the session's group (design D11): delivered
  // only when it fits beside the standing rules, the scoped rules and the
  // notices under the ceiling, and charged before the heads and the
  // pinned context are sized, so they shrink to make room for it.
  const pulseCandidate = await buildPulseBlock({ vault, workspaceDir, measure });
  const withPulse = separated(
    measure(joinBlocks([opening, scopedBlock, digestBlock, pulseCandidate])),
  );
  const pulseBlock = splits || withPulse <= tightCeiling ? pulseCandidate : "";
  if (pulseBlock.length > 0) {
    meter.sources.push({
      name: "pulse-board",
      text: pulseBlock,
      lane: LANE_BUDGETED,
      outsideBoundary: false,
    });
  }
  // Where these leave no place for the whole note at the end, that note gives
  // way first, and the lanes below share the room beside the short one.
  const ahead = separated(measure(joinBlocks([opening, scopedBlock, digestBlock, pulseBlock])));
  const ceiling = ahead <= input.ceiling ? input.ceiling : tightCeiling;
  // The head_select wait ends at half the ceiling, so the memory
  // context and the output still fit before the ceiling exits. Measured
  // here, after the pulse block (which opens the store and may wait
  // for its refresh lock), so the wait is what is really left.
  const remainingMs = decisionWaitMs(resolveHookCeilingMs(), Date.now() - input.startedAtMs);
  const { headsBlock, pinnedBlock, boardBlock } = await buildAgentContextBlocks({
    vault,
    workspaceDir,
    limits: agentContextLimits(
      limits,
      scopedBlock.length + pulseBlock.length + digestBlock.length,
      splits ? null : Math.max(0, ceiling - separated(measure(opening))),
    ),
    meter,
    remainingMs,
    measure,
    ...(sessionBoard !== undefined ? { board: sessionBoard } : {}),
  });
  return {
    digestBlock,
    noteOnlyBlock,
    pulseBlock,
    headsBlock,
    pinnedBlock,
    boardBlock,
    ceiling,
    pendingDigest,
    startBoard,
  };
}
