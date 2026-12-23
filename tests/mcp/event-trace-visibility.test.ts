/**
 * The answers of `o2b brain event-trace` and of the tool
 * `brain_event_trace` for one day whose events name a page that the
 * owner scope hides. The command reads the day unfiltered, the tool
 * leaves the event out for a caller who may not read the page; both
 * answers are held whole.
 */

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendContinuityRecord } from "../../src/core/audit/continuity/store.ts";
import {
  resolveLogEventTraces,
  type EventTraceSelector,
} from "../../src/core/audit/event-trace.ts";
import { appendLogEvent } from "../../src/core/brain/log.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../src/core/brain/types.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { MCPServer } from "../../src/mcp/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const DAY = "2026-06-15";
const HIDDEN = "pref-other-owner";
const OPEN = "pref-open";

let tmp: string;
let vault: string;
let configPath: string;
let savedConfig: string | undefined;

function preference(id: string, owner: string | null): void {
  writeFileSync(
    join(vault, "Brain", "preferences", `${id}.md`),
    `---\nkind: brain-preference\nid: ${id}\ntitle: ${id}\n${owner === null ? "" : `owner: ${owner}\n`}---\nbody\n`,
  );
}

function evidence(id: string, at: string, session: string): string {
  appendLogEvent(vault, {
    timestamp: `${DAY}T${at}Z`,
    eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
    agent: "tester",
    body: { session_id: session, preference: `[[${id}]]`, result: "applied" },
  });
  return appendContinuityRecord(vault, {
    kind: "recall_telemetry",
    createdAt: `${DAY}T${at.slice(0, 6)}30Z`,
    sourceRefs: [{ id }],
    payload: { session_id: session, mode: "context_pack", status: "ok" },
  }).id;
}

let hiddenTrace: string;
let openTrace: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-event-trace-visibility-"));
  vault = join(tmp, "vault");
  mkdirSync(join(vault, "Brain", "log"), { recursive: true });
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
  writeFileSync(
    join(vault, "Brain", "_brain.yaml"),
    "schema_version: 1\nintegrity:\n  owner_scope_delivery: fail\n",
  );
  configPath = join(tmp, "config.yaml");
  writeFileSync(configPath, `vault: ${vault}\nagent_name: reader\n`);
  savedConfig = process.env["OPEN_SECOND_BRAIN_CONFIG"];
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
  preference(HIDDEN, "someone-else");
  preference(OPEN, null);
  hiddenTrace = evidence(HIDDEN, "10:00:00", "sess-1");
  openTrace = evidence(OPEN, "11:00:00", "sess-2");
});

afterEach(() => {
  if (savedConfig === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = savedConfig;
  rmSync(tmp, { recursive: true, force: true });
});

/** One event of the day with its one trace, as both surfaces print it. */
function eventOf(id: string, at: string, session: string, trace: string) {
  return {
    event: {
      timestamp: `${DAY}T${at}Z`,
      eventType: "apply-evidence",
      agent: "tester",
      sessionId: session,
      artifacts: [id],
      body: {
        session_id: session,
        preference: `[[${id}]]`,
        result: "applied",
        agent: "tester",
        origin_channel: "unset",
      },
    },
    traces: [
      {
        id: trace,
        kind: "recall_telemetry",
        createdAt: `${DAY}T${at.slice(0, 6)}30Z`,
        joinedBy: ["session", "artifact"],
        sessionId: session,
        sourceCount: 1,
        private: false,
        redacted: false,
      },
    ],
    traceCount: 1,
  };
}

async function command(...args: string[]) {
  return runCli(["brain", "event-trace", "--vault", vault, "--date", DAY, ...args], {
    env: { OPEN_SECOND_BRAIN_CONFIG: configPath },
  });
}

test("the command prints the event of a hidden page, in text and in JSON", async () => {
  const text = await command();
  const json = await command("--json");
  expect(text.returncode).toBe(0);
  expect(text.stdout).toBe(
    [
      "2 logged event(s), 2 attached context trace(s):",
      "",
      "10:00:00  apply-evidence  session=sess-1  agent=tester",
      `    ${DAY}T10:00:30Z  recall_telemetry  ${hiddenTrace}  [via session+artifact, sources=1]`,
      "",
      "11:00:00  apply-evidence  session=sess-2  agent=tester",
      `    ${DAY}T11:00:30Z  recall_telemetry  ${openTrace}  [via session+artifact, sources=1]`,
      "",
    ].join("\n"),
  );
  expect(json.returncode).toBe(0);
  expect(json.stdout).toBe(
    `${JSON.stringify(
      {
        total: 2,
        events: [
          eventOf(HIDDEN, "10:00:00", "sess-1", hiddenTrace),
          eventOf(OPEN, "11:00:00", "sess-2", openTrace),
        ],
      },
      null,
      2,
    )}\n`,
  );
});

test("the tool leaves the event of a hidden page out and names nothing of it", async () => {
  for (const reach of [undefined, TRANSPORT_REACH.local]) {
    const server = new MCPServer({ vault, configPath }, reach === undefined ? {} : { reach });
    const response = (await server.handleRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "brain_event_trace", arguments: { date: DAY } },
    })) as { result: { content: ReadonlyArray<{ text: string }> } };
    const text = response.result.content[0]!.text;
    expect(text).not.toContain(HIDDEN);
    expect(text).not.toContain(hiddenTrace);
    expect(JSON.parse(text)).toEqual({
      vault_path: expect.stringMatching(/^vault:\/\/[0-9a-f]{32}$/),
      total: 1,
      trace_total: 1,
      next_cursor: null,
      events: [eventOf(OPEN, "11:00:00", "sess-2", openTrace)],
    });
  }
});

test("the tool leaves out a trace that hands off to a hidden page and keeps its event", async () => {
  // Both traces name the open page as their source; one of them hands off to the hidden page.
  const [toHidden, toOpen] = [HIDDEN, OPEN].map(
    (ref) =>
      appendContinuityRecord(vault, {
        kind: "generation_report",
        createdAt: `${DAY}T11:00:45Z`,
        sourceRefs: [{ id: OPEN }],
        payload: { session_id: "sess-2", handoff: { kind: "note", ref } },
      }).id,
  );
  const server = new MCPServer({ vault, configPath }, { reach: TRANSPORT_REACH.local });
  const response = (await server.handleRequest({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "brain_event_trace", arguments: { date: DAY } },
  })) as { result: { content: ReadonlyArray<{ text: string }> } };
  const { text } = response.result.content[0]!;
  expect(text).toContain(openTrace);
  expect(text).toContain(toOpen!);
  expect(text).not.toContain(toHidden!);
  expect(text).not.toContain(HIDDEN);
  const unfiltered = await command("--json");
  expect(unfiltered.stdout).toContain(toHidden!);
});

test("a call without a rule is refused by the name of the input before a log is read", () => {
  // A log folder that is a file fails every read, so a read would show as another error.
  const broken = join(tmp, "broken");
  mkdirSync(join(broken, "Brain"), { recursive: true });
  writeFileSync(join(broken, "Brain", "log"), "not a directory\n");
  for (const selector of [{ date: DAY }, { date: DAY, view: undefined }, undefined]) {
    expect(() => resolveLogEventTraces(broken, selector as unknown as EventTraceSelector)).toThrow(
      new TypeError("event-trace: the input 'view' is missing; state the visibility rule"),
    );
  }
});
