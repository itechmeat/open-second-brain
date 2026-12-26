/**
 * Shared coercion helpers for MCP tool handlers.
 *
 * Used by tools.ts, brain-tools.ts, and search-tools.ts to validate
 * and cast incoming JSON-RPC arguments. All helpers throw `MCPError`
 * with `INVALID_PARAMS` on bad input.
 */

import { refuseOwnerScopeRequest } from "./owner-scope-refusal.ts";
import { MCPError } from "./protocol.ts";
import { INVALID_PARAMS } from "../core/serving/index.ts";
import { TOOL_ERROR_CODE } from "./tool-error-codes.ts";

export function coerceStr(
  args: Record<string, unknown>,
  key: string,
  required = true,
  defaultValue: string | null = null,
): string | null {
  const value = args[key];
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) {
    if (required) throw new MCPError(INVALID_PARAMS, `missing required argument: ${key}`);
    return defaultValue;
  }
  if (typeof value !== "string")
    throw new MCPError(INVALID_PARAMS, `argument '${key}' must be a string`);
  return value;
}

export function coerceStrList(args: Record<string, unknown>, key: string): string[] {
  const value = args[key];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
    throw new MCPError(INVALID_PARAMS, `argument '${key}' must be a list of strings`);
  }
  return [...value] as string[];
}

/** One way a call names what it asks for, and how to read it. */
export interface Selector<T extends { readonly found: boolean }> {
  readonly name: string;
  readonly read: () => T | Promise<T>;
}

/** Why a sent selector was not applied. */
export interface IgnoredSelector {
  readonly name: string;
  readonly reason: "lower_precedence" | "not_found";
}

/**
 * The one selector of a call that is applied: the first of `selectors`, in
 * their documented order, whose read finds something. When none does it is
 * the first one, with its own empty outcome or refusal. No selector after
 * the applied one is read. The rest are named with the reason, for a
 * receipt beside the answer.
 */
export async function pickSelector<T extends { readonly found: boolean }>(
  selectors: readonly [Selector<T>, ...Selector<T>[]],
): Promise<{
  readonly applied: string;
  readonly outcome: T;
  readonly ignored: ReadonlyArray<IgnoredSelector>;
}> {
  const outcomes: T[] = [];
  for (const { read } of selectors) {
    // Narrowest first, so a wider read is never paid for in vain.
    // oxlint-disable-next-line no-await-in-loop
    const outcome = await read();
    outcomes.push(outcome);
    if (outcome.found) break;
  }
  const last = outcomes.length - 1;
  const at = outcomes[last]!.found ? last : 0;
  return {
    applied: selectors[at]!.name,
    outcome: outcomes[at]!,
    ignored: selectors.flatMap(({ name }, index) =>
      index === at
        ? []
        : [{ name, reason: index > last ? "lower_precedence" : "not_found" } as const],
    ),
  };
}

export function coerceInt(
  args: Record<string, unknown>,
  key: string,
  defaultValue: number,
  min: number,
  max: number,
): number {
  const value = args[key] ?? defaultValue;
  if (typeof value === "boolean" || typeof value !== "number" || !Number.isInteger(value)) {
    throw new MCPError(INVALID_PARAMS, `argument '${key}' must be an integer`);
  }
  if (value < min || value > max) {
    throw new MCPError(INVALID_PARAMS, `argument '${key}' must be between ${min} and ${max}`);
  }
  return value;
}

export function coerceBool(args: Record<string, unknown>, key: string): boolean {
  const value = args[key];
  if (value === undefined || value === null) return false;
  if (typeof value !== "boolean")
    throw new MCPError(INVALID_PARAMS, `argument '${key}' must be a boolean`);
  return value;
}

export function coerceBoolOptional(
  args: Record<string, unknown>,
  key: string,
): boolean | undefined {
  if (!(key in args)) return undefined;
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "boolean")
    throw new MCPError(INVALID_PARAMS, `argument '${key}' must be a boolean`);
  return v;
}

export function coerceStringOptional(
  args: Record<string, unknown>,
  key: string,
  maxLen: number,
): string | undefined {
  if (!(key in args)) return undefined;
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string")
    throw new MCPError(INVALID_PARAMS, `argument '${key}' must be a string`);
  if (v.length > maxLen)
    throw new MCPError(INVALID_PARAMS, `argument '${key}' exceeds ${maxLen} characters`);
  return v;
}

/**
 * Input-schema fragment for the owner-scope argument
 * (context-integrity-gates, Unit A). Declared once so eleven tools
 * cannot grow eleven descriptions of the same argument.
 */
export const AGENT_SCOPE_ARG_NAME = "agent_scope";

/** Longest accepted owner token; an agent name, not a document. */
const AGENT_SCOPE_MAX_LEN = 128;

export const AGENT_SCOPE_SCHEMA = Object.freeze({
  type: "string",
  description:
    "Optional agent-ownership scope; shared (ownerless) memories always match, owner-tagged memories only their owner. Absent = no ownership filtering.",
});

/**
 * Read the owner scope a content-returning tool was called with - the
 * ONE reader of {@link AGENT_SCOPE_ARG_NAME} in this tree, asserted by
 * `tests/mcp/owner-scope-refusal.test.ts`. A tool that spells the
 * argument itself would opt out of the identity check below, which is
 * the class of defect this seam exists to make impossible.
 *
 * `fallbackToServerIdentity` is for the GATED preference-backed
 * surfaces: with no explicit argument they scope to the process's own
 * agent identity, which is what makes `owner_scope_delivery: fail`
 * effective for clients that never pass the argument. It is safe there
 * and only there, because those surfaces filter nothing until the
 * operator sets the gate. The ungated search-backed surfaces pass
 * `false`, so an omitted argument keeps them byte-identical.
 *
 * An EXPLICIT argument is checked against the server-resolved identity
 * under `owner_scope_delivery: fail` and refused when it names another
 * owner - see {@link refuseOwnerScopeRequest} for why refusing beats
 * narrowing. `ctx.agentName` is read only on that path and only when a
 * scope was supplied, so a call that asks for nothing costs nothing and
 * a vault that never opted in is untouched.
 */
export function coerceAgentScope(
  ctx: { readonly vault: string; readonly agentName?: string },
  args: Record<string, unknown>,
  fallbackToServerIdentity: boolean,
): string | undefined {
  const explicit = coerceStringOptional(args, AGENT_SCOPE_ARG_NAME, AGENT_SCOPE_MAX_LEN);
  if (explicit === undefined) return fallbackToServerIdentity ? ctx.agentName : undefined;
  const refused = refuseOwnerScopeRequest(ctx.vault, {
    argument: AGENT_SCOPE_ARG_NAME,
    requested: explicit,
    identity: ctx.agentName,
  });
  // The refusal token is the boundary code: already a registered member,
  // already named in the message, so the wire carries one spelling.
  if (refused !== null) {
    throw new MCPError(INVALID_PARAMS, refused.message, { code: refused.refusal });
  }
  return explicit;
}

/** Longest accepted recall-score array; a top-k list, not a corpus. */
const RECALL_SCORES_MAX_ITEMS = 200;

export const MATCH_QUALITY_ARG_NAME = "match_quality";

/**
 * Input-schema fragments for the two arguments an adequacy verdict needs.
 * Declared once, beside {@link AGENT_SCOPE_SCHEMA}, because the two tools
 * that accept them spelled the score parser out twice already and the
 * second argument would have made it three descriptions of one contract.
 */
export const RECALL_SCORES_SCHEMA = Object.freeze({
  type: "array",
  maxItems: RECALL_SCORES_MAX_ITEMS,
  items: { type: "number" },
  description:
    "Optional top-k recall scores; requires `match_quality`. Together they add an adequacy verdict: sufficient/proceed, weak/re_recall, insufficient/abstain.",
});

/**
 * The companion argument's fragment, parameterised for the same reason
 * {@link recallAdequacyPairing} is.
 *
 * This description used to be a frozen constant naming "scores", which is
 * the gate's spelling and not the context pack's. Prose is what a
 * schema-driven client reads when it wants to know WHICH argument to send
 * alongside, and `additionalProperties: false` refuses the wrong one - so a
 * shared sentence naming one tool's key is the same defect as a pairing
 * hard-keyed on it, one layer softer. Both now say the key of the tool they
 * are attached to.
 *
 * The sentence is budgeted for the LONGEST key it will be handed: the
 * cap is `PROPERTY_DESCRIPTION_MAX` (registry-guard, which grants no
 * exemptions), so prose that fits under `scores` can still overflow under
 * `recall_scores`. Six characters of key are six characters of budget.
 */
export function matchQualitySchema(scoresKey: string): Readonly<Record<string, unknown>> {
  return Object.freeze({
    type: "number",
    minimum: 0,
    maximum: 1,
    description:
      `Absolute match quality in [0,1]: a search outcome's \`idf_weighted_coverage\`. ` +
      `Required with \`${scoresKey}\`; the adequacy level reads this, never a score.`,
  });
}

/**
 * "Both or neither", said in the schema rather than only in the refusal.
 *
 * {@link coerceRecallAdequacyInput} answers an incomplete pair with
 * INVALID_PARAMS, and until this keyword landed the pairing appeared in no
 * `required` array anywhere, so the only way a client could discover it was
 * to make the call the server refuses.
 *
 * Parameterised by the scores key, and living beside the enforcement rather
 * than inside one tool, because the two tools that enforce this spell the
 * key differently - `scores` on `brain_recall_gate`, `recall_scores` on
 * `brain_context_pack`. A pairing hard-keyed on one of those names is a
 * declaration only the first tool can use, which is how the second shipped
 * enforcing a rule it never declared. The declaration and the refusal now
 * read the same key from the same place.
 *
 * `dependentRequired` is the one keyword that states "both or neither"
 * declaratively; neither argument can sit in `required`, since both are
 * optional on their own. A client on a draft that predates the keyword
 * ignores it, which is why {@link RECALL_SCORES_SCHEMA} says it in prose too.
 */
export function recallAdequacyPairing(
  scoresKey: string,
): Readonly<Record<string, ReadonlyArray<string>>> {
  return Object.freeze({
    [scoresKey]: Object.freeze([MATCH_QUALITY_ARG_NAME]),
    [MATCH_QUALITY_ARG_NAME]: Object.freeze([scoresKey]),
  });
}

/**
 * One recall attempt as {@link assessRecallAdequacy} reads it, or
 * `undefined` when the caller asked for no verdict.
 *
 * The two arguments stand or fall together. Scores without a quality
 * cannot be graded - the level is decided by the quality alone - and
 * inventing one from the scores is exactly the substitution this release
 * removes, so an incomplete pair is refused rather than half-honoured.
 */
export function coerceRecallAdequacyInput(
  tool: string,
  args: Record<string, unknown>,
  scoresKey: string,
): { readonly matchQuality: number; readonly scores: ReadonlyArray<number> } | undefined {
  const rawScores = args[scoresKey];
  const rawQuality = args[MATCH_QUALITY_ARG_NAME];
  const hasScores = rawScores !== undefined && rawScores !== null;
  const hasQuality = rawQuality !== undefined && rawQuality !== null;
  if (!hasScores && !hasQuality) return undefined;
  if (!hasScores || !hasQuality) {
    throw new MCPError(
      INVALID_PARAMS,
      `${tool}: '${scoresKey}' and '${MATCH_QUALITY_ARG_NAME}' must be given together; ` +
        `the adequacy level is decided by ${MATCH_QUALITY_ARG_NAME} and cannot be derived from scores`,
    );
  }
  if (!Array.isArray(rawScores)) {
    throw new MCPError(INVALID_PARAMS, `${tool}: '${scoresKey}' must be an array of numbers`);
  }
  if (rawScores.length > RECALL_SCORES_MAX_ITEMS) {
    throw new MCPError(
      INVALID_PARAMS,
      `${tool}: '${scoresKey}' must not exceed ${RECALL_SCORES_MAX_ITEMS} items`,
    );
  }
  for (const item of rawScores) {
    if (typeof item !== "number") {
      throw new MCPError(INVALID_PARAMS, `${tool}: '${scoresKey}' must contain only numbers`);
    }
  }
  if (typeof rawQuality !== "number" || !Number.isFinite(rawQuality)) {
    throw new MCPError(
      INVALID_PARAMS,
      `${tool}: '${MATCH_QUALITY_ARG_NAME}' must be a finite number`,
    );
  }
  if (rawQuality < 0 || rawQuality > 1) {
    throw new MCPError(
      INVALID_PARAMS,
      `${tool}: '${MATCH_QUALITY_ARG_NAME}' must be in [0,1]; got ${rawQuality}`,
    );
  }
  return { matchQuality: rawQuality, scores: rawScores as ReadonlyArray<number> };
}

/**
 * The optional advisory probability a decision-model search surfaced as
 * `decision_model.answerable.probability` (issue #213, Part 8).
 */
export const DECISION_ANSWERABLE_ARG_NAME = "decision_answerable";

export function decisionAnswerableSchema(scoresKey: string): Readonly<Record<string, unknown>> {
  return Object.freeze({
    type: "number",
    minimum: 0,
    maximum: 1,
    description:
      "Advisory [0,1] probability from a search's `decision_model.answerable`. " +
      `Needs \`${scoresKey}\` and \`${MATCH_QUALITY_ARG_NAME}\`; never changes the level.`,
  });
}

/**
 * `decision_answerable` needs the pair it annotates, stated in the same
 * `dependentRequired` style as {@link recallAdequacyPairing}; the pair
 * itself does not need it.
 */
export function decisionAnswerablePairing(
  scoresKey: string,
): Readonly<Record<string, ReadonlyArray<string>>> {
  return Object.freeze({
    [DECISION_ANSWERABLE_ARG_NAME]: Object.freeze([scoresKey, MATCH_QUALITY_ARG_NAME]),
  });
}

/**
 * The caller's `decision_answerable`, or `undefined` when absent. Refused
 * without the recall pair (there is no verdict to annotate) and outside
 * [0,1].
 */
export function coerceDecisionAnswerable(
  tool: string,
  args: Record<string, unknown>,
  scoresKey: string,
  hasAttempt: boolean,
): number | undefined {
  const raw = args[DECISION_ANSWERABLE_ARG_NAME];
  if (raw === undefined || raw === null) return undefined;
  if (!hasAttempt) {
    throw new MCPError(
      INVALID_PARAMS,
      `${tool}: '${DECISION_ANSWERABLE_ARG_NAME}' requires '${scoresKey}' and ` +
        `'${MATCH_QUALITY_ARG_NAME}'; it annotates their adequacy verdict`,
    );
  }
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new MCPError(
      INVALID_PARAMS,
      `${tool}: '${DECISION_ANSWERABLE_ARG_NAME}' must be a finite number`,
    );
  }
  if (raw < 0 || raw > 1) {
    throw new MCPError(
      INVALID_PARAMS,
      `${tool}: '${DECISION_ANSWERABLE_ARG_NAME}' must be in [0,1]; got ${raw}`,
    );
  }
  return raw;
}

export function coerceIsoDate(args: Record<string, unknown>, key: string): Date | null {
  const raw = coerceStr(args, key, false);
  if (raw === null) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime()))
    throw new MCPError(INVALID_PARAMS, `argument '${key}' must be a valid ISO-8601 timestamp`);
  return d;
}

/** A day, or a day and a time with an optional zone; `+00` is a six-digit year's lead. */
const EXACT_DATE_RE =
  /^(?:\+00)?(\d{4}-\d{2}-\d{2})(?:([Tt ])(\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)([Zz]|[+-]\d{2}:?\d{2})?)?$/u;

/**
 * A date that is stored: an exact ISO 8601 day or time that exists, or a
 * refusal that names the accepted forms. {@link coerceIsoDate} takes
 * whatever the engine's date parser takes: words (`May 2 2023`) read in the
 * machine's time zone, which can land on the day before, and a day that
 * does not exist rolled into the next month. A time without a zone is read
 * as UTC, so its day never depends on the machine.
 */
export function coerceExactIsoDate(args: Record<string, unknown>, key: string): Date | null {
  return readExactIsoDate(args, key)?.at ?? null;
}

/** How long before midnight UTC a day begins in the earliest time zone, UTC+14. */
const EARLIEST_ZONE_MS = 14 * 60 * 60 * 1000;

/**
 * {@link coerceExactIsoDate} for the date a document was written on, in the
 * form it is stored in: a day as it was given, a time in UTC. One that has not
 * come yet is refused; a day has come once it has begun in some time zone.
 */
export function coercePastIsoDate(
  args: Record<string, unknown>,
  key: string,
  now: Date,
): string | null {
  const date = readExactIsoDate(args, key);
  if (date === null) return null;
  const latest = now.getTime() + (date.isDay ? EARLIEST_ZONE_MS : 0);
  if (date.at.getTime() > latest) {
    throw new MCPError(
      INVALID_PARAMS,
      `argument '${key}' lies in the future (${date.at.toISOString()}); ` +
        `give the day as YYYY-MM-DD, or the time in ISO 8601, at which the document was written`,
    );
  }
  const [day, time] = date.at.toISOString().split("T") as [string, string];
  return date.isDay ? day : `${day}T${time.slice(0, "HH:MM:SS".length)}Z`;
}

function readExactIsoDate(
  args: Record<string, unknown>,
  key: string,
): { readonly at: Date; readonly isDay: boolean } | null {
  const raw = coerceStr(args, key, false);
  if (raw === null) return null;
  const parts = EXACT_DATE_RE.exec(raw.trim());
  if (parts !== null) {
    const [, day, separator, time, zone] = parts;
    const midnight = new Date(`${day}T00:00:00Z`);
    // The parser rolls 31 February over into March: the day it answers must be the day given.
    if (!Number.isNaN(midnight.getTime()) && midnight.toISOString().startsWith(day!)) {
      const at = separator === undefined ? midnight : new Date(`${day}T${time}${zone ?? "Z"}`);
      if (!Number.isNaN(at.getTime())) return { at, isDay: separator === undefined };
    }
  }
  throw new MCPError(
    INVALID_PARAMS,
    `argument '${key}' must be an existing day as YYYY-MM-DD, or a time as ` +
      `YYYY-MM-DDTHH:MM[:SS] with Z or an offset such as +02:00 (UTC without one); ` +
      `got ${JSON.stringify(raw.slice(0, 40))}`,
  );
}

export function coerceFormat(args: Record<string, unknown>, key = "format"): "markdown" | "json" {
  const raw = coerceStr(args, key, false);
  if (raw === null) return "markdown";
  if (raw !== "markdown" && raw !== "json") {
    throw new MCPError(INVALID_PARAMS, `argument '${key}' must be 'markdown' or 'json'`);
  }
  return raw;
}

/**
 * The refusal every operation-dispatching tool answers when the argument
 * that selects its operation (`operation`, `op` or `action`) names none
 * of the tool's closed set. One builder, so the `unknown_operation` code
 * is a contract of every such tool rather than of the few that set it;
 * the message stays the tool's own.
 */
export function unknownOperationError(message: string): MCPError {
  return new MCPError(INVALID_PARAMS, message, { code: TOOL_ERROR_CODE.unknownOperation });
}
