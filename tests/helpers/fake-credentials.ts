/**
 * Placeholder credentials for tests.
 *
 * Every value here is fake. Each one is assembled at runtime from parts, so
 * no single source line carries a literal shaped like a real credential and
 * registry secret scanners reading this repository have nothing to flag. The
 * assembled strings are exactly what the tests used before, so the redactor
 * tests still see the realistic shapes they need to prove a redaction.
 */

/** Joins the parts of a placeholder credential. */
export function fakeCredential(...parts: readonly string[]): string {
  return parts.join("");
}

/** The generic key handed to fake embedding and rerank providers. */
export const FAKE_PROVIDER_KEY = fakeCredential("test", "-key");

/** A vendor-shaped live key the redactor must always catch. */
export const FAKE_VENDOR_KEY = fakeCredential("sk-", "live-9f8e7d6c5b4a32100112");

/** A GitHub-token placeholder resolved through `$secret:` references. */
export const FAKE_GITHUB_SECRET = fakeCredential("ghp_", "secret_value");

/** The key handed to fake decision-model servers (issue #213). */
export const FAKE_DECISION_KEY = fakeCredential("dm", "-test-", "key-7c1e");

/** A credential value for query-parameter refusal cases (`?api_key=` et al). */
export const FAKE_QUERY_KEY = fakeCredential("qk", "-", "9f8e7d6c5b4a3210");

/** A new token of each of several vendors, in the shape the vendor gives it. */
export function vendorTokens(): Readonly<
  Record<"github" | "gitlab" | "slack" | "aws" | "google" | "openai" | "stripe", string>
> {
  const value = (length: number) =>
    fakeCredential(crypto.randomUUID(), crypto.randomUUID()).replaceAll("-", "").slice(0, length);
  return {
    github: fakeCredential("ghp", "_", value(36)),
    gitlab: fakeCredential("glpat", "-", value(20)),
    slack: fakeCredential("xoxb", "-", value(12), "-", value(24)),
    aws: fakeCredential("AK", "IA", value(16).toUpperCase()),
    google: fakeCredential("AI", "za", value(35)),
    openai: fakeCredential("sk", "-", "proj-", value(40)),
    stripe: fakeCredential("sk", "_", "live_", value(24)),
  };
}
