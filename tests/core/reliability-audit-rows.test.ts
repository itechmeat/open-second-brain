import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendAuditRecord } from "../../src/core/reliability/audit.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { Draw, generateCorpus } from "../helpers/redactor-corpus.ts";

/**
 * Generated audit rows. Every path by which a value can reach a row is
 * drawn at random and nested at random: a secret inside a string (the
 * redactor corpus), a label at the end of a string followed by a value of
 * any kind (a scalar, a list, an object, an entry), a value of any type at
 * any depth under a credential key of any spelling, a value on the line
 * after its label inside one string, a private region over several
 * strings, a label after a word that looks like the probe, and keys named
 * `__proto__`. The written row is one JSON object with its typed fields in
 * place, and no secret survives in it.
 */

const ROOT = join(tmpdir(), `o2b-audit-rows-${crypto.randomUUID()}`);
mkdirSync(ROOT, { recursive: true });
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const RECORD = {
  timestamp: "2026-05-30T12:00:00.000Z",
  actor: "tester",
  action: "generated",
  target: "Brain/x",
  ok: true,
} as const;

/** Strings that end with a label: their value is whatever follows them in the row. */
const LABELS: readonly string[] = [
  fakeCredential("PASS", "WORD="),
  "DB_PASSWORD =",
  "--password",
  "Authorization: Bearer",
  "my token:",
  fakeCredential('password: "', "abc"),
  fakeCredential("q7probe ", "api_key="),
  fakeCredential("q7probe q7probe0 ", "--token"),
];

/** Keys whose value is a credential, in many spellings. */
const CREDENTIAL_KEYS: readonly string[] = [
  "password",
  "PASSWORD",
  "dbPassword",
  "db_password",
  "githubToken",
  "apiKey",
  "X-Api-Key",
  "secretKey",
  "aws_secret_access_key",
  "privateKey",
  "Session-Token",
];

const CORPUS = generateCorpus(0x2026_1214, 200);

class Rows {
  readonly secrets: string[] = [];
  private n = 0;
  constructor(readonly d: Draw) {}

  secret(): string {
    const value = `zq${this.n++}x${this.d.chars("bcdfghjk", 3, 5)}`;
    this.secrets.push(value);
    return value;
  }

  /** A value of any kind, every scalar in it a secret. */
  secretValue(depth: number): unknown {
    switch (depth > 2 ? 0 : this.d.int(0, 5)) {
      case 0:
        return this.secret();
      case 1:
        return this.d.int(0, 1) === 0 ? Number(`${this.d.int(1, 9)}${this.n++}771`) : true;
      case 2:
        return [this.secret(), this.secretValue(depth + 1)];
      case 3:
        return { inner: this.secret(), more: this.secretValue(depth + 1) };
      case 4:
        return null;
      default:
        return this.secret();
    }
  }

  /** A harmless value or a corpus text, its secrets recorded. */
  plain(depth: number): unknown {
    switch (depth > 2 ? 0 : this.d.int(0, 4)) {
      case 0:
        return this.d.pick(["kept", "the build passed", "x", ""]);
      case 1: {
        const item = this.d.pick(CORPUS);
        // The audit writer runs without the bare-token pass.
        for (const secret of item.secrets) {
          if (secret.needsTokens !== true) this.secrets.push(...secret.values);
        }
        return item.text;
      }
      case 2:
        return this.d.int(0, 1000);
      case 3:
        return this.list(depth + 1);
      default:
        return this.object(depth + 1);
    }
  }

  /** A list of items, some of them a label and the value it names. */
  list(depth: number): unknown[] {
    const out: unknown[] = [];
    for (let i = this.d.int(1, 4); i > 0; i -= 1) {
      switch (this.d.int(0, 4)) {
        case 0:
          out.push(this.d.pick(LABELS), this.secretValue(depth));
          break;
        case 1:
          out.push(this.multiline());
          break;
        default:
          out.push(this.plain(depth));
      }
    }
    return out;
  }

  /** A string whose value stands on the line after its label. */
  multiline(): string {
    const label = this.d.pick(LABELS);
    return `${this.d.pick(["", "note\n"])}${label}\n${this.d.pick(["", "  "])}${this.secret()}`;
  }

  /** An object of entries: plain ones, credential keys, labels and private regions. */
  object(depth: number): Record<string, unknown> {
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    let k = 0;
    const key = (name: string): string => `${name}${k++}`;
    for (let i = this.d.int(1, 5); i > 0; i -= 1) {
      switch (this.d.int(0, 6)) {
        case 0:
          out[`${this.d.pick(CREDENTIAL_KEYS)}`] = this.secretValue(depth);
          break;
        case 1:
          out[key("label")] = this.d.pick(LABELS);
          out[key("value")] = this.secretValue(depth);
          break;
        case 2:
          out[key("open")] = "<private>";
          out[key("inside")] = this.secret();
          out[key("close")] = "</private>";
          break;
        case 3:
          out[key("lines")] = this.multiline();
          break;
        case 4:
          out["__proto__"] = this.plain(depth);
          break;
        default:
          out[key("plain")] = this.plain(depth);
      }
    }
    return out;
  }
}

function written(details: Record<string, unknown>): string {
  const path = appendAuditRecord(join(ROOT, "rows"), { ...RECORD, details });
  return readFileSync(path, "utf8").trim().split("\n").at(-1)!;
}

describe("generated audit rows", () => {
  test("every row is one JSON object, its typed fields kept, and no secret survives", () => {
    const d = new Draw(0x2026_1215);
    for (let n = 0; n < 250; n += 1) {
      const rows = new Rows(d);
      const details = rows.object(0);
      const line = written(details);
      const row = JSON.parse(line) as Record<string, unknown>;
      expect(row["timestamp"]).toBe(RECORD.timestamp);
      expect(row["ok"]).toBe(true);
      expect(typeof row["details"]).toBe("object");
      for (const secret of rows.secrets) {
        if (line.includes(secret)) {
          throw new Error(`survived ${JSON.stringify(secret)}\nrow: ${line}`);
        }
      }
      // No entry is lost: a key named `__proto__` is an entry like any
      // other (a hidden key is renamed, never dropped).
      if (Object.keys(row["details"] as object).length !== Object.keys(details).length)
        throw new Error(`lost: ${JSON.stringify(details)}\nrow: ${line}`);
    }
  });
});
