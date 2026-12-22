/**
 * The commands of other modules that hand notes operations to the
 * synchronous functions they run: the marker grammar, the walk over the
 * note roots, the merge chain and the link rewrite. Each command is traced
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
import { traceCliRoute } from "../helpers/route-load-trace.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 2);

const NOTES_OPENER = "src/core/brain/notes/open.ts";

/** One traced command: the files it loads now and loaded before, and whether it opens the notes door. */
interface Route {
  readonly args: ReadonlyArray<string>;
  readonly opens: boolean;
  readonly pin: number;
  readonly base: number;
  readonly answer: Record<string, unknown>;
}

const ROUTES: ReadonlyArray<Route> = [
  {
    args: ["capture", "buy milk", "--guidance", "sort it", "--json"],
    opens: true,
    pin: 338,
    base: 340,
    answer: { ok: true, body: "buy milk", guidance: "sort it" },
  },
  {
    args: ["distill", "source.md", "--claims", '[{"text":"The sky is blue."}]', "--json"],
    opens: true,
    pin: 351,
    base: 353,
    answer: { ok: true, created: true, claim_count: 1 },
  },
  {
    args: ["today", "--json"],
    opens: true,
    pin: 459,
    base: 462,
    answer: { errors: [] },
  },
  {
    args: ["scan-citations", "--path", "Notes", "--json"],
    opens: true,
    pin: 413,
    base: 415,
    answer: { ok: true, scanned: 1, found: 1, promoted: 1 },
  },
  {
    args: ["lint", "--consolidate", "--apply", "--yes", "--json"],
    opens: true,
    pin: 350,
    base: 351,
    answer: { ok: true, applied: true, files_written: 1 },
  },
  { args: ["actions", "--json"], opens: true, pin: 362, base: 365, answer: { ok: true } },
  { args: ["page-dedup", "--json"], opens: false, pin: 324, base: 329, answer: { ok: true } },
  {
    args: ["digest", "--json"],
    opens: true,
    pin: 580,
    base: 584,
    answer: { schema_version: 1 },
  },
  {
    args: ["summary", "--skip-dream", "--json"],
    opens: true,
    pin: 1083,
    base: 1088,
    answer: { ok: true },
  },
  { args: ["hygiene", "scan", "--json"], opens: false, pin: 733, base: 743, answer: {} },
  {
    args: ["hygiene", "apply", "--ids", "absent", "--json"],
    opens: true,
    pin: 755,
    base: 762,
    answer: { result: { applied: [], errors: [] } },
  },
  {
    args: ["lifecycle", "correct", "Brain/preferences/pref-pin-a.md", "--value", "x", "--json"],
    opens: true,
    pin: 465,
    base: 472,
    answer: { ok: true, dry_run: true },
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
      const trace = traceCliRoute(["brain", ...route.args], envFor(f), f.root, ROUTE_NOW_ISO);
      expect(trace.exitCode).toBe(0);
      expect(JSON.parse(trace.stdout)).toMatchObject(route.answer);
      console.log(`brain ${route.args[0]}: ${trace.files.length} files (before ${route.base})`);
      expect(trace.files.includes(NOTES_OPENER)).toBe(route.opens);
      expect(trace.files.length).toBeLessThanOrEqual(route.pin);
      expect(route.pin).toBeLessThanOrEqual(route.base);
    });
  }
});
