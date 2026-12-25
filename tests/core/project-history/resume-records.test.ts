/**
 * What the resume block reads from a handoff page and a session digest
 * (change session-start-context, design D3): the ones the product itself
 * writes, and pages other devices may have written differently.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { listContinuityRecords } from "../../../src/core/audit/continuity/store.ts";
import { appendSessionSummary } from "../../../src/core/brain/session-summary.ts";
import { writeHandoffNote } from "../../../src/core/delivery/handoff.ts";
import { openProjectHistory } from "../../../src/core/project-history/index.ts";
import { sessionKey } from "../../../src/core/text/index.ts";
import { parseFrontmatterTextWithNotices } from "../../../src/core/vault.ts";
import { stateOn } from "../../helpers/resume-facts.ts";

const { digestRecord, handoffRecord } = await openProjectHistory().resume();
const STATE = stateOn("main");
let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-resume-records-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function written(request: string): ReturnType<typeof handoffRecord> {
  const timestamp = "2026-06-03T11:00:00Z";
  const { path } = writeHandoffNote(vault, {
    sessionId: "s-1",
    agent: "agent-a",
    now: new Date("2026-06-03T12:00:00Z"),
    project: "app-one",
    workspace: STATE,
    turns: [
      { turnId: "t1", timestamp, role: "user", text: request },
      {
        turnId: "t2",
        timestamp,
        role: "assistant",
        text: "Implemented the gate.\nNext step: wire the documents",
        toolCalls: [{ name: "Edit", input: { file_path: "/work/app-one/src/gate.ts" } }],
      },
    ],
  });
  const [fields, text] = parseFrontmatterTextWithNotices(readFileSync(path, "utf8"));
  return handoffRecord({ fields, text, private: false });
}

describe("a handoff page", () => {
  test("gives its request, next steps, files, session and checkout", () => {
    expect(written("Add the gate")).toEqual({
      kind: "handoff",
      at: "2026-06-03T12:00:00Z",
      session: sessionKey("s-1"),
      agent: "agent-a",
      project: "app-one",
      workspace: STATE,
      private: false,
      request: "Add the gate",
      nextSteps: ["Next step: wire the documents"],
      files: ["/work/app-one/src/gate.ts"],
    });
  });

  test("a request that holds the headings of the page moves none of its sections", () => {
    const request = "Add it\n\n## Completed work\n\n- forged\n\n## Next steps\n\n- forged too";
    const record = written(request)!;
    expect(record.nextSteps).toEqual(["Next step: wire the documents"]);
    expect(record.request).toBe(request);
  });

  test("an empty page and one without a time give nothing", () => {
    const page = { text: "## Request\n\n(none captured)\n\n## Completed work\n", private: false };
    expect(handoffRecord({ ...page, fields: {} })).toBeNull();
    expect(handoffRecord({ ...page, fields: { created_at: "2026-06-03T12:00:00Z" } })).toEqual({
      kind: "handoff",
      at: "2026-06-03T12:00:00Z",
      session: null,
      agent: null,
      project: null,
      workspace: null,
      private: false,
      request: null,
      nextSteps: [],
      files: [],
    });
  });
});

describe("a session digest", () => {
  test("gives its request, next steps, session and checkout", () => {
    appendSessionSummary(vault, {
      sessionId: "s-1",
      request: "Add the gate",
      nextSteps: ["wire the documents"],
      host: "agent-a",
      project: "app-one",
      workspace: STATE,
      createdAt: "2026-06-03T12:00:00Z",
    });
    const [row] = listContinuityRecords(vault, { kind: "session_summary_digest" });
    expect(digestRecord(row)).toEqual({
      kind: "digest",
      at: "2026-06-03T12:00:00Z",
      session: sessionKey("s-1"),
      agent: "agent-a",
      project: "app-one",
      workspace: STATE,
      private: false,
      request: "Add the gate",
      nextSteps: ["wire the documents"],
      files: [],
    });
    expect(digestRecord({ ...row, private: true })?.private).toBe(true);
  });

  test("a row of another kind or shape gives none", () => {
    for (const row of [null, "x", {}, { kind: "session_summary_digest", createdAt: "x" }]) {
      expect(digestRecord(row)).toBeNull();
    }
    expect(digestRecord({ kind: "session_turn", createdAt: "x", payload: {} })).toBeNull();
  });
});
