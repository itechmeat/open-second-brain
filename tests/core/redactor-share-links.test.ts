/**
 * Links of password-sharing services carry the key in the fragment: the
 * address stays, the fragment goes, and any other link stays whole.
 */
import { expect, test } from "bun:test";
import * as fc from "fast-check";

import { safeContinuityPayload } from "../../src/core/audit/continuity/redaction.ts";
import {
  REDACTION_PLACEHOLDER,
  redactRawOutput,
  redactStructured,
} from "../../src/core/redactor.ts";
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
      ([address, fragment], [before, after]) => {
        const link = `${before}${address}#${fragment}${after}`;
        const end = `#${REDACTION_PLACEHOLDER}${after}`;
        for (const opts of [{}, { redactInfra: true }]) {
          expect(redactRawOutput(link, opts)).toBe(`${before}${address}${end}`);
        }
        // The token pass may take an id in the address for a token.
        const out = redactRawOutput(link, { redactTokens: true });
        expect(out.startsWith(`${before}${new URL(address).origin}/`)).toBe(true);
        expect(out.endsWith(end)).toBe(true);
        expect(out).not.toContain(VALUE_CORE);
      },
    ),
    { numRuns: REDACTION_RUNS },
  );
});

test("a key of which a token took a part is hidden whole, also behind an encoded or a cut address", () => {
  const share = fakeCredential("WPm8DeeJ", "ZhGmYcNql5", "jZr9CKmua45x");
  const rest = `${VALUE_CORE}_6w6yhRY`;
  for (const link of [
    `https://pass.proton.me/s/${share}#${rest}`,
    `u=https%3A%2F%2Fsend.bitwarden.com%2F%23${share}%2F${rest}`,
    `{"url":"https:\\/\\/send.bitwarden.com\\/#${share}\\/${rest}"}`,
  ]) {
    const out = redactRawOutput(link, { redactTokens: true });
    expect(out).not.toContain(VALUE_CORE);
    expect(out).not.toContain("6w6yhRY");
    expect(redactRawOutput(out, { redactTokens: true })).toBe(out);
  }
});

test("a share link whose id looks like a token loses its fragment with token redaction", () => {
  const share = fakeCredential("a1B2c3D4", "e5F6g7H8", "i9J0k1L2");
  for (const [address, fragment] of [
    [`https://pass.proton.me/s/${share}`, VALUE_CORE],
    ["https://send.bitwarden.com/", `${share}/${VALUE_CORE}`],
    ["https://yopass.se/", `/f/${share}/${VALUE_CORE}`],
    // The token pass stops at a mark near the end of a key, or starts behind one.
    ["https://send.bitwarden.com/", `${share}/${VALUE_CORE}ZaDDREzwm-ly`],
    ["https://yopass.se/", `/f/kW8R34_TqFeVJN6O/${VALUE_CORE}0NaNV6LHoyW8Wa`],
  ]) {
    const out = redactRawOutput(`see ${address}#${fragment} now`, { redactTokens: true });
    expect(out).not.toContain(VALUE_CORE);
    expect(out.endsWith(`#${REDACTION_PLACEHOLDER} now`)).toBe(true);
  }
});

test("a share link in a redirect parameter and in any field of a tree loses its fragment", async () => {
  await fc.assert(
    fc.property(
      shareLink,
      fc.constantFrom("note", "path", "source_path", "url_id"),
      ([address, fragment], field) => {
        const encoded = encodeURIComponent(`${address}#`);
        expect(
          redactRawOutput(`https://x.example/?to=${encoded}${encodeURIComponent(fragment)}`),
        ).toBe(`https://x.example/?to=${encoded}${REDACTION_PLACEHOLDER}`);
        const bare = address.replace("https://", "");
        for (const start of [address, bare]) {
          const kept = { [field]: `${start}#${REDACTION_PLACEHOLDER}` };
          const tree = { [field]: `${start}#${fragment}` };
          expect(redactStructured(tree)).toMatchObject({ value: kept, redacted: true });
          expect(safeContinuityPayload(tree).payload).toEqual(kept);
        }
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
      const tree = { source_path: `${link}#${fragment}` };
      expect(redactStructured(tree).value).toEqual(tree);
    }),
    { numRuns: REDACTION_RUNS },
  );
});
