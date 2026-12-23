/**
 * The explicit context of a custody invocation. Types only: the custody
 * files name what a caller must supply and load nothing for it.
 *
 * The module starts no process. A run hands the exact argument vector it
 * matched, and the one value it resolved, to an invocation operation the
 * caller binds from host code, so the checked and the executed vector are
 * one value and the child's environment is host business.
 */

import type { OwnerProtection } from "../../paths/index.ts";

export type { OwnerProtection };

/** What one invocation returns: both captured streams and the status, unredacted. */
export type SecretInvocationResult = {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
};

/**
 * Run one argument vector with one value injected into the child's
 * environment under `name`. The vector is the one the allowlist matched,
 * frozen; the operation must run it as given, with no shell.
 */
export type SecretInvocation = (request: {
  readonly argv: ReadonlyArray<string>;
  readonly injection: Readonly<{ name: string; value: string }>;
}) => Promise<SecretInvocationResult>;

/**
 * The context of a run: who asks, at what time, the owner-protection
 * operation and the secret invocation operation, both required. A caller
 * that omits one is refused before any read, record or start.
 */
export type SecretContext = {
  readonly agent: string;
  readonly now: Date;
  readonly protectToOwner: OwnerProtection;
  readonly invoke: SecretInvocation;
};
