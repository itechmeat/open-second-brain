/**
 * The secret-reference grammar the decision model and the custody module
 * share without loading custody: the reference error class and the test
 * for a reference-shaped value. The custody reference file imports both
 * downward and keeps its exports, so the class identity is one.
 */

export class SecretReferenceError extends Error {
  readonly nameValue: string;

  constructor(message: string, nameValue: string) {
    super(message);
    this.name = "SecretReferenceError";
    this.nameValue = nameValue;
  }
}

/** The syntax prefix every named-secret reference starts with. */
const REFERENCE_PREFIX = "$secret:";

/**
 * Whether a config value claims to be a reference. `$secret:` with a
 * malformed body is still reference-shaped - it resolves to a
 * `SecretReferenceError`, never to the literal text.
 */
export function isSecretReferenceValue(value: unknown): boolean {
  return typeof value === "string" && value.trimStart().startsWith(REFERENCE_PREFIX);
}
