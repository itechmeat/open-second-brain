import { boardStoreSource } from "../../src/core/maintenance/board-store.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * The hook-side glue of the session start digest's topic and pinned
 * blocks (task 4.2, design D10 `head_select`, D20): reads the topics at
 * local reach (`readTopics`), resolves the session's project scope,
 * selects and orders the heads (deterministic fallback, then the
 * `head_select` decision use) and builds the pinned block. Returns the
 * two blocks plus the meter entries the digest charges them with.
 *
 * Then the board's ready titles (change task-board, WP11; design D10.1):
 * the board's project of the session's directory (`resolveBoardProject`,
 * its git probe bounded by `BOARD_SESSION_PROBE_MS` or by what is left of
 * the hook's decision wait, whichever is less) and
 * the block of `boardSessionBlock` within the room the heads and pinned
 * blocks leave of their share (`agentRoomChars`), so neither of them ever
 * changes for it. A block whose read or probe ends past that deadline is
 * left out. The session start hook hands in its source of the board
 * (`board`), whose one read its notice's quiet questions share (lead ruling
 * on the report of WP12, item 4); the block asks for it only once it has a
 * project and a count above 0.
 *
 * Fail-open everywhere: no store, no project, no topics, an unreadable
 * fold or a spent budget all answer empty blocks, and the digest stays
 * byte-identical to before.
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";

import { projectKeyOf } from "../../src/core/brain/project-identity.ts";
import { callerLinkConfigPaths, discoverConfig } from "../../src/core/config.ts";
import {
  decisionThresholdsPathFor,
  resolveDecisionModelConfig,
} from "../../src/core/decision-model/config.ts";
import type { DecisionProvider } from "../../src/core/decision-model/index.ts";
import { runHeadSelect } from "../../src/core/delivery/agent-context/head-select.ts";
import {
  buildHeadsBlock,
  unreadHeadsBlock,
  candidateTopicHeads,
} from "../../src/core/delivery/agent-context/heads.ts";
import { budgetCutLine } from "../../src/core/delivery/agent-context/budget-line.ts";
import { buildPinnedBlock } from "../../src/core/delivery/agent-context/pinned-block.ts";
import { configuredStore } from "../../src/core/store/read/store-entities.ts";
import { openPulse } from "../../src/core/pulse/index.ts";
import {
  pulseViewOperations,
  noteMissingPulseOperation,
} from "../../src/core/maintenance/pulse-operations.ts";
import { servedPulseWebAddress } from "../../src/core/pages/index.ts";
import { openTopics } from "../../src/core/topics/index.ts";
import {
  BOARD_READY_ORIGIN,
  openBoard,
  SESSION_BLOCK_MAX_CHARS,
  type SessionBoardSource,
} from "../../src/core/board/index.ts";
import { readGitRepositoryLayout } from "../../src/core/project-history/git/reader.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { sayMissingOperation } from "./board-session.ts";
import type { InjectionMeter } from "./standing-block.ts";
import { LANE_BUDGETED } from "./standing-block.ts";
import type { InjectionLimits } from "./active-context.ts";
import { restrictToOwner } from "../../src/core/runtime/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
const { resolveNamedSecret: hookResolveSecret } =
  await import("../../src/core/brain/secrets/index.ts");

/** The `head_select` options the glue hands on (an injected provider in tests). */
export interface AgentContextBlocksOptions {
  readonly vault: string;
  readonly workspaceDir: string | null;
  readonly limits: InjectionLimits;
  readonly meter: InjectionMeter;
  readonly remainingMs: number;
  readonly provider?: DecisionProvider;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly configPath?: string;
  /** The host's measure the caps are applied in (UTF-16 by default, UTF-8 bytes for Codex). */
  readonly measure?: (text: string) => number;
  /**
   * The caller's source of this device's board (`sessionBoardSource`), or
   * `null` when it found no board to read; absent, the board is read here.
   */
  readonly board?: SessionBoardSource | null;
}

/** The board's git probe at session start: the hook's hosts end a session start hook at 3 s. */
export const BOARD_SESSION_PROBE_MS = 500;

/** The branch the workspace's `.git/HEAD` names, or null. */
function workspaceBranch(workspaceDir: string | null): string | null {
  if (workspaceDir === null) return null;
  try {
    const head = readFileSync(`${workspaceDir}/.git/HEAD`, "utf8").trim();
    const match = /^ref: refs\/heads\/(.+)$/.exec(head);
    return match === null ? null : match[1]!;
  } catch {
    return null;
  }
}

export interface AgentContextBlocks {
  /** The fenced topic heads block, or "" when there is nothing to show. */
  readonly headsBlock: string;
  /** The pinned block, or "" when there is no pinned context. */
  readonly pinnedBlock: string;
  /** The board's ready titles, or "" (task-board WP11). */
  readonly boardBlock: string;
  /** Candidate topics the digest does not show, whatever the reason. */
  readonly droppedHeads: number;
}

/** Build both blocks; never throws. */
export async function buildAgentContextBlocks(
  options: AgentContextBlocksOptions,
): Promise<AgentContextBlocks> {
  const deadline = Date.now() + Math.max(0, options.remainingMs);
  const heads = await buildHeads(options);
  const pinned = buildPinned(options);
  const board = await buildBoard(options, deadline, [heads.block, pinned.block]);
  return {
    headsBlock: heads.block,
    pinnedBlock: pinned.block,
    boardBlock: board,
    droppedHeads: heads.dropped,
  };
}

/**
 * The board's ready titles in the room the heads and pinned blocks leave
 * of their share; "" when there is none, when the session's directory is
 * no project, or when the probe or the read ends past `deadline`.
 */
async function buildBoard(
  options: AgentContextBlocksOptions,
  deadline: number,
  before: ReadonlyArray<string>,
): Promise<string> {
  try {
    const measure = options.measure ?? ((text: string) => text.length);
    const room =
      options.limits.agentRoomChars === undefined
        ? SESSION_BLOCK_MAX_CHARS
        : options.limits.agentRoomChars - before.reduce((sum, block) => sum + measure(block), 0);
    if (room <= 0 || options.workspaceDir === null || options.board === null) return "";
    const { boardSessionBlock, boardSessionStore, resolveBoardProject } = await openBoard().groups(
      "project",
      "session",
    );
    const source = await boardStoreSource(options.configPath);
    // Refusals first: below local reach, or where the board is not held, no project is resolved.
    const store = options.board === undefined ? boardSessionStore(source) : options.board.store;
    if (store === null) return "";
    const probeMs = Math.min(BOARD_SESSION_PROBE_MS, deadline - Date.now());
    if (probeMs <= 0) return "";
    const board = options.board;
    const project = resolveBoardProject(options.workspaceDir, options.vault, {
      reach: TRANSPORT_REACH.local,
      // The home folder as the board's tool and verb read it (`boardHomeDir`), never a project.
      homeDir: process.env[process.platform === "win32" ? "USERPROFILE" : "HOME"] || homedir(),
      // The two members the resolver reads: the whole host record would load the session adapters.
      boardHost: { environment: () => process.env, repositoryLayout: readGitRepositoryLayout },
      timeoutMs: probeMs,
      // The key an earlier release gave is looked up in the read the block makes anyway.
      ...(board
        ? {
            heldProject: (key: string) => {
              const read = board.readOnce()?.read ?? null;
              if (read === null || "refused" in read) return false;
              return [...read.fold.cards.values()].some((card) => card.project === key);
            },
          }
        : { source }),
    });
    if (project === null || Date.now() >= deadline) return "";
    const block = boardSessionBlock(options.vault, {
      project: project.key,
      now: new Date(),
      source,
      store,
      ...(board ? { read: () => board.readOnce()?.read ?? null } : {}),
      maxChars: room,
      measure,
    });
    if (block === "" || Date.now() >= deadline) return "";
    options.meter.sources.push({
      name: BOARD_READY_ORIGIN,
      text: block,
      lane: LANE_BUDGETED,
      outsideBoundary: false,
    });
    return block;
  } catch (err) {
    // An operation the hook left out is said, and the injection goes on.
    sayMissingOperation(err);
    return "";
  }
}

function buildPinned(options: AgentContextBlocksOptions): { block: string } {
  try {
    const pinned = buildPinnedBlock({
      caller: {
        vault: options.vault,
        workspaceDir: options.workspaceDir,
        configPath: options.configPath,
      },
      maxChars: options.limits.pinnedMaxChars,
      ...(options.measure !== undefined ? { measure: options.measure } : {}),
    });
    // A cut is recorded for the digest's one note, even when nothing of
    // the pinned context fit at all.
    if (pinned.cut) {
      options.meter.cuts.push({
        source: "pinned-context",
        keptChars: pinned.keptChars,
        totalChars: pinned.totalChars,
        itemsKept: 0,
        itemsTotal: 0,
        sectionsDropped: 0,
        sectionsTotal: 0,
      });
    }
    if (pinned.text === "") return { block: "" };
    options.meter.sources.push({
      name: "pinned-context",
      text: pinned.text,
      lane: LANE_BUDGETED,
      outsideBoundary: false,
    });
    return { block: pinned.text };
  } catch {
    return { block: "" };
  }
}

async function buildHeads(
  options: AgentContextBlocksOptions,
): Promise<{ block: string; dropped: number }> {
  try {
    // The store of the config the decision settings below come from.
    // A session in no project shows no heads: the topics are not read.
    const project = projectKeyOf(options.workspaceDir, options.vault, {
      configPaths: callerLinkConfigPaths(),
    });
    if (project === null) return { block: "", dropped: 0 };
    const store = configuredStore(options.configPath);
    if (store === null) return { block: "", dropped: 0 };
    const { readTopicsOf } = await openTopics().reads();
    const read = readTopicsOf(store);
    if (read.unreadable.length > 0) {
      const text = unreadHeadsBlock(options.limits.topicHeadsMaxChars, options.measure);
      if (text !== "") {
        options.meter.sources.push({
          name: "topic-heads",
          text,
          lane: LANE_BUDGETED,
          outsideBoundary: false,
        });
      }
      return { block: text, dropped: 0 };
    }
    const candidates = candidateTopicHeads(read.fold, project);
    if (candidates.length === 0) return { block: "", dropped: 0 };
    // The decision use reorders the candidates in `enforce`; the
    // deterministic order stands for `off` and `shadow`. The use
    // enforces its own budget again around the call; the glue bounds it
    // once more, so the digest never hangs on a stuck provider.
    let ordered = candidates;
    let droppedBelow = 0;
    // A decision step that fails (an unreadable config, a rejected
    // request) keeps the deterministic order: the heads still show.
    try {
      const env = options.env ?? process.env;
      const config = resolveDecisionModelConfig(
        {
          markSource: processDirsEnv(),
          protectToOwner: restrictToOwner,
          config: discoverConfig(options.configPath).data,
          vault: options.vault,
          env,
          thresholdsPath: decisionThresholdsPathFor(env, defaultConfigPath()),
          resolveSecret: hookResolveSecret,
        },
        defaultConfigPath(),
      );
      const select = runHeadSelect({
        protectToOwner: restrictToOwner,
        config,
        heads: candidates,
        request: { project, branch: workspaceBranch(options.workspaceDir) },
        remainingMs: options.remainingMs,
        env,
        resolveSecret: hookResolveSecret,
        ...(options.provider !== undefined ? { provider: options.provider } : {}),
      });
      // The timer is cleared once the race settles: a pending timer would
      // keep the hook process alive long after its output is written.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cutoff = new Promise<"cutoff">((resolve) => {
        timer = setTimeout(() => resolve("cutoff"), Math.max(0, options.remainingMs));
      });
      let winner: Awaited<typeof select> | "cutoff";
      try {
        winner = await Promise.race([select, cutoff]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
      if (winner !== "cutoff") {
        ordered = [...winner.heads];
        droppedBelow = winner.droppedBelow;
      }
    } catch {
      // The deterministic order stands.
    }
    const block = buildHeadsBlock({
      heads: ordered,
      max: options.limits.topicHeadsMax,
      maxChars: options.limits.topicHeadsMaxChars,
      ...(options.measure !== undefined ? { measure: options.measure } : {}),
      cutLine: (dropped) =>
        budgetCutLine({
          dropped: dropped + droppedBelow,
          what: "topics in this project",
          whatOne: "topic in this project",
          command: `List them with \`o2b topic list --scope project:${project}\` or \`brain_topic\` action \`list\`; open one with \`brain_topic\` action \`show\``,
        }),
      shortCutLine: (dropped) =>
        budgetCutLine({
          dropped: dropped + droppedBelow,
          what: "topics",
          whatOne: "topic",
          command: "See `brain_topic` action `list`",
        }),
    });
    // The agent wrote the topic text: the block rides the untrusted
    // fence, and the fence counts against the block's characters.
    const fenced = block.text;
    if (fenced === "") return { block: "", dropped: block.dropped + droppedBelow };
    options.meter.sources.push({
      name: "topic-heads",
      text: fenced,
      lane: LANE_BUDGETED,
      outsideBoundary: false,
    });
    return { block: fenced, dropped: block.dropped + droppedBelow };
  } catch {
    return { block: "", dropped: 0 };
  }
}

/**
 * The pulse block of the session's group (design D11): the snapshot
 * refreshed within the hooks' lock budget, the block rendered within its
 * budget in the host's measure and fenced as untrusted, or "" off the
 * store, with no group or with nothing to show. Never throws.
 */
export async function buildPulseBlock(options: {
  readonly vault: string;
  readonly workspaceDir: string | null;
  readonly configPath?: string;
  readonly measure?: (text: string) => number;
}): Promise<string> {
  try {
    const { pulseSessionBlock, PULSE_HOOK_LOCK_BUDGET_MS } = await openPulse().groups(
      "block",
      "board",
    );
    return pulseSessionBlock({
      ...options,
      view: await pulseViewOperations(),
      webAddress: servedPulseWebAddress,
      budgetMs: PULSE_HOOK_LOCK_BUDGET_MS,
    });
  } catch (err) {
    noteMissingPulseOperation("the pulse block", err);
    return "";
  }
}
