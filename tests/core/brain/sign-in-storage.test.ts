/**
 * Received text is stored without its one-time codes and login links: after
 * a capture, a transcript import, a session hook, a handoff note and an
 * ingest, no file of the vault or of this run's state holds them. The file
 * the text came from keeps its bytes.
 */
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { hashPrompt } from "../../../src/core/audit/gate-telemetry.ts";
import { safeContinuityPayload } from "../../../src/core/audit/continuity/redaction.ts";
import { DEFAULT_BRAIN_CONFIG_YAML } from "../../../src/core/brain/config-template.ts";
import { sanitizePayloadText } from "../../../src/core/brain/payload-registry.ts";
import { brainDirs } from "../../../src/core/brain/paths.ts";
import { captureSessionLifecycleEvent } from "../../../src/core/brain/session-lifecycle.ts";
import { importSession } from "../../../src/core/brain/sessions/index.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { extractPreCompactRecords } from "../../../src/core/delivery/pre-compact-extract.ts";
import { writeHandoffNote } from "../../../src/core/delivery/handoff.ts";
import { processDirsEnv, restrictToOwner } from "../../../src/core/runtime/index.ts";
import { writeCaptureNote } from "../../../src/core/sources/capture/capture-note.ts";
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

/** Nothing stored below the vault holds the code or the link, and the message is there. */
function expectStoredClean(): void {
  const text = everything(vault);
  expect(text).not.toContain(CODE);
  expect(text).not.toContain(LINK_VALUE);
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

  test("a prompt a session hook receives", async () => {
    await captureSessionLifecycleEvent(
      vault,
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "sign-in-session",
        prompt: `${MESSAGE}\n@osb feedback positive topic=garden principle="Keep the ${KEPT}, your code is ${CODE}"`,
      },
      host(),
    );
    const text = everything(vault);
    expect(text).not.toContain(CODE);
    expect(text).not.toContain(LINK_VALUE);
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
  });

  test("an activity row and a stored session payload", () => {
    for (const text of [
      JSON.stringify(safeContinuityPayload({ text: MESSAGE }).payload),
      sanitizePayloadText(MESSAGE),
    ]) {
      expect(text).not.toContain(CODE);
      expect(text).not.toContain(LINK_VALUE);
      expect(text).toContain(KEPT);
    }
  });
});
