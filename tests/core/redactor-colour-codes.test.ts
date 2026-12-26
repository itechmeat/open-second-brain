/**
 * Terminal colour codes: a credential that is hidden after a space is hidden
 * right after a code, and codes around ordinary text stay as they are.
 */
import { expect, test } from "bun:test";
import * as fc from "fast-check";

import { type RedactRawOutputOptions, redactRawOutput } from "../../src/core/redactor.ts";
import { redactRawOutput as baselineRedactRawOutput } from "../fixtures/redactor-baseline/redactor-v2.6.2.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { REDACTION_RUNS, VALUE_CORE } from "../helpers/secret-cases.ts";

const ESCAPE = "\u001b";
const colourCode = fc
  .tuple(
    fc.constantFrom(`${ESCAPE}[`, "\\x1b[", "\\u001b[", "\\033[", "\\e[", "\u009b"),
    fc.constantFrom("", "0", "1;31", "38;5;196", "38:2::1:2:3"),
    fc.constantFrom("m", "K"),
  )
  .map((parts) => parts.join(""));

const vendorToken = fakeCredential("ghp", "_", VALUE_CORE, "abcdef");
/** One credential per rule of the redactor, each at the start of its text. */
const credential = fc.constantFrom(
  `password=${VALUE_CORE}`,
  `DB_PASSWORD=${VALUE_CORE}`,
  `api_key: ${VALUE_CORE}`,
  `secret_key = ${VALUE_CORE}`,
  `{"token": "${VALUE_CORE}"}`,
  `Authorization: Bearer ${VALUE_CORE}`,
  `Bearer ${VALUE_CORE}abcdefghijkl`,
  `--password ${VALUE_CORE}`,
  `Cookie: sid=${VALUE_CORE}`,
  `token: |\n    ${VALUE_CORE}\n`,
  vendorToken,
  `${vendorToken}-_`,
);
const options = fc.constantFrom<RedactRawOutputOptions>(
  {},
  { redactTokens: true },
  { redactInfra: true },
);

test("a credential hidden after a space is hidden right after a colour code", async () => {
  await fc.assert(
    fc.property(
      fc.array(colourCode, { minLength: 1, maxLength: 3 }),
      credential,
      options,
      fc.constantFrom("", "log\n", "log "),
      (codes, text, opts, before) => {
        fc.pre(!redactRawOutput(`${before} ${text}`, opts).includes(VALUE_CORE));
        expect(redactRawOutput(`${before}${codes.join("")}${text}`, opts)).not.toContain(
          VALUE_CORE,
        );
      },
    ),
    { numRuns: REDACTION_RUNS },
  );
});

test("what the frozen earlier redactor hides after a code is still hidden", async () => {
  await fc.assert(
    fc.property(
      colourCode,
      credential,
      fc.constantFrom("", "-_", "-", "_"),
      options,
      (code, text, glue, opts) => {
        const line = `${code}${text.trimEnd()}${glue}tail9 end`;
        for (const run of [VALUE_CORE, "tail9"]) {
          if (!baselineRedactRawOutput(line, opts).includes(run)) {
            expect(redactRawOutput(line, opts)).not.toContain(run);
          }
        }
      },
    ),
    { numRuns: REDACTION_RUNS },
  );
});

test("codes around text without a credential stay byte for byte", async () => {
  await fc.assert(
    fc.property(
      fc.array(fc.tuple(colourCode, fc.stringMatching(/^[a-z .,]{0,12}$/)), { minLength: 1 }),
      options,
      (parts, opts) => {
        const text = parts.map((part) => part.join("")).join("");
        expect(redactRawOutput(text, opts)).toBe(text);
      },
    ),
    { numRuns: REDACTION_RUNS },
  );
});

test("a text that holds the usual mark itself keeps it", () => {
  const text = `\ue000${ESCAPE}[1mpassword=${VALUE_CORE} \ue000\ue001`;
  const out = redactRawOutput(text);
  expect(out).not.toContain(VALUE_CORE);
  expect(out.startsWith(`\ue000${ESCAPE}[1mpassword=`)).toBe(true);
  expect(out.endsWith(" \ue000\ue001")).toBe(true);
});
