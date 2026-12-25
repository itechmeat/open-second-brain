/**
 * Each part of a session event whose write the place refuses, captured as
 * the outbox captures it (`session-lifecycle.ts` with `eventId`): the result
 * says so, no lifecycle line is written, and the repeat completes the event.
 * A refusal that will not pass is thrown, so that the outbox counts it.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

import * as log from "../../../src/core/brain/log.ts";
import { brainConfigPath } from "../../../src/core/brain/paths.ts";
import { openClaims } from "../../../src/core/claims/index.ts";
import * as handoff from "../../../src/core/delivery/handoff.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { StoreWriteError } from "../../../src/core/store/store-write.ts";
import {
  sessionPathsLockTarget,
  sessionPathsPath,
} from "../../../src/core/store/session-paths-clear.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import type { StoreEnv } from "../store/fixtures/store-env.ts";
import {
  capture,
  lineIds,
  logLines,
  MACHINES,
  signals,
  transcript,
  type EventOptions,
} from "./fixtures/event-capture.ts";
import { bindFocus, hasFocus } from "./fixtures/event-focus.ts";

let env: StoreEnv | undefined;
const undo: Array<() => void> = [];
const restoreAll = (): void => {
  for (const step of undo.splice(0).toReversed()) step();
};

afterEach(() => {
  restoreAll();
  env?.cleanup();
  env = undefined;
});

const now = new Date("2026-10-14T12:00:00Z");
const full = (): Error =>
  Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
/** What each machine throws for a full disk. */
const REFUSAL = {
  store: () => new StoreWriteError("store-error", "refused", { cause: full() }),
  vault: full,
} as const;
/** What will not pass by itself: the store is not there, a file stands where a folder should. */
const LASTING = {
  store: () => new StoreWriteError("no-store", "no brain store"),
  vault: () => Object.assign(new Error("ENOTDIR: not a directory"), { code: "ENOTDIR" }),
} as const;

type Refuse = (error: () => Error) => EventOptions;

/** The log refuses the events of one kind. */
const refuseLog =
  (kind: string): Refuse =>
  (error) => {
    const append = log.appendLogEvent;
    const spy = spyOn(log, "appendLogEvent").mockImplementation((vault, event, options) => {
      if (event.eventType !== kind) return append(vault, event, options);
      throw error();
    });
    undo.push(() => spy.mockRestore());
    return {};
  };

/** Every signal write is refused, that of a marker and that of a fact. */
const refuseSignals: Refuse = (error) => ({
  policy: {
    ...testRulePolicy,
    loadPermissionsDocumentFor: () => {
      throw error();
    },
  },
});

const event = (name: string, more: object = {}) => ({
  hook_event_name: name,
  session_id: "s",
  ...more,
});

interface Part {
  readonly payload: (env: StoreEnv) => Record<string, unknown>;
  readonly refuse: Refuse;
  readonly prepare?: (env: StoreEnv) => void;
  /** What the event leaves once nothing is refused. */
  readonly whole: (env: StoreEnv) => void;
}

const URL_PROMPT = "see https://example.com/guide for it";
const MARKER = '@o2b feedback positive topic=tabs principle="Use tabs"';

const PARTS: Readonly<Record<string, Part>> = {
  "the signal of a marker": {
    payload: () => event("UserPromptSubmit", { prompt: MARKER }),
    refuse: refuseSignals,
    whole: (e) => expect(signals(e)).toEqual(["tabs Use tabs active"]),
  },
  "the signal of a replayed call": {
    payload: () =>
      event("PostToolUse", {
        tool_name: "brain_feedback",
        tool_input: { topic: "tabs", signal: "positive", principle: "Use tabs" },
      }),
    refuse: refuseSignals,
    whole: (e) => expect(signals(e)).toEqual(["tabs Use tabs active"]),
  },
  "a fact": {
    payload: () => event("UserPromptSubmit", { prompt: URL_PROMPT }),
    refuse: refuseSignals,
    whole: (e) => expect(signals(e)).toEqual(["fact-url https://example.com/guide active"]),
  },
  "the line of a skipped fact": {
    payload: () => event("UserPromptSubmit", { prompt: "coverage is 80% now" }),
    refuse: refuseLog("durability-skip"),
    whole: (e) => expect(logLines(e, "durability-skip").length).toBe(1),
  },
  "a turn of an interrupted session": {
    payload: (e) =>
      event("SessionEnd", { interrupted: true, transcript_path: transcript(e, "s", [MARKER]) }),
    refuse: refuseSignals,
    whole: (e) => expect(signals(e)).toEqual(["tabs Use tabs active"]),
  },
  "the handoff note": {
    payload: (e) => event("SessionEnd", { transcript_path: transcript(e, "s", ["Ship it."]) }),
    prepare: (e) => {
      appendFileSync(e.configPath, 'session_handoff: "true"\n');
    },
    refuse: (error) => {
      const spy = spyOn(handoff, "writeHandoffNote").mockImplementation(() => {
        throw error();
      });
      undo.push(() => spy.mockRestore());
      return {};
    },
    whole: () => {},
  },
  "the end of the focus": {
    payload: () => event("SessionEnd"),
    prepare: (e) => bindFocus(e, "s"),
    // The focus is found through the search settings, whose reads fail here.
    refuse: (error) => ({
      searchOperations: new Proxy({} as NonNullable<EventOptions["searchOperations"]>, {
        get: () => {
          throw error();
        },
      }),
    }),
    whole: (e) => expect(hasFocus(e, "s")).toBe(false),
  },
  "the lifecycle line": {
    payload: () => event("SessionStart"),
    refuse: refuseLog("session-lifecycle"),
    whole: () => {},
  },
};

for (const [machine, make] of Object.entries(MACHINES)) {
  const kind = machine as keyof typeof REFUSAL;
  describe(`a refused part of an event on a ${machine} machine`, () => {
    for (const [name, part] of Object.entries(PARTS)) {
      test(`${name}: refused twice, then stored once`, async () => {
        const e = (env = make());
        part.prepare?.(e);
        const payload = part.payload(e);
        const more = part.refuse(REFUSAL[kind]);
        for (let i = 0; i < 2; i += 1) {
          const result = await capture(e, payload, { eventId: "a", now, ...more });
          expect(result).toMatchObject({ refused: true, line: "none" });
          expect(result).not.toHaveProperty("audit_path");
          expect(lineIds(e)).toEqual([]);
        }
        restoreAll();
        const last = await capture(e, payload, { eventId: "a", now });
        expect(last).toMatchObject({ refused: false, line: "written" });
        expect(lineIds(e)).toEqual([`a: ${payload["hook_event_name"]}`]);
        part.whole(e);
      });

      test(`${name}: a refusal that will not pass is thrown and leaves no line`, async () => {
        const e = (env = make());
        part.prepare?.(e);
        const payload = part.payload(e);
        const more = part.refuse(LASTING[kind]);
        const attempt = capture(e, payload, { eventId: "a", now, ...more });
        await expect(attempt).rejects.toThrow(LASTING[kind]().message);
        restoreAll();
        expect(lineIds(e)).toEqual([]);
      });
    }
  });
}

test("a line whose entry stands is written, though its day page failed", async () => {
  const e = (env = MACHINES.vault());
  const append = log.appendLogEvent;
  const spy = spyOn(log, "appendLogEvent").mockImplementation((vault, entry, options) => {
    append(vault, entry, options);
    throw Object.assign(full(), { entryLogged: true });
  });
  undo.push(() => spy.mockRestore());
  const result = await capture(e, event("SessionStart"), { eventId: "a", now });
  expect(result).toMatchObject({ refused: false, line: "written" });
  restoreAll();
  expect(lineIds(e)).toEqual(["a: SessionStart"]);
});

test("a withheld capture whose line is refused holds the event", async () => {
  const e = (env = MACHINES.vault());
  const settings = brainConfigPath(e.vault);
  appendFileSync(settings, "\nguardrails:\n  ambient_writeback: false\n");
  expect(readFileSync(settings, "utf8")).toContain("ambient_writeback: false");
  const payload = event("UserPromptSubmit", { prompt: URL_PROMPT });
  refuseLog("ambient-withheld")(full);
  expect(await capture(e, payload, { eventId: "a", now })).toMatchObject({ refused: true });
  restoreAll();
  expect(await capture(e, payload, { eventId: "a", now })).toMatchObject({ line: "written" });
  expect(logLines(e, "ambient-withheld").length).toBe(1);
  expect(signals(e)).toEqual([]);
});

test("behind a refused marker no other line of the same message is written", async () => {
  const e = (env = MACHINES.vault());
  appendFileSync(brainConfigPath(e.vault), "\nguardrails:\n  ambient_writeback: false\n");
  const said = `${MARKER}\n${URL_PROMPT}`;
  const refused = refuseSignals(REFUSAL.vault);
  for (const payload of [
    event("UserPromptSubmit", { prompt: said }),
    event("SessionEnd", { interrupted: true, transcript_path: transcript(e, "s", [said]) }),
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one event after the other
    const result = await capture(e, payload, { eventId: "a", now, ...refused });
    expect(result).toMatchObject({ refused: true });
    expect([payload["hook_event_name"], logLines(e, "ambient-withheld")]).toEqual([
      payload["hook_event_name"],
      [],
    ]);
  }
});

test("the line of an entity whose name is no label tells its refusal", async () => {
  const { buildAnchorables } = await openClaims().extraction();
  const e = (env = MACHINES.vault());
  refuseLog("entity-anchor-skip")(full);
  const junk = { id: "ent-1", name: "$$$", aliases: [], status: "active" };
  const index = { entities: [junk], byKey: new Map(), byAlias: new Map(), conflicts: [] };
  const told: unknown[] = [];
  const build = (tell?: (error: unknown) => void) =>
    buildAnchorables(e.vault, index as never, "tester", now, tell);
  build((error) => told.push(error));
  expect(told.map(String)).toEqual(["Error: ENOSPC: no space left on device"]);
  expect(build()).toEqual([]);
});

describe("the transcript path of an event", () => {
  const payload = event("SessionStart", { transcript_path: "/srv/logs/s.jsonl" });
  const storeId = (e: StoreEnv) => openStore({ root: e.storeRoot, device: "dev-a" }).storeId;
  const kept = (e: StoreEnv): unknown => {
    const index = sessionPathsPath(storeId(e));
    if (!existsSync(index)) return undefined;
    return JSON.parse(readFileSync(index, "utf8")).sessions["s"]?.path;
  };

  test("is kept by the repeat when its index was busy behind the written line", async () => {
    const e = (env = MACHINES.store());
    await capture(e, event("SessionStart"), { eventId: "first", now });
    const target = sessionPathsLockTarget(storeId(e));
    mkdirSync(dirname(target), { recursive: true });
    undo.push(
      acquireDirLock(target, {
        staleMs: STORE_LOCK_STALE_MS,
        budgetMs: 0,
        label: "test",
        remedy: "-",
      }),
    );
    const busy = await capture(e, payload, { eventId: "a", now });
    expect(busy).toMatchObject({ refused: true, line: "written" });
    expect(kept(e)).toBeUndefined();
    restoreAll();
    const again = await capture(e, payload, { eventId: "a", now });
    expect(again).toMatchObject({ refused: false, line: "none", recorded: "event" });
    expect(kept(e)).toBe("/srv/logs/s.jsonl");
    expect(lineIds(e)).toEqual(["first: SessionStart", "a: SessionStart"]);
  });

  test("holds no event for a reason that is neither its lock nor its folder", async () => {
    const e = (env = MACHINES.store());
    // Longer than the index takes.
    const long = { ...payload, transcript_path: `/srv/${"a".repeat(20_000)}` };
    const result = await capture(e, long, { eventId: "a", now });
    expect(result).toMatchObject({ refused: false, line: "written" });
    expect(kept(e)).toBeUndefined();
  });
});
