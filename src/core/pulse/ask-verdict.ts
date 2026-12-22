/**
 * The `pulse_ask` decision use (the pulse ask rule): one `noul` question
 * over the closing prose of an agent's last answer and the owner's last
 * message, "does the answer withhold a step until the owner's word, or ask
 * the owner to choose or approve?".
 *
 * It runs where the product already calls a decision model from a hook:
 * through `runDecision`, under the config's hook budget (`hookBudgetMs`,
 * bounded again here by the caller's remaining time), with the request
 * floor, and fail open: `off`, a timeout, a refused egress, an invalid
 * reply or a probability under the threshold all answer `complete`, so a
 * turn is never continued on a guess. The question-mark rule of
 * `hooks/lib/pulse-ask-check.ts` stays the floor; this use only adds.
 *
 * What leaves the machine: the closing prose of the answer and the head of
 * the owner's last message, each prepared whole before it is cut
 * (`askVerdictInput`, `prepareAskProse` of `ask-prose.ts`): only a text in
 * that module's small grammar is sent at all, its structure read on the
 * original lines; then private regions, fenced and indented code, quoted
 * lines and inline code are removed, secret-shaped tokens redacted, and
 * only then is it cut. A text the grammar cannot vouch for sends nothing,
 * and no request is made. Never the transcript, never a record of the
 * vault; the provider's own egress redaction applies on top.
 *
 * The mode is the use's (`decisionModel_uses`), `enforce` by default where
 * a decision model is enabled (`resolveDecisionModelConfig`); `shadow`
 * records the answer and changes nothing.
 *
 * The decision model comes from the caller (`model-operations.ts`); an
 * operation it left out is refused by name. Nothing else throws.
 */

import type {
  DecisionProvider,
  ResolvedDecisionModelConfig,
  ResolveDecisionSecret,
} from "../decision-model/index.ts";
import {
  MissingOperationError,
  type OwnerProtection,
  type PlatformDirsEnv,
} from "../paths/index.ts";
import { closingParts, openingProse } from "./ask-prose.ts";
import type {
  PulseModelAskOperations,
  PulseModelConfigOperations,
  PulseModelOperations,
} from "./model-operations.ts";
import { requireMembers, rethrowMissingOperation } from "./view-operations.ts";

export { fencedLineMask } from "./ask-prose.ts";

export type AskVerdict = "waiting" | "complete";

/** What the use is asked about. */
export interface AskVerdictInput {
  readonly protectToOwner: OwnerProtection;
  /** The closing prose of the agent's last answer (`closingProse`). */
  readonly closing: string;
  /** The owner's last message, or null when the transcript gave none. */
  readonly prompt: string | null;
  /** The remaining hook budget in ms; the request gets the smaller of it and `hookBudgetMs`. */
  readonly remainingMs: number;
  /** An injected provider (tests): the whole chain. */
  readonly provider?: DecisionProvider;
  /** The caller's environment; required, with no process fallback. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The named-secret resolve supplied beside the environment. */
  readonly resolveSecret: ResolveDecisionSecret;
}

/** A function that gives the verdict; the production one calls the model. */
export type AskVerdictFn = (input: AskVerdictInput) => Promise<AskVerdict | null>;

const USE = "pulse_ask" as const;

/** What one question reads, checked before any text is prepared or sent. */
const ASK_MEMBERS = [
  "decisionModelModeFor",
  "appliedThreshold",
  "mayStartRequest",
  "runDecision",
  "PULSE_ASK_LIMITS",
  "PULSE_ASK_QUESTIONS",
] as const;

/** What one request carries for the model, beside its texts. */
const ASK_INPUT = ["protectToOwner", "env", "resolveSecret"] as const;

/** Refuse a limit left out of the lengths a text is cut to: without one it would go out whole. */
const requireLimits = (
  consumer: string,
  model: Pick<PulseModelOperations, "PULSE_ASK_LIMITS">,
): void => requireMembers(consumer, model.PULSE_ASK_LIMITS, ["answerClipChars", "promptClipChars"]);

const clip = (text: string, max: number): string => {
  const points = [...text];
  return points.length <= max ? text : points.slice(0, max).join("");
};

/**
 * How long the decision model may take for the end-of-turn check, in ms:
 * under the hooks' own ceiling, and the request itself is bounded again by
 * the config's hook budget.
 */
export const PULSE_ASK_DECISION_WAIT_MS = 1500;

/**
 * The request the end-of-turn check makes for a last answer and the
 * owner's last message: the same preparation and the same time limit for
 * the hook and for a measuring run (`scripts/pulse-ask-closings.ts`), so a
 * measured rate is the hook's. Pure.
 */
export function askVerdictInput(
  model: Pick<PulseModelOperations, "PULSE_ASK_LIMITS">,
  answer: string,
  prompt: string | null,
  protectToOwner: OwnerProtection,
  env: Readonly<Record<string, string | undefined>>,
  resolveSecret: ResolveDecisionSecret,
): AskVerdictInput {
  return askVerdictRequest(model, answer, prompt, protectToOwner, env, resolveSecret).input;
}

/**
 * The request `askVerdictInput` gives, and the last line of the answer's
 * prepared prose whole, before the cut (what the end-of-turn check tests
 * for an item's token), from one preparation of the answer. Pure.
 */
export function askVerdictRequest(
  model: Pick<PulseModelOperations, "PULSE_ASK_LIMITS">,
  answer: string,
  prompt: string | null,
  protectToOwner: OwnerProtection,
  env: Readonly<Record<string, string | undefined>>,
  resolveSecret: ResolveDecisionSecret,
): { readonly input: AskVerdictInput; readonly lastLine: string } {
  requireMembers("askVerdictRequest", model, ["PULSE_ASK_LIMITS"]);
  requireLimits("askVerdictRequest", model);
  requireMembers("askVerdictRequest", { protectToOwner, env, resolveSecret }, ASK_INPUT);
  const limits = model.PULSE_ASK_LIMITS;
  const parts = closingParts(answer, limits.answerClipChars);
  return {
    input: {
      closing: parts.closing,
      prompt: openingProse(prompt, limits.promptClipChars),
      remainingMs: PULSE_ASK_DECISION_WAIT_MS,
      protectToOwner,
      env,
      resolveSecret,
    },
    lastLine: parts.lastLine,
  };
}

/** Whether the use would run at all under `cfg`. */
export function askVerdictMode(
  model: Pick<PulseModelOperations, "decisionModelModeFor">,
  cfg: ResolvedDecisionModelConfig | null,
): string {
  requireMembers("askVerdictMode", model, ["decisionModelModeFor"]);
  return model.decisionModelModeFor(cfg, USE);
}

/**
 * The verdict of the `pulse_ask` use, or null when the model did not
 * answer in `enforce` (off, shadow, a degrade, a cut-off): the caller
 * then keeps the question-mark rule alone. Throws only for an operation
 * the caller left out.
 */
export async function runAskVerdict(
  model: PulseModelAskOperations,
  cfg: ResolvedDecisionModelConfig | null | undefined,
  input: AskVerdictInput,
): Promise<AskVerdict | null> {
  requireMembers("runAskVerdict", model, ASK_MEMBERS);
  requireLimits("runAskVerdict", model);
  requireMembers("runAskVerdict", model.PULSE_ASK_QUESTIONS, ["waitId", "wait"]);
  requireMembers("runAskVerdict", input, ASK_INPUT);
  const { PULSE_ASK_LIMITS, PULSE_ASK_QUESTIONS } = model;
  try {
    if (cfg === null || cfg === undefined) return null;
    const mode = model.decisionModelModeFor(cfg, USE);
    if (mode === "off") return null;
    const budgetMs = Math.max(0, Math.min(cfg.hookBudgetMs, input.remainingMs));
    if (budgetMs <= 0 || !model.mayStartRequest(0, input.remainingMs, cfg.hookBudgetMs))
      return null;
    const closing = clip(input.closing, PULSE_ASK_LIMITS.answerClipChars);
    if (closing === "") return null;
    const prompt =
      input.prompt === null ? "" : clip(input.prompt, PULSE_ASK_LIMITS.promptClipChars);
    const request = model.runDecision<null>(
      USE,
      () => ({ kind: "ok", state: { prompt, answer: closing }, candidateCount: 1, context: null }),
      () => ({ [PULSE_ASK_QUESTIONS.waitId]: PULSE_ASK_QUESTIONS.wait() }),
      {
        config: cfg,
        protectToOwner: input.protectToOwner,
        env: input.env,
        resolveSecret: input.resolveSecret,
        timeoutMs: budgetMs,
        requestFloor: true,
        // The provider resolves a `$secret:NAME` key through the same vault.
        secretsVault: cfg.vault,
        ...(input.provider !== undefined ? { provider: input.provider } : {}),
        recordDetails: (response) => ({
          verdict:
            response === null
              ? null
              : modelVerdict(
                  model,
                  response.answers[PULSE_ASK_QUESTIONS.waitId],
                  cfg,
                  response.model,
                ),
        }),
      },
    );
    // A provider that outlives its own timeout must not hold the hook.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cutoff = new Promise<"cutoff">((resolve) => {
      timer = setTimeout(() => resolve("cutoff"), budgetMs);
    });
    let result: Awaited<typeof request> | "cutoff";
    try {
      result = await Promise.race([request, cutoff]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    if (result === "cutoff" || result.status !== "ok" || result.mode !== "enforce") return null;
    return modelVerdict(
      model,
      result.response.answers[PULSE_ASK_QUESTIONS.waitId],
      cfg,
      result.response.model,
    );
  } catch (err) {
    rethrowMissingOperation(err);
    return null;
  }
}

/**
 * The verdict of the `pulse_ask` use on a raw last answer and the owner's
 * raw last message, prepared and bounded exactly as the end-of-turn check
 * prepares and bounds them (`askVerdictInput`): what a measuring run calls,
 * so its rate is the hook's. Throws only for an operation the caller
 * left out.
 */
export function judgeAnswer(
  model: PulseModelAskOperations,
  cfg: ResolvedDecisionModelConfig | null | undefined,
  answer: string,
  prompt: string | null,
  options: {
    readonly protectToOwner: OwnerProtection;
    readonly provider?: DecisionProvider;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly resolveSecret: ResolveDecisionSecret;
  },
): Promise<AskVerdict | null> {
  return runAskVerdict(model, cfg, {
    ...askVerdictInput(
      model,
      answer,
      prompt,
      options.protectToOwner,
      options.env,
      options.resolveSecret,
    ),
    ...options,
  });
}

/** The verdict of one valid answer under the use's threshold, else null. */
function modelVerdict(
  operations: Pick<PulseModelOperations, "appliedThreshold">,
  answer: { readonly valid: boolean; readonly value: number | string } | undefined,
  cfg: ResolvedDecisionModelConfig,
  model: string,
): AskVerdict | null {
  if (answer === undefined || answer.valid !== true || typeof answer.value !== "number")
    return null;
  const min = operations.appliedThreshold(cfg, USE, model, "wait_min");
  return answer.value >= min ? "waiting" : "complete";
}

/** The reader of the operator's config file. */
export interface AskConfigReader {
  readonly discoverConfig: (path: string) => {
    readonly path: string;
    readonly data: Readonly<Record<string, string>>;
  };
}

/**
 * The decision config of the operator's config file, never throwing for a well-formed call: an
 * unreadable file is no config (the use stays off).
 */
export function askVerdictConfig(
  operations: PulseModelConfigOperations & AskConfigReader,
  configPath: string,
  vault: string | null,
  protectToOwner: OwnerProtection,
  markSource: PlatformDirsEnv | null,
  env: Readonly<Record<string, string | undefined>>,
  resolveSecret: ResolveDecisionSecret,
): ResolvedDecisionModelConfig | null {
  requireMembers("askVerdictConfig", operations, [
    "discoverConfig",
    "resolveDecisionModelConfig",
    "decisionThresholdsPath",
  ]);
  if (env === null || typeof env !== "object") {
    throw new MissingOperationError("askVerdictConfig requires env from the caller");
  }
  if (markSource !== null && (markSource === undefined || typeof markSource !== "object")) {
    throw new MissingOperationError("askVerdictConfig requires markSource from the caller");
  }
  if (typeof resolveSecret !== "function") {
    throw new MissingOperationError("askVerdictConfig requires resolveSecret from the caller");
  }
  if (typeof protectToOwner !== "function") {
    throw new MissingOperationError("askVerdictConfig requires protectToOwner from the caller");
  }
  // The inputs are checked above; a configuration that cannot be read or
  // resolved (a custody read that fails, for one) leaves the use off, so
  // the question-mark rule of the caller still runs.
  try {
    const discovered = operations.discoverConfig(configPath);
    return operations.resolveDecisionModelConfig(
      {
        config: discovered.data,
        vault,
        protectToOwner,
        markSource,
        resolveSecret,
        env: env as NodeJS.ProcessEnv,
        // A `$secret:NAME` key value resolves through the vault's custody
        // store; a plain key is unchanged.
        secretsVault: vault,
        // The thresholds store beside the configuration file discovered.
        thresholdsPath: operations.decisionThresholdsPath(discovered.path),
      },
      configPath,
    );
  } catch (err) {
    rethrowMissingOperation(err);
    return null;
  }
}
