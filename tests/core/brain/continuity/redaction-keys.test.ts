/**
 * A stored activity row hides the value of a field named as a credential,
 * whatever the value looks like, and keeps the fields the product works with.
 */
import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";

import { safeContinuityPayload } from "../../../../src/core/audit/continuity/redaction.ts";
import { REDACTION_PLACEHOLDER, redactStructured } from "../../../../src/core/redactor.ts";
import { fakeCredential } from "../../../helpers/fake-credentials.ts";
import {
  credentialName,
  ordinaryName,
  REDACTION_RUNS,
  secretValue,
  VALUE_CORE,
} from "../../../helpers/secret-cases.ts";

/** A value of any type that holds the generated secret, or stands for one. */
const typedSecret = secretValue.chain((text) =>
  fc.constantFrom<unknown>(text, 4821, true, [text, 1], { nested: { note: text } }),
);

describe("a stored payload", () => {
  test("a field with a credential name is hidden for every type of value, at any depth", async () => {
    await fc.assert(
      fc.property(
        credentialName,
        typedSecret,
        fc.integer({ min: 0, max: 3 }),
        (name, value, depth) => {
          let payload: Record<string, unknown> = { [name]: value };
          for (let i = 0; i < depth; i += 1) payload = { rows: [payload] };
          const out = safeContinuityPayload(payload);
          const text = JSON.stringify(out.payload);
          expect(text).toContain(`${JSON.stringify(name)}:"${REDACTION_PLACEHOLDER}"`);
          expect(text).not.toContain(VALUE_CORE);
          expect(out.redacted).toBe(true);
        },
      ),
      { numRuns: REDACTION_RUNS },
    );
  });

  test("a field with any other name and ordinary text is stored unchanged", async () => {
    await fc.assert(
      fc.property(
        ordinaryName,
        fc.oneof(
          fc.stringMatching(/^[a-z ]{0,30}$/),
          fc.integer(),
          fc.boolean(),
          fc.constant(null),
        ),
        (name, value) => {
          const payload = { [name]: value, rows: [{ [name]: value }] };
          const out = safeContinuityPayload(payload);
          expect(out.payload).toEqual(payload);
          expect(out.redacted).toBe(false);
        },
      ),
      { numRuns: REDACTION_RUNS },
    );
  });

  test("counts and verdicts by page or session keep their references and numbers", () => {
    const payload = {
      by_source: { "notes/api-token": 3 },
      verdicts: { "session-token": "present" },
    };
    expect(safeContinuityPayload(payload).payload).toEqual(payload);
  });

  test("a hidden value still marks the row private, and an absent one stays absent", () => {
    const region = fakeCredential("<private>", VALUE_CORE, "</private>");
    const out = safeContinuityPayload({ password: region, token: null });
    expect(out.payload).toEqual({ password: REDACTION_PLACEHOLDER, token: null });
    expect(out.private).toBe(true);
  });

  test("a cookie glued to curl's flag marks the row private as one beside the flag does", () => {
    const region = fakeCredential("<private>", VALUE_CORE, "</private>");
    for (const [cookie, isPrivate] of [
      [`sid=${region}`, true],
      [`sid=${VALUE_CORE}`, false],
    ] as const) {
      expect(safeContinuityPayload({ argv: ["curl", `-b${cookie}`, "-v"] })).toEqual({
        payload: { argv: ["curl", REDACTION_PLACEHOLDER, "-v"] },
        private: isPrivate,
        redacted: true,
      });
      expect(safeContinuityPayload({ argv: ["curl", "-b", cookie] }).private).toBe(isPrivate);
    }
  });

  test("a flag about a credential, a working directory and a map by page keep their values", () => {
    const payload = {
      has_password: false,
      missing_credentials: ["OPENAI_API_KEY"],
      pwd: "/home/ann/project",
      env: [{ name: "PWD", value: "/home/ann/project" }],
      scores: { "Brain/preferences/pref-no-token": 0.4 },
    };
    expect(safeContinuityPayload(payload).payload).toEqual(payload);
    expect(safeContinuityPayload({ pwd: VALUE_CORE }).payload).toEqual({
      pwd: REDACTION_PLACEHOLDER,
    });
  });

  test("a text under a parameter's path or under a flag is hidden", () => {
    const text = JSON.stringify(
      safeContinuityPayload({
        "/prod/db/password": VALUE_CORE,
        missing_token: VALUE_CORE,
        parameter: { name: "/prod/db/password", value: VALUE_CORE },
      }).payload,
    );
    expect(text).not.toContain(VALUE_CORE);
  });

  test("a pair is read alone and in a list, under each field that names it, as in an export", () => {
    for (const field of ["name", "key", "header"]) {
      const pair = { [field]: "X-Api-Key", value: VALUE_CORE };
      for (const tree of [{ parameter: pair }, { rows: [pair] }]) {
        expect(JSON.stringify(safeContinuityPayload(tree).payload)).not.toContain(VALUE_CORE);
        expect(JSON.stringify(redactStructured(tree).value)).not.toContain(VALUE_CORE);
      }
    }
    const numbered = { rows: [{ key: "1", header: "X-Api-Key", value: VALUE_CORE }] };
    expect(JSON.stringify(safeContinuityPayload(numbered).payload)).not.toContain(VALUE_CORE);
    expect(JSON.stringify(redactStructured(numbered).value)).not.toContain(VALUE_CORE);
    for (const label of ["colour", "max_tokens", "dedupe_key", "key"]) {
      const value = "plain word";
      const rows = { parameter: { key: label, value }, rows: [{ key: label, value }] };
      expect(safeContinuityPayload(rows).payload).toEqual(rows);
      expect(redactStructured(rows).value).toMatchObject({
        parameter: { value },
        rows: [{ value }],
      });
    }
  });

  test("the texts of a cookie list are read like a header", () => {
    for (const key of ["cookies", "cookieJar"]) {
      const tree = { [key]: [`sid=${VALUE_CORE}`, "12 g"] };
      const kept = { [key]: [REDACTION_PLACEHOLDER, "12 g"] };
      expect(safeContinuityPayload(tree)).toMatchObject({ payload: kept, redacted: true });
      expect(redactStructured(tree)).toMatchObject({ value: kept, redacted: true });
    }
    const recipe = { cookies: ["chip=1", "chip=chocolate"] };
    expect(safeContinuityPayload(recipe).payload).toEqual(recipe);
    expect(redactStructured(recipe).value).toEqual(recipe);
  });

  test("a named pair and the argument after a flag are read as in an export", () => {
    const text = JSON.stringify(
      safeContinuityPayload({
        env: [{ name: "DB_PASSWORD", value: VALUE_CORE }],
        argv: ["tool", "--password", VALUE_CORE, "--verbose"],
      }).payload,
    );
    expect(text).not.toContain(VALUE_CORE);
    expect(text).toContain("--verbose");
    expect(text).toContain("DB_PASSWORD");
  });
});
