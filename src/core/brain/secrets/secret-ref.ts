import { sortedDistinctLiterals } from "../../egress/literals.ts";

export interface SecretReferenceStatus {
  readonly configKey: string;
  readonly name: string;
  readonly available: boolean;
  /**
   * Present (true) only on a value that is reference-SHAPED but fails the
   * reference grammar - `$secret:has space` with a body the grammar cannot
   * spell. Such a value resolves to a `SecretReferenceError` at use time no
   * matter what the store or the environment holds, so the inspection
   * surfaces must show it rather than silently drop it. Optional so
   * well-formed rows keep their exact shape.
   */
  readonly invalid?: boolean;
}

export type SecretProvider = Readonly<Record<string, string | undefined>>;

import {
  SecretReferenceError,
  invalidSecretReferenceBody,
  isSecretReferenceValue,
  parseSecretReference,
  storeSecretName,
} from "../../paths/index.ts";
import type { SecretReference } from "../../paths/index.ts";

export {
  SecretReferenceError,
  invalidSecretReferenceBody,
  isSecretReferenceValue,
  parseSecretReference,
  storeSecretName,
};
export type { SecretReference };

const REDACTED = "***REDACTED***";

export function resolveSecretReference(
  value: string,
  provider: SecretProvider = process.env,
): string {
  const ref = parseSecretReference(value);
  if (!ref) {
    throw new SecretReferenceError(`invalid secret reference: ${value}`, value);
  }
  const resolved = provider[ref.name];
  if (!resolved) {
    throw new SecretReferenceError(`missing secret provider value: ${ref.name}`, ref.name);
  }
  return resolved;
}

export function listSecretReferences(
  data: Readonly<Record<string, unknown>>,
  provider: SecretProvider = process.env,
): ReadonlyArray<SecretReferenceStatus> {
  const out: SecretReferenceStatus[] = [];
  for (const [configKey, value] of Object.entries(data)) {
    const ref = parseSecretReference(value);
    if (!ref) {
      const body = invalidSecretReferenceBody(value);
      if (body !== null) {
        out.push({ configKey, name: body, available: false, invalid: true });
      }
      continue;
    }
    out.push({
      configKey,
      name: ref.name,
      available: Boolean(provider[ref.name]),
    });
  }
  out.sort((a, b) => a.configKey.localeCompare(b.configKey));
  return Object.freeze(out);
}

// The substitution-safety ordering is a fact of the egress module
// (`core/egress/literals.ts`), imported for the redaction below and
// re-exported by name so every importer keeps its path.
export { MIN_REDACTED_LITERAL_LENGTH, sortedDistinctLiterals } from "../../egress/literals.ts";

export function redactKnownSecretValues(
  text: string,
  references: ReadonlyArray<string>,
  provider: SecretProvider = process.env,
): string {
  let out = text;
  const values = sortedDistinctLiterals(
    references
      .map((raw) => parseSecretReference(raw))
      .filter((ref): ref is SecretReference => ref !== null)
      .map((ref) => provider[ref.name])
      .filter((value): value is string => Boolean(value)),
  );
  for (const value of values) {
    out = out.replaceAll(value, REDACTED);
  }
  return out;
}
