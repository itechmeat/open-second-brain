/**
 * Secret exec path (write-time-integrity-governance, t_0b134404):
 * use a credential without it ever entering an agent's context. The
 * command must match the secret's allowlist (glob patterns declared
 * at set time by the operator - the capability gate), the value is
 * injected into the child's environment by the host invocation the
 * caller binds, and captured stdout/stderr
 * pass through the redactor with the resolved value as a known
 * literal before reaching the caller. A secret whose allowlist and
 * variable this machine has not confirmed starts nothing. Denials are
 * audited as `secret_exec_denied`.
 */

import { requireOwnerProtection } from "../../paths/index.ts";
import type { OwnerProtection } from "../../paths/index.ts";
import type { SecretContext, SecretInvocation } from "./context.ts";
import { redactRawOutput } from "../../redactor.ts";
import { appendAuditRecord } from "../../reliability/audit.ts";
import { escapeRegex } from "../../strings.ts";
import { SECRET_CUSTODY_AUDIT_DIR } from "../audit-dirs.ts";
import { brainDirsForWrite } from "../paths.ts";
import { join } from "node:path";
import { resolveSecretForExec, startableSecret } from "./store.ts";

export class SecretExecDeniedError extends Error {
  readonly secret: string;
  readonly command: string;
  readonly allow: ReadonlyArray<string>;

  constructor(secret: string, command: string, allow: ReadonlyArray<string>) {
    super(
      allow.length === 0
        ? `secret "${secret}" has an empty allowlist - exec is denied entirely`
        : `command does not match the allowlist of secret "${secret}": ${allow.join(", ")}`,
    );
    this.name = "SecretExecDeniedError";
    this.secret = secret;
    this.command = command;
    this.allow = allow;
  }
}

export interface RunWithSecretResult {
  readonly exitCode: number;
  /** Captured stdout, redacted (secret literal + standard patterns). */
  readonly stdout: string;
  /** Captured stderr, redacted the same way. */
  readonly stderr: string;
}

/**
 * Glob match over ARGV segments, not the joined command line.
 *
 * The pattern is whitespace-split into tokens; each token globs against
 * the argv element at its position (`*` is the only metacharacter, and a
 * trailing standalone `*` matches one-or-more remaining elements, which
 * is the historical "this binary, any arguments" intent). Matching
 * segments rather than `argv.join(" ")` matters because a joined string
 * cannot see argument boundaries: the pattern `curl * https://internal`
 * would be satisfied by the single argument `https://evil https://internal`,
 * and the curl that actually spawns would fetch both URLs. The spawn
 * itself is safe (argv array, no shell) - this guard is about which argv
 * shapes the operator meant to allow.
 */
export function matchesAllowlist(
  allow: ReadonlyArray<string>,
  argv: ReadonlyArray<string>,
): boolean {
  return allow.some((pattern) => {
    const tokens = pattern
      .trim()
      .split(/\s+/)
      .filter((token) => token.length > 0);
    if (tokens.length === 0) return false;
    const trailingStar = tokens[tokens.length - 1] === "*";
    if (trailingStar) tokens.pop();
    // Fixed tokens must align element-for-element; a trailing `*` then
    // needs at least one element left to consume.
    if (argv.length < tokens.length) return false;
    if (trailingStar && argv.length === tokens.length) return false;
    if (!trailingStar && argv.length !== tokens.length) return false;
    for (let i = 0; i < tokens.length; i++) {
      if (!globElement(tokens[i]!, argv[i]!)) return false;
    }
    return true;
  });
}

function globElement(pattern: string, element: string): boolean {
  const re = new RegExp("^" + pattern.split("*").map(escapeRegex).join(".*") + "$");
  return re.test(element);
}

/** The invocation operation, or a refusal by name when it is absent. */
function requireInvocation(invoke: SecretInvocation | undefined): SecretInvocation {
  if (typeof invoke !== "function") {
    throw new TypeError("runWithSecret requires a secret invocation operation in its context");
  }
  return invoke;
}

/**
 * What the audit trail says of `argv`. The trail is long-lived. The custody
 * store's own secret never reaches argv, but an agent may pass some OTHER
 * credential as a bare positional argument; scrub the logged command through
 * the bare-token and infra passes so a foreign secret is not persisted in
 * cleartext. The raw command still drives the allowlist match and the denial
 * error (the agent already holds its own input).
 */
const auditedCommand = (argv: ReadonlyArray<string>): string =>
  redactRawOutput(argv.join(" "), {
    redactTokens: true,
    redactInfra: true,
    maxInput: Number.POSITIVE_INFINITY,
  });

/**
 * Refuse, as {@link runWithSecret} would and with the same record, a secret
 * that is not confirmed on this machine or names a steering variable. For a
 * caller that takes a passphrase to unlock the store: it asks here first, so
 * such a refusal neither takes one nor reads the key. The list of allowed
 * commands is matched by `runWithSecret` alone, after the resolution.
 */
export function requireStartableSecret(
  vault: string,
  name: string,
  argv: ReadonlyArray<string>,
  ctx: Pick<SecretContext, "agent" | "now" | "protectToOwner">,
): void {
  const asked = { agent: ctx.agent, now: ctx.now, command: auditedCommand(argv) };
  startableSecret(vault, name, asked, requireOwnerProtection(ctx.protectToOwner));
}

/**
 * Run `argv` with the secret injected as its declared env var.
 * Allowlist-gated, audited both ways, output redacted. The child's
 * environment is the host invocation's to build: a minimal safe
 * baseline, never the full parent environment, plus the one injection.
 * The module starts no process itself; it hands the invocation the
 * exact frozen vector the allowlist matched.
 */
export async function runWithSecret(
  vault: string,
  name: string,
  argv: ReadonlyArray<string>,
  ctx: SecretContext,
): Promise<RunWithSecretResult> {
  // Both required host inputs are checked before the custody read and any
  // audit record, so a caller that omits one never starts a child.
  const protectToOwner: OwnerProtection = requireOwnerProtection(ctx.protectToOwner);
  const invoke = requireInvocation(ctx.invoke);
  if (argv.length === 0) throw new Error("secret run: a command is required after --");
  const command = argv.join(" ");
  const frozen = Object.freeze([...argv]);
  const auditCommand = auditedCommand(argv);
  const asked = { agent: ctx.agent, now: ctx.now, command: auditCommand };
  const resolved = resolveSecretForExec(vault, name, asked, protectToOwner);
  if (!matchesAllowlist(resolved.allow, frozen)) {
    appendAuditRecord(
      join(brainDirsForWrite(vault).log, SECRET_CUSTODY_AUDIT_DIR),
      {
        timestamp: ctx.now.toISOString(),
        actor: ctx.agent,
        action: "secret_exec_denied",
        target: resolved.name,
        ok: false,
        details: { command: auditCommand, allow: resolved.allow },
      },
      vault,
    );
    throw new SecretExecDeniedError(resolved.name, command, resolved.allow);
  }

  appendAuditRecord(
    join(brainDirsForWrite(vault).log, SECRET_CUSTODY_AUDIT_DIR),
    {
      timestamp: ctx.now.toISOString(),
      actor: ctx.agent,
      action: "secret_exec_started",
      target: resolved.name,
      ok: true,
      details: { command: auditCommand, env_var: resolved.env_var },
    },
    vault,
  );

  // The vector that matched is the vector that runs: one frozen value.
  const { stdout, stderr, exitCode } = await invoke({
    argv: frozen,
    injection: { name: resolved.env_var, value: resolved.value },
  });
  const literals = [resolved.value];
  // The returned output rides into model context, where a literal scrub
  // alone only stops the exact spelling: `printf '%s' "$KEY" | base64`
  // returns a transformed echo of the secret. The bare-token pass also
  // runs here, on the same reasoning the audit record above already
  // applies - the allowlist bounds what the child may be, not what it
  // may echo.
  return {
    exitCode,
    stdout: redactRawOutput(stdout, { literals, redactTokens: true }),
    stderr: redactRawOutput(stderr, { literals, redactTokens: true }),
  };
}
