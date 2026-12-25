/**
 * The real capture under SIGKILL: the worker of the session capture hook
 * takes a prompt and the end of an interrupted session, and is killed right
 * before a write. The next worker finishes, and the brain must hold what an
 * undisturbed worker leaves: every signal, every fact, the handoff note and
 * one line for each event. The outbox by itself, with a capture that stands
 * in for this one, is in `tests/core/brain/anticipatory-queue.test.ts`.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, utimesSync } from "node:fs";
import { join } from "node:path";

import { handOverEvent } from "../../src/core/delivery/anticipatory-queue.ts";
import { transcript } from "../core/brain/fixtures/event-capture.ts";
import { parkedIn, waitingIn } from "../core/delivery/fixtures/outbox.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import {
  type CaptureMachine,
  makeCaptureMachine,
  processesEnded,
  runHook,
  SILENT,
  seenByHost,
  startHook,
} from "./fixtures/capture-machine.ts";

const KILL_TEST_MS = 300_000;
setDefaultTimeout(KILL_TEST_MS);

const PRELOAD = join(import.meta.dir, "..", "core", "brain", "fixtures", "kill-step-preload.ts");
const AT_ONCE = 8;
const RECORDED = Date.parse("2026-12-25T10:00:00.000Z");
/** Set to kill at the changes of locks and folders too, some four hundred runs. */
const EVERY_STEP = process.env["O2B_KILL_EVERY_STEP"] === "1";
/** A change of what the brain or the outbox holds, and not of a lock or a folder around it. */
const CONTENT_RE =
  /^(?:writeSync an open file|openSync [^ ]*\.jsonl|(?:renameSync|unlinkSync|writeFileSync|openSync) (?:capture-outbox|parked|handoffs)\/.*)$/;

const machines: CaptureMachine[] = [];
afterEach(cleanUp);

async function cleanUp(): Promise<void> {
  for (const made of machines.splice(0).toReversed()) {
    // oxlint-disable-next-line no-await-in-loop -- each puts back the variables the one before it set
    await processesEnded(made.env);
    made.cleanup();
  }
}

/** A machine with both events in its outbox, as the hook hands them over. */
async function machine(): Promise<CaptureMachine> {
  const made = makeCaptureMachine("store");
  const at = { ...made, env: { ...made.env, OPEN_SECOND_BRAIN_SESSION_HANDOFF: "true" } };
  machines.push(at);
  const cwd = join(at.parent, "work");
  const hand = (event: Record<string, unknown>, after: number) =>
    handOverEvent(
      at.outbox,
      { session_id: "s1", cwd, ...event },
      { cwd, env: at.env, now: new Date(RECORDED + after), suppressed: () => false },
    );
  const marked = "@o2b feedback positive topic=tabs principle=tabs";
  await hand(
    {
      hook_event_name: "UserPromptSubmit",
      prompt: `${marked}\nThe invoice at https://example.org/a was 70 USD`,
    },
    0,
  );
  // The turn the host was stopped in: no prompt event told of it.
  const inFlight = "@o2b feedback positive topic=gate principle=gate\nWrite to tide@example.org";
  await hand(
    {
      hook_event_name: "SessionEnd",
      interrupted: true,
      transcript_path: transcript(at, "s1", ["Next step: test the gate", inFlight]),
    },
    1_000,
  );
  expect(waitingIn(at.outbox)).toHaveLength(2);
  return at;
}

interface StoredRecord {
  readonly kind: string;
  // `any`: records of three kinds, read by field below
  readonly body: Readonly<Record<string, any>>;
}

/** The records of every shard under `dir` of the store. */
function records(at: CaptureMachine, dir: string): StoredRecord[] {
  const root = join(at.storeRoot, dir);
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".jsonl"))
    .flatMap((name) => readFileSync(join(root, name), "utf8").trimEnd().split("\n"))
    .map((line) => JSON.parse(line) as StoredRecord);
}

/** What a reader finds in the brain and in the outbox, a doubled signal, fact or line twice. */
function outcome(at: CaptureMachine): unknown {
  const shared = records(at, "shared");
  const count = (body: Readonly<Record<string, string>>, ...keys: string[]): number =>
    keys.reduce((sum, key) => sum + Number(body[key] ?? 0), 0);
  return {
    signals: shared
      .filter(({ kind }) => kind === "signal")
      .map(({ body }) => `${body["frontmatter"].topic}: ${body["frontmatter"].principle}`)
      .toSorted(),
    lines: shared
      .filter(({ kind }) => kind === "log-event")
      .map(({ body: { body } }) => ({
        event: body.event,
        // What the first attempt stored is known to the second as a duplicate.
        signals: count(body, "signals_created", "signals_deduped"),
        facts: count(body, "facts_extracted", "facts_deduped"),
      }))
      .toSorted((a, b) => (a.event < b.event ? 1 : -1)),
    // A note written again replaces the one before it: one entry, one text.
    handoffs: [
      ...new Set(
        shared
          .filter(({ kind }) => kind === "lane-entry")
          .map(({ body }) => `${body["entry"]}: ${body["text"]}`),
      ),
    ],
    // A ledger row counts what a second attempt found stored already.
    kinds: [...new Set(shared.map(({ kind }) => kind))]
      .filter((kind) => kind !== "ledger-row")
      .toSorted(),
    waiting: waitingIn(at.outbox),
    parked: parkedIn(at.outbox),
  };
}

/**
 * What a killed process leaves of a lock it was taking, its short mutex or a
 * holder file without its record, counts as abandoned after a minute. The
 * next worker comes later than that.
 */
function letTheLocksAge(at: CaptureMachine): void {
  const old = new Date(Date.now() - 2 * 60_000);
  for (const root of [at.storeRoot, join(at.parent, "state")]) {
    for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (/\.(?:lock|holder)$/.test(name)) utimesSync(join(root, name), old, old);
    }
  }
}

const WORKER = { args: ["--worker"] };

/** Run a worker that dies right before its change of number `killAt`, or to its end for 0. */
async function work(at: CaptureMachine, killAt = 0): Promise<string[]> {
  const stepsTo = join(at.parent, "steps");
  const proc = startHook(at, null, {
    ...WORKER,
    preloads: [PRELOAD],
    env: { STEPS_TO: stepsTo, KILL_AT: String(killAt) },
  });
  const stderr = await new Response(proc.stderr).text();
  await proc.exited;
  expect({ stderr, killed: proc.signalCode === "SIGKILL" }).toEqual({
    stderr: "",
    killed: killAt > 0,
  });
  return readFileSync(stepsTo, "utf8").trimEnd().split("\n");
}

describe.skipIf(IS_WINDOWS)("a worker of the real capture killed before a write", () => {
  test("leaves nothing lost and nothing doubled once the next worker is done", async () => {
    const undisturbed = await machine();
    const steps = await work(undisturbed);
    const clean = outcome(undisturbed);
    expect(clean).toEqual({
      signals: [
        "fact-email: tide@example.org",
        "fact-quantity: 70 USD",
        "fact-url: https://example.org/a",
        "gate: gate",
        "tabs: tabs",
      ],
      lines: [
        { event: "UserPromptSubmit", signals: 1, facts: 2 },
        { event: "SessionEnd", signals: 1, facts: 1 },
      ],
      handoffs: [expect.stringContaining("- Next step: test the gate")],
      kinds: ["lane-entry", "log-event", "signal"],
      waiting: [],
      parked: [],
    });
    const kills = steps.flatMap((step, i) => (EVERY_STEP || CONTENT_RE.test(step) ? [i + 1] : []));
    // The records of both events, and each entry's claim and removal.
    expect(kills.length).toBeGreaterThan(20);
    for (let from = 0; from < kills.length; from += AT_ONCE) {
      const batch: { killAt: number; at: CaptureMachine }[] = [];
      // oxlint-disable-next-line no-await-in-loop -- the machines set the variables of this process
      for (const killAt of kills.slice(from, from + AT_ONCE))
        batch.push({ killAt, at: await machine() });
      // oxlint-disable-next-line no-await-in-loop -- a batch at a time
      await Promise.all(
        batch.map(async ({ killAt, at }) => {
          const made = await work(at, killAt);
          letTheLocksAge(at);
          expect(seenByHost(await runHook(at, null, WORKER))).toEqual(SILENT);
          const step = `${killAt}: ${made.at(-1)}`;
          expect({ step, left: outcome(at) }).toEqual({ step, left: clean });
        }),
      );
      // oxlint-disable-next-line no-await-in-loop -- a batch at a time
      await cleanUp();
    }
  });
});
