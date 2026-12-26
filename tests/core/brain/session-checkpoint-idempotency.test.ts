/**
 * CR #127.6: `host` and `sourceTurnIds` are written to disk by
 * `saveSessionCheckpoint`, so a retry with the SAME session id but DIFFERENT
 * provenance must raise `IdempotencyPayloadMismatchError` rather than silently
 * deduping. They must therefore be part of the checkpoint content hash.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { readDeviceId } from "../../../src/core/config.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { saveSessionCheckpoint } from "../../../src/core/brain/session-checkpoint.ts";
import {
  computePayloadHash,
  IdempotencyPayloadMismatchError,
  lookupKey,
  rememberKey,
} from "../../../src/core/brain/idempotency-ledger.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { wordsOutsideLatin } from "../../helpers/unicode-samples.ts";

let vault: string;
beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-checkpoint-idem-"));
  // A legacy Brain/ tree: an unswitched machine (a vault without one is store-only).
  mkdirSync(join(vault, "Brain"), { recursive: true });
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

const base = {
  sessionId: "sess-1",
  agent: "tester",
  request: "wire the thing",
  createdAt: "2026-06-01T00:00:00Z",
};

describe("saveSessionCheckpoint idempotency covers provenance (CR #127.6)", () => {
  test("same session id + same payload dedupes", () => {
    const first = saveSessionCheckpoint(vault, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      ...base,
      host: "claude",
    });
    const second = saveSessionCheckpoint(vault, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      ...base,
      host: "claude",
    });
    expect(second.deduped).toBe(true);
    expect(first.sessionId).toBe("sess-1");
  });

  test("same session id + different host throws", () => {
    saveSessionCheckpoint(vault, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      ...base,
      host: "claude",
    });
    expect(() =>
      saveSessionCheckpoint(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        ...base,
        host: "codex",
      }),
    ).toThrow(IdempotencyPayloadMismatchError);
  });

  test("same session id + different sourceTurnIds throws", () => {
    saveSessionCheckpoint(vault, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      ...base,
      sourceTurnIds: ["t1", "t2"],
    });
    expect(() =>
      saveSessionCheckpoint(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        ...base,
        sourceTurnIds: ["t1", "t3"],
      }),
    ).toThrow(IdempotencyPayloadMismatchError);
  });
});

describe("a checkpoint saved before one-time codes were taken out of its digest", () => {
  test("the same retry dedupes, another code is a mismatch, and no digest of a code is written", () => {
    const save = (code: string) =>
      saveSessionCheckpoint(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        ...base,
        request: `Your sign-in code is ${code}`,
      });
    const digestOf = (code: string) =>
      computePayloadHash({
        session_id: base.sessionId,
        signals: [],
        request: `Your sign-in code is ${code}`,
      });
    const key = `checkpoint:${base.sessionId}`;
    rememberKey(vault, {
      key,
      contentHash: digestOf("482913"),
      createdAt: base.createdAt,
      ref: { signals: [], summary: { id: "sum-1" }, diaryWritten: false },
    });

    const retry = save("482913");
    expect([retry.deduped, retry.summary]).toEqual([true, { id: "sum-1" }]);
    let refusal: unknown;
    try {
      save("731946");
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(IdempotencyPayloadMismatchError);
    expect(JSON.stringify([refusal, String(refusal)])).not.toContain(digestOf("731946"));

    // A new checkpoint keeps the digest without the code only.
    rmSync(join(vault, "Brain"), { recursive: true, force: true });
    mkdirSync(join(vault, "Brain"), { recursive: true });
    expect(save("482913").deduped).toBe(false);
    expect(lookupKey(vault, key)!.contentHash).not.toBe(digestOf("482913"));
  });
});

describe("checkpoint signals of non-Latin topics", () => {
  // The signal's slug only names its file (the dream pass groups signals by
  // topic); the Latin-only slug made a topic of caseless letters outside
  // the Latin script `unnamed-<hash>`.
  test("the signal file keeps the topic's words, and a replay still dedupes", () => {
    const caselessWords = wordsOutsideLatin(3, 4, "caseless");
    const [ideographWord = ""] = wordsOutsideLatin(1, 5, "ideograph");
    const input = {
      ...base,
      signals: [
        {
          topic: caselessWords.join(" "),
          signal: "positive" as const,
          principle: "Never use exclamation marks in technical docs",
        },
        {
          topic: ideographWord,
          signal: "positive" as const,
          principle: "Never use exclamation marks in translated docs",
        },
      ],
    };
    const first = saveSessionCheckpoint(vault, {
      policy: testRulePolicy,
      ...input,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    expect(first.signals.map((s) => s.id.replace(/^sig-\d{4}-\d{2}-\d{2}-/u, ""))).toEqual([
      caselessWords.join("-"),
      ideographWord,
    ]);
    expect(
      saveSessionCheckpoint(vault, {
        policy: testRulePolicy,
        ...input,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
      }).deduped,
    ).toBe(true);
  });
});

/** A board step that names a card per next step, as the tool's does; its titles carry a marker. */
const step = (steps: ReadonlyArray<string>) => ({
  results: steps.map((title, item) => ({
    item,
    title: `${title} zqboardzq`,
    result: "created",
    identity: `c-0000000${item}`,
  })),
});

describe("the board step never enters the receipt (task-board WP9 9.2; closing review part 2 findings 2 and 9)", () => {
  test("after a checkpoint with next steps, the ledger's record of its key names no card identity, title or count", () => {
    const first = saveSessionCheckpoint(vault, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      ...base,
      nextSteps: ["Ship the beta"],
      boardStep: step,
    });
    expect(first.board).toEqual(step(["Ship the beta"]));
    const said = JSON.stringify(lookupKey(vault, "checkpoint:sess-1"));
    expect(said).not.toContain("c-00000000");
    expect(said).not.toContain("results");
    expect(said).not.toContain("board");
    // No title the board step answered (ruling 10 on the review of WP9).
    expect(said).not.toContain("zqboardzq");
    // The retry is answered early: the board step does not run, and its answer has no board part.
    let ran = 0;
    const retry = saveSessionCheckpoint(vault, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      ...base,
      nextSteps: ["Ship the beta"],
      boardStep: (steps) => {
        ran += 1;
        return step(steps);
      },
    });
    expect([retry.deduped, retry.board, ran]).toEqual([true, undefined, 0]);
  });

  test("a board step that lacks an operation of its caller is refused by name", () => {
    expect(() =>
      saveSessionCheckpoint(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        ...base,
        nextSteps: ["Ship the beta"],
        boardStep: () => {
          throw new MissingOperationError("the board step requires openWriter");
        },
      }),
    ).toThrow(MissingOperationError);
  });

  test("a board step that throws changes neither the status, the key nor the summary", () => {
    const failing = saveSessionCheckpoint(vault, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      ...base,
      nextSteps: ["Ship the beta"],
      boardStep: () => {
        throw new Error("the board folder cannot be written zqfailedzq");
      },
    });
    expect([failing.status, failing.summary === null, failing.board]).toEqual([
      "ok",
      false,
      { failed: "the board folder cannot be written zqfailedzq" },
    ]);
    expect(lookupKey(vault, "checkpoint:sess-1")).not.toBeNull();
    // The failed message is in the answer only, never in the ledger (ruling 9 on the review of WP9).
    expect(JSON.stringify(lookupKey(vault, "checkpoint:sess-1"))).not.toContain("zqfailedzq");
    expect(
      saveSessionCheckpoint(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        ...base,
        nextSteps: ["Ship the beta"],
      }).deduped,
    ).toBe(true);
  });
});
