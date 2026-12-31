/**
 * Received text is stored without its one-time codes and login links: after
 * a capture, a transcript import, a session hook, a handoff note, a session
 * summary and an ingest, no file of the vault or of this machine's state
 * holds them. The file the text came from keeps its bytes.
 */
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { hashPrompt } from "../../../src/core/audit/gate-telemetry.ts";
import { emitGenerationReport } from "../../../src/core/audit/generation-reports.ts";
import { safeContinuityPayload } from "../../../src/core/audit/continuity/redaction.ts";
import { DEFAULT_BRAIN_CONFIG_YAML } from "../../../src/core/brain/config-template.ts";
import { sanitizePayloadText } from "../../../src/core/brain/payload-registry.ts";
import { brainDirs } from "../../../src/core/brain/paths.ts";
import { IdempotencyPayloadMismatchError } from "../../../src/core/brain/idempotency-ledger.ts";
import { saveSessionCheckpoint } from "../../../src/core/brain/session-checkpoint.ts";
import { captureSessionLifecycleEvent } from "../../../src/core/brain/session-lifecycle.ts";
import { appendSessionSummary } from "../../../src/core/brain/session-summary.ts";
import { importSession } from "../../../src/core/brain/sessions/index.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import {
  auditPostCompaction,
  DEFAULT_SUMMARY_MARKERS,
} from "../../../src/core/delivery/post-compact-audit.ts";
import { extractPreCompactRecords } from "../../../src/core/delivery/pre-compact-extract.ts";
import { buildHandoffNote, writeHandoffNote } from "../../../src/core/delivery/handoff.ts";
import { processDirsEnv, restrictToOwner } from "../../../src/core/runtime/index.ts";
import { writeCaptureNote } from "../../../src/core/sources/capture/capture-note.ts";
import { archivableSourceText } from "../../../src/core/sources/ingest/extract-source.ts";
import { tableNote } from "../../../src/core/sources/ingest/table-note.ts";
import { ingestSource } from "../../../src/core/sources/ingest/ingest.ts";
import { MARKDOWN_NEUTRALIZE_MODE } from "../../../src/core/brain/text/neutralize-markdown.ts";
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { fakeCredential } from "../../helpers/fake-credentials.ts";
import { testMarkerGrammar, testRulePolicy } from "../../helpers/rule-policy.ts";
import { stampReads, searchOperations } from "../../helpers/search-ports.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();

const CODE = "482913";
const LINK_VALUE = fakeCredential("a1B2c3D4", "e5F6g7H8", "i9J0k1L2");
const MESSAGE =
  `Remember: we shipped the garden plan. Your sign-in code is ${CODE}.\n` +
  `Or open https://app.example.com/login?token=${LINK_VALUE} to sign in.`;
const KEPT = "garden plan";
const NOW = new Date("2026-08-16T12:34:56.000Z");

let vault: string;

beforeEach(() => {
  vault = mkTemp("o2b-sign-in-storage-");
  const dirs = brainDirs(vault);
  for (const dir of [dirs.brain, dirs.inbox, dirs.processed, dirs.preferences, dirs.log]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(join(dirs.brain, "_brain.yaml"), DEFAULT_BRAIN_CONFIG_YAML);
});

/** Every file below `root`, as one text. */
function everything(root: string): string {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "latin1"))
    .join("\n");
}

/** Nothing stored in the vault or the machine's state holds the code or the link, and the vault holds the message. */
function expectStoredClean(): void {
  const state = process.env["XDG_STATE_HOME"]!;
  mkdirSync(state, { recursive: true });
  const text = everything(vault);
  for (const stored of [text, everything(state)]) {
    expect(stored).not.toContain(CODE);
    expect(stored).not.toContain(LINK_VALUE);
  }
  expect(text).toContain(KEPT);
}

/** A Claude Code log outside the vault whose user turns hold `texts`. */
function transcript(texts: ReadonlyArray<string>): string {
  const path = join(mkTemp("o2b-sign-in-log-"), "session.jsonl");
  const sessionId = "sign-in-session";
  const lines = texts.map((text, i) =>
    JSON.stringify({
      parentUuid: null,
      sessionId,
      type: "user",
      uuid: `turn-${i}`,
      timestamp: `2026-08-16T10:00:0${i}.000Z`,
      message: { role: "user", content: text },
    }),
  );
  const head = JSON.stringify({
    type: "queue-operation",
    timestamp: "2026-08-16T10:00:00.000Z",
    sessionId,
  });
  writeFileSync(path, `${[head, ...lines].join("\n")}\n`);
  return path;
}

const host = () => ({
  searchOperations,
  stampReads,
  policy: testRulePolicy,
  platformDirsEnv: processDirsEnv(),
  readDeviceId,
  protectToOwner: restrictToOwner,
  configPath: defaultConfigPath(),
  env: process.env,
  agent: "test-agent",
});

describe("received text is stored without sign-in secrets", () => {
  test("a capture, body and guidance", () => {
    const note = writeCaptureNote(vault, {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: () => MARKDOWN_NEUTRALIZE_MODE.off,
      body: MESSAGE,
      guidance: `Use code ${CODE} to log in`,
      provenance: { source: "telegram", sender: "42", capturedAt: "2026-08-16T12:34:56Z" },
    });
    expect(note.body).not.toContain(CODE);
    expect(note.guidance).not.toContain(CODE);
    expectStoredClean();
  });

  test("an imported transcript with recall", async () => {
    const path = transcript([MESSAGE, "Second turn about the garden plan."]);
    const before = readFileSync(path, "utf8");
    const result = await importSession(vault, path, {
      ...host(),
      now: NOW,
      recall: true,
      recallSessionId: "sign-in-session",
    });
    expect(result.recall_turns_imported).toBe(2);
    expectStoredClean();
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  test("a text filter judges the turn as it was received", async () => {
    const result = await importSession(vault, transcript([MESSAGE, "Other text."]), {
      ...host(),
      now: NOW,
      recall: true,
      recallSessionId: "sign-in-session",
      filterTextIncludes: CODE,
    });
    expect(result.filtered_turns).toBe(1);
    expect(result.recall_turns_imported).toBe(1);
    expectStoredClean();
  });

  test("a turn whose tool input nests deeper than the call stack does not stop an import", async () => {
    const depth = 50_000;
    const input = `${'{"a":['.repeat(depth)}"Your sign-in code is ${CODE}"${"]}".repeat(depth)}`;
    const path = transcript([MESSAGE, "Last turn about the garden plan."]);
    const [head, first, last] = readFileSync(path, "utf8").trimEnd().split("\n");
    const nested =
      `{"parentUuid":null,"sessionId":"sign-in-session","type":"assistant","uuid":"turn-deep",` +
      `"timestamp":"2026-08-16T10:00:00.500Z","message":{"role":"assistant","content":[` +
      `{"type":"text","text":"Working."},{"type":"tool_use","id":"t1","name":"Read","input":${input}}]}}`;
    writeFileSync(path, `${[head, first, nested, last].join("\n")}\n`);
    const result = await importSession(vault, path, {
      ...host(),
      now: NOW,
      recall: true,
      recallSessionId: "sign-in-session",
    });
    expect(result.turns_scanned).toBe(3);
    expect(result.recall_turns_imported).toBe(3);
    expectStoredClean();
  });

  test("a login link is mined as no mention and counted as refused", async () => {
    const result = await importSession(vault, transcript([MESSAGE]), {
      ...host(),
      now: NOW,
    });
    expect(result.mined_secret_refused).toBe(1);
    expect(everything(vault)).not.toContain("app.example.com");
  });

  test("a prompt a session hook receives", async () => {
    const result = await captureSessionLifecycleEvent(
      vault,
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "sign-in-session",
        prompt: `${MESSAGE}\n@osb feedback positive topic=garden principle="Keep the ${KEPT}, your code is ${CODE}"`,
      },
      host(),
    );
    expect(result.signals_created).toBe(1);
    expectStoredClean();
  });

  test("a session summary", () => {
    appendSessionSummary(vault, {
      sessionId: "sign-in-session",
      request: MESSAGE,
      decisions: [`Keep the ${KEPT}, your code is ${CODE}`],
      createdAt: NOW.toISOString(),
    });
    expectStoredClean();
  });

  test("a handoff note", () => {
    const note = writeHandoffNote(vault, {
      sessionId: "sign-in-session",
      agent: "test-agent",
      now: NOW,
      turns: [
        { turnId: "1", timestamp: NOW.toISOString(), role: "user", text: MESSAGE },
        {
          turnId: "2",
          timestamp: NOW.toISOString(),
          role: "assistant",
          text: `Done with the garden plan, 2FA code ${CODE}`,
        },
      ],
    });
    expect(note.content).toContain(KEPT);
    expectStoredClean();
  });

  test("an ingested text and an ingested table: page and archived copy", () => {
    const sources: ReadonlyArray<readonly [string, string]> = [
      ["Clips/mail.md", `${MESSAGE}\n`],
      ["Clips/mail.csv", `subject,body\nhello,"${MESSAGE}"\n`],
    ];
    for (const [name, content] of sources) {
      mkdirSync(join(vault, "Clips"), { recursive: true });
      const path = join(vault, name);
      writeFileSync(path, content);
      const result = ingestSource(
        vault,
        {
          sourcePath: name,
          summary: MESSAGE,
          extraction: { entities: [{ category: "concept", name: "Garden" }], relations: [] },
        },
        SNAPSHOT_GATE,
        {
          policy: testRulePolicy,
          readMarkdownNeutralizeMode: () => MARKDOWN_NEUTRALIZE_MODE.off,
          agent: "test-agent",
          now: NOW,
          platformDirsEnv: processDirsEnv(),
        },
      );
      const page = readFileSync(join(vault, result.summaryPath), "utf8");
      expect(page).toContain("source_archive_hash");
      // The source is the user's own file; only what is made from it is clean.
      expect(readFileSync(path, "utf8")).toBe(content);
    }
    const made = everything(join(vault, "Brain"));
    expect(made).not.toContain(CODE);
    expect(made).not.toContain(LINK_VALUE);
    expect(made).toContain(KEPT);
  });

  test("a login link in a table takes no other cell with it", () => {
    const link = `https://app.example.com/login/${LINK_VALUE}`;
    const password = "blue horse 7";
    for (const table of [
      `link;name;password;note\n${link};Ann Lee;${password};fine\n`,
      `link,docs,name,password,note\n${link},https://docs.example.com/x,Ann Lee,${password},fine\n`,
      `link,note,password,name\n${link},<private>Your login code is</private> ${CODE},${password},Ann Lee fine\n`,
    ]) {
      const bytes = new TextEncoder().encode(table);
      const note = tableNote("a.csv", bytes);
      const made = [JSON.stringify(note), archivableSourceText("a.csv", bytes)];
      for (const out of made) {
        for (const hidden of [LINK_VALUE, password, CODE]) expect(out).not.toContain(hidden);
        for (const kept of ["Ann Lee", "fine"]) expect(out).toContain(kept);
      }
    }
  });

  test("a code in a finished cell of a table whose last quote never closes", () => {
    for (const words of ["<private>Your login code</private>", "Your login code"]) {
      const table = `s,b,c,d\nx,"${words}\n${CODE}",Oslo,"open\n`;
      const archived = archivableSourceText("a.csv", new TextEncoder().encode(table));
      expect(archived).not.toContain(CODE);
      expect(archived).toContain("Oslo");
    }
  });

  test("a code whose words stand in a private region", () => {
    const text = `<private>Your login code is</private> ${CODE}, ${KEPT}`;
    const turn = { role: "user" as const, text, turnId: "t", timestamp: "2026-08-16T12:00:00Z" };
    const kept = [
      buildHandoffNote([turn], { sessionId: "s", agent: "a", now: NOW }),
      sanitizePayloadText(text, undefined),
      JSON.stringify(safeContinuityPayload({ note: text })),
    ];
    for (const out of kept) {
      expect(out).not.toContain(CODE);
      expect(out).not.toContain("Your login code");
      expect(out).toContain(KEPT);
    }
  });

  test("no digest is made from the code itself", () => {
    const extract = (code: string) =>
      extractPreCompactRecords(vault, {
        sessionId: "sign-in-session",
        turnStart: "1",
        turnEnd: "2",
        text: `Decision: Your sign-in code is ${code}`,
        dryRun: true,
      }).records.map((record) => record.payload["content_hash"]);
    expect(extract("482913")).toHaveLength(1);
    expect(extract("482913")).toEqual(extract("731946"));
    expect(hashPrompt("Your sign-in code is 482913")).toBe(
      hashPrompt("Your sign-in code is 731946"),
    );
    const report = (code: string) =>
      emitGenerationReport(
        vault,
        {
          handoff: { kind: "write_session", ref: "ws-1" },
          agent: "test-agent",
          prompt: `Your sign-in code is ${code}`,
        },
        true,
      )!.payload;
    expect(report("482913")).toEqual(report("AB12CD34"));
    const audit = (code: string) =>
      auditPostCompaction(vault, {
        sessionId: `session-${code}`,
        workspaceDir: null,
        messages: [
          { role: "user", content: `${DEFAULT_SUMMARY_MARKERS[0]} Your sign-in code is ${code}` },
        ],
      }).summaryHash;
    expect(audit("482913")).toBeString();
    expect(audit("482913")).toBe(audit("731946"));
    const checkpoint = (code: string) =>
      saveSessionCheckpoint(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        sessionId: "sign-in-session",
        agent: "test-agent",
        request: `Your sign-in code is ${code}`,
      }).deduped;
    expect(checkpoint("482913")).toBe(false);
    expect(checkpoint("731946")).toBe(true);
    // What is stored as it was given still tells two checkpoints apart.
    const withDiary = (code: string) =>
      saveSessionCheckpoint(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        sessionId: "diary-session",
        agent: "test-agent",
        diary: `Your sign-in code is ${code}`,
      });
    withDiary("482913");
    expect(() => withDiary("731946")).toThrow(IdempotencyPayloadMismatchError);
  });

  test("a cut of a long text parts no code from the words that name it", () => {
    const text = `Decision: 482913 is your sign-in code`;
    const [record] = extractPreCompactRecords(vault, {
      sessionId: "sign-in-session",
      turnStart: "1",
      turnEnd: "2",
      text,
      maxChars: "Decision: 482913 is".length,
      dryRun: true,
    }).records;
    expect(record!.payload["truncated_input"]).toBe(true);
    expect(JSON.stringify(record!.payload)).not.toContain("482913");
  });

  test("an activity row and a stored session payload", () => {
    for (const text of [
      JSON.stringify(safeContinuityPayload({ text: MESSAGE }).payload),
      sanitizePayloadText(MESSAGE, undefined),
    ]) {
      expect(text).not.toContain(CODE);
      expect(text).not.toContain(LINK_VALUE);
      expect(text).toContain(KEPT);
    }
  });
});
