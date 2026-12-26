/**
 * The words the owner declares, in what the machine stores: activity rows,
 * audit details, payloads and parked tool results. The word is gone from the
 * texts, while what a row points at, how it is told from another row and who
 * may read it stay as they were.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  appendContinuityRecord,
  appendContinuityRecords,
  buildContinuityRecord,
  continuityRecordIsPrivate,
  appendContinuitySourceInvalidation,
  type AppendContinuityRecordInput,
  listContinuityRecords,
} from "../../src/core/audit/continuity/store.ts";
import { recordHostMemoryWrite } from "../../src/core/brain/host-memory-write.ts";
import {
  PAYLOAD_REF_PREFIXES,
  PAYLOAD_REF_RE,
  PayloadRegistry,
} from "../../src/core/brain/payload-registry.ts";
import { importSessionRecall } from "../../src/core/brain/session-recall.ts";
import { setConfigJsonValue } from "../../src/core/config.ts";
import { DECLARED_PATTERNS_SETTING } from "../../src/core/paths/index.ts";
import { redactForEgress } from "../../src/core/egress/guard.ts";
import {
  DECLARED_PLACEHOLDER,
  declaredExporter,
  hideDeclaredInText,
  readDeclaredList,
  redactStructured,
} from "../../src/core/redactor.ts";
import { appendAuditRecord } from "../../src/core/reliability/audit.ts";
import { rowPrivacyJudge } from "../../src/core/store/reference-privacy.ts";
import { extractPreCompactRecords } from "../../src/core/delivery/pre-compact-extract.ts";
import { ArtifactStore } from "../../src/mcp/artifact-store.ts";
import { applyPreviewBudget } from "../../src/mcp/preview-budget.ts";
import { makeTestVault, type TestVault } from "../helpers/test-vault.ts";

let brain: TestVault;
beforeEach(() => {
  brain = makeTestVault("o2b-declared-rest-");
  mkdirSync(join(brain.vault, "Notes"));
});
afterEach(() => brain.cleanup());

function declare(...patterns: ReadonlyArray<string>): void {
  const entries = patterns.map((pattern) => ({ pattern }));
  setConfigJsonValue(DECLARED_PATTERNS_SETTING, entries, brain.configPath);
}

const page = (name: string, visibility: string): void =>
  writeFileSync(
    join(brain.vault, "Notes", `${name}.md`),
    `---\ntitle: ${name}\nvisibility: ${visibility}\n---\nbody\n`,
  );

const turn = (payload: Readonly<Record<string, unknown>>): AppendContinuityRecordInput => ({
  kind: "session_turn",
  createdAt: "2026-06-01T00:00:00.000Z",
  payload,
});

const text = (payload: Readonly<Record<string, unknown>>) => String(payload["text"]);

describe("an activity row", () => {
  test("hides the word in its text and still names its session, project and page", () => {
    declare("acme*");
    const row = appendContinuityRecord(
      brain.vault,
      turn({
        session_id: "acme-1",
        project: "acme",
        path: "Notes/Acme.md",
        text: "call Acme, see [[Acme plan]], [[Acme|our acme]] and Notes/acme.md",
      }),
    );
    expect(row.payload).toEqual({
      session_id: "acme-1",
      project: "acme",
      path: "Notes/Acme.md",
      text:
        `call ${DECLARED_PLACEHOLDER}, see [[Acme plan]], ` +
        `[[Acme|our ${DECLARED_PLACEHOLDER}]] and Notes/acme.md`,
    });
    expect(row).toMatchObject({ redacted: true, private: false });
    expect(listContinuityRecords(brain.vault).map((kept) => kept.id)).toEqual([row.id]);
  });

  test("written again it is the same row, and a preview predicts it", () => {
    declare("acme*");
    const input = turn({ session_id: "acme-1", turn_id: "t", text: "call Acme" });
    const first = appendContinuityRecord(brain.vault, input);
    expect(appendContinuityRecord(brain.vault, input).id).toBe(first.id);
    expect(buildContinuityRecord(input, brain.vault)).toEqual(first);
  });

  test("is as private as it would be without a list, and no more", () => {
    page("Acme", "private");
    page("Other", "public");
    const rows = [
      { text: "see [[Acme]]" },
      { text: "see [[Other]] about acme" },
      { topic: "[[Acme]]", text: "salary" },
      { topic: "Notes/Acme", text: "salary" },
      { topic: "pref-acme-pay", text: "salary" },
      { text: "acme" },
    ];
    const verdicts = () => {
      const judge = rowPrivacyJudge(brain.vault);
      return rows.map((payload) =>
        continuityRecordIsPrivate(buildContinuityRecord(turn(payload), brain.vault), judge),
      );
    };
    const before = verdicts();
    expect(before.slice(0, 2)).toEqual([true, false]);
    declare("acme*", "*other*", "pref acme*");
    expect(verdicts()).toEqual(before);
  });

  test("a source that is taken back hides the word in its reason", () => {
    declare("acme*");
    const row = appendContinuitySourceInvalidation(brain.vault, {
      createdAt: "2026-06-01T00:00:00.000Z",
      source: { id: "acme-1" },
      reason: "Acme left",
    });
    expect(row.payload["reason"]).toBe(`${DECLARED_PLACEHOLDER} left`);
    expect(row.sourceRefs).toEqual([{ id: "acme-1" }]);
  });

  test("a memory a host hands over keeps its text, since a rule is made from it", () => {
    declare("acme*");
    const { payload, redacted } = recordHostMemoryWrite(brain.vault, {
      action: "add",
      target: "user",
      content: "Write to Acme on Fridays",
      createdAt: "2026-06-20T10:00:00Z",
    });
    expect(payload["content"]).toBe("Write to Acme on Fridays");
    // Nothing was hidden, so the row does not say that something was.
    expect(redacted).toBe(false);
  });

  test("a value whose name holds the word stays no more readable than without a list", () => {
    const pairs = (label: string) => ({
      env: [{ [label]: "ACME_TOKEN_OLD", value: "hunter2xyz" }],
    });
    declare("acme*");
    for (const label of ["name", "key", "header"]) {
      const { payload } = appendContinuityRecord(brain.vault, turn({ meta: pairs(label) }));
      const sent = JSON.stringify(redactStructured(payload).value);
      const plain = JSON.stringify(redactStructured({ meta: pairs(label) }).value);
      expect([label, sent.includes("hunter2xyz")]).toEqual([label, plain.includes("hunter2xyz")]);
      expect(sent).not.toMatch(/acme/i);
    }
  });

  test("a sentence that begins with a command is no path", () => {
    declare("acme*");
    for (const said of ["/mail Acme about report.pdf", "/review the Acme contract v1.2"]) {
      const row = appendContinuityRecord(brain.vault, turn({ text: said }));
      expect(text(row.payload)).toBe(said.replace("Acme", DECLARED_PLACEHOLDER));
    }
    // Where the field is no text of a person, a path keeps its name.
    const path = "/home/u/My Notes/Acme.pdf";
    expect(appendContinuityRecord(brain.vault, turn({ place: path })).payload["place"]).toBe(path);
  });

  test("a line of a session hides the word in its label too, and is stored once", () => {
    const capture = (sessionId: string) =>
      extractPreCompactRecords(brain.vault, {
        createdAt: "2026-05-20T17:00:00.000Z",
        sessionId,
        turnStart: "1",
        turnEnd: "2",
        text: "Acme: they pay late.\nDecision: call Acme.",
      });
    capture("before");
    declare("acme*");
    // Stored with the label as it was, so it is not stored again without it.
    capture("before");
    expect(listContinuityRecords(brain.vault)).toHaveLength(2);
    const { records } = capture("after");
    expect(records.map(({ payload }) => payload["extract_type"])).toEqual([
      DECLARED_PLACEHOLDER,
      "decision",
    ]);
    expect(JSON.stringify(records)).not.toMatch(/acme/i);
    capture("after");
    expect(listContinuityRecords(brain.vault)).toHaveLength(4);
  });

  test("a batch is judged like a single row", () => {
    declare("acme*");
    const rows = [turn({ text: "acme one" }), turn({ text: "acme two" })];
    appendContinuityRecords(brain.vault, rows);
    const kept = listContinuityRecords(brain.vault).map(({ payload }) => text(payload));
    expect(kept.toSorted()).toEqual([`${DECLARED_PLACEHOLDER} one`, `${DECLARED_PLACEHOLDER} two`]);
  });
});

test("a scan that moves a word away from its link does not cut the token around another", () => {
  const list = readDeclaredList(JSON.stringify([{ pattern: "acme" }]));
  const half = "Qw7rTy9uKp2sDf4gH";
  const link = `[[${half}-acme-${half} ${"x".repeat(242)}|b https://u:p@acme.com/a y]]`;
  const kept = hideDeclaredInText(link, list);
  // The word that names the page stays, so the token does, and an export finds it whole.
  expect(kept).toContain(`${half}-acme-${half}`);
  expect(kept).toContain(`@${DECLARED_PLACEHOLDER}.com`);
  const shown = redactForEgress("brain-continuity-export", [{ text: kept }], {
    declared: declaredExporter(list),
  });
  expect(JSON.stringify(shown)).not.toContain(half);
});

test("an audit row hides the word in its details and keeps every other field", () => {
  const record = {
    timestamp: "2026-05-30T12:00:00.000Z",
    actor: "acme",
    action: "acme_import",
    target: "Notes/Acme.md",
    ok: true,
    details: { why: "Acme asked", count: 2026, path: "Notes/Acme.md" },
  };
  const written = () =>
    JSON.parse(
      readFileSync(appendAuditRecord(join(brain.vault, "audit"), record), "utf8")
        .trimEnd()
        .split("\n")
        .at(-1)!,
    ) as Record<string, unknown>;
  const plain = written();
  expect(plain).toEqual(record);
  declare("acme*", "2026*", "tester*");
  const hidden = written();
  expect(hidden).toEqual({
    ...record,
    details: { ...record.details, why: `${DECLARED_PLACEHOLDER} asked` },
  });
  expect(Object.keys(hidden)).toEqual(Object.keys(plain));
});

test("an audit row keeps the digests a later check compares", () => {
  const digest = `acme:${"0".repeat(60)}2026`;
  const file = () =>
    appendAuditRecord(join(brain.vault, "audit"), {
      timestamp: "2026-05-30T12:00:00.000Z",
      actor: "a",
      action: "b",
      target: "c",
      ok: true,
      details: { decided: [digest], said: ["acme: 2026"] },
    });
  declare("acme*", "*2026");
  const { details } = JSON.parse(readFileSync(file(), "utf8")) as { details: unknown };
  expect(details).toEqual({
    decided: [digest],
    said: [`${DECLARED_PLACEHOLDER}: ${DECLARED_PLACEHOLDER}`],
  });
});

test("every spelling of a reference to a payload stays whole", () => {
  declare("payload");
  for (const prefix of PAYLOAD_REF_PREFIXES) {
    const said = `see ${prefix}${"a1".repeat(32)} payload`;
    const row = appendContinuityRecord(brain.vault, turn({ text: said }));
    expect(text(row.payload)).toBe(said.replace(/payload$/, DECLARED_PLACEHOLDER));
  }
});

test("a stored payload hides the word wherever it is moved from", () => {
  // Words of the reference itself, which must still lead to the payload.
  declare("acme*", "osb*", "payload*", "chars");
  importSessionRecall(brain.vault, {
    sessionId: "s1",
    turns: [
      {
        turnId: "t1",
        timestamp: "2026-05-20T17:00:00.000Z",
        role: "user",
        text: `${"long words ".repeat(30)} for Acme, see [[Acme]]`,
      },
    ],
    configPath: brain.configPath,
    payloadPolicy: { max_inline_chars: 64, max_text_chars: 200 },
  });
  const rows = JSON.stringify(listContinuityRecords(brain.vault));
  const [ref] = rows.match(PAYLOAD_REF_RE)!;
  expect(rows).toContain(`[payload: ${ref} chars=`);
  const reader = new PayloadRegistry({
    vault: brain.vault,
    maxInlineChars: 1,
    declared: undefined,
  });
  const { content } = reader.get(ref!, { offset: 0, limit: 10_000 });
  expect(content).toContain(`for ${DECLARED_PLACEHOLDER}, see [[Acme]]`);
});

describe("a parked tool result", () => {
  const result = JSON.stringify(
    {
      id: "acme-1",
      path: "Notes/Acme.md",
      snippet: `Acme pays, ${"and so on ".repeat(80)}`,
      count: 7,
    },
    null,
    2,
  );

  test("hides the word in its texts and keeps the ids and paths a later call needs", () => {
    declare("acme*");
    const store = new ArtifactStore({ vault: brain.vault, runId: "run" });
    const { artifactId } = store.put(result);
    const kept = JSON.parse(store.get(artifactId)!) as Record<string, unknown>;
    expect(kept).toMatchObject({ id: "acme-1", path: "Notes/Acme.md", count: 7 });
    expect(kept["snippet"]).toStartWith(`${DECLARED_PLACEHOLDER} pays`);
  });

  test("a preview shows the word no more than the parked text does", () => {
    declare("acme*");
    const store = new ArtifactStore({ vault: brain.vault, runId: "run" });
    expect(applyPreviewBudget(result, 200, store).text).not.toMatch(/acme pays/i);
    expect(store.put("Acme in a plain text").text).toBe(`${DECLARED_PLACEHOLDER} in a plain text`);
  });

  test("without a list the stored bytes are the same as ever", () => {
    const store = new ArtifactStore({ vault: brain.vault, runId: "run" });
    expect(store.put(result).text).toBe(result);
  });
});
