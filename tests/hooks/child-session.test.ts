/**
 * What the hooks give a declared child session (`OPEN_SECOND_BRAIN_SESSION_ROLE`
 * set to `child`): the rules and the line that says who reads its report, at
 * the start and after a compaction, and no lane that speaks to the owner's
 * own session. Any other value is a main session.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { projectFolder, STORE, type Place } from "../../benchmarks/lib/place.ts";
import { NAMES_THE_BOARD } from "../../benchmarks/lib/questions.ts";
import { loadSessionRole } from "../../src/core/runtime/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";
import { LANES, saidAndRead, type LanePlace } from "./fixtures/prompt-lanes.ts";
import {
  A_RULE,
  EARLIER_NOTE,
  OWNERS_LANES,
  toldBrain,
  type ToldBrain,
} from "./fixtures/told-brain.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const { REPORTING_LINE, SESSION_ROLE_ENV } = await loadSessionRole();

const CHILD = { [SESSION_ROLE_ENV]: "child" };

/** `backlog-nudge.test.ts` and the tests of the other lanes hold their own case. */
const READS_NOTHING: ReadonlySet<string> = new Set(["post-write-reminder"]);

let work: string;
let place: Place;
let runHook: ToldBrain["runHook"];

// The brain is made through the shell entry, which Windows has in another form.
const onPosix = process.platform === "win32" ? describe.skip : describe;

onPosix("a declared child", () => {
  beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), "o2b-child-"));
    ({ place, runHook } = await toldBrain(work));
  });
  afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));

  const start = (session: string, source = "startup"): Record<string, unknown> => ({
    hook_event_name: "SessionStart",
    session_id: session,
    source,
  });

  describe("its start text", () => {
    test.each(["startup", "compact"])(
      "after %s: the rules and the reporting line",
      async (source) => {
        const { text } = await runHook("active-inject", start("child-1", source), CHILD);
        expect(text.startsWith(`${REPORTING_LINE}\n\n`)).toBe(true);
        expect(text).toContain(A_RULE);
        for (const said of Object.values(OWNERS_LANES)) expect(text).not.toContain(said);
        expect(text).not.toMatch(NAMES_THE_BOARD);
      },
    );

    test.each([undefined, "", "main", "Child"])(
      "the value %p gets every lane and no reporting line",
      async (value) => {
        const env: Record<string, string> =
          value === undefined ? {} : { [SESSION_ROLE_ENV]: value };
        const { text } = await runHook("active-inject", start("main-1"), env);
        expect(text).toContain(A_RULE);
        for (const said of Object.values(OWNERS_LANES)) expect(text).toContain(said);
        expect(text).not.toContain(EARLIER_NOTE);
        expect(text).not.toContain(REPORTING_LINE);
      },
    );

    test("with the re-delivery of parts switched on its text is still one part", async () => {
      const env = {
        OPEN_SECOND_BRAIN_REGROUND_PARTS_ENABLED: "true",
        OPEN_SECOND_BRAIN_REGROUND_PART_CHARS: "2000",
      };
      const prompt = (session: string) => ({
        hook_event_name: "UserPromptSubmit",
        session_id: session,
        prompt: "Go on.",
      });
      // Only a host known by its payload gets its text in parts.
      const compact = (session: string) => ({
        ...start(session, "compact"),
        transcript_path: `/home/u/.claude/projects/p/${session}.jsonl`,
      });
      await runHook("active-inject", compact("main-2"), env);
      expect((await runHook("reground-deliver", prompt("main-2"), env)).text).not.toBe("");
      const { text: whole } = await runHook("active-inject", compact("child-2"), CHILD);
      const { text } = await runHook("active-inject", compact("child-2"), { ...env, ...CHILD });
      expect(text).toBe(whole);
      const rest = await runHook("reground-deliver", prompt("child-2"), { ...env, ...CHILD });
      expect(rest.text).toBe("");
    });
  });

  test("where its project stands is not told; another session of the folder is told", async () => {
    const git = ["git", "-c", "user.name=A", "-c", "user.email=a@example.org"];
    const commit = [...git, "commit", "--allow-empty", "-q", "-m", "the scale moves"];
    expect((await place.run(commit, { cwd: projectFolder(place) })).code).toBe(0);
    const env = { OPEN_SECOND_BRAIN_PROJECT_RESUME_BUDGET_MS: "20000" };
    expect((await runHook("session-resume", start("child-3"), { ...env, ...CHILD })).text).toBe("");
    const main = await runHook("session-resume", start("main-3"), env);
    expect(main.text).toContain("the scale moves");
  });

  test("what it does is still captured", async () => {
    const prompt = {
      hook_event_name: "UserPromptSubmit",
      session_id: "child-4",
      prompt: "@o2b feedback positive topic=ledger principle=close-the-month-in-order",
    };
    const env = { ...CHILD, OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0" };
    expect((await runHook("session-capture", prompt, env)).text).toBe("");
    const events = join(place.outside, STORE, "shared", "events");
    const written = readdirSync(events, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"));
    expect(written.join("\n")).toContain("close-the-month-in-order");
  });
});

describe("the optional lanes, switched on", () => {
  let place: LanePlace;
  beforeEach(() => {
    const root = mkdtempSync(join(tmpdir(), "o2b-child-lanes-"));
    place = { root, vault: join(root, "vault") };
    mkdirSync(join(place.vault, "Brain"), { recursive: true });
  });
  afterEach(async () => {
    await waitForSelfHealChildren(place.vault);
    rmSync(place.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  for (const lane of LANES) {
    test(`${lane.hook} says nothing to a child and reads nothing of the brain`, async () => {
      await lane.seed(place);
      expect(await saidAndRead(place, lane, CHILD)).toEqual({ said: null, read: [] });
      const other = await saidAndRead(place, lane, { [SESSION_ROLE_ENV]: "main" });
      expect(other.said).toContain(lane.says);
      expect(other.read.length > 0).toBe(!READS_NOTHING.has(lane.hook));
    });
  }
});
