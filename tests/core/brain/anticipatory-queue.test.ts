/**
 * The capture outbox (`src/core/delivery/anticipatory-queue.ts`) under
 * SIGKILL. Each scenario is played once to its end, which numbers the
 * changes the worker makes to its files, and then once for every number with
 * a worker that dies right before that change. A second worker finishes, and
 * what is left must be what the undisturbed run left. The capture is a
 * stand-in; the other rules of the outbox are in
 * `tests/core/delivery/capture-outbox.test.ts`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { makeStoreEnv, type StoreEnv } from "../../core/store/fixtures/store-env.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { endPartsOf, linesOf } from "../delivery/fixtures/capture-stand-in.ts";
import {
  DAY,
  entryOf,
  makeScratch,
  MINUTE,
  parkedIn,
  put,
  type Scratch,
  T0,
  waitingIn,
} from "../delivery/fixtures/outbox.ts";
import { POISON, workOutbox } from "./fixtures/capture-outbox-worker.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** Scratch machine folders for what the second worker, in this process, counts and locks. */
function useScratchMachine(): void {
  env = makeStoreEnv("o2b-outbox-kill-");
}

describe.skipIf(IS_WINDOWS)("a capture worker killed between any two writes", () => {
  const CHILD = join(import.meta.dir, "fixtures", "capture-outbox-kill-child.ts");
  const PRELOAD = join(import.meta.dir, "fixtures", "kill-step-preload.ts");
  const AT_ONCE = 8;
  const KILL_TEST_MS = 120_000;

  interface Played {
    /** The changes made, the one the process died before included. */
    readonly steps: string[];
    readonly killed: boolean;
  }

  async function play(place: Scratch, args: ReadonlyArray<string>, killAt = 0): Promise<Played> {
    const stepsTo = join(place.root, "steps");
    const child = Bun.spawn([process.execPath, "--preload", PRELOAD, CHILD, ...args], {
      env: {
        ...process.env,
        // Device state of its own: the children run side by side.
        XDG_STATE_HOME: join(place.root, "state"),
        LOCALAPPDATA: join(place.root, "state"),
        KILL_AT: String(killAt),
        STEPS_TO: stepsTo,
      },
      stdout: "ignore",
      stderr: "pipe",
    });
    const stderr = await new Response(child.stderr).text();
    await child.exited;
    const killed = child.signalCode === "SIGKILL";
    if (!killed && child.exitCode !== 0) throw new Error(stderr);
    const steps = existsSync(stepsTo) ? readFileSync(stepsTo, "utf8").trimEnd().split("\n") : [];
    return { steps, killed };
  }

  /**
   * A process killed while it takes or releases a lock leaves the short
   * mutex of the lock, which counts as abandoned after a minute: until
   * then every worker leaves at once. The second worker comes later.
   */
  function letTheMutexAge({ outbox }: Scratch): void {
    const locks = join(outbox, "locks");
    if (!existsSync(locks)) return;
    const old = new Date(Date.now() - 2 * MINUTE);
    for (const name of readdirSync(locks)) utimesSync(join(locks, name), old, old);
  }

  /** What a reader of the store and of the outbox finds. An end part may run twice: both are idempotent. */
  function outcome({ outbox, store }: Scratch): unknown {
    const facts = join(store, "facts");
    return {
      facts: existsSync(facts) ? readdirSync(facts).toSorted() : [],
      lines: linesOf(store),
      pulse: [...new Set(endPartsOf(store, "pulse"))].toSorted(),
      gaps: [...new Set(endPartsOf(store, "gaps"))].toSorted(),
      waiting: waitingIn(outbox),
      parked: parkedIn(outbox),
      other: readdirSync(outbox)
        .filter((name) => !name.endsWith(".json") && name !== "parked" && name !== "locks")
        .toSorted(),
      locks: existsSync(join(outbox, "locks")) ? readdirSync(join(outbox, "locks")) : [],
    };
  }

  /**
   * Play `prepare` with a kill at every step, `between` before the second
   * worker, and hold each outcome against the undisturbed one. Returns how
   * often each step was the one the worker died before.
   */
  async function killEverywhere(
    prepare: (place: Scratch) => Promise<void>,
    between: (place: Scratch) => void = () => undefined,
  ): Promise<ReadonlyMap<string, number>> {
    const template = makeScratch();
    const hits = new Map<string, number>();
    const run = async (killAt: number): Promise<{ played: Played; left: unknown }> => {
      const place = makeScratch();
      try {
        cpSync(template.root, place.root, { recursive: true, preserveTimestamps: true });
        const played = await play(place, ["drain", place.outbox, place.store], killAt);
        letTheMutexAge(place);
        between(place);
        expect((await workOutbox(place.outbox, place.store)).faults).toEqual([]);
        return { played, left: outcome(place) };
      } finally {
        place.cleanup();
      }
    };
    try {
      await prepare(template);
      const clean = await run(0);
      const count = clean.played.steps.length;
      const kills = Array.from({ length: count }, (_, i) => i + 1);
      for (let from = 0; from < count; from += AT_ONCE) {
        const batch = kills.slice(from, from + AT_ONCE);
        for (const { played, left } of await Promise.all(batch.map(run))) {
          const step = played.steps.at(-1)!;
          expect({ step, killed: played.killed, left }).toEqual({
            step,
            killed: true,
            left: clean.left,
          });
          hits.set(step, (hits.get(step) ?? 0) + 1);
        }
      }
      // Every change the undisturbed run made was once the one a worker died before.
      expect([...hits.values()].reduce((sum, n) => sum + n, 0)).toBe(count);
      expect(clean.played.steps.filter((step) => !hits.has(step))).toEqual([]);
      return hits;
    } finally {
      template.cleanup();
    }
  }

  const stepsLike = (hits: ReadonlyMap<string, number>, shape: RegExp): number =>
    [...hits].filter(([step]) => shape.test(step)).reduce((sum, [, n]) => sum + n, 0);

  test(
    "stores every event once",
    async () => {
      useScratchMachine();
      const hits = await killEverywhere(async ({ outbox }) => {
        await put(outbox, { at: T0, prompt: "use tabs" });
        await put(outbox, {
          at: T0 + 1,
          prompt: "theirs",
          session: "s2",
          vault: "/vault/b",
        });
        await put(outbox, { at: T0 + 2, event: "SessionEnd" });
        await put(outbox, { at: T0 + 3, event: "SessionEnd" });
        await put(outbox, { at: T0 + 4, event: "SessionEnd", session: "s3" });
        await put(outbox, { at: T0 + 5, event: "SessionStart", session: "s3" });
      });
      expect(stepsLike(hits, /^renameSync outbox\/#-(end|event)-#-#\.json$/)).toBe(6);
      expect(stepsLike(hits, /^unlinkSync outbox\/#-(end|event)-#-#-a1\.json$/)).toBe(6);
      expect(stepsLike(hits, /^appendFileSync store\/lines$/)).toBe(5);
      expect(stepsLike(hits, /^appendFileSync store\/(pulse|gaps)$/)).toBe(5);
    },
    KILL_TEST_MS,
  );

  test(
    "keeps every refused event, also one whose line is written",
    async () => {
      useScratchMachine();
      const hits = await killEverywhere(
        async ({ outbox, store }) => {
          await put(outbox, { at: T0, prompt: "use tabs" });
          await put(outbox, { at: T0 + 1, event: "SessionEnd" });
          await put(outbox, { at: T0 + 2, prompt: "held back", session: "s2" });
          writeFileSync(join(store, "parts-closed"), "");
        },
        ({ store }) => rmSync(join(store, "parts-closed")),
      );
      // Taken back: the attempt goes from the name.
      expect(stepsLike(hits, /^renameSync outbox\/#-end-#-#-a1\.json$/)).toBe(1);
    },
    KILL_TEST_MS,
  );

  test(
    "sets aside with a note, and sweeps what is over",
    async () => {
      useScratchMachine();
      const hits = await killEverywhere(async ({ outbox }) => {
        const poison = await put(outbox, { at: T0, prompt: POISON });
        renameSync(
          join(outbox, poison.name),
          join(outbox, poison.name.replace(".json", "-a2.json")),
        );
        const torn = await put(outbox, { at: T0 + 1, session: "s2" });
        writeFileSync(join(outbox, torn.name), "{torn");
        const { name } = await put(outbox, { at: T0 - 20 * DAY, session: "s3" });
        const parked = join(outbox, "parked");
        mkdirSync(parked);
        renameSync(join(outbox, name), join(parked, name));
        writeFileSync(join(parked, name.replace(".json", ".note")), "{}");
        const tmp = join(outbox, "left.json.tmp");
        writeFileSync(tmp, "{");
        const old = new Date(Date.now() - 11 * MINUTE);
        utimesSync(tmp, old, old);
      });
      expect(stepsLike(hits, /^writeFileSync parked\/.*\.note$/)).toBe(2);
      expect(stepsLike(hits, /^renameSync outbox\/#-event-#-#(-a3)?\.json$/)).toBe(2);
      expect(stepsLike(hits, /^unlinkSync parked\//)).toBe(2);
      expect(stepsLike(hits, /^unlinkSync outbox\/left\.json\.tmp$/)).toBe(1);
    },
    KILL_TEST_MS,
  );

  test("a hook killed while it writes leaves a whole entry or none", async () => {
    const entry = await entryOf({ prompt: "use tabs" });
    const seen: number[] = [];
    const clean = makeScratch();
    try {
      const { steps } = await play(clean, ["write", clean.outbox, JSON.stringify(entry)]);
      expect(steps.map((step) => step.split(" ")[0])).toEqual([
        "mkdirSync",
        "writeFileSync",
        "renameSync",
      ]);
      for (let killAt = 1; killAt <= steps.length + 1; killAt++) {
        const place = makeScratch();
        try {
          await play(place, ["write", place.outbox, JSON.stringify(entry)], killAt);
          const names = waitingIn(place.outbox);
          for (const name of names) {
            const text = readFileSync(join(place.outbox, name), "utf8");
            expect(JSON.parse(text)).toEqual(entry);
          }
          seen.push(names.length);
        } finally {
          place.cleanup();
        }
      }
    } finally {
      clean.cleanup();
    }
    expect(seen).toEqual([0, 0, 0, 1]);
  }, 30_000);
});
