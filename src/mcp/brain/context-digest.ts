/**
 * The active digest `brain_context` answers from: brought up to date for every
 * reader, rendered for this one where its reach or the owner gate says so, and
 * then chosen (change lighter-faster-context, design D13): the rules of the
 * caller's project by default, those of every project on request. The choice is
 * the one the start texts make (`core/rules`); the shared digest keeps every
 * rule. Split from `context-active-tools.ts`, which loads it on demand, since
 * no other call of a server needs it.
 */

import { readFileSync } from "node:fs";

import type { LogReading } from "../../core/audit/log-days.ts";
import type { ArtifactRefView } from "../../core/brain/artifact-ref-view.ts";
import { projectKeyOf } from "../../core/brain/project-identity.ts";
import { callerLinkConfigPaths, defaultConfigPath } from "../../core/config.ts";
import { GATE_MODE } from "../../core/integrity/index.ts";
import { readerRequestRuns, TRANSPORT_REACH } from "../../core/paths/index.ts";
import { openRules } from "../../core/rules/index.ts";
import type { RegenerateActiveResult, RuleReader } from "../../core/rules/index.ts";
import { loadSessionRole } from "../../core/runtime/index.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import { parseFrontmatter, parseFrontmatterText } from "../../core/vault.ts";
import { coerceStr } from "../coerce.ts";
import { MCPError } from "../protocol.ts";
import { contextReach, openRulePolicy, type ServerContext } from "../tool-contract.ts";
import { requestRefView, rulesShown } from "./reach-events.ts";
import { readableAtContextReachOrUndefined } from "./reach-readable.ts";

export type BrainContextCounts = RegenerateActiveResult["counts"];

/** What the call already knows when it asks for the digest. */
interface DigestRequest {
  readonly vault: string | null;
  readonly reading: LogReading;
  readonly activePath: string;
  /** What the caller may see of the pages the uses name; absent at local reach. */
  readonly refs?: ArtifactRefView;
}

/** The digest document with the rules of every project, or why it could not be read. */
export interface CallerDigest {
  readonly content: string;
  /** `null` when the digest could not be read. */
  readonly counts: BrainContextCounts | null;
  readonly generatedAt: string | null;
  readonly error: string | undefined;
}

export async function digestForCaller(
  ctx: ServerContext,
  request: DigestRequest,
): Promise<CallerDigest> {
  const { vault, reading, activePath } = request;
  let counts: BrainContextCounts | null = null;
  let error: string | undefined;
  const { regenerateActive, readerNarrowsActive, renderActiveForReader } =
    await openRules().digests();
  const policy = await openRulePolicy();
  const readOnly = readerRequestRuns();
  try {
    // The SHARED file is regenerated unscoped, always. `active.md` is one
    // file for the whole vault - injected into every agent's SessionStart
    // by `hooks/active-inject.ts` and regenerated unscoped by the
    // `o2b://preferences/active` resource - so narrowing the WRITE to this
    // caller would make it thrash and could drop an agent's own memories
    // from its session start (context-integrity-gates, A3).
    if (!readOnly) {
      counts = regenerateActive(vault, {
        policy,
        configPath: ctx.configPath ?? defaultConfigPath(),
        reading,
      }).counts;
    }
  } catch (err) {
    error = (err as Error)?.message ?? String(err);
  }

  // After a successful regenerateActive, active.md is guaranteed to
  // exist (the function either wrote it or confirmed an equal body
  // already on disk). A read failure here is an unrelated filesystem
  // race, not a missing-file branch: handle it in the same `error`
  // slot the regenerate failure uses.
  let content = "";
  let generatedAt: string | null = null;
  if (!error && !readOnly) {
    try {
      content = readFileSync(activePath, "utf8");
      const [meta] = parseFrontmatter(activePath);
      const v = meta["generated_at"];
      if (typeof v === "string" && v.trim().length > 0) {
        generatedAt = v;
      }
    } catch (err) {
      error = (err as Error)?.message ?? String(err);
      content = "";
      generatedAt = null;
    }
  }
  // What this ONE caller is handed, not what is on disk, answers at its
  // reach and under the owner gate. No argument names the caller, so
  // `ServerContext.agentName` is its only source of identity and the
  // minted reach its only source of distance. A preference or retired
  // record the caller cannot read is absent from its digest - principle,
  // counts and most-applied entry alike. A local caller with no enforced
  // owner scope keeps the file's own bytes; any other caller gets the
  // reader render, decided on its reach rather than on what is withheld,
  // and stamped with the generation already on disk. A token that may only
  // read always gets the render: nothing above brought the file up to date.
  if (!error) {
    let isNarrowed = true;
    try {
      const configPath = ctx.configPath ?? defaultConfigPath();
      // The name of the caller may be what cannot be read below: with an
      // enforced owner scope it could be anyone.
      const gate = policy.loadIntegrityConfigSafe(vault, configPath).owner_scope_delivery;
      isNarrowed = contextReach(ctx) !== TRANSPORT_REACH.local || gate === GATE_MODE.fail;
      const readable = readableAtContextReachOrUndefined(ctx);
      // With a vault the uses are judged by the owner gate too, as in
      // `brain_query`; with none every page is a store record.
      const judge = request.refs !== undefined && vault !== null ? requestRefView(ctx) : null;
      const refs = judge ?? request.refs;
      const reader = {
        policy,
        reading,
        ...(readable !== undefined ? { readable } : {}),
        restricted: contextReach(ctx) !== TRANSPORT_REACH.local,
        ...(refs === undefined ? {} : { refs, ...(await rulesShown(false, refs, vault)) }),
        ...(ctx.agentName !== undefined ? { agentScope: ctx.agentName } : {}),
      };
      isNarrowed = readerNarrowsActive(vault, reader, configPath);
      if (readOnly) {
        const render = renderActiveForReader(vault, { ...reader, unrefreshed: true }, configPath);
        content = render.document;
        counts = render.counts;
        const stamp = parseFrontmatterText(content)[0]["generated_at"];
        if (typeof stamp === "string" && stamp.trim().length > 0) generatedAt = stamp;
      } else if (isNarrowed) {
        const narrowed = renderActiveForReader(vault, reader, configPath);
        content = narrowed.document;
        counts = narrowed.counts;
      }
    } catch (err) {
      error = (err as Error)?.message ?? String(err);
      // What was read above is the file of every reader, which one with a digest
      // of its own may not see. Any other keeps it beside the error.
      if (isNarrowed) {
        content = "";
        counts = null;
        generatedAt = null;
      }
    }
  }
  return { content, counts, generatedAt, error };
}

// ----- Whose rules -----------------------------------------------------------------

const CONTEXT_SCOPES = ["project", "all"] as const;
export type ContextScope = (typeof CONTEXT_SCOPES)[number];

export function coerceContextScope(args: Record<string, unknown>): ContextScope {
  const given = coerceStr(args, "scope", false) ?? "project";
  const scope = CONTEXT_SCOPES.find((known) => known === given);
  if (scope === undefined) {
    throw new MCPError(
      INVALID_PARAMS,
      `brain_context scope must be one of: ${CONTEXT_SCOPES.join(", ")}`,
    );
  }
  return scope;
}

/** The digest as the caller gets it. */
export interface ChosenContext {
  readonly content: string;
  /** What `content` says of the rules left out, for a host that reads it alone; "" when none is. */
  readonly line: string;
  /** The `rules` field: the scope held, what it leaves out, and how to get the other. */
  readonly facts: Record<string, unknown>;
  /** The digest's counts for what is left of it. */
  readonly counts: (whole: BrainContextCounts) => BrainContextCounts;
}

const GET_ALL = 'call `brain_context` with `scope` "all"';
const GET_PROJECT = 'call `brain_context` with `scope` "project"';

/**
 * When a session needs the rules about another project. The start text says
 * the same (`delivery/agent-context/digest-cut-note.ts`), which no tool may
 * import (rule D7), so a test holds both to the same words.
 */
const WHEN_TO_READ = "Before you work in the folder of another project, read its rules. ";

/** Choose the rules of the digest document `content` for the caller of `ctx`. */
export async function chooseFor(
  ctx: ServerContext,
  vault: string | null,
  scope: ContextScope,
  content: string,
): Promise<ChosenContext> {
  if (scope === "all") {
    return whole(
      content,
      `The rules of every project. For those of this session's: ${GET_PROJECT}.`,
    );
  }
  const reader: RuleReader = {
    project: callerProject(ctx, vault),
    receiver: (await loadSessionRole()).isChildSession() ? "child" : "main",
  };
  const { chooseDigestRules } = await openRules().groups("choice");
  const [head, body] = splitHead(content);
  const chosen = chooseDigestRules([body], reader, ctx.configPath ?? defaultConfigPath());
  const { otherProject, role } = chosen;
  if (reader.project === undefined && role === 0) {
    return whole(
      content,
      "The rules of every project: the folder this session works in is not known to this server.",
    );
  }
  const left = [
    ...(otherProject > 0 ? [`${rulesOf(otherProject)} about another project`] : []),
    ...(role > 0 ? [`${rulesOf(role)} only the owner's own session needs`] : []),
  ];
  const held =
    reader.project === undefined
      ? "The rules of every project, without those only the owner's own session needs"
      : reader.project === null
        ? "The rules for a session outside every project"
        : "The rules for this session's project";
  // Nothing is left out either where every rule is this session's or where
  // the choice was not safe to make; the answer holds every rule in both.
  const note =
    left.length === 0
      ? "No rule was left out: these are the rules of every project."
      : `${held}. For all of them: ${GET_ALL}.`;
  return {
    content: left.length === 0 ? content : head + chosen.bodies[0]!,
    line:
      left.length === 0
        ? ""
        : `_Left out on purpose: ${left.join(", ")}. ` +
          `${otherProject > 0 ? WHEN_TO_READ : ""}To read them, ${GET_ALL}._`,
    facts: {
      scope,
      ...(reader.project === undefined ? {} : { project: reader.project }),
      left_out: { other_project: otherProject, role },
      note,
    },
    counts: (counts) => (left.length === 0 ? counts : countsLeft(counts, body, chosen.bodies[0]!)),
  };
}

const whole = (content: string, note: string): ChosenContext => ({
  content,
  line: "",
  facts: { scope: "all", left_out: { other_project: 0, role: 0 }, note },
  counts: (counts) => counts,
});

const rulesOf = (n: number): string => `${n} ${n === 1 ? "rule" : "rules"}`;

/** The key of the caller's project; `undefined`, not known, where the folder is not. */
function callerProject(ctx: ServerContext, vault: string | null): string | null | undefined {
  if (ctx.callerFolder === undefined || ctx.callerFolder === null) return undefined;
  try {
    return projectKeyOf(ctx.callerFolder, vault, { configPaths: callerLinkConfigPaths() });
  } catch {
    return undefined;
  }
}

/** The page head of the digest with its fence, and the text after it. */
function splitHead(document: string): readonly [string, string] {
  const end = document.startsWith("---\n") ? document.indexOf("\n---\n", 3) : -1;
  return end === -1 ? ["", document] : [document.slice(0, end + 5), document.slice(end + 5)];
}

/** The heading each count stands in. */
const COUNTED: Readonly<Record<keyof BrainContextCounts, RegExp>> = {
  confirmed: /^## Confirmed \((\d+)\)$/m,
  quarantine: /^## Quarantine \((\d+)\)$/m,
  retired_recent: /^## Recently retired \(last (\d+)\)$/m,
  most_applied_30d: /^## Most-applied .*\((\d+)\)$/m,
};

/** `counts` less what each section of `before` lost on the way to `after`. */
function countsLeft(counts: BrainContextCounts, before: string, after: string): BrainContextCounts {
  const left = { ...counts };
  for (const key of Object.keys(COUNTED) as Array<keyof BrainContextCounts>) {
    const [had, has] = [before, after].map((text) => Number(COUNTED[key].exec(text)?.[1] ?? 0));
    left[key] -= had! - has!;
  }
  return left;
}
