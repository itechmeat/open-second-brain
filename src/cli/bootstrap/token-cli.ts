/**
 * `o2b mcp token` (write-side-trust, Task 14).
 *
 * The management sub-dispatcher riding the `mcp` command: mint, limit,
 * rotate, revoke, and list the named per-agent MCP tokens. `mint`, `limit`
 * and `rotate` are the owner's commands (`OWNER_VERBS`). This is the
 * store's operator surface - the transport reads the same store per
 * request, so a limit, rotation or revocation here lands on a running
 * server's NEXT request with no restart.
 *
 *   o2b mcp token mint --agent ada [--name mcp_token_ada] [--access read] [--expires 30d]
 *   o2b mcp token limit --name mcp_token_ada [--access read|write] [--expires <value>]
 *   o2b mcp token rotate --name mcp_token_ada
 *   o2b mcp token revoke --name mcp_token_ada
 *   o2b mcp token list
 *
 * The material of a mint or rotation is printed exactly once with a
 * shown-once notice; `list` prints metadata only, because the store
 * holds only hashes and prefixes. A limit binds its holder only while
 * `mcp_tokens_required` is on: without it a request from this machine needs
 * no token at all. So no call here leaves a limit on a token while the
 * setting is off, and the listing says so beside a token that has one
 * already. Exit codes follow the same table
 * style as the install verbs: 0 ok, 1 runtime (unknown name, refused
 * mint), 2 usage (bad verb, missing flag, a placeholder agent, no vault, a
 * value that is no access or no end, a limit while the setting is off).
 */

import { defaultConfigPath, resolveVault } from "../../core/config.ts";
import { VAULT_NOT_CONFIGURED_REASON } from "../../core/install/env.ts";
import {
  carriesTokenLimit,
  instantMs,
  isPlaceholderAgentName,
  isValidMcpTokenName,
  limitAgentToken,
  limitsOf,
  listAgentTokens,
  McpTokenPlaceholderAgentError,
  McpTokenStoreError,
  mintAgentToken,
  revokeAgentToken,
  ROTATION_GRACE_MS,
  rotateAgentToken,
  type McpTokenLimitChange,
  type McpTokenRecord,
} from "../../core/brain/secrets/token-store.ts";
import { CliError, parseFlags } from "../argparse.ts";
import { namedVault } from "../helpers.ts";
import { restrictToOwner } from "../../core/runtime/index.ts";
import { loadHttpTransport } from "../../core/serving/index.ts";
import { isoSecondAt } from "../../core/paths/index.ts";
import { OWNER_CALL_HELP, OWNER_STATEMENT_FLAG } from "../../core/store/constants.ts";

/** Every code this dispatcher can return, named once. */
export const TOKEN_EXIT = Object.freeze({
  ok: 0,
  runtimeError: 1,
  usage: 2,
} as const);

export const MCP_TOKEN_VERBS: ReadonlyArray<string> = Object.freeze([
  "mint",
  "limit",
  "rotate",
  "revoke",
  "list",
]);

/**
 * The sentence printed beside every piece of token material this CLI ever
 * shows - `mcp token` here and `bootstrap` in `run.ts` alike. One constant
 * because the custody rule is a property of the material, not of the verb
 * that happens to be minting it.
 */
export const SHOWN_ONCE_NOTICE =
  "Copy it now; reference it from the agent's environment or a $secret:NAME store entry. " +
  "Never a harness config file.";

/**
 * The identity boundary printed beside every piece of minted material,
 * here and in `bootstrap` alike: the token authenticates HTTP MCP
 * clients an operator configures BY HAND, while a stdio registration -
 * what bootstrap writes - presents no credential and keeps its
 * config-derived identity (`buildPayload` registers `o2b mcp --vault
 * ...`), so minting a token changes nothing for the bootstrapped harness.
 * One constant because the boundary is a property of the credential, not
 * of the verb that happens to be minting it.
 */
export const HTTP_BOUNDARY_NOTICE =
  "This token authenticates HTTP MCP clients you configure by hand (Authorization: Bearer or X-API-Key). " +
  "A stdio server keeps its config-derived identity and presents no token - minting changes nothing for it.";

function usage(message: string): number {
  process.stderr.write(`error: ${message}\n`);
  return TOKEN_EXIT.usage;
}

function storeFailure(e: unknown): number {
  // A mint refused for its agent is the operator's flag to change, not a
  // failed write: the same refusal and the same exit as bootstrap's.
  if (e instanceof McpTokenPlaceholderAgentError) return usage(e.message);
  if (e instanceof McpTokenStoreError) {
    process.stderr.write(`error: ${e.message}\n`);
    return TOKEN_EXIT.runtimeError;
  }
  throw e;
}

/** One parsed verb's flags, exactly the value shapes `parseFlags` produces. */
type TokenFlags = Map<string, string | boolean | string[] | undefined>;

/** The vault the verb acts on: `--vault`, else the canonical resolver. */
function vaultFromFlags(flags: TokenFlags): string {
  const config = (flags.get("config") as string | undefined) ?? defaultConfigPath();
  return (flags.get("vault") as string | undefined) ?? resolveVault(config) ?? "";
}

/**
 * The verb's own flag parser: one pass over argv with the verb's whole
 * schema (its flags plus the vault-addressing pair), so an unknown flag
 * is a named refusal and the vault is read from the SAME parse - a
 * second narrow parse would re-see the verb's flags and reject them.
 */
function parseVerbFlags(
  argv: string[],
  schema: Record<string, { type: "string" | "boolean" }>,
): TokenFlags {
  const { flags, positional } = parseFlags(argv, {
    ...schema,
    vault: { type: "string" },
    config: { type: "string" },
  });
  if (positional.length > 0) {
    throw new CliError(`does not accept positional arguments: ${positional.join(" ")}`);
  }
  return new Map(Object.entries(flags));
}

/** The two flags that limit a token, of `mint` and of `limit`. */
const LIMIT_FLAGS = { access: { type: "string" }, expires: { type: "string" } } as const;

const HOUR_MS = 3_600_000;
const SPAN_MS: Readonly<Record<string, number>> = { h: HOUR_MS, d: 24 * HOUR_MS };

const EXPIRES_FORMS =
  "a number of days (30d) or hours (12h), an ISO 8601 instant with a zone " +
  "(2027-01-31T18:00:00Z), or never";

/** The end `--expires` names, as the map stores it; `null` for none. */
function parseEnd(given: string, nowMs: number): string | null {
  const value = given.trim();
  if (value === "never") return null;
  const span = /^(\d{1,6})([dh])$/.exec(value);
  const endMs = span === null ? instantMs(value) : nowMs + Number(span[1]) * SPAN_MS[span[2]!]!;
  // Whole seconds, as every time of the map; read back, for a year the form cannot hold.
  const end = endMs === null ? null : isoSecondAt({ nowMs: endMs });
  const storedMs = instantMs(end);
  if (end === null || storedMs === null) {
    throw new CliError(`--expires takes ${EXPIRES_FORMS}; got: ${JSON.stringify(given)}`);
  }
  if (storedMs <= nowMs) {
    throw new CliError(
      `--expires ${JSON.stringify(given)} is not in the future; to end a token now, revoke it`,
    );
  }
  return end;
}

/** The change `--access` and `--expires` ask for; a flag left out changes nothing. */
function parseLimits(flags: TokenFlags): McpTokenLimitChange {
  const access = flags.get("access") as string | undefined;
  const expires = flags.get("expires") as string | undefined;
  if (access !== undefined && access !== "read" && access !== "write") {
    throw new CliError(`--access takes read or write; got: ${JSON.stringify(access)}`);
  }
  return {
    ...(access === undefined ? {} : { access }),
    ...(expires === undefined ? {} : { expiresAt: parseEnd(expires, Date.now()) }),
  };
}

/** Whether a server started now would demand a token, by the server's own reading. */
async function tokensRequired(flags: TokenFlags): Promise<boolean> {
  const { resolveMcpTokensRequired } = await loadHttpTransport();
  return resolveMcpTokensRequired(configFlag(flags));
}

/** Whether a limit stands on the record once `change` is applied to it. */
function staysLimited(record: McpTokenRecord | undefined, change: McpTokenLimitChange): boolean {
  const access = change.access === undefined ? record?.access : change.access;
  const end = change.expiresAt === undefined ? record?.expires_at : change.expiresAt;
  return (access !== undefined && access !== "write") || (end !== undefined && end !== null);
}

const LIMIT_NEEDS_REQUIREMENT =
  "a limited token needs mcp_tokens_required: true in the config; while it is off, a request " +
  "from this machine needs no token, so the limit would bind nobody. A running HTTP server reads " +
  "the setting only at its start: turn it on, restart the server, then limit the token";

/** What a token may do and until when, by the rule the server resolves it by. */
function describeLimits(record: McpTokenRecord): string {
  const { mayWrite, endsAtMs } = limitsOf(record);
  const access =
    mayWrite || record.access === "read"
      ? `access ${mayWrite ? "write" : "read"}`
      : `access read (the stored ${JSON.stringify(record.access)} is not known)`;
  if (record.expires_at === undefined) return `${access}, no end`;
  if (endsAtMs === Number.NEGATIVE_INFINITY) {
    return `${access}, ended (the stored end ${JSON.stringify(record.expires_at)} is no instant)`;
  }
  return `${access}, ${endsAtMs <= Date.now() ? "ended" : "ends"} ${record.expires_at}`;
}

/** The `limits:` line of a limited record, nothing for any other. */
function limitLine(record: McpTokenRecord): string {
  return carriesTokenLimit(record) ? `  limits: ${describeLimits(record)}\n` : "";
}

export async function handleMcpTokenCommand(argv: ReadonlyArray<string>): Promise<number> {
  if (argv.length === 0) {
    return usage(`o2b mcp token requires a verb: ${MCP_TOKEN_VERBS.join(", ")}`);
  }
  const verb = argv[0]!;
  const rest = argv.slice(1);
  switch (verb) {
    case "-h":
    case "--help":
      process.stdout.write(
        `usage: o2b mcp token <${MCP_TOKEN_VERBS.join("|")}>\nOf mint, limit and rotate:\n` +
          OWNER_CALL_HELP,
      );
      return TOKEN_EXIT.ok;
    case "mint":
      return await tokenMint(rest);
    case "limit":
      return await tokenLimit(rest);
    case "rotate":
      return await tokenRotate(rest);
    case "revoke":
      return tokenRevoke(rest);
    case "list":
      return await tokenList(rest);
    default:
      return usage(
        `unknown mcp token verb: ${verb}. Expected one of: ${MCP_TOKEN_VERBS.join(", ")}`,
      );
  }
}

async function tokenMint(argv: string[]): Promise<number> {
  let flags: TokenFlags;
  let limits: McpTokenLimitChange;
  try {
    flags = parseVerbFlags(argv, {
      agent: { type: "string" },
      name: { type: "string" },
      ...LIMIT_FLAGS,
    });
    limits = parseLimits(flags);
    // Said, not refused: a server that runs on such a folder takes only tokens.
    namedVault(flags.get("vault") as string | undefined, configFlag(flags) ?? null);
  } catch (e) {
    if (e instanceof CliError) return usage(e.message);
    throw e;
  }
  const vault = vaultFromFlags(flags);
  if (vault === "") return usage(`o2b mcp token mint: ${VAULT_NOT_CONFIGURED_REASON}`);
  const agent = (flags.get("agent") as string | undefined)?.trim() ?? "";
  if (agent === "") return usage("o2b mcp token mint requires --agent <name>");
  const explicitName = (flags.get("name") as string | undefined)?.trim() ?? "";
  const name = explicitName !== "" ? explicitName : deriveTokenName(agent);
  if (!isValidMcpTokenName(name)) {
    return usage(
      `token name must be mcp_token_<slug> (lowercase [a-z0-9_]), got: ${JSON.stringify(name)}`,
    );
  }
  if (staysLimited(undefined, limits) && !(await tokensRequired(flags))) {
    return usage(LIMIT_NEEDS_REQUIREMENT);
  }
  let tokenMaterial: string;
  let record: ReturnType<typeof mintAgentToken>["record"];
  try {
    ({ tokenMaterial, record } = mintAgentToken(
      vault,
      name,
      agent,
      configFlag(flags) ?? defaultConfigPath(),
      restrictToOwner,
      limits,
    ));
  } catch (e) {
    return storeFailure(e);
  }
  process.stdout.write(
    `token: ${record.name} minted for agent ${JSON.stringify(record.agent)} - ` +
      "shown exactly once, stored only as a hash\n" +
      `  ${tokenMaterial}\n` +
      limitLine(record) +
      `  ${SHOWN_ONCE_NOTICE}\n` +
      `  ${HTTP_BOUNDARY_NOTICE}\n`,
  );
  return TOKEN_EXIT.ok;
}

async function tokenLimit(argv: string[]): Promise<number> {
  let flags: TokenFlags;
  let change: McpTokenLimitChange;
  try {
    flags = parseVerbFlags(argv, { name: { type: "string" }, ...LIMIT_FLAGS });
    change = parseLimits(flags);
  } catch (e) {
    if (e instanceof CliError) return usage(e.message);
    throw e;
  }
  const vault = vaultFromFlags(flags);
  if (vault === "") return usage(`o2b mcp token limit: ${VAULT_NOT_CONFIGURED_REASON}`);
  const name = (flags.get("name") as string | undefined)?.trim() ?? "";
  if (name === "") return usage("o2b mcp token limit requires --name <mcp_token_...>");
  if (change.access === undefined && change.expiresAt === undefined) {
    return usage(
      "o2b mcp token limit requires --access read|write, --expires <value>, or both; " +
        `--expires takes ${EXPIRES_FORMS}`,
    );
  }
  const config = configFlag(flags) ?? defaultConfigPath();
  let record: McpTokenRecord;
  try {
    const existing = listAgentTokens(vault, config, restrictToOwner).find((t) => t.name === name);
    if (
      existing?.status === "active" &&
      staysLimited(existing, change) &&
      !(await tokensRequired(flags))
    ) {
      return usage(
        `${LIMIT_NEEDS_REQUIREMENT}. To take every limit off this token: ` +
          "--access write --expires never",
      );
    }
    record = limitAgentToken(vault, name, change, config, restrictToOwner);
  } catch (e) {
    return storeFailure(e);
  }
  const restart = carriesTokenLimit(record)
    ? "; one started before mcp_tokens_required was on has to be restarted first"
    : "";
  process.stdout.write(
    `token: ${record.name} of agent ${JSON.stringify(record.agent)}: ${describeLimits(record)}; ` +
      `a running server holds it to that from the next request${restart}\n`,
  );
  return TOKEN_EXIT.ok;
}

async function tokenRotate(argv: string[]): Promise<number> {
  let flags: TokenFlags;
  try {
    flags = parseVerbFlags(argv, {
      name: { type: "string" },
      vault: { type: "string" },
      config: { type: "string" },
    });
  } catch (e) {
    if (e instanceof CliError) return usage(e.message);
    throw e;
  }
  const vault = vaultFromFlags(flags);
  if (vault === "") return usage(`o2b mcp token rotate: ${VAULT_NOT_CONFIGURED_REASON}`);
  const name = (flags.get("name") as string | undefined)?.trim() ?? "";
  if (name === "") return usage("o2b mcp token rotate requires --name <mcp_token_...>");
  let tokenMaterial: string;
  let record: ReturnType<typeof rotateAgentToken>["record"];
  try {
    ({ tokenMaterial, record } = rotateAgentToken(
      vault,
      name,
      configFlag(flags) ?? defaultConfigPath(),
      restrictToOwner,
    ));
  } catch (e) {
    return storeFailure(e);
  }
  const ended = limitsOf(record).endsAtMs <= Date.now();
  const graceMinutes = ROTATION_GRACE_MS / 60_000;
  const sameMap =
    flags.has("vault") || flags.has("config")
      ? " (with the --vault and --config of this command)"
      : "";
  process.stdout.write(
    `token: ${record.name} rotated for agent ${JSON.stringify(record.agent)} - ` +
      (ended
        ? "it has ended, so neither the previous nor the new material works until it gets a new " +
          `end${sameMap}; the previous material then works only within ${graceMinutes} minutes of ` +
          "this rotation; "
        : `the previous material keeps authenticating for ${graceMinutes} minutes ` +
          "while you place the new one, then stops on its own; ") +
      "the new material is shown exactly once, stored only as a hash\n" +
      `  ${tokenMaterial}\n` +
      limitLine(record) +
      `  ${SHOWN_ONCE_NOTICE}\n` +
      `  ${HTTP_BOUNDARY_NOTICE}\n`,
  );
  if (ended) {
    const { emitNextStep } = await import("../advisory-rail.ts");
    emitNextStep(
      "mcp-token-ended",
      { command: "mcp", argv: ["token", "rotate", ...argv], jsonRequested: false },
      `o2b mcp token limit --name ${record.name} --expires <value> ${OWNER_STATEMENT_FLAG}`,
    );
  }
  return TOKEN_EXIT.ok;
}

function tokenRevoke(argv: string[]): number {
  let flags: TokenFlags;
  try {
    flags = parseVerbFlags(argv, {
      name: { type: "string" },
      vault: { type: "string" },
      config: { type: "string" },
    });
  } catch (e) {
    if (e instanceof CliError) return usage(e.message);
    throw e;
  }
  const vault = vaultFromFlags(flags);
  if (vault === "") return usage(`o2b mcp token revoke: ${VAULT_NOT_CONFIGURED_REASON}`);
  const name = (flags.get("name") as string | undefined)?.trim() ?? "";
  if (name === "") return usage("o2b mcp token revoke requires --name <mcp_token_...>");
  let revoked: boolean;
  try {
    revoked = revokeAgentToken(
      vault,
      name,
      configFlag(flags) ?? defaultConfigPath(),
      restrictToOwner,
    );
  } catch (e) {
    return storeFailure(e);
  }
  if (!revoked) {
    process.stderr.write(`error: token ${JSON.stringify(name)} not found or already revoked\n`);
    return TOKEN_EXIT.runtimeError;
  }
  process.stdout.write(
    `token: ${name} revoked; the material stops authenticating on the next request\n`,
  );
  return TOKEN_EXIT.ok;
}

async function tokenList(argv: string[]): Promise<number> {
  let flags: TokenFlags;
  try {
    flags = parseVerbFlags(argv, {
      vault: { type: "string" },
      config: { type: "string" },
    });
  } catch (e) {
    if (e instanceof CliError) return usage(e.message);
    throw e;
  }
  const vault = vaultFromFlags(flags);
  if (vault === "") return usage(`o2b mcp token list: ${VAULT_NOT_CONFIGURED_REASON}`);
  let records: McpTokenRecord[];
  try {
    records = listAgentTokens(vault, configFlag(flags) ?? defaultConfigPath(), restrictToOwner);
  } catch (e) {
    return storeFailure(e);
  }
  if (records.length === 0) {
    process.stdout.write("tokens: no tokens minted\n");
    return TOKEN_EXIT.ok;
  }
  const width = Math.max(...records.map((r) => r.name.length));
  // Asked only for a map with a limited token: nothing else depends on it.
  const binding = !records.some(carriesTokenLimit) || (await tokensRequired(flags));
  // A live token under a placeholder name keeps authenticating: it was
  // minted before the mint refused such names, and the flag is where the
  // operator learns it. A revoked one authenticates nothing, so it is
  // not flagged.
  const lines = records.flatMap((r) => {
    const rotated = r.rotated_at !== undefined ? ` rotated ${r.rotated_at}` : "";
    const row =
      `  ${r.name.padEnd(width)}  ${r.status.padEnd(7)}  ${r.agent}  ${r.token_prefix}  ` +
      `created ${r.created_at}${rotated}`;
    const under = [row];
    if (carriesTokenLimit(r)) {
      under.push(`    limits: ${describeLimits(r)}`);
      if (!binding && r.status === "active") {
        under.push(
          "    mcp_tokens_required is off: a request from this machine needs no token, so the " +
            "limit binds nobody; turn it on and restart the HTTP server",
        );
      }
    }
    if (r.status === "active" && isPlaceholderAgentName(r.agent)) {
      under.push(
        "    placeholder agent name: the identity layer treats it as absent; " +
          "mint a token for a real agent name and revoke this one",
      );
    }
    return under;
  });
  process.stdout.write(`tokens (${records.length})\n${lines.join("\n")}\n`);
  return TOKEN_EXIT.ok;
}

/** `mcp_token_<slug>`: the agent name lowercased, non-grammar runs dashed to underscores. */
function deriveTokenName(agent: string): string {
  return `mcp_token_${agent.toLowerCase().replaceAll(/[^a-z0-9_]+/g, "_")}`;
}

/** The `--config` the operator named: the machine whose token map is written. */
function configFlag(flags: TokenFlags): string | undefined {
  const config = flags.get("config");
  return typeof config === "string" && config.trim() !== "" ? config : undefined;
}
