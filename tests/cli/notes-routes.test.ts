/**
 * The commands that obtain the policy groups or the rules operations of
 * the notes files where they run: each route traced in a fresh process
 * against a fresh copy of the rules output fixture, its resolved load
 * within the pinned figure. A figure includes the eager closure of each
 * door the command loads at its demand point: the policy door (four files)
 * and the rules door and the claims door with the opener of each (two
 * files each), an accepted load of the
 * notes-owned, non-hot routes. `brain page-dedup --apply` belongs to the
 * upkeep module and loads no more than before it took the link rewrite's
 * operations from its caller.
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

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 3);

/** The resolved files each route loads in a fresh process on this head. */
const HEAD_PINS = {
  noteMove: 593,
  sessionSubmit: 378,
  sessionApprove: 374,
  panelSubmit: 374,
  scanInline: 428,
  applyMarkers: 377,
  pendingList: 378,
  pendingListNotes: 357,
  pendingApply: 369,
  pendingPreview: 364,
  pendingReject: 362,
  pendingSignal: 383,
  dedupApply: 354,
} as const;

/**
 * The resolved files each route loaded before its operations moved to the
 * demand point: the policy groups for the first four, the rules and claims
 * operations for the others.
 */
const BASE_FIGURES = {
  noteMove: 711,
  sessionSubmit: 430,
  sessionApprove: 430,
  panelSubmit: 430,
  scanInline: 535,
  applyMarkers: 512,
  pendingList: 430,
  pendingListNotes: 430,
  pendingApply: 430,
  pendingPreview: 430,
  pendingReject: 430,
  pendingSignal: 430,
  dedupApply: 402,
} as const;

const RULES_DOOR = "src/core/rules/open.ts";
const SIGNAL_READER = "src/core/rules/signal.ts";
const INGEST = "src/core/sources/ingest/ingest.ts";
const DECISION_LEDGER = "src/core/brain/policy/permissions/ledger.ts";

function expectWithinPin(name: keyof typeof HEAD_PINS, files: number): void {
  console.log(`${name} loads ${files} src files (before ${BASE_FIGURES[name]})`);
  expect(files).toBeLessThanOrEqual(HEAD_PINS[name]);
  expect(HEAD_PINS[name]).toBeLessThanOrEqual(BASE_FIGURES[name]);
}

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-notes-cli-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

/** Stage one page in the notes lane of the queue and return its pending id. */
function stagedPage(f: Fixture): string {
  const id = "note-2026-11-01-Route%20pin";
  const lane = join(f.vault, "Brain", "pending", "notes");
  mkdirSync(lane, { recursive: true });
  writeFileSync(join(lane, `${id}.md`), "# Route pin\n", "utf8");
  return id;
}

function newFixture(): Fixture {
  const f = copyFixture(template);
  fresh.push(f);
  return f;
}

function run(f: Fixture, args: ReadonlyArray<string>) {
  return traceCliRoute(args, envFor(f), f.root, ROUTE_NOW_ISO);
}

/** A session opened with review required, and the body file a test submits to it. */
function openedSession(f: Fixture): { readonly id: string; readonly body: string } {
  const opened = run(f, [
    "brain",
    "session",
    "open",
    "--target",
    "Brain/notes/route-pin.md",
    "--require-review",
    "--json",
  ]);
  expect(opened.exitCode).toBe(0);
  const id = (JSON.parse(opened.stdout) as { readonly session_id: string }).session_id;
  const body = join(f.root, "route-pin-body.md");
  writeFileSync(body, "---\nkind: note\n---\n# Route pin\n\nbody\n", "utf8");
  return { id, body };
}

describe("the routes that load the operations of the notes files at their demand point", () => {
  test("brain note-lifecycle move loads within its pinned figure", () => {
    const f = newFixture();
    mkdirSync(join(f.vault, "Notes"), { recursive: true });
    writeFileSync(join(f.vault, "Notes", "route-pin.md"), "# Route pin\n\nbody\n", "utf8");
    const trace = run(f, [
      "brain",
      "note-lifecycle",
      "move",
      "Notes/route-pin.md",
      "Archive/route-pin.md",
      "--apply",
      "--json",
    ]);
    expect(trace.exitCode).toBe(0);
    expect(JSON.parse(trace.stdout)).toMatchObject({ ok: true, applied: true });
    console.log(`brain note-lifecycle move: ${trace.files.length} files`);
    expectWithinPin("noteMove", trace.files.length);
  });

  test("brain session submit loads within its pinned figure", () => {
    const f = newFixture();
    const { id, body } = openedSession(f);
    const trace = run(f, ["brain", "session", "submit", id, "--file", body, "--json"]);
    expect(trace.exitCode).toBe(0);
    expect(JSON.parse(trace.stdout)).toMatchObject({ ok: true, status: "needs-review" });
    console.log(`brain session submit: ${trace.files.length} files`);
    expect(trace.files).not.toContain(INGEST);
    expectWithinPin("sessionSubmit", trace.files.length);
  });

  test("brain session approve loads within its pinned figure", () => {
    const f = newFixture();
    const { id, body } = openedSession(f);
    expect(run(f, ["brain", "session", "submit", id, "--file", body, "--json"]).exitCode).toBe(0);
    const trace = run(f, ["brain", "session", "approve", id, "--json"]);
    expect(trace.exitCode).toBe(0);
    expect(JSON.parse(trace.stdout)).toMatchObject({ ok: true });
    console.log(`brain session approve: ${trace.files.length} files`);
    expect(trace.files).not.toContain(INGEST);
    expectWithinPin("sessionApprove", trace.files.length);
  });

  test("brain session loads the ingest only for a text that calls itself a source page", () => {
    const f = newFixture();
    const { id, body } = openedSession(f);
    const text = "---\nkind: brain-source\nsource_path: Articles/pin.md\n---\n# Route pin\n";
    writeFileSync(body, text, "utf8");
    for (const args of [
      ["submit", id, "--file", body],
      ["approve", id],
    ]) {
      const trace = run(f, ["brain", "session", ...args, "--json"]);
      expect([args[0], trace.exitCode]).toEqual([args[0], 0]);
      expect([args[0], trace.files.includes(INGEST)]).toEqual([args[0], true]);
    }
  });

  test("brain panel submit loads within its pinned figure", () => {
    const f = newFixture();
    const opened = run(f, ["brain", "panel", "open", "Route pin", "--json"]);
    expect(opened.exitCode).toBe(0);
    const id = (JSON.parse(opened.stdout) as { readonly session_id: string }).session_id;
    const body = join(f.root, "route-pin-step.md");
    writeFileSync(body, "Feasible.\n", "utf8");
    const trace = run(f, ["brain", "panel", "submit", id, "--file", body, "--json"]);
    expect(trace.exitCode).toBe(0);
    expect(JSON.parse(trace.stdout)).toMatchObject({ status: "needs-llm-step" });
    console.log(`brain panel submit: ${trace.files.length} files`);
    expect(trace.files).not.toContain(INGEST);
    expectWithinPin("panelSubmit", trace.files.length);
  });

  test("brain scan-inline loads within its pinned figure", () => {
    const f = newFixture();
    mkdirSync(join(f.vault, "Notes"), { recursive: true });
    writeFileSync(
      join(f.vault, "Notes", "route-pin.md"),
      '# Route pin\n\n@osb feedback negative topic=route-pin principle="Pin the route"\n',
      "utf8",
    );
    const trace = run(f, [
      "brain",
      "scan-inline",
      "--path",
      "Notes",
      "--agent",
      "fixture-agent",
      "--json",
    ]);
    expect(trace.exitCode).toBe(0);
    expect(JSON.parse(trace.stdout)).toMatchObject({ found: 1, created: 1, errors: [] });
    console.log(`brain scan-inline: ${trace.files.length} files`);
    expectWithinPin("scanInline", trace.files.length);
  });

  test("brain apply-markers loads within its pinned figure", () => {
    const f = newFixture();
    mkdirSync(join(f.vault, "Notes"), { recursive: true });
    writeFileSync(join(f.vault, "Notes", "route-pin.md"), "# Route pin\n", "utf8");
    const trace = run(f, ["brain", "apply-markers", "--path", "Notes", "--json"]);
    expect(trace.exitCode).toBe(0);
    expect(JSON.parse(trace.stdout)).toMatchObject({ ok: true, apply: false });
    console.log(`brain apply-markers: ${trace.files.length} files`);
    expectWithinPin("applyMarkers", trace.files.length);
  });

  test("brain pending list reads the staged signals within its pinned figure", () => {
    const f = newFixture();
    const trace = run(f, ["brain", "pending", "list", "--json"]);
    expect(trace.exitCode).toBe(0);
    console.log(`brain pending list: ${trace.files.length} files`);
    expectWithinPin("pendingList", trace.files.length);
  });

  test("brain pending list of a lane of pages opens neither the rules handle nor a signal reader", () => {
    const f = newFixture();
    const trace = run(f, ["brain", "pending", "list", "--lane", "notes", "--json"]);
    expect(trace.exitCode).toBe(0);
    console.log(`brain pending list --lane notes: ${trace.files.length} files`);
    expect(trace.files).not.toContain(RULES_DOOR);
    expect(trace.files).not.toContain(SIGNAL_READER);
    expectWithinPin("pendingListNotes", trace.files.length);
  });

  test("brain pending opens the rules for the view folder guard of an apply alone, and a preview without the ledger", () => {
    for (const [name, verb, status, extra] of [
      ["pendingPreview", "apply", "would-apply", ["--dry-run"]],
      ["pendingApply", "apply", "applied", []],
      ["pendingReject", "reject", "rejected", ["--reason", "no"]],
    ] as const) {
      const f = newFixture();
      const id = stagedPage(f);
      const trace = run(f, ["brain", "pending", verb, id, ...extra, "--json"]);
      expect(trace.exitCode).toBe(0);
      expect(JSON.parse(trace.stdout)).toMatchObject({ status });
      console.log(`brain pending ${verb} ${extra.join(" ")}: ${trace.files.length} files`);
      // An applied page asks whether its target lies in the view folder.
      expect(trace.files.includes(RULES_DOOR)).toBe(verb === "apply");
      expect(trace.files).not.toContain(SIGNAL_READER);
      expect(trace.files.includes(DECISION_LEDGER)).toBe(name !== "pendingPreview");
      expectWithinPin(name, trace.files.length);
      expect(trace.files.length).toBeLessThanOrEqual(BASE_FIGURES[name]);
    }
  });

  test("brain pending apply of a signal opens the group that writes its state", () => {
    const f = newFixture();
    const trace = run(f, ["brain", "pending", "apply", "sig-2026-11-01-absent", "--json"]);
    // The queue holds no such signal: refused after its operations are loaded.
    expect(trace.exitCode).toBe(2);
    console.log(`brain pending apply sig-: ${trace.files.length} files`);
    expect(trace.files).toContain(RULES_DOOR);
    expectWithinPin("pendingSignal", trace.files.length);
  });

  test("brain page-dedup --apply loads no more than before", () => {
    const f = newFixture();
    mkdirSync(join(f.vault, "Brain", "preferences"), { recursive: true });
    for (const slug of ["pin-a", "pin-b"]) {
      writeFileSync(
        join(f.vault, "Brain", "preferences", `pref-${slug}.md`),
        [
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
          "---",
          "see [[pref-pin-a]] and [[pref-pin-b]]",
          "",
        ].join("\n"),
        "utf8",
      );
    }
    const trace = run(f, ["brain", "page-dedup", "--apply", "--yes", "--json"]);
    expect(trace.exitCode).toBe(0);
    expect(JSON.parse(trace.stdout)).toMatchObject({ merged: 1, failures: [] });
    console.log(`brain page-dedup --apply: ${trace.files.length} files`);
    expectWithinPin("dedupApply", trace.files.length);
    expect(trace.files.length).toBeLessThanOrEqual(BASE_FIGURES.dedupApply);
  });
});
