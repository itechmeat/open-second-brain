/**
 * Links of password-sharing services carry the key in the fragment: the
 * address stays, the fragment goes, and any other link stays whole.
 */
import { expect, test } from "bun:test";
import * as fc from "fast-check";

import { REDACTION_PLACEHOLDER, redactRawOutput } from "../../src/core/redactor.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { REDACTION_RUNS, VALUE_CORE } from "../helpers/secret-cases.ts";

const id = fc.stringMatching(/^[A-Za-z0-9_-]{6,30}$/);
const key = id.map((tail) => fakeCredential(VALUE_CORE, tail));

/** Address and fragment of a share link, by service. */
const shareLink = fc
  .tuple(id, key)
  .chain(([share, secret]) =>
    fc.constantFrom<readonly [address: string, fragment: string]>(
      ["https://share.1password.com/s", secret],
      ["https://share.1password.eu/s", secret],
      ["https://send.bitwarden.com/", `${share}/${secret}`],
      ["https://vault.bitwarden.com/", `/send/${share}/${secret}`],
      ["https://vault.bitwarden.eu/", `/send/${share}/${secret}`],
      [`https://pass.proton.me/s/${share}`, secret],
      [`https://pass.proton.me/secure-link/${share}`, secret],
      ["https://keepersecurity.com/vault/share", secret],
      ["https://keepersecurity.eu/vault/share/", secret],
      ["https://share.yopass.se/", `/s/${share}/${secret}`],
      ["https://yopass.se/", `/f/${share}/${secret}`],
    ),
  );

test("a share link keeps its address and loses its fragment, in every surrounding", async () => {
  await fc.assert(
    fc.property(
      shareLink,
      fc.constantFrom(["see ", " now"], ["[link](", ")"], ["<", ">"], ['{"url":"', '"}']),
      fc.constantFrom({}, { redactTokens: true }, { redactInfra: true }),
      ([address, fragment], [before, after], opts) => {
        const out = redactRawOutput(`${before}${address}#${fragment}${after}`, opts);
        expect(out).toBe(`${before}${address}#${REDACTION_PLACEHOLDER}${after}`);
      },
    ),
    { numRuns: REDACTION_RUNS },
  );
});

test("a link whose fragment is no key stays whole", async () => {
  const address = fc.constantFrom(
    "https://docs.example.com/guide",
    "https://example.com/s",
    "https://share.1password.com/help",
    "https://send.bitwarden.com/",
    "https://vault.bitwarden.com/",
    "https://keepersecurity.com/vault/",
    "https://yopass.se/",
    "https://notsend.bitwarden.com/",
  );
  await fc.assert(
    fc.property(address, fc.stringMatching(/^[a-z][a-z-]{0,20}$/), (link, fragment) => {
      const text = `see ${link}#${fragment} now`;
      expect(redactRawOutput(text)).toBe(text);
    }),
    { numRuns: REDACTION_RUNS },
  );
});
