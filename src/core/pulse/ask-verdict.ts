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
 * (`askVerdictInput`): `<private>` regions removed first, then fenced and
 * indented code, quoted lines and inline code, then secret-shaped tokens
 * redacted, and only then the cut. Never the transcript, never a record of
 * the vault; the provider's own egress redaction applies on top.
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
import { EGRESS_REDACTION_OPTIONS } from "../egress/guard.ts";
import {
  PRIVATE_REGION_PLACEHOLDER,
  redactRawOutput,
  stripPrivateRegions,
  wasScanTruncated,
} from "../redactor.ts";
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

/** The width of `text` in columns, a tab reaching the next multiple of four. */
function columns(text: string): number {
  let col = 0;
  for (const ch of text) col = ch === "\t" ? col + 4 - (col % 4) : col + 1;
  return col;
}

/**
 * A fence's opening inside any containers (CommonMark): white space and
 * the markers of the list items and quotes that hold it, then three or
 * more backticks or tildes, then its info text. Group 1 is the containers'
 * markers with their white space, group 2 the white space before the run.
 */
const FENCE_OPEN_RE =
  /^((?:[ \t]*(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)|>[ \t]?))*)([ \t]*)(`{3,}|~{3,})(.*)$/;

/** A fence's closing: white space and quote markers, the run alone, white space. */
const FENCE_CLOSE_RE = /^((?:[ \t]*>[ \t]?)*[ \t]*)(`{3,}|~{3,})[ \t]*$/;

/**
 * Which lines of `lines` are fenced code, fence lines included: the one
 * fence parser of the ask check, for the question-mark rule and for what a
 * decision model may read. A fence opens inside list items and quotes at
 * any indentation; a backtick fence's info text holds no backtick. Only a
 * run of the same mark, at least as long, alone on its line, closes it,
 * and only at a column from the start of its container's content to three
 * past the opening run: a line outside that range cannot close the fence
 * in CommonMark, so it stays code. A fence that never closes runs to the
 * end: when in doubt the text is code. Pure.
 */
export function fencedLineMask(lines: ReadonlyArray<string>): boolean[] {
  const mask = lines.map(() => false);
  let fence: {
    readonly mark: string;
    readonly length: number;
    readonly from: number;
    readonly to: number;
  } | null = null;
  for (const [i, line] of lines.entries()) {
    if (fence !== null) {
      mask[i] = true;
      const close = FENCE_CLOSE_RE.exec(line);
      if (close !== null) {
        const col = columns(close[1]!);
        const run = close[2]!;
        if (
          run[0] === fence.mark &&
          run.length >= fence.length &&
          col >= fence.from &&
          col <= fence.to
        )
          fence = null;
      }
      continue;
    }
    const open = FENCE_OPEN_RE.exec(line);
    if (open === null) continue;
    const run = open[3]!;
    // A backtick fence's info text holds no backtick (CommonMark).
    if (run[0] === "`" && open[4]!.includes("`")) continue;
    mask[i] = true;
    const container = columns(open[1]!);
    fence = {
      mark: run[0]!,
      length: run.length,
      from: container,
      to: container + columns(open[2]!) + 3,
    };
  }
  return mask;
}

/** A quoted line: white space and list markers, then `>`. */
const QUOTED_LINE_RE = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*>/;

/**
 * The prose lines of `text` a decision model may read, one per paragraph,
 * before any cut (the pulse ask rule; what leaves the machine):
 *
 *   1. every `<private>` region removed from the whole text first, with
 *      the redactor's own parser (an unclosed one removes all after its
 *      opening tag), so no cut can split a region from its tag;
 *   2. fenced code removed (`fencedLineMask`), and so are quoted lines and
 *      every line indented four columns or more (an indented code block,
 *      or code inside a list item; nested list text goes with it);
 *   3. inline code removed, a span that is one item token alone kept as
 *      text so the model sees that a line names an item; a backtick run
 *      with no closing run removes the rest of its paragraph.
 *
 * When in doubt a line is code and stays out. Pure.
 */
function proseLines(text: string): string[] {
  const open = stripPrivateRegions(text).replaceAll(PRIVATE_REGION_PLACEHOLDER, " ");
  const lines = open.split(/\r\n|\r|\n/);
  const fenced = fencedLineMask(lines);
  const out: string[] = [];
  let paragraph: string[] = [];
  const flush = (): void => {
    if (paragraph.length > 0) out.push(paragraph.join(" "));
    paragraph = [];
  };
  for (const [i, line] of lines.entries()) {
    const lead = /^[ \t]*/u.exec(line)![0];
    if (
      fenced[i] === true ||
      line.trim() === "" ||
      QUOTED_LINE_RE.test(line) ||
      columns(lead) >= 4
    ) {
      flush();
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return out
    .map((joined) => {
      const spans = joined.replace(/(`+)([\s\S]*?)\1/gu, (_span, _run, body: string) =>
        INLINE_TOKEN_RE.test(body.trim()) ? ` ${body.trim()} ` : " ",
      );
      const unclosed = spans.indexOf("`");
      return oneLine(unclosed < 0 ? spans : spans.slice(0, unclosed));
    })
    .filter((line) => line !== "");
}

/**
 * The prose of `text` a decision model may read, whole: `proseLines`
 * joined, then every secret-shaped token redacted by the product's
 * redactor before any cut, so a cut never leaves a fragment its patterns
 * no longer see. A text the redactor could not scan whole gives "" (no
 * request). Pure.
 */
function sendableProse(text: string): string {
  const prose = proseLines(text).join("\n");
  if (prose === "") return "";
  const redacted = redactRawOutput(prose, EGRESS_REDACTION_OPTIONS);
  return wasScanTruncated(redacted) ? "" : redacted;
}

/**
 * The prose a model may read of a last answer (`sendableProse`), only its
 * closing part, cut from the start so the last lines survive (an ask
 * stands at the end of an answer). Pure, never throws.
 */
export function closingProse(message: string, maxChars = PULSE_ASK_LIMITS.answerClipChars): string {
  const points = [...sendableProse(message)];
  return points.length <= maxChars ? points.join("") : points.slice(-maxChars).join("");
}

/**
 * The prose a model may read of the owner's last message
 * (`sendableProse`), only its head, cut at the end. Null when nothing
 * remains. Pure, never throws.
 */
export function openingProse(
  message: string | null,
  maxChars = PULSE_ASK_LIMITS.promptClipChars,
): string | null {
  if (message === null) return null;
  const points = [...sendableProse(message)];
  if (points.length === 0) return null;
  return points.length <= maxChars ? points.join("") : points.slice(0, maxChars).join("");
}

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
export function askVerdictInput(answer: string, prompt: string | null): AskVerdictInput {
  return {
    closing: closingProse(answer),
    prompt: openingProse(prompt),
    remainingMs: PULSE_ASK_DECISION_WAIT_MS,
  };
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
      input.prompt === null ? "" : clip(input.prompt, PULSE_ASK_LIMITS.promptClipChars);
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

/**
 * The verdict of the `pulse_ask` use on a raw last answer and the owner's
 * raw last message, prepared and bounded exactly as the end-of-turn check
 * prepares and bounds them (`askVerdictInput`): what a measuring run calls,
 * so its rate is the hook's. Never throws.
 */
export function judgeAnswer(
  cfg: ResolvedDecisionModelConfig | null | undefined,
  answer: string,
  prompt: string | null,
  options: {
    readonly provider?: DecisionProvider;
    readonly env?: Readonly<Record<string, string | undefined>>;
  } = {},
): Promise<AskVerdict | null> {
  return runAskVerdict(cfg, { ...askVerdictInput(answer, prompt), ...options });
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
