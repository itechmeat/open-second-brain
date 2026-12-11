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
 * What leaves the machine: the closing prose of the answer (fenced code,
 * quoted lines and inline code removed by `closingProse`) and the owner's
 * last message, each cut to its limit. Never the transcript, never a
 * record of the vault; the provider's own egress redaction applies on top.
 *
 * The mode is the use's (`decisionModel_uses`), `enforce` by default where
 * a decision model is enabled (`resolveDecisionModelConfig`); `shadow`
 * records the answer and changes nothing. Never throws.
 */

import { discoverConfig } from "../config.ts";
import { decisionModelModeFor, resolveDecisionModelConfig } from "../decision-model/config.ts";
import type { ResolvedDecisionModelConfig } from "../decision-model/config-types.ts";
import type { DecisionProvider } from "../decision-model/contract.ts";
import { PULSE_ASK_LIMITS, PULSE_ASK_QUESTIONS } from "../decision-model/questions.ts";
import { mayStartRequest } from "../decision-model/request-floor.ts";
import { runDecision } from "../decision-model/run.ts";
import { appliedThreshold } from "../decision-model/use-thresholds.ts";
import { TOKEN_PATTERN } from "./resolver.ts";

export type AskVerdict = "waiting" | "complete";

/** What the use is asked about. */
export interface AskVerdictInput {
  /** The closing prose of the agent's last answer (`closingProse`). */
  readonly closing: string;
  /** The owner's last message, or null when the transcript gave none. */
  readonly prompt: string | null;
  /** The remaining hook budget in ms; the request gets the smaller of it and `hookBudgetMs`. */
  readonly remainingMs: number;
  /** An injected provider (tests): the whole chain. */
  readonly provider?: DecisionProvider;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** A function that gives the verdict; the production one calls the model. */
export type AskVerdictFn = (input: AskVerdictInput) => Promise<AskVerdict | null>;

const USE = "pulse_ask" as const;

const clip = (text: string, max: number): string => {
  const points = [...text];
  return points.length <= max ? text : points.slice(0, max).join("");
};

/** An inline code span that holds one item token, with or without its `=`. */
const INLINE_TOKEN_RE = new RegExp(`^=?${TOKEN_PATTERN}$`, "iu");

/** `text` with every run of white space made one space, and no end white space. */
const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

/**
 * The prose a model may read of a last answer: fenced code, quoted lines
 * (`>`) and inline code removed (a span that is one item token alone
 * stays, as text), each paragraph made one line, and only
 * its closing part kept, cut from the start so the last lines survive
 * (an ask stands at the end of an answer). Pure, never throws.
 */
export function closingProse(message: string, maxChars = PULSE_ASK_LIMITS.answerClipChars): string {
  const out: string[] = [];
  let fence: { readonly mark: string; readonly length: number } | null = null;
  let paragraph: string[] = [];
  const flush = (): void => {
    if (paragraph.length > 0) out.push(oneLine(paragraph.join(" ")));
    paragraph = [];
  };
  for (const line of message.split(/\r\n|\r|\n/)) {
    const run = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      if (run !== undefined && run[0] === fence.mark && run.length >= fence.length) fence = null;
      continue;
    }
    if (run !== undefined) {
      flush();
      fence = { mark: run[0]!, length: run.length };
      continue;
    }
    if (line.trim() === "" || line.trimStart().startsWith(">")) {
      flush();
      continue;
    }
    paragraph.push(line);
  }
  flush();
  // Inline code: a run of backticks opens a span the next run of the same
  // length closes; a run with no closing run is text. A span that holds an
  // item token alone (`=o2b4`) keeps it, so the model sees that the line
  // names an item.
  const prose = out
    .map((line) =>
      oneLine(
        line
          .replace(/(`+)([\s\S]*?)\1/gu, (_span, _run, body: string) =>
            INLINE_TOKEN_RE.test(body.trim()) ? ` ${body.trim()} ` : " ",
          )
          .replace(/`+/gu, " "),
      ),
    )
    .filter((line) => line !== "");
  // The closing part: cut from the start, so the last lines survive.
  const points = [...prose.join("\n")];
  return points.length <= maxChars ? points.join("") : points.slice(-maxChars).join("");
}

/** Whether the use would run at all under `cfg`. */
export function askVerdictMode(cfg: ResolvedDecisionModelConfig | null): string {
  return decisionModelModeFor(cfg, USE);
}

/**
 * The verdict of the `pulse_ask` use, or null when the model did not
 * answer in `enforce` (off, shadow, a degrade, a cut-off): the caller
 * then keeps the question-mark rule alone. Never throws.
 */
export async function runAskVerdict(
  cfg: ResolvedDecisionModelConfig | null | undefined,
  input: AskVerdictInput,
): Promise<AskVerdict | null> {
  try {
    if (cfg === null || cfg === undefined) return null;
    const mode = decisionModelModeFor(cfg, USE);
    if (mode === "off") return null;
    const budgetMs = Math.max(0, Math.min(cfg.hookBudgetMs, input.remainingMs));
    if (budgetMs <= 0 || !mayStartRequest(0, input.remainingMs, cfg.hookBudgetMs)) return null;
    const closing = clip(input.closing, PULSE_ASK_LIMITS.answerClipChars);
    if (closing === "") return null;
    const prompt =
      input.prompt === null ? "" : clip(oneLine(input.prompt), PULSE_ASK_LIMITS.promptClipChars);
    const request = runDecision<null>(
      USE,
      () => ({ kind: "ok", state: { prompt, answer: closing }, candidateCount: 1, context: null }),
      () => ({ [PULSE_ASK_QUESTIONS.waitId]: PULSE_ASK_QUESTIONS.wait() }),
      {
        config: cfg,
        timeoutMs: budgetMs,
        requestFloor: true,
        ...(input.provider !== undefined ? { provider: input.provider } : {}),
        ...(input.env !== undefined ? { env: input.env } : {}),
        recordDetails: (response) => ({
          verdict:
            response === null
              ? null
              : modelVerdict(response.answers[PULSE_ASK_QUESTIONS.waitId], cfg, response.model),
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
      result.response.answers[PULSE_ASK_QUESTIONS.waitId],
      cfg,
      result.response.model,
    );
  } catch {
    return null;
  }
}

/** The verdict of one valid answer under the use's threshold, else null. */
function modelVerdict(
  answer: { readonly valid: boolean; readonly value: number | string } | undefined,
  cfg: ResolvedDecisionModelConfig,
  model: string,
): AskVerdict | null {
  if (answer === undefined || answer.valid !== true || typeof answer.value !== "number")
    return null;
  const min = appliedThreshold(cfg, USE, model, "wait_min");
  return answer.value >= min ? "waiting" : "complete";
}

/**
 * The decision config of the operator's config file, never throwing: an
 * unreadable file is no config (the use stays off).
 */
export function askVerdictConfig(
  configPath: string | undefined,
  vault: string | null,
  env: Readonly<Record<string, string | undefined>> | undefined,
): ResolvedDecisionModelConfig | null {
  try {
    return resolveDecisionModelConfig({
      config: discoverConfig(configPath).data,
      vault,
      ...(env !== undefined ? { env: env as NodeJS.ProcessEnv } : {}),
    });
  } catch {
    return null;
  }
}
