/**
 * The delivery of the operator's context payload into a delegated
 * sub-agent (context-injection-pipeline), for the SubagentStart /
 * PostToolUse hook `hooks/subagent-inject.ts`, which loads this file only
 * for a payload that names a sub-agent.
 *
 * The session-start digest never reaches a sub-agent: SessionStart fires
 * once for the main thread, while the agent that performs the actual
 * writes can be exactly the one running without the operator's context.
 *
 * Two channels, one ledger:
 *
 *   - SubagentStart (primary) fires when the host spawns the sub-agent,
 *     before its first prompt, so the payload is in place from the first
 *     turn. The host fires it again with a later message to the same
 *     sub-agent, drops the text while the first copy is still in the
 *     context, and injects it when a compaction removed that copy.
 *     No tool gating: the event itself marks a sub-agent start.
 *   - PostToolUse (fallback) keeps this carrier working on runtimes
 *     without the SubagentStart event. It fires on the sub-agent's
 *     write-shaped tool calls - the moments learned rules govern - and
 *     stays silent for read-only subagents.
 *
 * The fallback feeds the once-per-sub-agent ledger, so on a host with
 * both events the write-shaped calls of an already-served sub-agent
 * stay silent. The primary channel never consults that ledger: only the
 * host knows whether the first copy is still there, so this hook answers
 * every event with the whole text. A compaction itself fires no
 * SubagentStart: the host announces it as a SessionStart with the
 * `agent_id` of the sub-agent. That one gets the same text, through
 * `hooks/active-inject.ts`, and is recorded nowhere: its start was.
 *
 * Payload (composed by hooks/lib/active-context.ts, the same assembly
 * the session-start lane uses), led on SubagentStart by one product line
 * when this machine's brain store opens: who reads the sub-agent's report,
 * and that outcomes, findings and questions for the owner go into it
 * (`REPORTING_LINE` of `core/runtime`). Then the operator's standing rules,
 * then the scoped operator rules for this project and this device, then
 * the budgeted active context - runtime notices, the rendered
 * Brain/active.md body, lessons - under the same
 * `active.inject_budget_chars` ceiling, whose tier ladder degrades
 * oversized sections. Absence and failure stay different answers: a
 * rules read that FAILED delivers the explicit failure block naming the
 * path, because a subagent must never mistake "no rules were written"
 * for "the rules could not be read"; a memory assembly that throws
 * degrades the memory lane to empty and never takes the rules lanes
 * down with it.
 *
 * Contract (identical for every runtime):
 *   stdin: hook payload JSON with `hook_event_name`, the host-assigned
 *     `agent_id` that marks a sub-agent, and - on the PostToolUse
 *     fallback only - `tool_name` / `tool_input`.
 *   stdout: nothing, or one line with the payload:
 *     { "hookSpecificOutput": { "hookEventName": "SubagentStart" |
 *                                           "PostToolUse",
 *                               "additionalContext": "<payload>" } }
 *     the envelope must name the event it rode in on - a host validates
 *     hook output against a per-event schema, so a SubagentStart
 *     delivery under the PostToolUse name (or the reverse) is rejected
 *     and echoed back as a validation error. A `decision: "block"` is
 *     never a context channel on either event: on PostToolUse the tool
 *     result already exists, so a block is rejection feedback about that
 *     result (Codex marks the hook Blocked), not additive context. The
 *     output helper is local to this file so hooks/lib/messages.ts
 *     stays untouched.
 *
 * The delivered agent ids live in the per-session hook-state ledger
 * (`o2b.subagent_inject.delivered`, capped, 24 h TTL); the fallback
 * consults it before emitting, the primary channel does not. Each record
 * also names the vault-relative note paths the delivered payload was
 * built from, so the answer-time quote check (answer-trust wave) can
 * verify that sub-agent's quoted spans against the evidence it actually
 * had. The id is recorded AFTER the stdout write on both channels -
 * lose-not-duplicate, like every carrier in this tree - so a crash
 * between write and record re-delivers rather than losing the payload.
 *
 * Silent on every empty-handed path, exit 0: no non-empty `agent_id`
 * (the main thread is served by active-inject), on PostToolUse a tool
 * outside the write set, no real session id (the ledger needs a session
 * scope; a sessionless host would re-deliver on every call), no vault,
 * or an entirely empty payload - no reporting line, no standing rules,
 * no scoped rules, no learned context (the steady state is an operator
 * whose vault says nothing yet).
 *
 * Quiet on failures: we never block the agent here. If we crash, we
 * exit 0 so the turn proceeds. No self-watchdog is armed: every step is
 * bounded (one config read, a handful of file reads, one locked state
 * write), matching the post-write-reminder sibling in the fallback's
 * matcher group, and the host's declared 10 s timeout is the outer
 * bound.
 */

import { writeSync } from "node:fs";
import { posix } from "node:path";

import type { HookPayloadBase } from "./stdin.ts";
import { isArtifactToolName } from "./detect.ts";
import {
  isRealSessionId,
  readSubagentDeliveredIds,
  recordSubagentDeliveredId,
  type SubagentEvidencePath,
} from "./injection-ledger.ts";
import { readSessionStandingRules, renderStandingBlock } from "./standing-block.ts";
import {
  SOURCE_ACTIVE_BODY,
  SOURCE_LESSONS_BODY,
  assembleActiveContext,
  createInjectionMeter,
  type AssembleOptions,
  BLOCK_SEPARATOR,
  joinBlocks,
  readSessionScopedRules,
  renderScopedBlock,
  resolveInjectionLimits,
  scopedSectionCap,
} from "./active-context.ts";
import {
  BRAIN_ACTIVE_FILE,
  BRAIN_LESSONS_FILE,
  BRAIN_STANDING_RULES_FILE,
} from "../../src/core/brain/path-constants.ts";
import { BRAIN_ROOT_REL } from "../../src/core/fs/index.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../src/core/paths/index.ts";
import { defaultConfigPath, promptMemoryDeferred, readDeviceId } from "../../src/core/config.ts";
import { withWholeLogReadPass } from "../../src/core/audit/log-days.ts";
import { configuredStore } from "../../src/core/store/read/store-entities.ts";
import { trustVerifiedPrefixes } from "../../src/core/store/verified-prefixes.ts";
import { resolveHookTarget, searchConfigOperations } from "./hook-vault.ts";
import {
  detectHookRuntime,
  fitHostContextCut,
  HOST_CONTEXT_CEILING_CHARS,
  hostMeasureFor,
  type HostMeasure,
} from "./host-context-ceiling.ts";
import {
  DIGEST_CUT_NOTE_RESERVE,
  HOST_CUT_POINTER,
  renderDigestCutNote,
} from "../../src/core/delivery/agent-context/digest-cut-note.ts";
import type { UnreachableVault } from "../../src/core/store/store-only.ts";
import { armHookLockWait } from "./lock-wait.ts";
import { rulesForReader } from "./rules-for-reader.ts";
import type { SearchGroupsOf } from "../../src/core/search/index.ts";

/**
 * The primary channel: registered in hooks/hooks.json for SubagentStart,
 * which the host fires when the Task tool spawns a sub-agent. Any other
 * event emits nothing.
 */
const START_EVENT = "SubagentStart";

/**
 * The fallback channel for runtimes without SubagentStart: registered
 * for PostToolUse inside the write-shaped matcher group, next to the
 * post-write-reminder sibling that proves the additionalContext channel
 * is injected developer-side on this event.
 */
const FALLBACK_EVENT = "PostToolUse";

/**
 * A compaction inside the sub-agent, which the host announces as a session
 * start that names the sub-agent; `active-inject`, registered for it, hands
 * such a payload to this file.
 */
const COMPACTED_EVENT = "SessionStart";

type CarrierEvent = typeof START_EVENT | typeof FALLBACK_EVENT | typeof COMPACTED_EVENT;

/**
 * Whether this machine's brain store opens: a store at the configured
 * root and a device id. Read-only, the look the hook target already
 * takes (`resolveHookTarget`), so a subagent start never writes the
 * store; anything that cannot be read answers no.
 */
function storeOpens(): boolean {
  try {
    return configuredStore() !== null && readDeviceId() !== null;
  } catch {
    return false;
  }
}

/** The line that says who reads the report, loaded only for a delivery that carries it. */
async function readReportingLine(): Promise<string> {
  const { loadSessionRole } = await import("../../src/core/runtime/index.ts");
  return (await loadSessionRole()).REPORTING_LINE;
}

function isCarrierEvent(name: unknown): name is CarrierEvent {
  return name === START_EVENT || name === FALLBACK_EVENT || name === COMPACTED_EVENT;
}

type SubagentInjectOutput = {
  readonly hookSpecificOutput: {
    readonly hookEventName: CarrierEvent;
    readonly additionalContext: string;
  };
};

/**
 * The output shape for every runtime: the `additionalContext` envelope
 * naming the delivery event, runtime-agnostic like the post-write-
 * reminder sibling that ships the PostToolUse form to Claude Code, Codex
 * and Grok alike. A `decision: "block"` is never a context channel on
 * these events - on PostToolUse it flags the completed write as
 * rejected - so the Stop guardrail's portable shape stays Stop-only.
 */
function subagentInjectOutput(event: CarrierEvent, block: string): SubagentInjectOutput {
  return { hookSpecificOutput: { hookEventName: event, additionalContext: block } };
}

/**
 * The carrier's payload plus the note evidence it was built from. The
 * evidence paths feed the delivery ledger so the answer-time quote check
 * can verify this sub-agent's quoted spans against the notes the payload
 * actually carried (answer-trust wave).
 */
interface CarrierPayload {
  readonly block: string;
  /**
   * Vault-relative note paths whose content the payload carries. A
   * truncated delivery - the payload carries only the note's prefix -
   * records `{ path, truncated: true }`, so the quote check judges
   * spans against the delivered prefix, never the whole file.
   */
  readonly evidencePaths: ReadonlyArray<SubagentEvidencePath>;
}

/**
 * The vault-relative standing-rules path, when a real read fed the
 * block. An absent or empty file renders no block at all, and a read
 * that FAILED renders the explicit failure block - the payload then
 * carries a notice ABOUT the file, not the file's content, so neither
 * case is delivered evidence. A read that hit the character cap
 * delivered a prefix: the entry is marked truncated so a quote of the
 * undelivered tail reads `source-truncated`, never silence.
 */
function standingEvidencePaths(
  vault: string,
  maxChars: number,
): ReadonlyArray<SubagentEvidencePath> {
  try {
    const rules = readSessionStandingRules(vault, maxChars);
    if (rules === null) return [];
    const path = posix.join(BRAIN_ROOT_REL, BRAIN_STANDING_RULES_FILE);
    return rules.truncated ? [{ path, truncated: true }] : [path];
  } catch {
    return [];
  }
}

/**
 * The vault-relative scoped-rule file paths this session's scope
 * matched, by the read that renders the delivered block, so the two
 * cannot disagree.
 */
function scopedEvidencePaths(
  vault: string,
  workspaceDir: string,
  maxChars: number,
): ReadonlyArray<SubagentEvidencePath> {
  try {
    return readSessionScopedRules(vault, workspaceDir, maxChars).files.map(({ path, truncated }) =>
      truncated ? { path, truncated: true } : path,
    );
  } catch {
    return [];
  }
}

/** What the memory lane of the payload is assembled with. */
interface CarrierMemory {
  readonly chooseRules: NonNullable<AssembleOptions["chooseRules"]>;
  readonly listDeadEnds: NonNullable<AssembleOptions["listDeadEnds"]>;
  readonly searchOperations: AssembleOptions["searchOperations"];
  readonly search: Pick<
    SearchGroupsOf<"config" | "progress">,
    "SEARCH_CONFIG_MEMBERS" | "resolveSearchConfig" | "readIndexBuild" | "indexBuildDetails"
  >;
}

/**
 * The parts of the memory lane. The lessons digest may render on demand
 * inside the synchronous assembly, which reads the dead ends: the claims
 * door loads here, at the entry, and its reader is passed in.
 */
async function loadCarrierMemory(vault: string, workspaceDir: string): Promise<CarrierMemory> {
  const { listDeadEnds } = await (
    await import("../../src/core/claims/index.ts")
  )
    .openClaims()
    .groups("deadEnds");
  const { SEARCH_CONFIG_MEMBERS, resolveSearchConfig, readIndexBuild, indexBuildDetails } = await (
    await import("../../src/core/search/index.ts")
  )
    .openSearch()
    .groups("config", "progress");
  const { chooseRules } = await rulesForReader(vault, workspaceDir, "subagent");
  return {
    chooseRules,
    listDeadEnds,
    searchOperations: await searchConfigOperations(defaultConfigPath()),
    search: { SEARCH_CONFIG_MEMBERS, resolveSearchConfig, readIndexBuild, indexBuildDetails },
  };
}

/**
 * Compose the carrier's payload: the same three lanes, joined the same
 * way, as the session-start preamble. The meter exists because the
 * assembly records its sub-bodies there - the memory note paths are read
 * back off it (a rendered `Brain/active.md` or `Brain/lessons.md` body is
 * delivered evidence), while the rules lanes report their consumed paths
 * directly. Runtime notices are generated state, not a note. Without
 * `memory` (the prompt memory is deferred) the payload is the rules alone.
 */
function composeCarrierPayload(
  vault: string,
  workspaceDir: string,
  measure: HostMeasure,
  reportingLine: string,
  memory: CarrierMemory | null,
  unreachable: UnreachableVault | undefined,
): CarrierPayload {
  const limits = resolveInjectionLimits(vault);
  const meter = createInjectionMeter(limits.injectBudgetChars);
  const standingBlock = renderStandingBlock(
    vault,
    limits.standingRulesMaxChars,
    meter,
    unreachable,
  );
  const sectionCap = scopedSectionCap(limits);
  const scopedBlock = renderScopedBlock(vault, workspaceDir, sectionCap, meter);
  const memoryBudget = Math.max(0, limits.injectBudgetChars - scopedBlock.length);
  // No last-good cache on this surface: a genuine read error inside the
  // assembly degrades the memory lane to empty rather than emitting a
  // partial or poisoned payload, and the rules lanes above it survive.
  // The whole payload shares the host's per-hook context ceiling
  // (hooks/lib/host-context-ceiling.ts): the memory context takes what the
  // rules lanes leave of it, and the joined block is cut to it as a last
  // guard when the operator's rules alone run past it.
  // The payload ends in one note for every body the budget cut
  // (src/core/delivery/agent-context/digest-cut-note.ts); its room comes off the
  // ceiling first, so the note never pushes the payload past it. The
  // reporting line leads, so the last guard never cuts it, and its room
  // comes off the ceiling with the rules lanes.
  const rules = joinBlocks([reportingLine, standingBlock, scopedBlock]);
  const roomChars = Math.max(
    0,
    HOST_CONTEXT_CEILING_CHARS -
      DIGEST_CUT_NOTE_RESERVE -
      BLOCK_SEPARATOR.length -
      (rules.length > 0 ? measure(rules) + BLOCK_SEPARATOR.length : 0),
  );
  let memoryContext = "";
  let assembled = true;
  try {
    if (memory !== null) {
      const { chooseRules, listDeadEnds, searchOperations, search } = memory;
      memoryContext = assembleActiveContext(
        vault,
        memoryBudget,
        meter,
        { roomChars, measure, chooseRules, listDeadEnds, searchOperations },
        search,
      );
    }
  } catch {
    memoryContext = "";
    assembled = false;
  }
  // A memory lane that failed emitted nothing, so nothing of it was cut.
  const ahead = joinBlocks([reportingLine, standingBlock, scopedBlock, memoryContext]);
  const noteRoom =
    HOST_CONTEXT_CEILING_CHARS - (ahead.length > 0 ? measure(ahead) + BLOCK_SEPARATOR.length : 0);
  const cutNote = assembled
    ? renderDigestCutNote(meter.cuts, meter.leftOut, noteRoom, "subagent")
    : "";
  const digestPath = (name: string, file: string): ReadonlyArray<SubagentEvidencePath> => {
    if (!meter.sources.some((s) => s.name === name)) return [];
    const path = posix.join(BRAIN_ROOT_REL, file);
    return meter.cuts.some((c) => c.source === name) ? [{ path, truncated: true }] : [path];
  };
  const cut = fitHostContextCut(
    joinBlocks([ahead, cutNote]),
    HOST_CUT_POINTER,
    HOST_CONTEXT_CEILING_CHARS,
    measure,
  );
  // The evidence is what the emitted block carries, after the last guard:
  // a lane the cut removed is not delivered, and one it cut into delivered
  // a prefix, so the quote check never accepts a span from cut content.
  // The reporting line is product text, not a note: it is no evidence.
  const lanes = deliveredLanes(
    [reportingLine, standingBlock, scopedBlock, memoryContext],
    cut.kept,
  );
  return {
    block: cut.text,
    evidencePaths: [
      ...carried(lanes[1]!, standingEvidencePaths(vault, limits.standingRulesMaxChars)),
      ...carried(lanes[2]!, scopedEvidencePaths(vault, workspaceDir, sectionCap)),
      ...carried(lanes[3]!, [
        ...digestPath(SOURCE_ACTIVE_BODY, BRAIN_ACTIVE_FILE),
        ...digestPath(SOURCE_LESSONS_BODY, BRAIN_LESSONS_FILE),
      ]),
    ],
  };
}

/** How much of one lane the emitted block carries. */
type LaneDelivery = "whole" | "prefix" | "none";

/**
 * For each of `blocks`, joined by `joinBlocks`, how much of it the first
 * `kept` characters of the join carry. An empty block carries nothing.
 */
function deliveredLanes(blocks: ReadonlyArray<string>, kept: number): LaneDelivery[] {
  let start = 0;
  return blocks.map((block) => {
    if (block.length === 0) return "none";
    const end = start + block.length;
    const lane: LaneDelivery = kept >= end ? "whole" : kept > start ? "prefix" : "none";
    start = end + BLOCK_SEPARATOR.length;
    return lane;
  });
}

/** `paths` as the emitted block carries them: whole, marked truncated, or not at all. */
function carried(
  lane: LaneDelivery,
  paths: ReadonlyArray<SubagentEvidencePath>,
): ReadonlyArray<SubagentEvidencePath> {
  if (lane === "whole") return paths;
  if (lane === "none") return [];
  return paths.map((entry) => ({
    path: typeof entry === "string" ? entry : entry.path,
    truncated: true,
  }));
}

/**
 * Answer one event of the sub-agent `agentId`. The delivery trusts what
 * this machine verified of the store before (`verified-prefixes.ts`), and
 * reads the log once: the active and the lessons digests share one read
 * of it, which keeps the one event type they ask for.
 */
export async function deliverToSubagent(payload: HookPayloadBase, agentId: string): Promise<void> {
  armHookLockWait();
  trustVerifiedPrefixes();
  await withWholeLogReadPass(
    () => deliver(payload, agentId),
    new Set([BRAIN_LOG_EVENT_KIND.applyEvidence]),
  );
}

async function deliver(payload: HookPayloadBase, agentId: string): Promise<void> {
  // Only the events this hook is registered for: emitting a context
  // payload under an event whose schema has no channel for it gets the
  // whole line echoed back as a validation error.
  const event = payload.hook_event_name;
  if (!isCarrierEvent(event)) return;

  // Fallback-only gating, belt-and-suspenders: the hooks.json matcher
  // filters most of the rest already, and SubagentStart needs no tool
  // gate at all - the event itself is the sub-agent marker.
  if (event === FALLBACK_EVENT) {
    if (typeof payload.tool_name !== "string" || !isArtifactToolName(payload.tool_name)) return;
  }

  // The once-per-subagent ledger lives in a per-session scope. Without a
  // real session id there is no scope to dedupe against, so delivery
  // would repeat on every call; silence is the only safe answer.
  if (!isRealSessionId(payload.session_id)) return;

  // With no vault the hook does its store-side part (design D14, task 2.10).
  const target = resolveHookTarget();
  if (target === null) return;
  const vault = target.vault;

  // The ledger suppresses only the fallback: PostToolUse fires on every
  // write-shaped call, so a recorded id there means this sub-agent
  // already has its payload. SubagentStart skips the read on purpose -
  // the host fires it again with a later message and injects the text only
  // when a compaction removed the first copy; a ledger hit here would leave
  // that sub-agent with nothing.
  if (
    event === FALLBACK_EVENT &&
    readSubagentDeliveredIds(vault, payload.session_id).has(agentId)
  ) {
    return;
  }

  // The scoped rules key off the session's project: the payload `cwd`
  // when the host sent one, else this process's (the session-start lane
  // resolves the same field the same way).
  const workspaceDir =
    typeof payload.cwd === "string" && payload.cwd.length > 0 ? payload.cwd : process.cwd();
  // With the prompt memory deferred the payload is the operator's rules
  // alone. The reporting line rides every delivery but the fallback's, and
  // only on a machine whose brain store opens.
  const deferred = promptMemoryDeferred();
  const reports = !deferred && event !== FALLBACK_EVENT && storeOpens();
  const reportingLine = reports ? await readReportingLine() : "";
  const carrier = composeCarrierPayload(
    vault,
    workspaceDir,
    hostMeasureFor(detectHookRuntime(payload)),
    reportingLine,
    deferred ? null : await loadCarrierMemory(vault, workspaceDir),
    target.unreachable,
  );
  // Silent only when the ENTIRE payload is empty: an absent rules file is
  // no longer silence on a vault whose operator has learned preferences.
  if (carrier.block.length === 0) return;

  // One blocking write to fd 1, not process.stdout.write: a write error
  // must surface HERE, at the emit. Bun and Node deliver stdout errors
  // asynchronously, which would resolve main, run the ledger record
  // below with the delivery still unlanded, and crash with a stderr
  // banner. The synchronous write throws into main's fail-soft catch
  // instead, the id is never recorded, and the next carrier event for
  // this sub-agent re-delivers - the lose-not-duplicate order made real,
  // not just ordered.
  writeSync(1, `${JSON.stringify(subagentInjectOutput(event, carrier.block))}\n`);

  // The start of this sub-agent recorded it, and the text is the same one.
  if (event === COMPACTED_EVENT) return;

  // Recorded after stdout on both channels: a crash or a failed state
  // write in between re-delivers the payload on the next carrier event,
  // and on the primary channel the record is what keeps the PostToolUse
  // fallback silent once this sub-agent's payload has landed. The record
  // names the note paths the payload was built from, so the answer-time
  // quote check can verify this sub-agent's quoted spans against the
  // evidence it actually had.
  recordSubagentDeliveredId(vault, payload.session_id, agentId, carrier.evidencePaths);
}
