import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendAuditRecord } from "../../src/core/reliability/audit.ts";
import { expectLinear, LINEAR_TEST_TIMEOUT_MS } from "../helpers/linear-time.ts";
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
      switch (this.d.int(0, 5)) {
        case 0:
          out.push(this.d.pick(LABELS), this.secretValue(depth));
          break;
        case 4:
          // A label that ends its own list: its value is the item after
          // that list, wherever the list closes.
          out.push([this.plain(depth + 1), this.d.pick(LABELS)], this.secretValue(depth));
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

/** The details of a written row. */
function detailsOf(details: Record<string, unknown>): unknown {
  return (JSON.parse(written(details)) as Record<string, unknown>)["details"];
}

const FLAG = fakeCredential("--pass", "word");
const P = "***REDACTED***";

/**
 * The value a label at the end of a string names is the next item of the
 * row: the item after the string in its list or object, or, when the string
 * ends its list, the item after that list. It is hidden whole, and nothing
 * else is.
 */
describe("a label's value is the next item of the row, read by its bounds", () => {
  test("a list after the label is hidden, the list after it kept", () => {
    expect(detailsOf({ argv: [FLAG, ["sample"], ["kept"]] })).toEqual({
      argv: [FLAG, [P], ["kept"]],
    });
  });

  test("a label that ends its list names the whole list after it", () => {
    expect(detailsOf({ argv: [[FLAG], ["sample", "second"], "kept"] })).toEqual({
      argv: [[FLAG], [P, P], "kept"],
    });
  });

  test("an empty list after the label is its value: the item after it is kept", () => {
    expect(detailsOf({ argv: [FLAG, [], "kept"] })).toEqual({ argv: [FLAG, [], "kept"] });
  });

  test("a label that ends a nested object names the next entry of the object around it", () => {
    expect(detailsOf({ a: { b: FLAG }, c: "sample", d: "kept" })).toEqual({
      a: { b: FLAG },
      [P]: P,
      d: "kept",
    });
  });

  test("a label deep in lists names the item after the lists it closes", () => {
    expect(detailsOf({ argv: [[[FLAG]], { x: "sample" }, "kept"] })).toEqual({
      argv: [[[FLAG]], { [P]: P }, "kept"],
    });
  });
});

describe("a single-quoted value that ends in a backslash is closed in the row", () => {
  test("the entry after it is kept", () => {
    const value = `${fakeCredential("PASS", "WORD=")}'abc def\\'`;
    const details = detailsOf({ cmd: value, other: "kept" }) as Record<string, unknown>;
    expect(details["other"]).toBe("kept");
    expect(JSON.stringify(details)).not.toContain("def");
  });
});

describe("the writer's cost stays linear", () => {
  /** `count` notes, each a private region closed in its own string. */
  const notesOf = (count: number): string[] =>
    Array.from({ length: count }, (_, k) => `<private>n${k}</private>`);

  test(
    "many private regions, each closed in its own string",
    () => {
      const notes = notesOf(40_000);
      const details = detailsOf({ notes }) as Record<string, unknown>;
      expect((details["notes"] as unknown[]).length).toBe(notes.length);
      expectLinear(notesOf, (many) => detailsOf({ notes: many }), 4_000);
    },
    LINEAR_TEST_TIMEOUT_MS,
  );

  /** `count` keys that come out of the redactor as the same name. */
  const collidingKeys = (count: number): Record<string, unknown> => {
    const details: Record<string, unknown> = {};
    for (let k = 0; k < count; k += 1) details[`${fakeCredential("pass", "word=")}v${k}`] = k;
    return details;
  };

  test(
    "many keys that come out of the redactor as the same name",
    () => {
      const row = detailsOf(collidingKeys(40_000)) as Record<string, unknown>;
      expect(Object.keys(row).length).toBe(40_000);
      expectLinear(collidingKeys, (details) => detailsOf(details), 4_000);
    },
    LINEAR_TEST_TIMEOUT_MS,
  );
});

describe("the review's audit rows", () => {
  test("a timestamp that ends with a label hides the value after it, and keeps its place", () => {
    const stamp = `Sat, 30 May 2026 12:00:00 GMT (${fakeCredential("pass", "word")}:`;
    const path = appendAuditRecord(join(ROOT, "rows"), {
      ...RECORD,
      timestamp: stamp,
      actor: "zq7stamp",
    });
    const row = JSON.parse(readFileSync(path, "utf8").trim().split("\n").at(-1)!) as Record<
      string,
      unknown
    >;
    expect(row["timestamp"]).toBe(stamp);
    expect(JSON.stringify(row)).not.toContain("zq7stamp");
  });

  test(
    "a label in every level of a deep nesting costs linear time",
    () => {
      // Each label names everything nested under it: summed per label, the
      // work grows with the square of the depth. Deeper nestings overflow
      // the stack of the walk before time is the limit, so the sizes stay
      // at a few thousand levels and the smaller one is not grown.
      const nested = (depth: number): Record<string, unknown> => {
        let details: Record<string, unknown> = { k: "x" };
        for (let i = 0; i < depth; i += 1) details = { k: FLAG, n: details };
        return details;
      };
      expectLinear(nested, (details) => detailsOf(details), 1_000, { maxSize: 1_000 });
    },
    LINEAR_TEST_TIMEOUT_MS,
  );
});

describe("the second review's audit rows", () => {
  test("a field that should be a flag but holds a string is read like any other", () => {
    const path = appendAuditRecord(join(ROOT, "rows"), {
      ...RECORD,
      target: fakeCredential("pass", "word:"),
      ok: "zq7flag" as unknown as boolean,
    });
    expect(readFileSync(path, "utf8").trim().split("\n").at(-1)!).not.toContain("zq7flag");
  });

  test("the keys of an object under a credential key are hidden", () => {
    const line = written({
      api_key: { zq7live: 1 },
      [fakeCredential("pass", "word")]: { zq7key: true },
    });
    for (const key of ["zq7live", "zq7key"]) expect(line).not.toContain(key);
    expect(Object.keys(JSON.parse(line)["details"] as object)).toHaveLength(2);
  });
});

describe("the third review's audit rows", () => {
  test("a string that ends with a hash rocket hides the item after it", () => {
    const line = written({ argv: ["config api_key =>", "zq7s1", "kept"] });
    expect(line).not.toContain("zq7s1");
    expect(line).toContain("kept");
  });
});

describe("the merged audit writer's rows", () => {
  test("a kept field between a label and its value does not take the value's place", () => {
    for (const ok of [true, false]) {
      const path = appendAuditRecord(join(ROOT, "rows"), {
        timestamp: RECORD.timestamp,
        actor: "tester",
        action: `run ${FLAG}`,
        ok,
        target: "zq7target",
      });
      const line = readFileSync(path, "utf8").trim().split("\n").at(-1)!;
      expect(line).not.toContain("zq7target");
      const row = JSON.parse(line) as Record<string, unknown>;
      expect(row["ok"]).toBe(ok);
      expect(row["timestamp"]).toBe(RECORD.timestamp);
    }
  });

  test("a timestamp that ends with a label still names the value after it", () => {
    const stamp = `Sat, 30 May 2026 12:00:00 GMT (${fakeCredential("pass", "word")}:`;
    const path = appendAuditRecord(join(ROOT, "rows"), {
      timestamp: stamp,
      ok: true,
      actor: "zq7stamp",
      action: "x",
      target: "y",
    });
    const line = readFileSync(path, "utf8").trim().split("\n").at(-1)!;
    expect(line).not.toContain("zq7stamp");
    expect((JSON.parse(line) as Record<string, unknown>)["timestamp"]).toBe(stamp);
  });

  test("an escaped quote does not close a quoted value a string left open", () => {
    const open = fakeCredential("pass", 'word: "abc');
    for (const escaped of ['\\"', 'x\\"y', "x''y\\'"]) {
      for (const close of ['end"', "end'"]) {
        const opener = close.endsWith("'") ? open.replace('"', "'") : open;
        const line = written({
          argv: [opener, escaped.replace(/"/gu, close.at(-1)!), "zq7more", close, "kept"],
        });
        expect(line).not.toContain("zq7more");
        expect(line).toContain("kept");
      }
    }
  });

  test("a quote doubled or escaped either way closes nothing a single quote opened", () => {
    // Read with backslash escapes the second string closes the value; read
    // without them it does not: the value runs on to the later close.
    const line = written({
      argv: [fakeCredential("PASS", "WORD='abc"), "x\\''", "zq7more", "end'", "kept"],
    });
    expect(line).not.toContain("zq7more");
    expect(line).toContain("kept");
  });
});
