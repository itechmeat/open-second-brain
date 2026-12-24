/**
 * Generated credentials and names for the redaction properties. A generated
 * value carries a fixed core, so a test finds it wherever it is stored, and
 * no source line holds a literal shaped like a real credential.
 */
import * as fc from "fast-check";

import { fakeCredential } from "./fake-credentials.ts";

/** Letters and digits every generated value holds. */
export const VALUE_CORE = fakeCredential("q7", "Zz", "81", "kk");

/** A value with {@link VALUE_CORE} in it and nothing that ends a word. */
export const secretValue: fc.Arbitrary<string> = fc
  .tuple(fc.stringMatching(/^[a-z0-9]{0,6}$/), fc.stringMatching(/^[a-z0-9]{0,6}$/))
  .map(([before, after]) => fakeCredential(before, VALUE_CORE, after));

/** Names that declare a credential, in the spellings settings use. */
export const credentialName: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom("", "db_", "DB_", "tenant-7-", "app."),
    fc.constantFrom(
      "password",
      "PASSWORD",
      "api_key",
      "API-KEY",
      "secret",
      "client_secret",
      "token",
    ),
  )
  .map(([prefix, word]) => `${prefix}${word}`);

/** Names of working fields and settings that hold no credential. */
export const ordinaryName: fc.Arbitrary<string> = fc.constantFrom(
  "colour",
  "note",
  "dedupe_key",
  "cache_key",
  "primary_key",
  "sort_key",
  "input_tokens",
  "max_tokens",
  "arg_keys",
  "token_count",
  "password_policy_url",
);

/** Number of generated cases for a property that calls the redactor once or twice. */
export const REDACTION_RUNS = 300;
