/**
 * The deterministic store-only fixture of the rules output compatibility
 * and route tests: owner edits, held rules, private rules, retired rules
 * and strike remedies, rendered through the view.
 */
import { PULSE_HOST_FACTS } from "../../src/core/maintenance/pulse-operations.ts";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { appendRecord } from "../../src/core/store/appender.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { runViewPass } from "../../src/core/view/render.ts";
import { claimViewWriter } from "./view-writer.ts";
import { NO_OUTDATED_SERVERS } from "../../src/core/pulse/outdated-marks.ts";
import type { ViewPulseOperations } from "../../src/core/view/index.ts";
import { maskTempRoot } from "../helpers/temp-root-mask.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { VIEW_RULES, VIEW_TOPICS } from "./view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "./pulse-operations.ts";

export const FIXTURE_DIR = join(import.meta.dir, "..", "fixtures", "rules-output");
const WRITE_FIXTURES = process.env["O2B_WRITE_RULES_OUTPUT"] === "1";
const STORE_ID = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const DEVICE = "test-device";
export const AGENT = "capture-agent";
export const CONCISE_PREFERENCE_ID = "pref-concise-notes";
export const ROUTE_NOW_ISO = "2026-11-15T12:00:00.000Z";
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

export interface Fixture {
  readonly root: string;
  readonly vault: string;
  readonly storeRoot: string;
  readonly configPath: string;
  readonly pageBytes: { readonly rules: string; readonly about: string };
  cleanup(): void;
}

export function envFor(f: {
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
export function makeFixture(prefix: string): Fixture {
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
        preference: CONCISE_PREFERENCE_ID,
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
        preference: CONCISE_PREFERENCE_ID,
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
        preference: CONCISE_PREFERENCE_ID,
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

/** A fresh copy of a built template for one route, with its config pointing at its own vault. */
export function copyFixture(template: Fixture): Fixture {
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

export function fixtureBytes(value: unknown, root: string): string {
  return `${JSON.stringify(normalise(value, root), null, 2)}\n`;
}

export const COMMANDS: ReadonlyArray<{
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
      CONCISE_PREFERENCE_ID,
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
  { name: "audit", args: ["brain", "audit", CONCISE_PREFERENCE_ID, "--json"] },
  { name: "lifecycle", args: ["brain", "lifecycle", "tip", CONCISE_PREFERENCE_ID, "--json"] },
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

export const TOOLS: ReadonlyArray<{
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
      pref_id: CONCISE_PREFERENCE_ID,
      artifact: "[[notes/captured]]",
      result: "applied",
      agent: "evidence-agent",
    },
  },
  { name: "brain_expire", args: { id: "pref-local-formatter", expires: "2027-02-01" } },
  { name: "brain_retention", args: {} },
  { name: "brain_audit", args: { pref_id: CONCISE_PREFERENCE_ID } },
  { name: "brain_extract_signals", args: { session: "missing-session" } },
  { name: "brain_lifecycle", args: { action: "tip", id: CONCISE_PREFERENCE_ID } },
  { name: "brain_rules", args: { action: "unclassified" } },
];
