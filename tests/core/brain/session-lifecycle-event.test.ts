/**
 * A session event captured from its entry in the outbox
 * (`session-lifecycle.ts` with `eventId`): it may be captured more than
 * once and in another order than it happened, and is recorded once.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import * as fc from "fast-check";

import * as log from "../../../src/core/brain/log.ts";
import { readDeviceId } from "../../../src/core/config.ts";
import { WRITE_APPROVAL_ENABLED_ENV_KEY } from "../../../src/core/paths/index.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreEnv } from "../store/fixtures/store-env.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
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

afterEach(() => {
  for (const step of undo.splice(0).toReversed()) step();
  env?.cleanup();
  env = undefined;
});

const NOON = Date.UTC(2026, 9, 14, 12);
const MINUTE = 60_000;
const at = (minutes: number): Date => new Date(NOON + minutes * MINUTE);

const PROMPT = {
  hook_event_name: "UserPromptSubmit",
  session_id: "s",
  prompt:
    '@o2b feedback positive topic=tabs principle="Use tabs"\nsee https://example.com/guide for it',
};
const START = { hook_event_name: "SessionStart", session_id: "s", source: "resume" };
const END = { hook_event_name: "SessionEnd", session_id: "s" };

const APPROVAL = { on: "true", off: "false" } as const;

/** The disk is full for the lifecycle line, and only for it, until the returned call. */
function refuseTheLine(): () => void {
  const append = log.appendLogEvent;
  const spy = spyOn(log, "appendLogEvent").mockImplementation((vault, event, options) => {
    if (event.eventType !== "session-lifecycle") return append(vault, event, options);
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  });
  return () => spy.mockRestore();
}

for (const [machine, make] of Object.entries(MACHINES)) {
  for (const [approval, value] of Object.entries(APPROVAL)) {
    describe(`one event captured three times on a ${machine} machine, write approval ${approval}`, () => {
      const options: EventOptions = {
        eventId: "e1",
        now: at(0),
        env: { ...process.env, [WRITE_APPROVAL_ENABLED_ENV_KEY]: value },
      };
      const once = [
        `fact-url https://example.com/guide ${approval === "on" ? "staged" : "active"}`,
        "tabs Use tabs active",
      ];

      test("leaves one line and one of each fact and signal", async () => {
        const e = (env = make());
        const first = await capture(e, PROMPT, options);
        expect(first).toMatchObject({ refused: false, line: "written", signals_created: 1 });
        for (let i = 0; i < 2; i += 1) {
          expect(await capture(e, PROMPT, options)).toMatchObject({
            refused: false,
            line: "none",
            recorded: "event",
          });
        }
        expect(lineIds(e)).toEqual(["e1: UserPromptSubmit"]);
        expect(signals(e)).toEqual(once);
      });

      test("leaves the same when the line did not land at first", async () => {
        const e = (env = make());
        const restore = refuseTheLine();
        undo.push(restore);
        for (let i = 0; i < 2; i += 1) {
          const result = await capture(e, PROMPT, options);
          expect(result).toMatchObject({ refused: true, line: "none" });
          expect(lineIds(e)).toEqual([]);
          expect(signals(e)).toEqual(once);
        }
        restore();
        const last = await capture(e, PROMPT, options);
        expect(last).toMatchObject({ refused: false, line: "written", signals_deduped: 1 });
        expect(lineIds(e)).toEqual(["e1: UserPromptSubmit"]);
        expect(signals(e)).toEqual(once);
      });
    });
  }

  describe(`the end of a session on a ${machine} machine`, () => {
    const end = (id: string, minutes: number, more: EventOptions = {}) =>
      capture(env!, END, { eventId: id, now: at(minutes), ...more });

    test("two firings leave one line, whichever is captured first", async () => {
      for (const order of [["a", "b"] as const, ["b", "a"] as const]) {
        const e = (env = make());
        const minute = { a: 0, b: 1 };
        const size = { transcriptBytes: 40 };
        expect(await end(order[0], minute[order[0]], size)).toMatchObject({ line: "written" });
        expect(await end(order[1], minute[order[1]], size)).toMatchObject({
          refused: false,
          line: "none",
          recorded: "end",
          resumed: false,
        });
        expect(lineIds(e)).toEqual([`${order[0]}: SessionEnd`]);
        expect(logLines(e)[0]!.body["transcript_bytes"]).toBe("40");
        e.cleanup();
        env = undefined;
      }
    });

    test("a parked resume between two ends makes them two", async () => {
      const e = (env = make());
      const more = { transcriptBytes: 40, othersAt: [at(1).getTime()] };
      await end("a", 0, more);
      expect(await end("b", 2, more)).toMatchObject({ line: "written" });
      expect(lineIds(e)).toEqual(["a: SessionEnd", "b: SessionEnd"]);
    });

    test("a resume that was lost altogether makes them two by the grown transcript", async () => {
      const e = (env = make());
      await end("a", 0, { transcriptBytes: 40 });
      expect(await end("b", 2, { transcriptBytes: 41 })).toMatchObject({ line: "written" });
      expect(lineIds(e)).toEqual(["a: SessionEnd", "b: SessionEnd"]);
    });

    test("a resume captured before the late end keeps the focus of the running session", async () => {
      const e = (env = make());
      bindFocus(e, "s");
      await capture(e, START, { eventId: "r", now: at(1) });
      const late = await end("a", 0);
      expect(late).toMatchObject({ line: "written", resumed: true });
      expect(late).not.toHaveProperty("focus_cleared");
      expect(hasFocus(e, "s")).toBe(true);
    });

    test("a later end alone is no resume: the focus goes", async () => {
      const e = (env = make());
      await end("b", 20);
      bindFocus(e, "s");
      expect(await end("a", 0)).toMatchObject({
        line: "written",
        resumed: false,
        focus_cleared: true,
      });
      expect(hasFocus(e, "s")).toBe(false);
    });

    test("a resume that only the caller knows of keeps the focus as well", async () => {
      const e = (env = make());
      bindFocus(e, "s");
      expect(await end("a", 0, { resumed: true })).toMatchObject({ resumed: true });
      expect(hasFocus(e, "s")).toBe(true);
    });

    test("any order of firings, resumes and repeats loses no end and doubles no event", async () => {
      const seen = { secondFiring: 0, resumed: 0, lost: 0 };
      await fc.assert(
        fc.asyncProperty(
          fc.array(fc.record({ again: fc.boolean(), lost: fc.boolean() }), {
            minLength: 1,
            maxLength: 3,
          }),
          fc.array(fc.nat(1000), { minLength: 12, maxLength: 12 }),
          async (rounds, draw) => {
            const e = (env = make());
            type Sent = { id: string; minute: number; kind: "end" | "start"; bytes: number };
            const events: Sent[] = [];
            // A session that ends (its hook may fire again) and is resumed, a minute apart each.
            for (const [i, { again, lost }] of rounds.entries()) {
              const bytes = 10 + i;
              events.push({ id: `end${i}`, minute: i * 3, kind: "end", bytes });
              if (again) events.push({ id: `again${i}`, minute: i * 3 + 1, kind: "end", bytes });
              if (i === rounds.length - 1) break;
              if (!lost) events.push({ id: `go${i}`, minute: i * 3 + 2, kind: "start", bytes });
              if (again) seen.secondFiring += 1;
              if (lost) seen.lost += 1;
              else seen.resumed += 1;
            }
            // Captured in any order, one of them twice.
            const keys = draw.values();
            const next = () => keys.next().value ?? 0;
            const order = events
              .concat(events[next() % events.length]!)
              .map((event) => ({ event, key: next() }))
              .toSorted((a, b) => a.key - b.key)
              .map(({ event }) => event);
            for (const [i, { id, minute, kind, bytes }] of order.entries()) {
              const waiting = order.slice(i + 1).filter((other) => other.kind === "start");
              await capture(e, kind === "end" ? END : START, {
                eventId: id,
                now: at(minute),
                ...(kind === "end" ? { transcriptBytes: bytes } : {}),
                othersAt: waiting.map((other) => at(other.minute).getTime()),
              });
            }
            const ids = logLines(e).map(({ body }) => String(body["event_id"]));
            expect(ids.length).toBe(new Set(ids).size);
            for (const [i] of rounds.entries()) {
              const firings = ids.filter((id) => id === `end${i}` || id === `again${i}`);
              expect(firings.length).toBe(1);
            }
            const starts = events.filter(({ kind }) => kind === "start").map(({ id }) => id);
            expect(ids.filter((id) => id.startsWith("go")).toSorted()).toEqual(starts);
            e.cleanup();
            env = undefined;
          },
        ),
        { numRuns: 25 },
      );
      expect(Math.min(...Object.values(seen))).toBeGreaterThan(0);
    }, 60_000);
  });

  describe(`what the outbox tells the capture on a ${machine} machine`, () => {
    test("a message it judged is not judged again", async () => {
      const e = (env = make());
      const dropped = await capture(e, PROMPT, { eventId: "a", now: at(0), suppressed: true });
      expect(dropped).toMatchObject({ suppressed_messages: 1, line: "written" });
      // The text of a suppressed message may be gone from the entry.
      const { prompt: _, ...bare } = PROMPT;
      const gone = await capture(e, bare, { eventId: "b", now: at(1), suppressed: true });
      expect(gone.suppressed_messages).toBe(1);
      expect(signals(e)).toEqual([]);

      appendFileSync(e.configPath, 'sessions_ignore_message_patterns: "tabs"\n');
      const own = await capture(e, PROMPT, { now: at(2) });
      expect(own.suppressed_messages).toBe(1);
      const kept = await capture(e, PROMPT, { eventId: "c", now: at(3), suppressed: false });
      expect(kept).toMatchObject({ suppressed_messages: 0, signals_created: 1 });
    });

    test("a caller that names no event gets the line and the result it always got", async () => {
      const e = (env = make());
      const result = await capture(e, END, { now: at(0) });
      for (const field of ["refused", "line", "recorded", "resumed"]) {
        expect(result).not.toHaveProperty(field);
      }
      await capture(e, END, { now: at(0) });
      const lines = logLines(e);
      expect(lines.length).toBe(2);
      for (const { body } of lines) {
        expect(Object.keys(body)).not.toContain("event_id");
        expect(Object.keys(body)).not.toContain("transcript_bytes");
      }
    });
  });
}

test("a closed boundary refuses the event and writes nothing", async () => {
  const e = (env = MACHINES.vault());
  const { brainConfigPath } = await import("../../../src/core/brain/paths.ts");
  const settings = brainConfigPath(e.vault);
  const path = transcript(e, "s", ["hello"]);
  rmSync(settings);
  mkdirSync(settings);
  const payload = { ...PROMPT, transcript_path: path };
  const result = await capture(e, payload, { eventId: "a", now: at(0) });
  expect(result).toMatchObject({ refused: true, line: "none", boundary_decision: "ignore" });
  expect(result).not.toHaveProperty("audit_path");
  expect(existsSync(join(dirname(settings), "log", "session-lifecycle"))).toBe(false);
  rmSync(settings, { recursive: true });
  expect(await capture(e, payload, { eventId: "a", now: at(0) })).toMatchObject({
    refused: false,
    line: "written",
  });
});

const canChmod = process.platform !== "win32" && process.getuid?.() !== 0;

describe.skipIf(!canChmod)("a log that cannot be asked (POSIX modes)", () => {
  /** The files that hold the log of `e`, and their folders. */
  const logPlaces = (e: StoreEnv) => {
    const files = [...new Bun.Glob("**/*.jsonl").scanSync({ cwd: e.parent, absolute: true })];
    const held = files.filter((file) => readFileSync(file, "utf8").includes("session-lifecycle"));
    const logs = held.filter((file) => /[/]log[/]/u.test(file));
    return { file: logs, folder: logs.map((file) => dirname(file)) };
  };

  for (const [machine, make] of Object.entries(MACHINES)) {
    for (const what of ["file", "folder"] as const) {
      test.skipIf(CHMOD_CANNOT_DENY)(
        `refuses the event on a ${machine} machine when its ${what} cannot be read, and writes nothing`,
        async () => {
          const e = (env = make());
          await capture(e, PROMPT, { eventId: "a", now: at(0) });
          const places = logPlaces(e)[what];
          expect(places.length).toBeGreaterThan(0);
          const readable = (): void => {
            for (const place of places) chmodSync(place, 0o700);
          };
          undo.push(readable);
          // Writable all the time: only a look can tell that the line may stand.
          for (const place of places) chmodSync(place, 0o300);
          const again = await capture(e, PROMPT, { eventId: "a", now: at(0) });
          const other = await capture(
            e,
            { ...START, prompt: "@o2b feedback positive topic=new" },
            {
              eventId: "b",
              now: at(1),
            },
          );
          readable();
          for (const result of [again, other]) {
            expect(result).toMatchObject({ refused: true, line: "none" });
          }
          expect(lineIds(e)).toEqual(["a: UserPromptSubmit"]);
          expect(await capture(e, PROMPT, { eventId: "a", now: at(0) })).toMatchObject({
            refused: false,
            recorded: "event",
          });
        },
      );
    }
  }
});

test("a damaged line in the log holds no event back", async () => {
  const e = (env = MACHINES.store());
  await capture(e, PROMPT, { eventId: "a", now: at(0) });
  const [shard] = new Bun.Glob("**/log/**/*.jsonl").scanSync({ cwd: e.storeRoot, absolute: true });
  appendFileSync(shard!, "{ not a record }\n");
  expect(await capture(e, PROMPT, { eventId: "a", now: at(0) })).toMatchObject({
    refused: false,
    recorded: "event",
  });
  expect(await capture(e, START, { eventId: "b", now: at(1) })).toMatchObject({ refused: false });
});

describe("a store whose lock another process holds", () => {
  const LOCK_WAIT = "OPEN_SECOND_BRAIN_LOCK_WAIT_MS";
  const PROMPT_OF_MANY = {
    ...PROMPT,
    prompt: [
      '@o2b feedback positive topic=tabs principle="Use tabs"',
      '@o2b feedback positive topic=spaces principle="Use no spaces"',
      "see https://example.com/a and https://example.com/b",
    ].join("\n"),
  };
  const facts = ["fact-url https://example.com/a active", "fact-url https://example.com/b active"];

  test.each([
    ["a prompt", () => PROMPT_OF_MANY, ["spaces Use no spaces active", "tabs Use tabs active"]],
    ["a prompt without a marker", () => ({ ...PROMPT, prompt: facts.join(" ") }), []],
    [
      "an interrupted end",
      (e: StoreEnv) => ({
        ...END,
        interrupted: true,
        transcript_path: transcript(e, "s", ["see https://example.com/a", "https://example.com/b"]),
      }),
      [],
    ],
  ])("%s waits for it once, and is stored whole at the next attempt", async (_, payload, more) => {
    const e = (env = MACHINES.store());
    const wait = process.env[LOCK_WAIT];
    undo.push(() => {
      if (wait === undefined) delete process.env[LOCK_WAIT];
      else process.env[LOCK_WAIT] = wait;
    });
    process.env[LOCK_WAIT] = "50";
    const device = readDeviceId() ?? "";
    const store = openStore({ root: e.storeRoot, device });
    const target = clockFilePath(store.deviceStateDir, device);
    mkdirSync(dirname(target), { recursive: true });
    const release = acquireDirLock(target, {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "store lock",
      remedy: "-",
    });
    let held = true;
    const free = (): void => {
      if (held) release();
      held = false;
    };
    undo.push(free);
    const refusals: unknown[] = [];
    const options = {
      eventId: "e1",
      now: at(0),
      onWriteRefused: (error: unknown) => refusals.push(error),
    };
    const event = payload(e);
    expect(await capture(e, event, options)).toMatchObject({ refused: true, line: "none" });
    expect(refusals).toHaveLength(1);
    free();
    expect(await capture(e, event, options)).toMatchObject({ refused: false, line: "written" });
    expect(signals(e)).toEqual([...facts, ...more]);
  });
});
