/**
 * Rules output compatibility: one deterministic store-only fixture with
 * owner edits, held rules, private rules, retired rules and strike
 * remedies renders `rules.md` and `about-me.md` through the view and
 * answers every owned route of the rules module. The bytes of both pages
 * and, per route, the command's stdout, stderr and exit code or the tool
 * result are committed under `tests/fixtures/rules-output/`; this test
 * regenerates them from the same fixture and compares bytes.
 */
import { PULSE_HOST_FACTS } from "../../src/core/maintenance/pulse-operations.ts";
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { appendRecord } from "../../src/core/store/appender.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { runViewPass } from "../../src/core/view/render.ts";
import { claimViewWriter } from "../helpers/view-writer.ts";
import { NO_OUTDATED_SERVERS } from "../../src/core/pulse/outdated-marks.ts";
import type { ViewPulseOperations } from "../../src/core/view/index.ts";
import { maskTempRoot } from "../helpers/temp-root-mask.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import { runCli } from "../helpers/run-cli.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../helpers/pulse-operations.ts";

const FIXTURE_DIR = join(import.meta.dir, "..", "fixtures", "rules-output");
const WRITE_FIXTURES = process.env["O2B_WRITE_RULES_OUTPUT"] === "1";
const STORE_ID = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const DEVICE = "test-device";
const AGENT = "capture-agent";
const ROUTE_NOW_ISO = "2026-11-15T12:00:00.000Z";
const BASE_MS = Date.parse("2026-11-01T09:00:00.000Z");
const DAY = 86_400_000;
const mkTemp = tempDirs();

/** The pulse operations a render pass needs; the pages of this fixture never use the pulse page. */
const PULSE_VIEW: ViewPulseOperations = {
  ...VIEW_PULSE,
  renderPage: () => "",
  refreshPage: () => "nothing",
  viewWriterOf: () => null,
  pageFile: () => null,
  pageLocation: () => null,
  launch: { o2bCommand: () => [], spawnSelfDetached: () => ({ pid: 0 }) },
  servedAddress: () => null,
  outdatedServers: () => NO_OUTDATED_SERVERS,
  boardPage: { load: async () => null },
  host: PULSE_HOST_FACTS,
};

interface Fixture {
  readonly root: string;
  readonly vault: string;
  readonly storeRoot: string;
  readonly configPath: string;
  readonly pageBytes: { readonly rules: string; readonly about: string };
  cleanup(): void;
}

function envFor(f: {
  root: string;
  storeRoot: string;
  configPath: string;
}): Record<string, string> {
  return {
    OPEN_SECOND_BRAIN_CONFIG: f.configPath,
    OPEN_SECOND_BRAIN_STORE_ROOT: f.storeRoot,
    O2B_DEVICE_ID: DEVICE,
    HOME: join(f.root, "home"),
    XDG_CONFIG_HOME: join(f.root, "config"),
    XDG_CACHE_HOME: join(f.root, "cache"),
    XDG_DATA_HOME: join(f.root, "data"),
    XDG_STATE_HOME: join(f.root, "state"),
    LOCALAPPDATA: join(f.root, "state"),
  };
}

function prefFields(
  principle: string,
  topic: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    principle,
    status: "confirmed",
    topic,
    scope: "writing",
    tags: ["brain/preference"],
    created_at: new Date(BASE_MS - 5 * DAY).toISOString(),
    unconfirmed_until: new Date(BASE_MS - 4 * DAY).toISOString(),
    confirmed_at: new Date(BASE_MS - 4 * DAY).toISOString(),
    evidenced_by: [],
    ...extra,
  };
}

/** Build the deterministic store-only fixture from literal records. */
function makeFixture(prefix: string): Fixture {
  const root = mkTemp(prefix);
  const vault = join(root, "vault");
  const storeRoot = join(root, "store");
  const configPath = join(root, "config.yaml");
  const viewDir = join(root, "view");
  for (const dir of [vault, viewDir, join(root, "home"), join(root, "state")]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(configPath, `vault: ${vault}\nagent_name: ${AGENT}\n`);
  const dirs = {
    platform: process.platform,
    home: join(root, "home"),
    env: {
      XDG_STATE_HOME: join(root, "state"),
      LOCALAPPDATA: join(root, "state"),
    },
  };
  initStore({ root: storeRoot, storeId: STORE_ID, partitions: ["shared", "private"] });
  const store = openStore({ root: storeRoot, device: DEVICE, dirs });
  let at = BASE_MS - 10 * DAY;
  const add = (
    input: Parameters<typeof appendRecord>[1],
    ms: number = (at += 1000),
  ): ReturnType<typeof appendRecord> => appendRecord(store, input, { now: () => ms });

  add(
    {
      partition: "shared",
      stream: "settings",
      kind: "setting-set",
      agent: "operator",
      body: {
        authority: "human",
        key: "permissions.document",
        value: "version: 1\ndefault_action: allow\ncaptured_unknown_key: true\n",
      },
    },
    BASE_MS - 9 * DAY,
  );

  // Owner edit: an agent wrote the rule, the owner reworded it later.
  add(
    {
      partition: "shared",
      stream: "events",
      kind: "preference-set",
      agent: "agent-one",
      body: {
        authority: "agent",
        preference: "pref-concise-notes",
        fields: prefFields("Keep notes short.", "concise-notes"),
      },
    },
    BASE_MS - 8 * DAY,
  );
  add(
    {
      partition: "shared",
      stream: "events",
      kind: "preference-set",
      agent: "owner",
      body: {
        authority: "human",
        preference: "pref-concise-notes",
        fields: { principle: "Keep notes short and plain." },
      },
    },
    BASE_MS - 7 * DAY,
  );
  add(
    {
      partition: "shared",
      stream: "events",
      kind: "rule-subject",
      agent: "owner",
      body: {
        authority: "human",
        preference: "pref-concise-notes",
        about: "person",
        facet: "tone",
      },
    },
    BASE_MS - 7 * DAY + 500,
  );

  // A held rule: an agent's person subject names a project the store knows.
  add(
    {
      partition: "shared",
      stream: "events",
      kind: "preference-set",
      agent: "agent-two",
      body: {
        authority: "agent",
        preference: "pref-alpha-scripts",
        fields: prefFields("Use Alpha scripts for deployments.", "alpha-scripts", {
          scope: "process",
        }),
      },
    },
    BASE_MS - 6 * DAY,
  );
  const heldSubject = add(
    {
      partition: "shared",
      stream: "events",
      kind: "rule-subject",
      agent: "agent-two",
      body: {
        authority: "agent",
        preference: "pref-alpha-scripts",
        about: "person",
        facet: "working-style",
      },
    },
    BASE_MS - 6 * DAY + 500,
  );
  add(
    {
      partition: "shared",
      stream: "events",
      kind: "rule-subject-quarantine",
      agent: "agent-two",
      body: {
        authority: "agent",
        preference: "pref-alpha-scripts",
        subject: heldSubject.record.id,
        reason: "it names project Alpha",
      },
    },
    BASE_MS - 6 * DAY + 1000,
  );

  // Project, environment and unclassified rules.
  add(
    {
      partition: "shared",
      stream: "events",
      kind: "preference-set",
      agent: "agent-one",
      body: {
        authority: "agent",
        preference: "pref-test-first",
        fields: prefFields("Run the test suite before every commit.", "test-first", {
          scope: "testing",
        }),
      },
    },
    BASE_MS - 5 * DAY,
  );
  add(
    {
      partition: "shared",
      stream: "events",
      kind: "rule-subject",
      agent: "owner",
      body: {
        authority: "human",
        preference: "pref-test-first",
        about: "project",
        project: "Alpha",
      },
    },
    BASE_MS - 5 * DAY + 500,
  );
  add(
    {
      partition: "shared",
      stream: "events",
      kind: "preference-set",
      agent: "agent-one",
      body: {
        authority: "agent",
        preference: "pref-local-formatter",
        fields: prefFields("Use the local formatter for scripts.", "local-formatter", {
          scope: "tooling",
        }),
      },
    },
    BASE_MS - 4 * DAY,
  );
  add(
    {
      partition: "shared",
      stream: "events",
      kind: "rule-subject",
      agent: "owner",
      body: {
        authority: "human",
        preference: "pref-local-formatter",
        about: "environment",
      },
    },
    BASE_MS - 4 * DAY + 500,
  );
  add(
    {
      partition: "shared",
      stream: "events",
      kind: "preference-set",
      agent: "agent-one",
      body: {
        authority: "agent",
        preference: "pref-small-functions",
        fields: prefFields("Prefer small functions.", "small-functions", { scope: "coding" }),
      },
    },
    BASE_MS - 3 * DAY,
  );

  // A private rule (withheld from the shared pages).
  add(
    {
      partition: "private",
      stream: "events",
      kind: "preference-set",
      agent: "agent-one",
      body: {
        authority: "agent",
        preference: "pref-private-checklist",
        fields: prefFields("Keep the launch checklist private.", "private-checklist", {
          scope: "personal",
        }),
      },
    },
    BASE_MS - 3 * DAY + 500,
  );
  add(
    {
      partition: "private",
      stream: "events",
      kind: "rule-subject",
      agent: "agent-one",
      body: {
        authority: "agent",
        preference: "pref-private-checklist",
        about: "person",
        facet: "identity",
      },
    },
    BASE_MS - 3 * DAY + 1000,
  );

  // A retired rule for retention and audit surfaces.
  add(
    {
      partition: "shared",
      stream: "events",
      kind: "preference-set",
      agent: "owner",
      body: {
        authority: "human",
        preference: "pref-no-tabs",
        fields: prefFields("Avoid tabs in prose.", "no-tabs", {
          status: "retired",
          retired_at: "2026-10-01T09:00:00.000Z",
          retired_reason: "user-rejected",
          retired_by: AGENT,
          created_at: "2026-09-01T09:00:00.000Z",
          unconfirmed_until: "2026-09-08T09:00:00.000Z",
          confirmed_at: "2026-09-08T09:00:00.000Z",
        }),
      },
    },
    BASE_MS - 2 * DAY,
  );

  // A captured signal for the signal retire route.
  add(
    {
      partition: "shared",
      stream: "events",
      kind: "signal",
      agent: AGENT,
      scope: "writing",
      body: {
        id: "sig-2026-11-01-captured",
        path: "Brain/inbox/sig-2026-11-01-captured.md",
        staged: false,
        frontmatter: {
          kind: "brain-signal",
          id: "sig-2026-11-01-captured",
          created_at: "2026-11-01T10:00:00.000Z",
          tags: ["brain/signal"],
          topic: "captured",
          signal: "positive",
          agent: AGENT,
          principle: "Capture the current rule.",
          scope: "writing",
          source: ["[[notes/captured]]"],
        },
        raw: "Capture the current rule.",
        raw_shape: "bare",
      },
    },
    BASE_MS - DAY,
  );

  // Three strikes within thirty days: the feedback tool answers the remedy.
  for (let i = 0; i < 3; i++) {
    add(
      {
        partition: "shared",
        stream: "events",
        kind: "rule-strike",
        agent: AGENT,
        body: {
          authority: "agent",
          agent: AGENT,
          preference: "pref-alpha-scripts",
          reason: `refused person rule ${i + 1}`,
          at: new Date(BASE_MS - (3 - i) * DAY).toISOString(),
        },
      },
      BASE_MS - (3 - i) * DAY + 1000,
    );
  }

  // Render rules.md and about-me.md through the view.
  let clock = BASE_MS + 5 * DAY;
  const now = () => clock;
  claimViewWriter(store, { agent: AGENT, now });
  for (let i = 0; i < 2; i++) {
    clock += 1000;
    runViewPass(store, {
      pulse: PULSE_VIEW,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: viewDir,
      vault: null,
      agent: AGENT,
      now,
    });
  }
  return {
    root,
    vault,
    storeRoot,
    configPath,
    pageBytes: {
      rules: readFileSync(join(viewDir, "rules.md"), "utf8"),
      about: readFileSync(join(viewDir, "about-me.md"), "utf8"),
    },
    cleanup: () => undefined,
  };
}

let template: Fixture;

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-rules-output-template-");
});

afterAll(() => {
  setSystemTime();
});

/** A fresh copy of the template for one route, with its config pointing at its own vault. */
function copyFixture(): Fixture {
  const root = mkTemp("o2b-rules-output-run-");
  cpSync(template.root, root, { recursive: true });
  const vault = join(root, "vault");
  const storeRoot = join(root, "store");
  const configPath = join(root, "config.yaml");
  writeFileSync(configPath, `vault: ${vault}\nagent_name: ${AGENT}\n`);
  return {
    root,
    vault,
    storeRoot,
    configPath,
    pageBytes: template.pageBytes,
    cleanup: () => undefined,
  };
}

function normalise(value: unknown, root: string): unknown {
  if (typeof value === "string") return maskTempRoot(value, root);
  if (Array.isArray(value)) return value.map((item) => normalise(item, root));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, normalise(v, root)]),
    );
  }
  return value;
}

function fixtureBytes(value: unknown, root: string): string {
  return `${JSON.stringify(normalise(value, root), null, 2)}\n`;
}

function readOrWrite(rel: string, text: string): void {
  const file = join(FIXTURE_DIR, rel);
  if (WRITE_FIXTURES) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text, "utf8");
  }
  expect({ file: rel, bytes: readFileSync(file, "utf8") }).toEqual({ file: rel, bytes: text });
}

const COMMANDS: ReadonlyArray<{
  readonly name: string;
  readonly args: ReadonlyArray<string>;
}> = [
  {
    name: "feedback",
    args: [
      "brain",
      "feedback",
      "--topic",
      "concise-reports",
      "--signal",
      "positive",
      "--principle",
      "Keep reports concise.",
      "--scope",
      "writing",
      "--force-confirmed",
      "--date",
      "2026-11-15",
      "--json",
    ],
  },
  {
    name: "apply-evidence",
    args: [
      "brain",
      "apply-evidence",
      "--pref",
      "pref-concise-notes",
      "--artifact",
      "[[notes/captured]]",
      "--result",
      "applied",
      "--agent",
      "evidence-agent",
      "--json",
    ],
  },
  { name: "retention", args: ["brain", "retention", "--json"] },
  {
    name: "reject",
    args: [
      "brain",
      "reject",
      "--id",
      "pref-small-functions",
      "--reason",
      "Replaced by a shorter rule",
      "--json",
    ],
  },
  {
    name: "merge",
    args: [
      "brain",
      "merge",
      "pref-local-formatter",
      "pref-test-first",
      "--dry-run",
      "--force",
      "--json",
    ],
  },
  { name: "audit", args: ["brain", "audit", "pref-concise-notes", "--json"] },
  { name: "lifecycle", args: ["brain", "lifecycle", "tip", "pref-concise-notes", "--json"] },
  {
    name: "expire",
    args: ["brain", "expire", "pref-local-formatter", "--expires", "2027-01-15", "--json"],
  },
  { name: "rules", args: ["brain", "rules", "unclassified", "--json"] },
  { name: "standing-rules", args: ["brain", "standing-rules", "show", "--json"] },
  { name: "extract-signals", args: ["brain", "extract-signals", "missing-session", "--json"] },
  {
    name: "signal",
    args: [
      "brain",
      "signal",
      "retire",
      "sig-2026-11-01-captured",
      "--reason",
      "Superseded by captured signal",
      "--json",
    ],
  },
  { name: "lessons", args: ["brain", "lessons", "candidates", "--json"] },
];

const TOOLS: ReadonlyArray<{
  readonly name: string;
  readonly args: Record<string, unknown>;
}> = [
  {
    name: "brain_feedback",
    args: {
      topic: "gated-person-rule",
      signal: "positive",
      principle: "Prefer the owner's exact phrasing.",
      about: "person",
      facet: "tone",
    },
  },
  {
    name: "brain_apply_evidence",
    args: {
      pref_id: "pref-concise-notes",
      artifact: "[[notes/captured]]",
      result: "applied",
      agent: "evidence-agent",
    },
  },
  { name: "brain_expire", args: { id: "pref-local-formatter", expires: "2027-02-01" } },
  { name: "brain_retention", args: {} },
  { name: "brain_audit", args: { pref_id: "pref-concise-notes" } },
  { name: "brain_extract_signals", args: { session: "missing-session" } },
  { name: "brain_lifecycle", args: { action: "tip", id: "pref-concise-notes" } },
  { name: "brain_rules", args: { action: "unclassified" } },
];

describe("rules output compatibility", () => {
  test("the two rule pages render from the fixture byte for byte", () => {
    readOrWrite("rules.md", template.pageBytes.rules);
    readOrWrite("about-me.md", template.pageBytes.about);
  });

  for (const command of COMMANDS) {
    test(`command brain ${command.name} matches its fixture`, async () => {
      const f = copyFixture();
      const result = await runCli(command.args, { env: envFor(f), cwd: f.root });
      const text = fixtureBytes(
        {
          stdout: result.stdout,
          stderr: result.stderr,
          returncode: result.returncode,
        },
        f.root,
      );
      readOrWrite(join("commands", `${command.name}.json`), text);
    });
  }

  for (const tool of TOOLS) {
    test(`tool ${tool.name} matches its fixture`, async () => {
      const f = copyFixture();
      const saved = new Map(Object.entries(process.env));
      try {
        const harness = mcpHarness(
          (prefix) => {
            const dir = join(f.root, prefix);
            mkdirSync(dir, { recursive: true });
            return dir;
          },
          { brain: false, config: `agent_name: ${AGENT}\n` },
        );
        Object.assign(process.env, envFor({ ...f, configPath: harness.configPath }));
        const outcome = await harness.call(tool.name, tool.args);
        const text = fixtureBytes(
          {
            isError: outcome.isError,
            text: outcome.text,
            structured: outcome.structured,
          },
          f.root,
        );
        readOrWrite(join("tools", `${tool.name}.json`), text);
      } finally {
        for (const key of Object.keys(process.env)) {
          if (!saved.has(key)) delete process.env[key];
        }
        for (const [key, value] of saved) if (value !== undefined) process.env[key] = value;
      }
    });
  }
});
