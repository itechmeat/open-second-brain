/**
 * The commands of other modules that hand notes operations to the
 * synchronous functions they run: the marker grammar, the walk over the
 * note roots, the merge chain, the link rewrite, the record reads of the
 * doctor pass and the review queue. Each command is traced
 * in a fresh process against a fresh copy of the rules output fixture. The
 * operations come through the notes door where the command runs, and no
 * command loads more files than it did when those functions imported the
 * notes files themselves.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  test,
} from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { machineStatePath } from "../../src/core/state/machine-state.ts";
import { importSessionRecall } from "../../src/core/brain/session-recall.ts";
import { traceCliRoute } from "../helpers/route-load-trace.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 2);

const NOTES_OPENER = "src/core/brain/notes/open.ts";

/** One traced command: the files it loads now and loaded before, and whether it opens the notes door. */
interface Route {
  readonly args: ReadonlyArray<string>;
  readonly opens: boolean;
  readonly pin: number;
  /** Files the command must not load, when it needs only a part of a module. */
  readonly without?: RegExp;
  readonly base: number;
  /** What the JSON answer holds; absent for a command that answers in text. */
  readonly answer?: Record<string, unknown>;
  /** What the output says, for a command that answers in text or refuses. */
  readonly says?: string;
  /** The exit code of the command on the fixture, when it is not zero. */
  readonly exitCode?: number;
  /** Writes what the command needs into the fixture and answers the arguments to add. */
  readonly seed?: (f: Fixture) => ReadonlyArray<string>;
}

const LETTER_SESSION = "route-pin-session";
const LETTER_ID = "extract-signals-b046c8451488";

/** A letter whose payload can run again: its session is known and its one item is missing. */
function recoverableLetter(f: Fixture): ReadonlyArray<string> {
  const saved = { ...process.env };
  Object.assign(process.env, envFor(f));
  try {
    importSessionRecall(f.vault, {
      sessionId: LETTER_SESSION,
      turns: [{ turnId: "t1", timestamp: ROUTE_NOW_ISO, role: "user", text: "Pin every route." }],
      createdAt: ROUTE_NOW_ISO,
    });
    // The record as a failed commit writes it, under the machine state of the fixture.
    const dir = machineStatePath(f.vault, ".open-second-brain", "dead-letters");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${LETTER_ID}.json`),
      JSON.stringify({
        schema_version: 2,
        id: LETTER_ID,
        lane: "extract-signals",
        step: "extract-signals",
        reference: LETTER_SESSION,
        target: "Brain/inbox",
        attempted: 1,
        found: 0,
        missing: ["items[0]:route-pin"],
        payload: {
          items: [
            {
              topic: "route-pin",
              signal: "positive",
              principle: "Pin the load of every route in a test.",
              confidence: 0.9,
            },
          ],
        },
        outcome: "partial",
        first_error: "EIO: i/o error",
        recorded_at: ROUTE_NOW_ISO,
      }),
    );
    return [LETTER_ID];
  } finally {
    for (const key of Object.keys(envFor(f))) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

const ROUTES: ReadonlyArray<Route> = [
  {
    args: ["capture", "buy milk", "--guidance", "sort it", "--json"],
    opens: true,
    pin: 309,
    base: 340,
    answer: { ok: true, body: "buy milk", guidance: "sort it" },
  },
  {
    args: ["distill", "source.md", "--claims", '[{"text":"The sky is blue."}]', "--json"],
    opens: true,
    pin: 321,
    base: 353,
    answer: { ok: true, created: true, claim_count: 1 },
  },
  {
    args: ["today", "--json"],
    opens: true,
    pin: 427,
    base: 462,
    answer: { errors: [] },
  },
  {
    args: ["scan-citations", "--path", "Notes", "--json"],
    opens: true,
    pin: 382,
    base: 415,
    answer: { ok: true, scanned: 1, found: 1, promoted: 1 },
  },
  {
    args: ["lint", "--consolidate", "--apply", "--yes", "--json"],
    opens: true,
    pin: 324,
    base: 351,
    answer: { ok: true, applied: true, files_written: 1 },
  },
  { args: ["actions", "--json"], opens: true, pin: 336, base: 365, answer: { ok: true } },
  { args: ["page-dedup", "--json"], opens: false, pin: 298, base: 329, answer: { ok: true } },
  {
    args: ["digest", "--json"],
    opens: true,
    pin: 531,
    base: 584,
    answer: { schema_version: 1 },
  },
  {
    args: ["summary", "--skip-dream", "--json"],
    opens: true,
    pin: 940,
    base: 1088,
    answer: { ok: true },
  },
  { args: ["hygiene", "scan", "--json"], opens: false, pin: 510, base: 743, answer: {} },
  {
    args: ["hygiene", "apply", "--ids", "absent", "--json"],
    opens: true,
    pin: 566,
    base: 762,
    answer: { result: { applied: [], errors: [] } },
  },
  {
    args: ["lifecycle", "correct", "Brain/preferences/pref-pin-a.md", "--value", "x", "--json"],
    opens: true,
    pin: 434,
    base: 472,
    answer: { ok: true, dry_run: true },
  },
  {
    args: ["doctor", "--json"],
    opens: true,
    pin: 918,
    base: 1068,
    answer: {},
    exitCode: 1,
  },
  {
    args: ["doctor", "--repair", "--json"],
    opens: true,
    pin: 912,
    base: 1068,
    answer: {},
  },
  {
    args: ["health"],
    opens: true,
    pin: 896,
    base: 1038,
    exitCode: 1,
    says: "[ERROR]",
  },
  {
    args: ["status", "--json"],
    opens: true,
    pin: 990,
    base: 1114,
    answer: {},
  },
  {
    // Only a scan opens the doctor.
    args: ["trigger", "list", "--json"],
    opens: false,
    pin: 342,
    base: 939,
    without: /^src\/core\/brain\/doctor\//u,
    answer: {},
  },
  {
    args: ["trigger", "scan", "--json"],
    opens: true,
    pin: 908,
    base: 1046,
    answer: {},
  },
  {
    args: ["explorer"],
    // The fixture holds a page the graph refuses, so the live view stops before it
    // serves, and before it loads the diagnosis it would serve.
    exitCode: 1,
    opens: false,
    without: /^src\/core\/(?:brain\/doctor\/|store-migration\/(?:index|open)\.ts)/u,
    pin: 528,
    base: 1119,
    says: "could not be parsed, so the graph would be incomplete",
  },
  {
    args: ["validate", "--paths", "Notes/route-pin.md", "--json"],
    opens: true,
    pin: 337,
    base: 382,
    answer: {
      ok: false,
      selected: 1,
      findings: [{ severity: "error", page: "Notes/route-pin.md" }],
    },
    exitCode: 1,
  },
  {
    args: ["vitals", "--json"],
    opens: false,
    pin: 534,
    // The scorecard reads the semantic report, not a pass.
    without: /^src\/core\/brain\/doctor\/(?:run|repair|installation-checks)\.ts$/u,
    base: 1015,
    answer: {},
  },
  {
    args: ["inbox-drain", "--json"],
    opens: true,
    pin: 505,
    base: 549,
    answer: {},
  },
  {
    args: ["dead-letters", "--json"],
    opens: true,
    pin: 413,
    base: 440,
    answer: {},
  },
  {
    args: ["dead-letters", "recover", "--json"],
    seed: recoverableLetter,
    opens: true,
    pin: 413,
    base: 440,
    answer: { ok: true, mode: "dry-run", items: [{ topic: "route-pin", verdict: "write" }] },
  },
  {
    args: ["doctor", "--repair", "--apply", "--yes", "--json"],
    opens: true,
    pin: 912,
    base: 1068,
    answer: {},
  },
  {
    // Without a payload the event is unknown: the capture still takes its operations.
    args: ["session-hook", "--json"],
    opens: true,
    pin: 568,
    base: 743,
    answer: { ok: true, event: "unknown" },
  },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-notes-callers-cli-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

function preference(slug: string, extra: ReadonlyArray<string>, body: string): string {
  return [
    "---",
    "kind: brain-preference",
    `id: pref-${slug}`,
    "created_at: 2026-01-01T00:00:00Z",
    "tags: [brain, brain/preference]",
    "topic: route-pin",
    "_status: confirmed",
    "principle: Pin the load of every route",
    "_evidenced_by: []",
    "_confidence: low",
    "_applied_count: 0",
    "_violated_count: 0",
    "_last_evidence_at: null",
    "pinned: false",
    ...extra,
    "---",
    body,
    "",
  ].join("\n");
}

/** A copy of the fixture whose vault holds a note, a source and a link to a merged page. */
function newFixture(): Fixture {
  const f = copyFixture(template);
  fresh.push(f);
  const preferences = join(f.vault, "Brain", "preferences");
  mkdirSync(preferences, { recursive: true });
  mkdirSync(join(f.vault, "Notes"), { recursive: true });
  writeFileSync(
    join(f.vault, "Notes", "route-pin.md"),
    "# Route pin\n\n[Source: Route pin, 2026-01-02]\n",
  );
  writeFileSync(join(f.vault, "source.md"), "# Source\n\nThe sky is blue.\n");
  writeFileSync(join(preferences, "pref-pin-a.md"), preference("pin-a", [], "see [[pref-pin-b]]"));
  writeFileSync(
    join(preferences, "pref-pin-b.md"),
    preference("pin-b", ["merged_into: pref-pin-a"], ""),
  );
  return f;
}

describe("the commands that hand notes operations to other modules", () => {
  for (const route of ROUTES) {
    test(`brain ${route.args.join(" ")} loads within its pinned figure`, () => {
      const f = newFixture();
      const args = ["brain", ...route.args, ...(route.seed?.(f) ?? [])];
      const trace = traceCliRoute(args, envFor(f), f.root, ROUTE_NOW_ISO);
      expect(trace.exitCode).toBe(route.exitCode ?? 0);
      if (route.answer !== undefined) expect(JSON.parse(trace.stdout)).toMatchObject(route.answer);
      if (route.says !== undefined) expect(trace.stdout + trace.stderr).toContain(route.says);
      console.log(
        `brain ${route.args.join(" ")}: ${trace.files.length} files (before ${route.base})`,
      );
      expect(trace.files.includes(NOTES_OPENER)).toBe(route.opens);
      expect(trace.files.filter((file) => route.without?.test(file) === true)).toEqual([]);
      expect(trace.files.length).toBeLessThanOrEqual(route.pin);
      expect(route.pin).toBeLessThanOrEqual(route.base);
    });
  }
});
