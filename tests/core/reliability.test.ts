import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  appendAuditRecord,
  AUDIT_WEEK_SHARD_GRAMMAR,
  isoWeekLabel,
} from "../../src/core/reliability/audit.ts";
import { JSONL_LEDGER_EXT } from "../../src/core/brain/path-constants.ts";
import { parseShardedName } from "../../src/core/brain/ledger-shards.ts";
import { shardedFileName } from "../../src/core/paths/index.ts";
import { withFileLock } from "../../src/core/reliability/lock.ts";
import { REDACTION_PLACEHOLDER } from "../../src/core/redactor.ts";
import { buildProbeReport } from "../../src/core/upkeep/watchdog.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { withDeviceId, useUnshardedLegacyLog } from "../helpers/device-id.ts";

// The legacy day log and ledgers are read under their un-sharded names.
useUnshardedLegacyLog();

const RESEARCH_TYPE = "research";
const LOGGED_KEY = fakeCredential("secret-", "value");

let tmp: string;

beforeEach(() => {
  tmp = join(tmpdir(), `o2b-reliability-${crypto.randomUUID()}`);
  mkdirSync(tmp, { recursive: true });
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe("withFileLock", () => {
  test("serializes access to a lock target and releases after callback", async () => {
    const target = join(tmp, "Brain", "_brain.yaml");
    mkdirSync(join(tmp, "Brain"), { recursive: true });
    writeFileSync(target, "schema_version: 1\n", "utf8");
    const events: string[] = [];
    let releaseFirst!: () => void;
    let markFirstStarted!: () => void;
    const firstCanRelease = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });

    const first = withFileLock(target, { staleMs: 1_000, retries: 0 }, async () => {
      events.push("first");
      markFirstStarted();
      await firstCanRelease;
    });
    await firstStarted;

    const second = withFileLock(
      target,
      { staleMs: 1_000, retries: 20, retryDelayMs: 10 },
      async () => {
        events.push("second");
      },
    );

    await Promise.resolve();
    expect(events).toEqual(["first"]);
    releaseFirst();
    await Promise.all([first, second]);

    expect(events).toEqual(["first", "second"]);
  });

  test("does not create the target file while acquiring a lock", async () => {
    const target = join(tmp, "Brain", "_brain.yaml");

    await withFileLock(target, { staleMs: 1_000, retries: 0 }, () => {
      expect(existsSync(target)).toBe(false);
    });

    expect(existsSync(target)).toBe(false);
  });
});

describe("appendAuditRecord", () => {
  test("appends redacted ISO-week JSONL audit records", () => {
    const auditRoot = join(tmp, "Brain", "log", "schema-mutations");
    const path = appendAuditRecord(auditRoot, {
      timestamp: "2026-05-30T12:00:00.000Z",
      actor: "tester",
      action: "schema_apply_mutations",
      target: "Brain/_brain.yaml",
      ok: true,
      details: { token: RESEARCH_TYPE, api_key: LOGGED_KEY },
    });

    expect(path.endsWith("2026-W22.jsonl")).toBe(true);
    const lines = readFileSync(path, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("schema_apply_mutations");
    expect(lines[0]).toContain("***REDACTED***");
    expect(lines[0]).not.toContain(LOGGED_KEY);
  });

  test("a row whose text holds a labelled value stays one JSON line that hides the value", () => {
    const auditRoot = join(tmp, "Brain", "log", "secret-custody");
    const path = appendAuditRecord(auditRoot, {
      timestamp: "2026-05-30T12:00:00.000Z",
      actor: "tester",
      action: "set_secret",
      target: "Brain/x",
      ok: true,
      details: {
        allow: ["curl --password shortpass", "my token: abc9q"],
        note: "PASSWORD=zz9q next",
        source_path: "/srv/app/password=pp9q",
      },
    });
    const lines = readFileSync(path, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    const row = JSON.parse(lines[0]!) as { details: Record<string, unknown> };
    expect(lines[0]).not.toContain("shortpass");
    expect(lines[0]).not.toContain("abc9q");
    expect(lines[0]).not.toContain("zz9q");
    expect(lines[0]).not.toContain("pp9q");
    expect(row.details["allow"]).toEqual([
      `curl --password ${REDACTION_PLACEHOLDER}`,
      `my token: ${JSON.stringify(REDACTION_PLACEHOLDER)}`,
    ]);
  });

  test("every item of a list under a credential key is hidden whole", () => {
    const auditRoot = join(tmp, "Brain", "log", "secret-list");
    const path = appendAuditRecord(auditRoot, {
      timestamp: "2026-05-30T12:00:00.000Z",
      actor: "tester",
      action: "set_secret",
      target: "Brain/x",
      ok: true,
      details: { token: ["ab9q", 42], kept: "plain words" },
    });
    const line = readFileSync(path, "utf8").trim();
    const row = JSON.parse(line) as { details: Record<string, unknown> };
    expect(line).not.toContain("ab9q");
    expect(row.details["token"]).toEqual([REDACTION_PLACEHOLDER, REDACTION_PLACEHOLDER]);
    expect(row.details["kept"]).toBe("plain words");
  });

  test("the device id shards the week file name (t_774dea61)", () => {
    const auditRoot = join(tmp, "Brain", "log", "device-sharded");
    const record = {
      timestamp: "2026-05-30T12:00:00.000Z",
      actor: "tester",
      action: "probe",
      target: "Brain/x",
      ok: true,
    };
    const onA = withDeviceId("a", () =>
      appendAuditRecord(auditRoot, { ...record, action: "from-a" }),
    );
    const onB = withDeviceId("b", () =>
      appendAuditRecord(auditRoot, { ...record, action: "from-b" }),
    );
    expect(onA.endsWith("2026-W22.a.jsonl")).toBe(true);
    expect(onB.endsWith("2026-W22.b.jsonl")).toBe(true);
    expect(existsSync(join(auditRoot, "2026-W22.a.jsonl"))).toBe(true);
    expect(existsSync(join(auditRoot, "2026-W22.b.jsonl"))).toBe(true);
    expect(existsSync(join(auditRoot, "2026-W22.jsonl"))).toBe(false);

    // The empty device id is the legacy un-sharded file: names and bytes
    // unchanged, no migration.
    const legacy = withDeviceId("", () =>
      appendAuditRecord(auditRoot, { ...record, action: "legacy" }),
    );
    expect(legacy.endsWith("2026-W22.jsonl")).toBe(true);
    expect(existsSync(join(auditRoot, "2026-W22.jsonl"))).toBe(true);
  });

  test("rejects invalid timestamps before week bucketing", () => {
    expect(() =>
      appendAuditRecord(join(tmp, "Brain", "log", "schema-mutations"), {
        timestamp: "not-a-date",
        actor: "tester",
        action: "schema_apply_mutations",
        target: "Brain/_brain.yaml",
        ok: true,
      }),
    ).toThrow("invalid audit timestamp");
  });
});

/**
 * Readings that cross from one string of an audit row into another: each
 * string is redacted on its own, so a reading the serialised row would
 * make across a string's closing quote is resolved before the row is
 * written, and the row stays one JSON line.
 */
describe("appendAuditRecord: readings across strings", () => {
  const RECORD = {
    timestamp: "2026-05-30T12:00:00.000Z",
    actor: "tester",
    action: "set_secret",
    target: "Brain/x",
    ok: true,
  };

  function written(details: Record<string, unknown>): {
    line: string;
    details: Record<string, unknown>;
  } {
    const path = appendAuditRecord(join(tmp, "Brain", "log", "crossing"), { ...RECORD, details });
    const line = readFileSync(path, "utf8").trim().split("\n").at(-1)!;
    const row = JSON.parse(line) as {
      timestamp: string;
      ok: boolean;
      details: Record<string, unknown>;
    };
    expect(row.timestamp).toBe(RECORD.timestamp);
    expect(row.ok).toBe(true);
    return { line, details: row.details };
  }

  test("a private region opened in one string and closed in a later one hides every string it spans", () => {
    const { line, details } = written({
      open: "<private>",
      note: "ab9q",
      close: "</private>",
      kept: "plain",
    });
    expect(line).not.toContain("ab9q");
    // The keys inside the region go with it; the strings around it stay.
    expect(Object.keys(details)).toEqual([
      "open",
      REDACTION_PLACEHOLDER,
      `${REDACTION_PLACEHOLDER} (2)`,
      "kept",
    ]);
    expect(details["open"]).toBe(REDACTION_PLACEHOLDER);
    expect(details["kept"]).toBe("plain");
  });

  test("a private region never closed hides every string after it", () => {
    const { line } = written({
      open: "a <private> b",
      list: ["ab9q", { inner: "cd9q" }],
      last: "ef9q",
    });
    for (const value of ["ab9q", "cd9q", "ef9q"]) expect(line).not.toContain(value);
  });

  test("a string that ends with a label hides the string or value after it", () => {
    for (const label of [
      fakeCredential("PASS", "WORD="),
      "DB_PASSWORD =",
      "--password",
      "Authorization: Bearer",
      "my token:",
      fakeCredential('password: "', "abc"),
    ]) {
      const { line, details } = written({
        allow: [label, "ab9q"],
        pair: [label, 4242],
        tail: "kept",
      });
      expect(line, label).not.toContain("ab9q");
      expect(line, label).not.toContain("4242");
      expect((details["allow"] as unknown[])[1], label).toBe(REDACTION_PLACEHOLDER);
      // A quoted value that never closes runs on to the end of the row (the
      // next test); every other label names one value.
      if (!label.endsWith("abc")) expect(details["tail"], label).toBe("kept");
    }
  });

  test("a quoted value a string leaves open runs on to the string that closes it", () => {
    for (const quote of ['"', "'"]) {
      const { line, details } = written({
        q: fakeCredential("password: ", quote, "abc"),
        r: "ab9q",
        s: `cd9q${quote} end`,
        tail: "kept",
      });
      for (const value of ["ab9q", "cd9q"]) expect(line, quote).not.toContain(value);
      expect(details["tail"], quote).toBe("kept");
      const open = written({
        q: fakeCredential("password: ", quote, "abc"),
        r: "ab9q",
        tail: "ef9q",
      });
      for (const value of ["ab9q", "ef9q"]) expect(open.line, quote).not.toContain(value);
    }
  });

  test("a string whose value it holds itself keeps the string after it", () => {
    const { line, details } = written({ allow: ["password: hunter7", "kept words"] });
    expect(line).not.toContain("hunter7");
    expect((details["allow"] as unknown[])[1]).toBe("kept words");
  });

  test("every key and value at any depth under a credential key is hidden, whatever its type", () => {
    const { line, details } = written({
      password: { value: "ab9q", list: ["cd9q", 77, { deeper: "ef9q" }], flag: true },
      api_key: { live7key: 1 },
    });
    for (const value of ["ab9q", "cd9q", "ef9q", "77", "deeper", "live7key"]) {
      expect(line).not.toContain(value);
    }
    const P = REDACTION_PLACEHOLDER;
    // The keys under it are part of the value: hidden, and told apart.
    expect(details["password"]).toEqual({
      [P]: P,
      [`${P} (2)`]: [P, P, { [P]: P }],
      [`${P} (3)`]: P,
    });
    expect(details["api_key"]).toEqual({ [P]: P });
  });

  test("a credential key in any case and spelling hides its value; a key about a credential does not", () => {
    const { details } = written({
      githubToken: "ab9q",
      apiKey: "ab9q",
      APIKEY: "ab9q",
      secretKey: "ab9q",
      "X-Api-Key": "ab9q",
      dbPassword: "ab9q",
      tokenCount: 3,
      maxTokens: 4,
      passwordHint: "kept",
    });
    for (const key of ["githubToken", "apiKey", "APIKEY", "secretKey", "X-Api-Key", "dbPassword"]) {
      expect(details[key], key).toBe(REDACTION_PLACEHOLDER);
    }
    expect(details["tokenCount"]).toBe(3);
    expect(details["maxTokens"]).toBe(4);
    expect(details["passwordHint"]).toBe("kept");
  });

  test("a key that holds a labelled value is redacted like a value", () => {
    const { line } = written({ [fakeCredential("note token", "=ab9q")]: 1 });
    expect(line).not.toContain("ab9q");
  });

  test("a value with its own JSON form is redacted in that form", () => {
    const { line, details } = written({
      when: new Date(0),
      custom: {
        toJSON: () => ({ note: fakeCredential("PASS", "WORD=ab9q"), other: "<private> cd9q" }),
      },
    });
    expect(line).not.toContain("ab9q");
    expect(line).not.toContain("cd9q");
    expect(details["when"]).toBe("1970-01-01T00:00:00.000Z");
  });

  test("a label after a word that looks like the probe still hides the string after it", () => {
    // The redactor is probed with a word after the string; a string that
    // already holds that word must not read as one whose probe stayed.
    for (const head of ["q7probe ", "q7probe q7probe0 ", "a q7probe1 "]) {
      const { line, details } = written({ allow: [fakeCredential(head, "PASS", "WORD="), "ab9q"] });
      expect(line, head).not.toContain("ab9q");
      expect((details["allow"] as unknown[])[1], head).toBe(REDACTION_PLACEHOLDER);
    }
  });

  test("a key named __proto__ is kept as an entry of its own", () => {
    const { details } = written(
      JSON.parse('{"__proto__":{"note":"kept"},"other":"plain"}') as Record<string, unknown>,
    );
    expect(Object.hasOwn(details, "__proto__")).toBe(true);
    expect(Object.getOwnPropertyDescriptor(details, "__proto__")?.value).toEqual({ note: "kept" });
    expect(details["other"]).toBe("plain");
  });

  test("a label at the end of a line inside a string hides the value on its next line", () => {
    // In the row a line break inside a string is the two characters `\n`,
    // so the whole-row reading joins the label to the next line's value.
    for (const note of [
      fakeCredential("password", ":\nab9q more"),
      fakeCredential("see this\n--password", "\nab9q"),
      fakeCredential("PASS", "WORD=\n ab9q"),
    ]) {
      const { line } = written({ note, tail: "kept" });
      expect(line, note).not.toContain("ab9q");
    }
  });

  test("whatever the whole-row reading hides stays hidden when its result is no JSON", () => {
    const { line, details } = written({
      first: "x",
      pair: [fakeCredential("PASS", "WORD="), ["ab9q", ["gh9q"]]],
      list: [fakeCredential("token", ":"), { deeper: "cd9q" }],
      last: ["x", fakeCredential("--pass", "word")],
      after: { inner: "ij9q" },
      tail: "kept",
    });
    for (const value of ["ab9q", "cd9q", "gh9q", "ij9q"]) expect(line).not.toContain(value);
    expect(details["first"]).toBe("x");
  });

  test("a record whose JSON form is no object writes nothing", () => {
    const auditRoot = join(tmp, "Brain", "log", "not-an-object");
    const record = { ...RECORD, toJSON: () => "a string" };
    expect(() => appendAuditRecord(auditRoot, record)).toThrow();
    expect(existsSync(auditRoot)).toBe(false);
  });

  test("a record JSON cannot hold writes nothing", () => {
    const auditRoot = join(tmp, "Brain", "log", "unserialisable");
    expect(() =>
      appendAuditRecord(auditRoot, { ...RECORD, details: { big: 10n } as Record<string, unknown> }),
    ).toThrow();
    expect(existsSync(auditRoot)).toBe(false);
  });
});

describe("buildProbeReport", () => {
  test("summarizes probe checks with stable severity counts", () => {
    const report = buildProbeReport([
      { name: "brain_root", status: "ok", message: "present" },
      {
        name: "search_index",
        status: "warning",
        message: "missing",
        remediation: "run o2b search index",
      },
      {
        name: "snapshot_restore",
        status: "critical",
        message: "drift detected",
      },
    ]);

    expect(report.ok).toBe(false);
    expect(report.counts).toEqual({ ok: 1, warning: 1, critical: 1 });
    expect(report.checks.map((check) => check.name)).toEqual([
      "brain_root",
      "search_index",
      "snapshot_restore",
    ]);
  });
});

describe("audit week shard grammar", () => {
  test("the reader grammar parses every name the writer composes, and nothing else", () => {
    const week = isoWeekLabel(new Date("2026-01-01T12:00:00Z"));
    for (const shardId of ["", "laptop-01"]) {
      const name = shardedFileName(week, shardId, JSONL_LEDGER_EXT);
      expect(parseShardedName(name, AUDIT_WEEK_SHARD_GRAMMAR)).toMatchObject({
        base: week,
        shardId,
      });
    }
    expect(parseShardedName(`${week}.md`, AUDIT_WEEK_SHARD_GRAMMAR)).toBeNull();
    expect(parseShardedName("2026-01.jsonl", AUDIT_WEEK_SHARD_GRAMMAR)).toBeNull();
  });
});
