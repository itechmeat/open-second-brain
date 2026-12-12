import { describe, expect, test } from "bun:test";

import { REDACTION_PLACEHOLDER, redactStructured } from "../../src/core/redactor.ts";

/**
 * An argv array holds a credential flag and its value as two leaves. The
 * tree walk scans one leaf at a time, so the value reached the scan without
 * the label that made it a secret.
 */

describe("redactStructured: a credential flag's value in the next argv item", () => {
  const REDACTED: ReadonlyArray<readonly [string, ReadonlyArray<unknown>, ReadonlyArray<unknown>]> =
    [
      [
        "a long flag",
        ["-y", "server", "--api-key", "k9zq7v", "--verbose"],
        ["-y", "server", "--api-key", REDACTION_PLACEHOLDER, "--verbose"],
      ],
      ["a prefixed flag", ["--github-token", "abc123"], ["--github-token", REDACTION_PLACEHOLDER]],
      ["a single-dash flag", ["-password", "hunter2"], ["-password", REDACTION_PLACEHOLDER]],
      ["a numeric value", ["--pwd", 123456], ["--pwd", REDACTION_PLACEHOLDER]],
      [
        "a value that starts with a dash",
        ["--oauth2-bearer", "-invented-short"],
        ["--oauth2-bearer", REDACTION_PLACEHOLDER],
      ],
      [
        "a value that looks like a flag",
        ["--password", "--x9"],
        ["--password", REDACTION_PLACEHOLDER],
      ],
      ["a suffixed flag", ["--secret-key", "s3c"], ["--secret-key", REDACTION_PLACEHOLDER]],
      [
        "two pairs",
        ["--client-secret", "s3c", "--token", "t0k"],
        ["--client-secret", REDACTION_PLACEHOLDER, "--token", REDACTION_PLACEHOLDER],
      ],
    ];
  for (const [name, args, expected] of REDACTED) {
    test(name, () => {
      const result = redactStructured({ command: "srv", args });
      expect(result.value).toEqual({ command: "srv", args: expected });
      expect(result.redacted).toBe(true);
    });
  }

  const UNTOUCHED: ReadonlyArray<readonly [string, ReadonlyArray<unknown>]> = [
    ["a negated flag takes no value", ["--no-password", "--verbose"]],
    ["a near-miss flag name", ["--max-tokens", "4096", "--token-file", "/run/t"]],
    ["a secret flag as the last item", ["serve", "--password"]],
    ["a word that is no flag", ["password", "hunter"]],
    ["a value already hidden", ["--password", REDACTION_PLACEHOLDER]],
  ];
  test("a flag taken as the value of the flag before it reads no value of its own", () => {
    const result = redactStructured({ args: ["--password", "--token", "serve"] });
    expect(result.value).toEqual({ args: ["--password", REDACTION_PLACEHOLDER, "serve"] });
    expect(result.redacted).toBe(true);
  });

  for (const [name, args] of UNTOUCHED) {
    test(name, () => {
      const result = redactStructured({ args });
      expect(result.value).toEqual({ args });
      expect(result.redacted).toBe(false);
    });
  }
});
