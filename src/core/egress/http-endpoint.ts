/**
 * HTTP endpoint validation for provider transports, lowered from the
 * search embeddings helpers so the decision model (`core/decision-model`)
 * reads the same rules without importing the search subject. The search
 * files keep their own exports by wrapping these bodies and re-throwing
 * their refusals as `SearchError` with the same codes and messages, so
 * search callers observe no change; decision-model callers observe this
 * module's error type with the same codes and messages.
 *
 * The validation is the egress wall: every indexed chunk body and the
 * `authorization: Bearer` header travel to the endpoint host, so plain
 * `http` is accepted only for a loopback host or an explicit operator
 * opt-out for a single endpoint.
 */

/** Milliseconds per second, used to convert `Retry-After` delta-seconds. */
const MS_PER_SECOND = 1000;

/** A refused endpoint: the kernel-owned form of the search error type. */
export class EgressEndpointError extends Error {
  readonly code: "INVALID_INPUT" | "EMBEDDING_KEY_MISSING";

  constructor(code: "INVALID_INPUT" | "EMBEDDING_KEY_MISSING", message: string) {
    super(message);
    this.name = "EgressEndpointError";
    this.code = code;
  }
}

/** Hosts a plain-`http://` provider endpoint is still accepted on. */
function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "127.0.0.1" || h === "::1";
}

/**
 * The endpoint a provider transport may POST vault bytes and bearer keys
 * to, validated.
 *
 * `https` is required everywhere except a loopback host, where plain
 * `http` is the local-server case (a self-hosted embedding endpoint on
 * 127.0.0.1) and the plaintext hop never leaves the machine. Everywhere
 * else the requirement is not ceremony: every indexed chunk body and the
 * `authorization: Bearer` header travel to this host, and a `http://`
 * endpoint hands both to anyone on the path. The registry file that
 * carries `baseUrl` lives inside the vault, so this is also the wall
 * between a config-writing boundary and vault exfiltration by config.
 *
 * The one exception is an explicit operator opt-out for a single endpoint
 * ({@link HttpEgressOptOut}): a local embedding server on a LAN or tailnet
 * address (LM Studio on the Windows host, Ollama on another box) has no
 * certificate to offer. It is off by default, it is read only from the
 * operator's own config or environment - never from the in-vault provider
 * registry - and every process that uses it says so once on stderr.
 *
 * Returns the URL unchanged; throws `INVALID_INPUT` naming the config
 * key when the shape or scheme is refused.
 */
export function assertHttpEgressEndpoint(
  rawUrl: string,
  configKey: string,
  optOut?: HttpEgressOptOut,
): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new EgressEndpointError("INVALID_INPUT", `${configKey} is not a URL: ${rawUrl}`);
  }
  const httpsOk = url.protocol === "https:";
  const loopbackHttpOk = url.protocol === "http:" && isLoopbackHost(url.hostname);
  if (httpsOk || loopbackHttpOk) return rawUrl;
  if (url.protocol === "http:" && optOut?.allowInsecureHttp === true) {
    warnInsecureHttpOnce(rawUrl, configKey, optOut.key);
    return rawUrl;
  }
  throw new EgressEndpointError(
    "INVALID_INPUT",
    `${configKey} must be an https endpoint (plain http is accepted only for ` +
      `localhost/127.0.0.1/::1` +
      (optOut !== undefined
        ? `, or for this endpoint when the operator config sets ${optOut.key}: true`
        : "") +
      `): ${rawUrl}`,
  );
}

/**
 * The per-endpoint plain-http opt-out, as resolved from the operator's
 * config. `key` is the config key that grants it, named in the refusal
 * and in the warning so an operator can find the switch.
 */
export interface HttpEgressOptOut {
  readonly allowInsecureHttp: boolean;
  readonly key: string;
}

/** Endpoints this process already warned about. */
const insecureHttpWarned = new Set<string>();

function warnInsecureHttpOnce(rawUrl: string, configKey: string, optOutKey: string): void {
  if (insecureHttpWarned.has(rawUrl)) return;
  insecureHttpWarned.add(rawUrl);
  process.stderr.write(
    `warning: ${configKey} is plain http (${rawUrl}) because ${optOutKey} is true: ` +
      `vault text and the API key travel unencrypted to that host. Use it only on a ` +
      `network you trust (a LAN or tailnet).\n`,
  );
}

/**
 * Parse an HTTP `Retry-After` header value into milliseconds. The header is
 * either a non-negative integer count of seconds (RFC 7231 delta-seconds) or
 * an HTTP-date. Returns null when absent or unparseable. `nowMs` is
 * injectable so date-form parsing stays deterministic in tests.
 */
export function parseRetryAfterMs(
  headerValue: string | null,
  nowMs: number = Date.now(),
): number | null {
  if (headerValue === null) return null;
  const trimmed = headerValue.trim();
  if (trimmed === "") return null;
  // delta-seconds form: a bare non-negative integer.
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * MS_PER_SECOND;
  }
  // HTTP-date form: convert to a delay relative to now, floored at zero.
  const dateMs = Date.parse(trimmed);
  if (Number.isNaN(dateMs)) return null;
  const delta = dateMs - nowMs;
  return delta > 0 ? delta : 0;
}

/** A fully-resolved OpenAI-compatible endpoint (base_url + model + key). */
export interface OpenAiCompatEndpoint {
  /** Base URL with trailing slashes stripped. */
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
  /** The operator's plain-http opt-out for this endpoint; present only when true. */
  readonly allowInsecureHttp?: boolean;
}

/** Inputs to {@link resolveOpenAiCompatEndpoint}. */
export interface ResolveEndpointInput {
  /** Feature flag; when false the resolver is a graceful no-op. */
  readonly enabled: boolean;
  readonly baseUrl: string | null;
  readonly model: string | null;
  /** Env var NAME the api key is read from (looked up in `env`). */
  readonly envKey?: string | null;
  /** Directly-provided api key; wins over the `envKey` lookup. */
  readonly apiKey?: string | null;
  /** Environment map; supplied by host or entry code. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The operator's plain-http opt-out, carried onto the endpoint. */
  readonly allowInsecureHttp?: boolean;
}

function nonEmpty(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * Resolve an OpenAI-compatible endpoint config, fail-closed. Returns
 * `null` when `enabled` is false (graceful no-op - zero cost, no
 * validation). When enabled, requires base_url, model, and a non-empty
 * api key (from `apiKey`, else `env[envKey]`), throwing an
 * {@link EgressEndpointError} with a `label`-prefixed message otherwise.
 * `label` names the config family, e.g. `search_rerank`.
 */
export function resolveOpenAiCompatEndpoint(
  input: ResolveEndpointInput,
  label: string,
): OpenAiCompatEndpoint | null {
  if (!input.enabled) return null;

  const baseUrl = nonEmpty(input.baseUrl);
  if (baseUrl === null) {
    throw new EgressEndpointError(
      "INVALID_INPUT",
      `${label}_base_url is required when ${label} is enabled`,
    );
  }
  const model = nonEmpty(input.model);
  if (model === null) {
    throw new EgressEndpointError(
      "INVALID_INPUT",
      `${label}_model is required when ${label} is enabled`,
    );
  }

  const direct = nonEmpty(input.apiKey);
  const fromEnv = input.envKey ? nonEmpty(input.env[input.envKey]) : null;
  const apiKey = direct ?? fromEnv;
  if (apiKey === null) {
    throw new EgressEndpointError(
      "EMBEDDING_KEY_MISSING",
      `${label} api key is required when ${label} is enabled`,
    );
  }

  return Object.freeze({
    baseUrl: baseUrl.replace(/\/+$/, ""),
    model,
    apiKey,
    ...(input.allowInsecureHttp === true ? { allowInsecureHttp: true } : {}),
  });
}
