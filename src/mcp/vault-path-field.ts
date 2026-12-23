/**
 * How the MCP tool contract declares and degrades the `vault_path` field.
 *
 * The field itself - the opaque store reference by default, the raw host
 * path behind the `expose_host_paths` escape hatch, a named reason when
 * the config cannot be read - is produced by `vaultPathField` in
 * `src/core/runtime/vault-path-field.ts`, below both the MCP server and
 * the OpenClaw plugin, which emit it alike. What stays here belongs to the
 * MCP tool surface alone: the descriptor a declared `outputSchema` uses
 * for the field, and the unresolved form a tool status block degrades to.
 *
 * `tests/core/architecture/vault-path-census.test.ts` is what keeps the
 * next site from finding its own way to say `ctx.vault`.
 */

import type { UnresolvedField } from "../core/vault-presence.ts";
import type { OutputSchema } from "./output-contract.ts";

/**
 * A field whose value could not be resolved, carrying the reason. Same
 * shape `toolStatus` already degrades the `vault` block to when the vault
 * scope cannot be resolved, and `buildSearchStatusBlock` its own: the
 * failure is a value the consumer reads, never a key it has to notice is
 * missing.
 */
export function unresolvedField(err: Error): UnresolvedField {
  return { error: err.message };
}

/**
 * How a declared `outputSchema` describes the field.
 *
 * The value is `string | { error: string }` and the output-contract
 * descriptor language (`src/core/answers/response-shape.ts`) has no union
 * form - no `oneOf`, no `anyOf`. Two schemas used to say `type:
 * "string"`, which was true of what they emitted (the raw host path) and
 * false of what this function returns: on an unreadable config the
 * server's `assertOutputContract` would reject the degraded value and
 * destroy the whole payload, on precisely the condition the degraded
 * value exists to report.
 *
 * So the descriptor widens to the honest form the same schemas already
 * use for a field they cannot narrow (`generated_at: {}`), and it is
 * named ONCE here rather than spelled twice, so the two schemas cannot
 * drift from each other or from the producer in `src/core/runtime/vault-path-field.ts`.
 */
export const VAULT_PATH_OUTPUT_SCHEMA: OutputSchema = Object.freeze({});
