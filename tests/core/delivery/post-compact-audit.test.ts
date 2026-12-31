import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { brainPinnedPath } from "../../../src/core/brain/paths.ts";
import { listContinuityRecords } from "../../../src/core/audit/continuity/store.ts";
import {
  auditPostCompaction,
  DEFAULT_SUMMARY_MARKERS,
  deriveProbes,
  detectCompaction,
  REASSERT_HEADER,
} from "../../../src/core/delivery/post-compact-audit.ts";
import {
  appendPinnedContext,
  readPinnedContext,
  writePinnedContext,
} from "../../../src/core/delivery/pinned-project.ts";
import { recordsOfKind, repository, writeSharedNote } from "../../helpers/pinned-note.ts";
import { makeLaneEnv, type LaneEnv, type LaneMode } from "../lanes/fixtures/lane-env.ts";

let lane: LaneEnv;
let vault: string;
let workspaceDir: string;

function start(mode: LaneMode): void {
  lane?.cleanup();
  lane = makeLaneEnv(mode, "o2b-post-compact-audit-");
  vault = lane.vault;
  workspaceDir = repository(join(lane.env.parent, "work", "alpha"));
}
beforeEach(() => start("store"));
afterEach(() => lane.cleanup());

const note = () => readPinnedContext({ vault, workspaceDir });
const pinHere = (content: string, expiresInDays?: number) =>
  writePinnedContext({ vault, workspaceDir }, content, { expiresInDays });
const noteKinds = (...kinds: string[]) =>
  (["shared", "private"] as const).flatMap((partition) =>
    recordsOfKind(lane.env.storeRoot, partition, ...kinds),
  );

// A conversation where the "deployment freeze" anchor was demoted into the
// compaction summary, while the "telemetry opt-in" anchor is still alive in
// the active region.
function driftedConversation() {
  return [
    {
      role: "system",
      content:
        "[CONTEXT SUMMARY]: Earlier the operator imposed a deployment freeze " +
        "window over the holidays and we discussed staffing.",
    },
    { role: "user", content: "Remember telemetry stays opt-in for every preset." },
    { role: "assistant", content: "Understood — telemetry remains opt-in across presets." },
  ];
}

describe("detectCompaction", () => {
  test("splits the summary block from the active region", () => {
    const split = detectCompaction(driftedConversation());
    expect(split).not.toBeNull();
    expect(split!.summaryBody).toContain("deployment freeze");
    expect(split!.activeRegion).toContain("telemetry");
    expect(split!.activeRegion).not.toContain("deployment freeze");
  });

  test("returns null with no compaction marker", () => {
    expect(detectCompaction([{ content: "just a normal turn" }])).toBeNull();
    expect(detectCompaction([])).toBeNull();
  });

  test("matches the Unicode and ASCII fallback markers", () => {
    expect(detectCompaction([{ content: "⟦CONTEXT-SUMMARY⟧ folded" }])).not.toBeNull();
    expect(detectCompaction([{ content: "[[CONTEXT-SUMMARY]] folded" }])).not.toBeNull();
  });
});

describe("deriveProbes", () => {
  test("derives locale-agnostic length-based probes, no stopword list", () => {
    expect(deriveProbes("Keep telemetry opt-in for presets")).toContain("telemetry");
    expect(deriveProbes("Keep telemetry opt-in for presets")).toContain("presets");
    // Non-English text still yields probes (no English-only filtering).
    expect(deriveProbes("conserver la télémétrie activée").length).toBeGreaterThan(0);
  });
});

describe("auditPostCompaction", () => {
  test("re-asserts the drifted anchor and leaves the survivor untouched", () => {
    pinHere(
      ["- Maintain the deployment freeze window.", "- Keep telemetry opt-in for presets."].join(
        "\n",
      ),
    );

    const result = auditPostCompaction(vault, {
      workspaceDir,
      sessionId: "session-a",
      messages: driftedConversation(),
      createdAt: "2026-06-24T12:00:00.000Z",
    });

    expect(result.compactionDetected).toBe(true);
    expect(result.alreadyAudited).toBe(false);
    expect(result.drifted).toHaveLength(1);
    expect(result.drifted[0]).toContain("deployment freeze");
    expect(result.survived).toBe(1);
    expect(result.reasserted).toBe(true);
    expect(result.reminderBlock).toContain("deployment freeze");
    // The survivor is NOT in the reminder block — survivors cost zero tokens.
    expect(result.reminderBlock).not.toContain("telemetry");

    const pinned = note().content;
    expect(pinned).toContain(REASSERT_HEADER);
    expect(pinned).toContain("Maintain the deployment freeze window.");
  });

  test("an anchor with a one-time code is looked for as it was written and shown without the code", () => {
    pinHere("- Use OTP: 482913");
    const audit = (sessionId: string, summary: string, active: string) =>
      auditPostCompaction(vault, {
        workspaceDir,
        sessionId,
        messages: [{ content: `${DEFAULT_SUMMARY_MARKERS[0]} ${summary}` }, { content: active }],
        reassert: false,
      });
    const kept = audit("session-kept", "folded", "Use OTP: 482913");
    expect([kept.survived, kept.drifted.length, kept.absent]).toEqual([1, 0, 0]);
    // Another code beside the same words is another anchor.
    const other = audit("session-other", "folded", "Use OTP: 731946");
    expect([other.survived, other.drifted.length, other.absent]).toEqual([0, 0, 1]);
    const drifted = audit("session-drifted", "Use OTP: 482913", "on we go");
    expect(drifted.drifted).toHaveLength(1);
    expect(drifted.reminderBlock).not.toContain("482913");
    expect(JSON.stringify(listContinuityRecords(vault))).not.toContain("482913");
  });

  test("two anchors that differ only in their code are looked for one by one", () => {
    pinHere("- Use OTP: 482913\n- Use OTP: 731946");
    const audit = (sessionId: string, summary: string, active: string) =>
      auditPostCompaction(vault, {
        workspaceDir,
        sessionId,
        messages: [{ content: `${DEFAULT_SUMMARY_MARKERS[0]} ${summary}` }, { content: active }],
        reassert: false,
      });
    const second = audit("session-second", "folded", "Use OTP: 731946");
    expect([second.survived, second.absent]).toEqual([1, 1]);
    // Both are lost to the summary, and the reminder names the cleaned line once.
    const both = audit("session-both", "Use OTP: 482913 Use OTP: 731946", "on we go");
    expect(both.drifted).toHaveLength(1);
  });

  test("records a post_compact_audit continuity record idempotently per summary", () => {
    pinHere("- Maintain the deployment freeze window.");
    const input = {
      workspaceDir,
      sessionId: "session-b",
      messages: driftedConversation(),
      createdAt: "2026-06-24T12:00:00.000Z",
    };

    const first = auditPostCompaction(vault, input);
    expect(first.record).not.toBeNull();
    expect(first.alreadyAudited).toBe(false);

    const second = auditPostCompaction(vault, input);
    expect(second.alreadyAudited).toBe(true);
    expect(second.reasserted).toBe(false);
    expect(second.record).toBeNull();

    expect(listContinuityRecords(vault, { kind: "post_compact_audit" })).toHaveLength(1);
  });

  test("does not re-assert when reassert is false (dry run)", () => {
    pinHere("- Maintain the deployment freeze window.");
    const result = auditPostCompaction(vault, {
      workspaceDir,
      sessionId: "session-dry",
      messages: driftedConversation(),
      reassert: false,
      createdAt: "2026-06-24T12:00:00.000Z",
    });
    expect(result.drifted).toHaveLength(1);
    expect(result.reminderBlock).not.toBeNull();
    expect(result.reasserted).toBe(false);
    expect(note().content).not.toContain(REASSERT_HEADER);
  });

  test("no compaction marker is a zero-cost no-op", () => {
    pinHere("- Maintain the deployment freeze window.");
    const result = auditPostCompaction(vault, {
      workspaceDir,
      sessionId: "session-none",
      messages: [{ content: "no summary here" }],
    });
    expect(result.compactionDetected).toBe(false);
    expect(result.reasserted).toBe(false);
    expect(result.record).toBeNull();
    expect(listContinuityRecords(vault, { kind: "post_compact_audit" })).toHaveLength(0);
  });

  test("fail-open on a malformed conversation, still bounded", () => {
    const result = auditPostCompaction(vault, {
      workspaceDir,
      sessionId: "session-bad",
      messages: undefined as unknown as never,
    });
    expect(result.compactionDetected).toBe(false);
    expect(result.errors).toEqual([]);
    expect(result.reasserted).toBe(false);
    expect(result.record).toBeNull();
  });

  test("audits static anchors alongside dynamic pins", () => {
    // No pinned content; the drifted anchor is supplied as a static
    // (config-reseeded) anchor.
    const result = auditPostCompaction(vault, {
      workspaceDir,
      sessionId: "session-static",
      staticAnchors: ["Maintain the deployment freeze window."],
      messages: driftedConversation(),
      createdAt: "2026-06-24T12:00:00.000Z",
    });
    expect(result.drifted).toHaveLength(1);
    expect(result.anchors[0]!.source).toBe("static");
  });
});

describe("whose note the audit reads and extends", () => {
  const audit = (sessionId: string, folder: string | null, staticAnchors: string[] = []) =>
    auditPostCompaction(vault, {
      sessionId,
      workspaceDir: folder,
      staticAnchors,
      messages: driftedConversation(),
    });
  const FREEZE = "Maintain the deployment freeze window.";

  test("the reminder is added to the project's note and its end date is kept", () => {
    const { expiresAt } = pinHere(`- ${FREEZE}`, 3);
    expect(audit("session-kept-date", workspaceDir).reasserted).toBe(true);
    expect(note().content).toContain(REASSERT_HEADER);
    expect(note().expiresAt).toBe(expiresAt!);
    // A session's own append sets the date anew.
    appendPinnedContext({ vault, workspaceDir }, "more");
    expect(note().expiresAt).not.toBe(expiresAt!);
    expect(noteKinds("pinned-set", "pinned-clear")).toEqual([]);
  });

  test("another project, no project and no known folder check the fixed anchors alone", () => {
    pinHere(`- ${FREEZE}`);
    writeSharedNote(lane.env.storeRoot, "- Telemetry deployment freeze window holidays", {
      partition: "private",
    });
    const held = noteKinds("pinned-project-set", "pinned-set").length;
    const beta = repository(join(lane.env.parent, "work", "beta"));
    for (const folder of [beta, lane.env.parent, null]) {
      const none = audit(`session-none-${folder}`, folder);
      expect([none.anchors.length, none.reasserted, none.errors.length]).toEqual([0, false, 0]);
      const fixed = audit(`session-fixed-${folder}`, folder, [FREEZE]);
      expect(fixed.drifted).toEqual([FREEZE]);
      expect(fixed.reminderBlock).toContain(FREEZE);
      expect(fixed.reasserted).toBe(false);
    }
    expect(noteKinds("pinned-project-set", "pinned-set", "pinned-clear")).toHaveLength(held);
  });

  test("an ended note is neither checked nor written again", () => {
    pinHere(`- ${FREEZE}`, 1);
    const realNow = Date.now;
    Date.now = () => realNow() + 2 * 24 * 60 * 60 * 1000;
    try {
      const ended = audit("session-ended", workspaceDir);
      expect([ended.anchors.length, ended.reasserted]).toEqual([0, false]);
      expect(note()).toMatchObject({ content: `- ${FREEZE}`, ended: true });
    } finally {
      Date.now = realNow;
    }
  });

  test("a machine not on the store writes no note and leaves its file", () => {
    start("legacy");
    writeFileSync(brainPinnedPath(vault), `- ${FREEZE}\n`);
    const off = audit("session-legacy", workspaceDir, [FREEZE]);
    expect(off.anchors.map((anchor) => anchor.source)).toEqual(["static"]);
    expect([off.reasserted, off.errors.length]).toEqual([false, 0]);
    expect(readFileSync(brainPinnedPath(vault), "utf8")).toBe(`- ${FREEZE}\n`);
    expect(noteKinds("pinned-project-set", "pinned-set")).toEqual([]);
  });
});
