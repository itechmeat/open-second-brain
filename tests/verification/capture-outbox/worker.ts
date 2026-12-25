/**
 * One process of the capture outbox conformance
 * (`verification/capture-outbox/mapping.md`, "Conformance"): a worker or the
 * child that captures for it. The parent drives it one command at a time over
 * JSON lines on standard input and output. The outbox, its locks and the look
 * into the lifecycle log are the real code; the capture handed to them is this
 * file's, one step per command, so that a step can be refused and the process
 * can be killed between any two of them.
 */
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

import {
  findLifecycleLine,
  LIFECYCLE_EVENT_ID_FIELD,
  LIFECYCLE_TRANSCRIPT_BYTES_FIELD,
} from "../../../src/core/brain/lifecycle/lifecycle-line.ts";
import {
  captureClaimedEntry,
  drainCaptureOutbox,
  type CapturableEntry,
  type CaptureContext,
  type CaptureOutcome,
  type CaptureSteps,
  type DrainCaptureOutboxOptions,
} from "../../../src/core/delivery/anticipatory-queue.ts";
import { isSessionEnd } from "../../../src/core/delivery/capture-entry.ts";
import { BRAIN_LOG_EVENT_KIND, isoSecond } from "../../../src/core/paths/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { LOG_EVENT_KIND } from "../../../src/core/store/constants.ts";
import { openStore } from "../../../src/core/store/store-open.ts";

interface Command {
  readonly cmd: string;
  readonly [key: string]: unknown;
}

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();

/** The next command of the parent; the process ends with its input. */
async function command(): Promise<Command> {
  const line = await lines.next();
  if (line.done === true) process.exit(0);
  return JSON.parse(line.value) as Command;
}

function reply(message: Readonly<Record<string, unknown>>): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

const DEVICE = process.env["O2B_DEVICE_ID"]!;
const STORE_ROOT = process.env["OPEN_SECOND_BRAIN_STORE_ROOT"]!;
const PLACE = {
  vault: process.env["VAULT_DIR"]!,
  configPath: process.env["OPEN_SECOND_BRAIN_CONFIG"]!,
};

/** What stands for the facts and the two end parts: one file for each, one byte longer with every run. */
function mark(dir: string, name: string): void {
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, name), ".");
}

const textOf = (entry: CapturableEntry, field: string): string => String(entry.payload[field]);

const lookFor = (entry: CapturableEntry, context: CaptureContext) =>
  findLifecycleLine(PLACE, {
    eventId: entry.id,
    sessionId: textOf(entry, "session_id"),
    at: new Date(entry.at),
    transcriptBytes: entry.transcriptBytes,
    othersAt: context.othersAt(),
  });

function writeLine(entry: CapturableEntry): void {
  appendRecord(openStore({ root: STORE_ROOT, device: DEVICE }), {
    partition: "shared",
    stream: "log",
    kind: LOG_EVENT_KIND,
    agent: "conformance",
    body: {
      timestamp: isoSecond(new Date(entry.at)),
      event_type: BRAIN_LOG_EVENT_KIND.sessionLifecycle,
      body: {
        event: textOf(entry, "hook_event_name"),
        session_id: textOf(entry, "session_id"),
        [LIFECYCLE_EVENT_ID_FIELD]: entry.id,
        ...(entry.transcriptBytes === undefined
          ? {}
          : { [LIFECYCLE_TRANSCRIPT_BYTES_FIELD]: String(entry.transcriptBytes) }),
      },
    },
  });
}

/**
 * The two steps of one attempt in the order the design gives them: look, facts,
 * line, then the two parts of an end. Each command names a step and whether the
 * store takes a write; the answer names the step that is next. Whether the
 * session runs again is what the outbox hands to the end parts.
 */
function captureInSteps(marks: string): CaptureSteps {
  /** The command that was read ahead by the capture, for the end parts to act on. */
  let ahead: Command | null = null;
  return {
    capture: async (entry, context) => {
      const end = isSessionEnd(entry.payload);
      const look = lookFor(entry, context);
      const second = end && look.endedWithin;
      const resumed = context.resumed() || look.resumedAfter;
      const behindLine = end ? "pulse" : "settle";
      let refused = false;
      let next = look.byEventId ? behindLine : "fact";
      reply({ id: entry.id, next, second });
      for (;;) {
        // oxlint-disable-next-line no-await-in-loop -- one step per command
        const told = await command();
        const open = told["open"] === true;
        const refusedAtOnce = next === "fact" && !open;
        if (told.cmd === "settle" && (next === "settle" || refusedAtOnce)) {
          return { refused: refused || refusedAtOnce, resumed };
        }
        if (told.cmd !== next) throw new Error(`told ${told.cmd}, but ${next} is next`);
        if (next === "pulse") {
          ahead = told;
          return { refused: false, resumed };
        }
        if (next === "fact") {
          if (open) mark(join(marks, "facts"), textOf(entry, "prompt"));
          refused = !open;
          next = "line";
        } else {
          refused ||= !second && !open;
          if (!refused && !second) writeLine(entry);
          next = refused ? "settle" : behindLine;
        }
        reply({ next, refused });
      }
    },
    endParts: async (entry, { resumed }) => {
      const pulse = ahead ?? (await command());
      ahead = null;
      if (pulse.cmd !== "pulse") throw new Error(`told ${pulse.cmd}, but pulse is next`);
      const open = pulse["open"] === true;
      if (!resumed && open) mark(join(marks, "pulse"), entry.id);
      let refused = !resumed && !open;
      reply({ next: "gaps", refused });
      const gaps = await command();
      if (gaps.cmd !== "gaps") throw new Error(`told ${gaps.cmd}, but gaps is next`);
      if (gaps["open"] === true) mark(join(marks, "gaps"), entry.id);
      else refused = true;
      reply({ next: "settle", refused });
      const settle = await command();
      if (settle.cmd !== "settle") throw new Error(`told ${settle.cmd}, but settle is next`);
      return refused ? "refused" : "done";
    },
  };
}

/** The worker's side of a child: the parent of both hands the child's answer over. */
async function captureApart(entry: CapturableEntry): Promise<CaptureOutcome> {
  reply({ id: entry.id, next: "waits", second: false });
  const { cmd, outcome } = await command();
  if (cmd === "settle") return outcome as CaptureOutcome;
  throw new Error("the child has died");
}

/** One run of the worker that takes one entry: its deadline has passed once that entry is met. */
async function drainOne(told: Command): Promise<void> {
  const dir = String(told["dir"]);
  const steps = captureInSteps(String(told["marks"]));
  const parked = join(dir, "parked", `${String(told["key"])}.json`);
  const started = Date.now();
  let met = false;
  const result = await drainCaptureOutbox(dir, {
    capture: (entry, context) => {
      met = true;
      return steps.capture(entry, context);
    },
    endParts: steps.endParts,
    captureApart: (entry) => {
      met = true;
      return captureApart(entry);
    },
    own: told["own"] as DrainCaptureOutboxOptions["own"],
    deadline: started + 1,
    now: () => (met || existsSync(parked) ? started + 1 : started),
  });
  reply({ ended: { ...result, faults: result.faults.map(String) } });
}

for (;;) {
  // oxlint-disable-next-line no-await-in-loop -- one command at a time
  const told = await command();
  try {
    if (told.cmd === "drain") {
      // oxlint-disable-next-line no-await-in-loop -- one command at a time
      await drainOne(told);
    } else if (told.cmd === "take") {
      const steps = captureInSteps(String(told["marks"]));
      // oxlint-disable-next-line no-await-in-loop -- one command at a time
      const ended = await captureClaimedEntry(String(told["dir"]), String(told["name"]), steps);
      reply({ ended });
    } else throw new Error(`unknown command ${told.cmd}`);
  } catch (error) {
    reply({ error: error instanceof Error ? error.message : String(error) });
  }
}
