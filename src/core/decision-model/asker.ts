/**
 * The decision-model asker factory: resolves the configuration once from an
 * explicit context and returns the seam handle other modules adopt. The
 * request and reply carry exactly what the dream executor sends and records
 * today. A malformed request throws before any state is built, sent or
 * recorded; a closed handle refuses every call except a repeated close.
 */

import { decisionModelModeFor, resolveDecisionModelConfig } from "./config.ts";
import type { ResolveDecisionSecret, ResolvedDecisionModelConfig } from "./config-types.ts";
import {
  isDecisionModelUse,
  type DecisionAnswer,
  type DecisionDegradeReason,
  type DecisionModelUse,
  type DecisionProvider,
  type DecisionQuestion,
  type DecisionState,
} from "./contract.ts";
import { mayShareRecord } from "./egress-guard.ts";
import { mayStartRequest } from "./request-floor.ts";
import { runDecision } from "./run.ts";
import { estimateTokens } from "./state.ts";
import { appliedThreshold } from "./use-thresholds.ts";
import type { OwnerProtection } from "../brain/secrets/index.ts";
import type { PlatformDirsEnv } from "../paths/index.ts";

export interface DecisionModelContext {
  /** The vault whose opt-out and records apply; null when there is none. */
  readonly vault: string | null;
  /** The vault whose custody store backs a `$secret:` key value; null for none. */
  readonly secretsVault: string | null;
  /** The operator's flat machine config, already discovered and parsed. */
  readonly config: Readonly<Record<string, string>>;
  /** The machine configuration path the caller resolved. */
  readonly configPath: string;
  /** The caller's environment; required, with no process fallback. */
  readonly env: NodeJS.ProcessEnv;
  /** Where the local thresholds store lives; null disables it. */
  readonly thresholdsPath: string | null;
  /** Platform directories for the tuning-mark reader; null reads no mark. */
  readonly markSource: PlatformDirsEnv | null;
  /** Owner protection for the resolution's custody reads. */
  readonly protectToOwner: OwnerProtection;
  /** The named-secret resolve supplied beside the environment. */
  readonly resolveSecret: ResolveDecisionSecret;
  /** Injected provider (tests); the whole chain becomes this adapter. */
  readonly provider?: DecisionProvider;
  /** Optional measured-mark replacement (tests); never falls back to the host. */
  readonly measuredTunedMark?: ((profile: string | null, use: DecisionModelUse) => boolean) | null;
}

export interface DecisionAskRequest {
  readonly use: DecisionModelUse;
  readonly operation: string;
  readonly item: string;
  readonly privateRecord: boolean;
  readonly id: string;
  readonly question: DecisionQuestion;
  readonly state: DecisionState;
  readonly thresholdName: string;
  readonly timeLeftMs: number;
}

export type DecisionAskReply = { readonly requests: number } & (
  | { readonly status: "off" }
  | { readonly status: "empty" }
  | { readonly status: "degraded"; readonly reason: DecisionDegradeReason }
  | {
      readonly status: "answered";
      readonly mode: "shadow" | "enforce";
      readonly answers: Readonly<Record<string, DecisionAnswer>>;
      readonly provider: string;
      readonly model: string;
      readonly threshold: number;
    }
);

export interface DecisionAsker {
  readonly active: boolean;
  modeOf(use: DecisionModelUse): "off" | "shadow" | "enforce";
  mayShare(use: DecisionModelUse, privateRecord: boolean): boolean;
  mayStart(nowMs: number, untilMs: number): boolean;
  ask(request: DecisionAskRequest): Promise<DecisionAskReply>;
  close(): void;
}

function requireField(
  context: Partial<DecisionModelContext> | null | undefined,
  name: keyof DecisionModelContext,
): void {
  if (context === null || typeof context !== "object") {
    throw new TypeError(`openDecisionAsker requires its context from the caller; missing ${name}`);
  }
  const value = (context as Record<string, unknown>)[name];
  if (name === "vault" || name === "secretsVault") {
    if (value === null || typeof value === "string") return;
    throw new TypeError(`openDecisionAsker requires ${name} from the caller`);
  }
  if (name === "config") {
    if (value !== null && typeof value === "object") return;
    throw new TypeError("openDecisionAsker requires config from the caller");
  }
  if (name === "configPath") {
    if (typeof value === "string" && value !== "") return;
    throw new TypeError("openDecisionAsker requires configPath from the caller");
  }
  if (name === "env") {
    if (value !== null && typeof value === "object") return;
    throw new TypeError("openDecisionAsker requires env from the caller");
  }
  if (name === "thresholdsPath") {
    if (typeof value === "string" || value === null) return;
    throw new TypeError("openDecisionAsker requires thresholdsPath from the caller");
  }
  if (name === "markSource") {
    if (value === null || (value !== undefined && typeof value === "object")) return;
    throw new TypeError("openDecisionAsker requires markSource from the caller");
  }
  if (name === "protectToOwner" || name === "resolveSecret") {
    if (typeof value === "function") return;
    throw new TypeError(`openDecisionAsker requires ${name} from the caller`);
  }
}

/**
 * Resolve the configuration once from `context` and return the asker handle.
 * The configuration is dropped by `close()`; every other call after it
 * throws, and a repeated close does nothing.
 */
export function openDecisionAsker(context: DecisionModelContext): DecisionAsker {
  for (const name of [
    "vault",
    "secretsVault",
    "config",
    "configPath",
    "env",
    "thresholdsPath",
    "markSource",
    "protectToOwner",
    "resolveSecret",
  ] as const) {
    requireField(context, name);
  }
  const cfg: ResolvedDecisionModelConfig = resolveDecisionModelConfig(
    {
      config: context.config,
      vault: context.vault,
      protectToOwner: context.protectToOwner,
      resolveSecret: context.resolveSecret,
      env: context.env,
      thresholdsPath: context.thresholdsPath,
      markSource: context.markSource,
      secretsVault: context.secretsVault,
      ...(context.measuredTunedMark !== undefined
        ? { measuredTunedMark: context.measuredTunedMark }
        : {}),
    },
    context.configPath,
  );
  let live: ResolvedDecisionModelConfig | null = cfg;
  const open = (): ResolvedDecisionModelConfig => {
    if (live === null) throw new Error("the decision-model asker is closed");
    return live;
  };
  const ask = async (request: DecisionAskRequest): Promise<DecisionAskReply> => {
    const current = open();
    if (request === null || typeof request !== "object") {
      throw new TypeError("ask requires a request from the caller");
    }
    if (!isDecisionModelUse(request.use)) {
      throw new TypeError("ask requires use to be a decision-model use");
    }
    if (typeof request.id !== "string" || request.id === "") {
      throw new TypeError("ask requires id to be a non-empty string");
    }
    if (typeof request.privateRecord !== "boolean") {
      throw new TypeError("ask requires privateRecord to be a boolean");
    }
    if (typeof request.timeLeftMs !== "number" || !Number.isFinite(request.timeLeftMs)) {
      throw new TypeError("ask requires timeLeftMs to be a finite number");
    }
    if (current.status !== "active" || current.uses[request.use] === "off") {
      return { status: "off", requests: 0 };
    }
    if (!mayShareRecord(current, request.use, request.privateRecord, context.env)) {
      return { status: "degraded", reason: "egress_refused", requests: 0 };
    }
    let requests = 0;
    const result = await runDecision<null>(
      request.use,
      () => {
        if (
          estimateTokens({ state: request.state, questions: { [request.id]: request.question } }) >
          current.maxStateTokens
        ) {
          return { kind: "budget" };
        }
        return { kind: "ok", state: request.state, candidateCount: 1, context: null };
      },
      () => ({ [request.id]: request.question }),
      {
        config: current,
        protectToOwner: context.protectToOwner,
        resolveSecret: context.resolveSecret,
        env: context.env,
        secretsVault: context.secretsVault,
        ...(context.provider !== undefined ? { provider: context.provider } : {}),
        onRequest: () => {
          requests += 1;
        },
        timeoutMs: Math.max(0, Math.min(current.timeoutMs, request.timeLeftMs)),
        requestFloor: true,
        recordDetails: (response) => {
          const answer = response?.answers[request.id];
          if (answer === undefined || !answer.valid) {
            return { item: request.item, operation: request.operation };
          }
          if (typeof answer.value === "string") {
            return {
              item: request.item,
              operation: request.operation,
              chosen: [answer.value],
              probabilities: [answer.probabilities?.[answer.value] ?? null],
            };
          }
          return {
            item: request.item,
            operation: request.operation,
            p_yes: typeof answer.value === "number" ? answer.value : null,
          };
        },
      },
    );
    if (result.status === "off") return { status: "off", requests };
    if (result.status === "empty") return { status: "empty", requests };
    if (result.status === "degraded") {
      return { status: "degraded", reason: result.reason, requests };
    }
    return {
      status: "answered",
      mode: result.mode,
      answers: result.response.answers,
      provider: result.answeredBy.provider,
      model: result.response.model,
      threshold: appliedThreshold(
        current,
        request.use,
        result.answeredBy.model,
        request.thresholdName,
      ),
      requests,
    };
  };
  return {
    get active(): boolean {
      return open().status === "active";
    },
    modeOf(use) {
      return decisionModelModeFor(open(), use);
    },
    mayShare(use, privateRecord) {
      return mayShareRecord(open(), use, privateRecord, context.env);
    },
    mayStart(nowMs, untilMs) {
      return mayStartRequest(nowMs, untilMs, open().timeoutMs);
    },
    ask,
    close() {
      if (live === null) return;
      live = null;
    },
  };
}
