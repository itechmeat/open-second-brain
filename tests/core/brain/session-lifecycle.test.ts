import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../../src/core/brain/init.ts";
import { parseSignal } from "../../../src/core/brain/signal.ts";
import { captureSessionLifecycleEvent } from "../../../src/core/brain/session-lifecycle.ts";
import { configuredBoardStore } from "../../../src/core/board/read.ts";
import { readSessionPaths, sessionPathsPath } from "../../../src/core/board/session-paths.ts";
import { dropPrivateIdentity, handle } from "../board/fixtures/html-publish.ts";
import { useUnshardedLegacyLog } from "../../helpers/device-id.ts";
import { switchDevice } from "./store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

// The legacy day log and ledgers are read under their un-sharded names.
useUnshardedLegacyLog();

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-session-lifecycle-"));
  bootstrapBrain(vault);
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  env?.cleanup();
  env = undefined;
});

let env: StoreEnv | undefined;

/** The payload a hook is handed with the transcript path of `session`. */
function handed(session: string, transcriptPath: string) {
  return {
    hook_event_name: "UserPromptSubmit",
    session_id: session,
    prompt: "a plain sentence with no marker in it",
    transcript_path: transcriptPath,
  };
}

/** A store environment this machine switched to, so its store holds `private`; its store id. */
function switchedEnv(prefix: string) {
  const e = (env = makeStoreEnv(prefix));
  switchDevice(e.storeRoot);
  const store = configuredBoardStore()!;
  return { e, store, storeId: store.storeId };
}

describe("captureSessionLifecycleEvent", () => {
  test("writes prompt markers immediately and dedupes repeats", async () => {
    const payload = {
      hook_event_name: "UserPromptSubmit",
      session_id: "session-1",
      prompt: '@osb feedback positive topic=lifecycle principle="capture prompt markers"',
    };

    const first = await captureSessionLifecycleEvent(vault, payload, {
      agent: "tester",
      now: new Date("2026-05-30T10:00:00Z"),
    });
    const second = await captureSessionLifecycleEvent(vault, payload, {
      agent: "tester",
      now: new Date("2026-05-30T10:00:01Z"),
    });

    expect(first.event).toBe("UserPromptSubmit");
    expect(first.signals_created).toBe(1);
    expect(first.signals_deduped).toBe(0);
    expect(first.audit_path).toContain("session-lifecycle");
    expect(first.log_path).toContain(join("Brain", "log", "2026-05-30.md"));
    expect(second.signals_created).toBe(0);
    expect(second.signals_deduped).toBe(1);

    const signalFiles = readdirSync(join(vault, "Brain", "inbox")).filter((name) =>
      name.endsWith(".md"),
    );
    expect(signalFiles).toHaveLength(1);
    const signal = parseSignal(join(vault, "Brain", "inbox", signalFiles[0]!));
    expect(signal.topic).toBe("lifecycle");
    expect(signal.source_type).toBe("session");
    expect(signal.session_ref).toBe("session:session-1#UserPromptSubmit");
  });

  test("captures only feedback markers, ignoring loop and set kinds", async () => {
    const result = await captureSessionLifecycleEvent(
      vault,
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "session-kinds",
        prompt: [
          "@osb feedback positive topic=only-feedback principle=p",
          "@osb loop follow up on vendor id=vendor",
          "@osb set note=Roadmap field=completion value=65",
        ].join("\n"),
      },
      { agent: "tester", now: new Date("2026-05-30T10:20:00Z") },
    );
    expect(result.signals_created).toBe(1);
    const signalFiles = readdirSync(join(vault, "Brain", "inbox")).filter((name) =>
      name.endsWith(".md"),
    );
    expect(signalFiles).toHaveLength(1);
    const signal = parseSignal(join(vault, "Brain", "inbox", signalFiles[0]!));
    expect(signal.topic).toBe("only-feedback");
  });

  test("replays brain_feedback tool input through the same signal boundary", async () => {
    const result = await captureSessionLifecycleEvent(
      vault,
      {
        hook_event_name: "PostToolUse",
        session_id: "session-2",
        tool_name: "brain_feedback",
        tool_input: {
          topic: "tool-feedback",
          signal: "negative",
          principle: "capture feedback tool calls",
          raw: "from hook payload",
        },
      },
      { agent: "tester", now: new Date("2026-05-30T10:05:00Z") },
    );

    expect(result.signals_created).toBe(1);
    expect(result.tool_replays).toBe(1);
  });

  test("records malformed payloads without throwing", async () => {
    const result = await captureSessionLifecycleEvent(vault, null, {
      agent: "tester",
      now: new Date("2026-05-30T10:10:00Z"),
    });

    expect(result.event).toBe("unknown");
    expect(result.malformed).toBe(1);
    expect(result.signals_created).toBe(0);
    expect(result.audit_path).toContain("session-lifecycle");
  });

  test.each(["SessionStart", "Stop", "SessionEnd"])(
    "records %s as lifecycle-only observation",
    async (event) => {
      const result = await captureSessionLifecycleEvent(
        vault,
        { hook_event_name: event, session_id: "session-lifecycle-only" },
        { agent: "tester", now: new Date("2026-05-30T10:15:00Z") },
      );

      expect(result.event).toBe(event);
      expect(result.signals_created).toBe(0);
      expect(result.signals_deduped).toBe(0);
      expect(result.log_path).toContain(join("Brain", "log", "2026-05-30.md"));
    },
  );
});

describe("the transcript path a hook was handed (session-log-profiles D5)", () => {
  const S = "/srv/claude/projects/p/s.jsonl";
  const NOW = new Date("2026-06-02T10:00:00Z");

  test("an event with a session id and an absolute transcript path writes the entry, stamped at the event", async () => {
    const { e, storeId } = switchedEnv("o2b-lifecycle-paths-");
    const result = await captureSessionLifecycleEvent(e.vault, handed("s", S), {
      agent: "tester",
      now: NOW,
    });
    expect(result.event).toBe("UserPromptSubmit");
    expect(result.signals_created).toBe(0);
    expect(readSessionPaths(storeId)).toEqual({
      sessions: { s: { path: S, at: "2026-06-02T10:00:00Z" } },
    });
  });

  test("the same path an hour later writes nothing; a second absolute path replaces it", async () => {
    const { e, storeId } = switchedEnv("o2b-lifecycle-paths-hour-");
    await captureSessionLifecycleEvent(e.vault, handed("s", S), { agent: "tester", now: NOW });
    const file = sessionPathsPath(storeId);
    const before = readFileSync(file);
    await captureSessionLifecycleEvent(e.vault, handed("s", S), {
      agent: "tester",
      now: new Date(NOW.getTime() + 60 * 60_000),
    });
    expect(readFileSync(file)).toEqual(before);
    const other = "/srv/claude/projects/p/s-2.jsonl";
    await captureSessionLifecycleEvent(e.vault, handed("s", other), {
      agent: "tester",
      now: new Date(NOW.getTime() + 2 * 60 * 60_000),
    });
    expect(readSessionPaths(storeId).sessions["s"]).toEqual({
      path: other,
      at: "2026-06-02T12:00:00Z",
    });
  });

  test("a relative path, a dry run and a shared-only store write nothing", async () => {
    const { e, storeId } = switchedEnv("o2b-lifecycle-paths-none-");
    const plain = { ...handed("rel", "projects/p/rel.jsonl") };
    await captureSessionLifecycleEvent(e.vault, plain, { agent: "tester", now: NOW });
    await captureSessionLifecycleEvent(e.vault, handed("dry", S), {
      agent: "tester",
      now: NOW,
      dryRun: true,
    });
    expect(existsSync(sessionPathsPath(storeId))).toBe(false);
    env!.cleanup();
    const shared = (env = makeStoreEnv("o2b-lifecycle-paths-shared-", { partitions: ["shared"] }));
    const result = await captureSessionLifecycleEvent(shared.vault, handed("shared", S), {
      agent: "tester",
      now: NOW,
    });
    expect(result.event).toBe("UserPromptSubmit");
    expect(Object.keys(readSessionPaths(handle(shared.storeRoot).storeId).sessions)).toEqual([]);
  });

  test("a dream session writes nothing", async () => {
    const { e, storeId } = switchedEnv("o2b-lifecycle-paths-dream-");
    const previous = process.env["OPEN_SECOND_BRAIN_DREAM_RUN"];
    process.env["OPEN_SECOND_BRAIN_DREAM_RUN"] = "1";
    try {
      const result = await captureSessionLifecycleEvent(e.vault, handed("dream", S), {
        agent: "tester",
        now: NOW,
      });
      expect(result.boundary_decision).toBe("ignore");
    } finally {
      if (previous === undefined) delete process.env["OPEN_SECOND_BRAIN_DREAM_RUN"];
      else process.env["OPEN_SECOND_BRAIN_DREAM_RUN"] = previous;
    }
    expect(existsSync(sessionPathsPath(storeId))).toBe(false);
  });

  test("a store whose private partition is lost still answers the event with its counters and writes nothing", async () => {
    const { e, storeId } = switchedEnv("o2b-lifecycle-paths-lost-");
    dropPrivateIdentity(e.storeRoot);
    const result = await captureSessionLifecycleEvent(e.vault, handed("lost", S), {
      agent: "tester",
      now: NOW,
    });
    expect(result.event).toBe("UserPromptSubmit");
    expect(result.signals_created).toBe(0);
    expect(result.signals_deduped).toBe(0);
    expect(result.tool_replays).toBe(0);
    expect(existsSync(sessionPathsPath(storeId))).toBe(false);
  });
});
