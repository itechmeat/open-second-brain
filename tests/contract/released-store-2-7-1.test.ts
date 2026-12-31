/**
 * The vault Open Second Brain 2.7.1 wrote opens and reads with the current
 * code, and opening it changes no byte that release wrote
 * (`tests/contract/released-stores.ts`). Its pinned note, which every project
 * shared, stays readable and starts no session. And the other way round:
 * the code of 2.7.1 on a store and a machine this version wrote to (change
 * lighter-faster-context, design D17).
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { REPO_ROOT } from "../../scripts/surface-snapshot.ts";
import { buildContinuityRecord } from "../../src/core/audit/continuity/store.ts";
import {
  captureOutboxDir,
  handOverEvent,
  handOverRecord,
} from "../../src/core/delivery/anticipatory-queue.ts";
import type {
  publishStateDigest,
  TopicDigestContributor,
} from "../../src/core/store/state-digest.ts";
import type { compareDigests } from "../../src/core/store/state-digest-compare.ts";
import type { openStore } from "../../src/core/store/store-open.ts";
import type { StoreRecord } from "../../src/core/store-engine/index.ts";
import { parkedIn, waitingIn } from "../core/delivery/fixtures/outbox.ts";
import { REMOVE_SCRATCH_TIMEOUT_MS, removeScratch } from "../e2e/fixtures/update-machine.ts";
import { CLI_CHILD_LIMIT_MS, CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { recordsOfKind, repository } from "../helpers/pinned-note.ts";
import { markedProcessesEnded } from "../helpers/process-mark.ts";
import { type RunResult, spawnWithLimit } from "../helpers/run-cli.ts";
import { extractReleasedCode, releasedCodeMissing } from "./released-code.ts";
import {
  RELEASED_SCENARIO,
  type ReleasedMachine,
  releasedMachine,
  releasedVaultCases,
  treeBytes,
} from "./released-stores.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const VERSION = "2.7.1";
const SHARED_NOTE = RELEASED_SCENARIO.sharedNote;
const RULE = RELEASED_SCENARIO.preferencePrinciple;

releasedVaultCases(VERSION);

/** One run of the program or of a hook of the tree `code` on `machine`. */
async function run(
  machine: ReleasedMachine,
  code: string,
  file: string,
  args: ReadonlyArray<string>,
  options: { cwd?: string; input?: unknown; env?: Record<string, string> } = {},
): Promise<RunResult> {
  return spawnWithLimit([process.execPath, join(code, ...file.split("/")), ...args], {
    cwd: options.cwd ?? machine.vault,
    env: {
      PATH: process.env["PATH"] ?? "",
      // A start would leave the pulse watcher of the machine running.
      OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO: "false",
      ...machine.env,
      ...options.env,
    },
    ...(options.input === undefined ? {} : { stdin: JSON.stringify(options.input) }),
    limitMs: CLI_CHILD_LIMIT_MS,
  });
}

const CLI = "src/cli/main.ts";

/** What the start hook of `code` gives a session that starts in `cwd`. */
async function startText(machine: ReleasedMachine, code: string, cwd: string): Promise<string> {
  const input = {
    hook_event_name: "SessionStart",
    source: "startup",
    session_id: "session-1",
    cwd,
  };
  const { returncode, stdout } = await run(machine, code, "hooks/active-inject.ts", [], {
    cwd,
    input,
  });
  expect(returncode).toBe(0);
  return stdout;
}

const storeOf = (machine: ReleasedMachine): string =>
  join(machine.vault, ".open-second-brain-store");

const pinnedRecords = (machine: ReleasedMachine): StoreRecord[] =>
  (["shared", "private"] as const).flatMap((partition) =>
    recordsOfKind(
      storeOf(machine),
      partition,
      "pinned-set",
      "pinned-clear",
      "pinned-project-set",
      "pinned-project-clear",
    ),
  );

/** The files below the scratch folder of `machine` that `pattern` names. */
const filesOf = (machine: ReleasedMachine, pattern: string): string[] =>
  [
    ...new Bun.Glob(pattern).scanSync({ cwd: machine.scratch, dot: true, absolute: true }),
  ].toSorted();

const endMachine = async (machine: ReleasedMachine | null): Promise<void> => {
  if (machine !== null) await markedProcessesEnded(machine.scratch, CLI_SPAWN_BUDGET_MS);
  await removeScratch(machine?.scratch ?? null);
};

describe(`the pinned note ${VERSION} wrote, with the current code`, () => {
  let machine: ReleasedMachine | null = null;
  beforeAll(() => {
    machine = releasedMachine(VERSION);
  });
  afterAll(() => endMachine(machine), REMOVE_SCRATCH_TIMEOUT_MS);

  test("is shown on request, starts no session and is not turned into another record", async () => {
    const at = machine!;
    const alpha = repository(join(at.scratch, "alpha"), "https://example.com/org/alpha.git");
    const before = pinnedRecords(at);
    expect(before.map((record) => record.body["content"])).toEqual([SHARED_NOTE]);

    const shown = await run(at, REPO_ROOT, CLI, ["brain", "pinned-note", "show", "--shared"]);
    expect({ exit: shown.returncode, note: shown.stdout.includes(SHARED_NOTE) }).toEqual({
      exit: 0,
      note: true,
    });
    for (const cwd of [alpha, at.scratch]) {
      // oxlint-disable-next-line no-await-in-loop -- one start after another, as on a machine
      const text = await startText(at, REPO_ROOT, cwd);
      expect(text).toContain(RULE);
      expect(text).not.toContain(SHARED_NOTE);
    }
    expect(pinnedRecords(at)).toEqual(before);
  });
});

const missing = releasedCodeMissing(VERSION);
const PROJECT_NOTE = "The quokka gauge of alpha listens on 40113.";
const PAGE = "The quokka gauge has a page of its own.";
const SESSION = "quoting-session-1";

describe.skipIf(missing !== null)(
  `the code of ${VERSION} beside this one${missing === null ? "" : ` (skipped: ${missing})`}`,
  () => {
    let machine: ReleasedMachine | null = null;
    let old = "";
    let alpha = "";
    let outbox = "";

    /** Hand over what a session of this version leaves: `[the event, the record]`, by file name. */
    async function leaveEntries(at: ReleasedMachine): Promise<[string, string]> {
      const options = { cwd: at.vault, env: at.env, now: new Date() };
      const event = {
        hook_event_name: "UserPromptSubmit",
        session_id: "asking-session-1",
        prompt: "When does the tide turn?",
        cwd: at.vault,
      };
      const asked = await handOverEvent(outbox, event, { ...options, suppressed: () => false });
      const record = buildContinuityRecord(
        {
          kind: "reply_presence",
          createdAt: options.now.toISOString(),
          payload: { session_id: SESSION, checked: 1, per_note: [] },
        },
        at.vault,
      );
      const checked = await handOverRecord(outbox, { ...options, record, session: SESSION });
      if (asked?.written !== true || !checked.written) throw new Error("an entry was not written");
      return [asked.name, checked.name];
    }

    // Both versions work on one machine here: a return to the older one and
    // an update later are the hardest case, and a neighbour's machine sees
    // the store alone.
    beforeAll(async () => {
      machine = releasedMachine(VERSION);
      const at = machine;
      old = extractReleasedCode(VERSION, join(at.scratch, "code"));
      alpha = repository(join(at.scratch, "alpha"), "https://example.com/org/alpha.git");
      outbox = captureOutboxDir({
        platform: process.platform,
        home: at.env["HOME"]!,
        env: at.env,
      });
      mkdirSync(join(at.vault, "Notes"));
      writeFileSync(join(at.vault, "Notes", "quokka.md"), `# Quokka gauge\n\n${PAGE}\n`);
      const wrote = await run(
        at,
        REPO_ROOT,
        CLI,
        [
          "tool-call",
          "brain_pinned_context",
          "--tool-arg",
          "operation=write",
          "--tool-arg",
          `content=${PROJECT_NOTE}`,
        ],
        { cwd: alpha },
      );
      if (wrote.returncode !== 0) throw new Error(wrote.stderr);
    }, 2 * CLI_SPAWN_BUDGET_MS);
    afterAll(() => endMachine(machine), REMOVE_SCRATCH_TIMEOUT_MS);

    test("the store it opens holds a kind it does not know", () => {
      expect(pinnedRecords(machine!).map(({ kind }) => kind)).toEqual([
        "pinned-set",
        "pinned-project-set",
      ]);
      const names = readFileSync(join(old, "src", "core", "store", "constants.ts"), "utf8");
      expect(names).toContain("pinned-set");
      expect(names).not.toContain("pinned-project-set");
    });

    test("a session it starts gets the shared note as before and nothing of a project's", async () => {
      const text = await startText(machine!, old, alpha);
      expect(text).toContain(RULE);
      expect(text).toContain(SHARED_NOTE);
      expect(text).not.toContain("quokka");
    });

    test("its worker captures the event of this version and leaves the record, and the next one takes both kinds", async () => {
      const at = machine!;
      const [, record] = await leaveEntries(at);
      const bytes = readFileSync(join(outbox, record), "utf8");
      const worker = await run(at, old, "hooks/session-capture.ts", ["--worker"]);
      expect(worker).toMatchObject({ returncode: 0, stdout: "", stderr: "" });
      expect([waitingIn(outbox), parkedIn(outbox)]).toEqual([[record], []]);
      expect(readFileSync(join(outbox, record), "utf8")).toBe(bytes);

      const doctor = await run(at, old, CLI, ["brain", "doctor", "--json"]);
      const report = JSON.parse(doctor.stdout) as { errors: unknown[] };
      expect({ exit: doctor.returncode, errors: report.errors }).toEqual({ exit: 0, errors: [] });

      // What a session of the older version left waits beside it, and one worker takes both.
      const theirs: { handOverEvent: typeof handOverEvent } = await import(
        join(old, "src", "core", "delivery", "anticipatory-queue.ts")
      );
      const event = {
        hook_event_name: "UserPromptSubmit",
        session_id: "older-session-1",
        prompt: "Which gauge shows the ebb?",
        cwd: at.vault,
      };
      const left = await theirs.handOverEvent(outbox, event, {
        cwd: at.vault,
        env: at.env,
        now: new Date(),
        suppressed: () => false,
      });
      if (left?.written !== true) throw new Error("the older version wrote no entry");
      expect(waitingIn(outbox).toSorted()).toEqual([left.name, record].toSorted());

      const next = await run(at, REPO_ROOT, "hooks/session-capture.ts", ["--worker"]);
      expect(next).toMatchObject({ returncode: 0, stdout: "", stderr: "" });
      expect([waitingIn(outbox), parkedIn(outbox)]).toEqual([[], []]);
      const written = JSON.parse(bytes) as { record: { id: string } };
      const lines = [...treeBytes(storeOf(at)).values()].flatMap((file) => `${file}`.split("\n"));
      expect(lines.filter((line) => line.includes(written.record.id))).toHaveLength(1);
      expect(lines.filter((line) => line.includes("older-session-1"))).not.toEqual([]);
    });

    test("its recall-inject, switched on, gives a prompt the page and no text of a note", async () => {
      const at = machine!;
      const indexed = await run(at, old, CLI, ["search", "index"]);
      expect({ exit: indexed.returncode, stderr: indexed.stderr }).toMatchObject({ exit: 0 });
      const { returncode, stdout } = await run(at, old, "hooks/recall-inject.ts", [], {
        cwd: alpha,
        input: {
          hook_event_name: "UserPromptSubmit",
          prompt: "quokka gauge",
          session_id: "session-2",
          cwd: alpha,
        },
        env: {
          OPEN_SECOND_BRAIN_RECALL_INJECT_ENABLED: "true",
          OPEN_SECOND_BRAIN_RECALL_INJECT_TIME_BUDGET_MS: "6000",
        },
      });
      expect(returncode).toBe(0);
      expect(stdout).toContain("Notes/quokka.md");
      expect(stdout).not.toContain("4011");
    });

    test("its digest and this one's agree, by the check of either version", async () => {
      const at = machine!;
      const root = storeOf(at);
      /** What the case needs of one version; each tree publishes and checks with its own code. */
      interface Digests {
        readonly publishStateDigest: typeof publishStateDigest;
        readonly openStore: typeof openStore;
        readonly TOPIC_DIGEST_CONTRIBUTOR: TopicDigestContributor;
        readonly compareDigests: typeof compareDigests;
      }
      const load = async (code: string): Promise<Digests> => {
        const core = join(code, "src", "core");
        const parts: Partial<Digests>[] = await Promise.all([
          import(join(core, "store", "state-digest.ts")),
          import(join(core, "store", "store-open.ts")),
          import(join(core, "topics", "digest-contributor.ts")),
          import(join(core, "store", "state-digest-compare.ts")),
        ]);
        return Object.assign({}, ...parts) as Digests;
      };
      const [before, now] = [await load(old), await load(REPO_ROOT)];
      for (const partition of ["shared", "private"] as const) {
        const [theirs, ours] = (
          [
            [before, "dev-b"],
            [now, "dev-c"],
          ] as const
        ).map(
          ([code, device]) =>
            code.publishStateDigest(code.openStore({ root, device }), {
              topics: code.TOPIC_DIGEST_CONTRIBUTOR,
              partition,
              agent: "doctor",
            }).body,
        );
        expect(ours!.cut_hash).toBe(theirs!.cut_hash);
        expect(Object.keys(theirs!.folds)).not.toContain("pinned-projects");
        expect(Object.keys(ours!.folds)).toContain("pinned-projects");
        expect(ours!.folds).toMatchObject(theirs!.folds);

        const records = recordsOfKind(root, partition, "state-digest");
        for (const { compareDigests: compare } of [before, now]) {
          const nowMs = Date.now();
          const { comparedCuts, findings } = compare({
            partition,
            records,
            retireRecords: [],
            nowMs,
          });
          expect(comparedCuts.map(({ devices }) => devices)).toEqual([["dev-b", "dev-c"]]);
          expect(findings).toEqual([]);
        }
      }
    });

    test(
      "the copy of a start text each keeps serves that version alone: updated, mixed, returned, updated again",
      async () => {
        const at = machine!;
        const beta = repository(join(at.scratch, "beta"), "https://example.com/org/beta.git");
        const [digest, ...more] = filesOf(at, "**/digests/*/active.md");
        expect(more).toEqual([]);
        const RULES = ["Name the gauge.", "Name the tide.", "Name the harbour."];
        const [first, second, third] = RULES as [string, string, string];
        /** The command of `code` that records the rule `principle`, which renders the digest anew. */
        const rule = async (code: string, principle: string): Promise<void> => {
          const topic = principle.toLowerCase().replaceAll(/[^a-z]+/g, "-");
          const words = ["--topic", `kept-${topic}x`, "--signal", "positive"];
          const said = ["--principle", principle, "--force-confirmed"];
          const recorded = await run(at, code, CLI, ["brain", "feedback", ...words, ...said]);
          expect({ exit: recorded.returncode, stderr: recorded.stderr }).toMatchObject({ exit: 0 });
        };
        /** A folder in the place of the digest: no start can assemble its text. */
        const breakDigest = (): void => {
          rmSync(digest!);
          mkdirSync(digest!);
        };
        const copies = (): Record<string, string> =>
          Object.fromEntries(
            filesOf(at, "**/inject-cache/*.txt").map((path) => [
              basename(path, ".txt"),
              readFileSync(path, "utf8"),
            ]),
          );
        const told = async (code: string, cwd: string): Promise<string[]> => {
          const given = await startText(at, code, cwd);
          return RULES.filter((principle) => given.includes(principle));
        };

        await rule(old, first);
        expect(await told(old, alpha)).toEqual([first]);
        const { active: theirs, ...before } = copies();
        expect(theirs).toContain(first);

        // The update: a copy of its own beside the older one, which stays as it is.
        await rule(REPO_ROOT, second);
        expect(await told(REPO_ROOT, alpha)).toEqual([first, second]);
        const { active: untouched, ...ours } = copies();
        expect(untouched).toBe(theirs!);
        const [own, ...others] = Object.keys(ours).filter((name) => ours[name] !== before[name]);
        expect(others).toEqual([]);
        expect(own).toMatch(/^active-[0-9a-f]{32}$/);
        expect(ours[own!]).toContain(second);

        // Mixed: with no digest to read, each gives its own copy again, and this one gives
        // a project that has none neither the other project's nor the older version's.
        breakDigest();
        expect(await told(REPO_ROOT, alpha)).toEqual([first, second]);
        expect(await told(REPO_ROOT, beta)).toEqual([]);
        expect(await told(old, alpha)).toEqual([first]);
        expect(await told(old, beta)).toEqual([first]);
        expect(copies()).toEqual({ ...ours, active: theirs! });

        // The return: the older one renews its copy, leaves the others and reports nothing.
        rmSync(digest!, { recursive: true });
        await rule(old, third);
        expect(await told(old, alpha)).toEqual([first, second, third]);
        const { active: renewed, ...left } = copies();
        expect(renewed).toContain(third);
        expect(left).toEqual(ours);
        const doctor = await run(at, old, CLI, ["brain", "doctor", "--json"]);
        const { errors } = JSON.parse(doctor.stdout) as { errors: unknown[] };
        expect({ exit: doctor.returncode, errors }).toEqual({ exit: 0, errors: [] });

        // Updated again: its own copy still serves it.
        breakDigest();
        expect(await told(REPO_ROOT, alpha)).toEqual([first, second]);
        rmSync(digest!, { recursive: true });
      },
      3 * CLI_SPAWN_BUDGET_MS,
    );
  },
);
