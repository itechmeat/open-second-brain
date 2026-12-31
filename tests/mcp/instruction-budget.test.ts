/**
 * What the servers say on Claude Code, the one host whose cut is known
 * (change lighter-faster-context, design D11; spec `server-text-budget`,
 * `pulse-board`, `board-capture`, `board-reminders`, `vault-purpose`).
 *
 * The launch names the host (`--harness claude-code`). Its two servers then
 * share the identity line, the core and the guards of the pulse rule and no
 * other sentence, and each text ends before the cut in the longest case.
 * Every other host reads the texts of 2.7.1.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { appendLogEvent } from "../../src/core/brain/log.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { JSONRPC_VERSION, TOOL_SCOPE, type ToolScope } from "../../src/core/serving/index.ts";
import { machineStatePath } from "../../src/core/state/machine-state.ts";
import { evaluateToolCapabilities } from "../../src/mcp/capabilities.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../src/mcp/index.ts";
import { BOARD_CONTRACT_SEGMENT, PARAGRAPH_BREAK } from "../../src/mcp/instruction-segments.ts";
import { buildInstructions } from "../../src/mcp/instructions.ts";
import { resolveToolSurface } from "../../src/mcp/profiles.ts";
import type { ToolCapabilityReport } from "../../src/mcp/tool-contract.ts";
import { buildToolTable, evaluateToolSurface } from "../../src/mcp/tools.ts";
import { TOOL_DESCRIPTION_MAX } from "../../src/mcp/registry-guard.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { testBoard } from "../helpers/board-dream.ts";
import {
  BOARD_FIRST_SENTENCE,
  BOARD_GUARD_SENTENCES,
  CHANGE_TEXT_RULE,
  CHILD_RULE,
  CORE_CUT,
  GUARDING_SENTENCES,
  GUARD_CUT,
  IDENTITY_RULE,
  LONG_AGENT,
  LONG_PURPOSE,
  OWNER_COMMAND_RULE,
  ASK_BOUNDARY_RULE,
  PULSE_CORE,
  PULSE_CORE_SENTENCES,
  PULSE_GUARDS,
  PULSE_GUARD_SENTENCES,
  PULSE_TAIL_SENTENCES,
  PURPOSE_PARAGRAPH,
  SHORT_AGENT,
  endOf,
} from "./pulse-instruction-fixture.ts";

const HOST = "claude-code";
const SCOPES: ReadonlyArray<ToolScope> = [TOOL_SCOPE.full, TOOL_SCOPE.writer, TOOL_SCOPE.catalog];
const BOARD_SCOPES: ReadonlyArray<ToolScope> = [TOOL_SCOPE.full, TOOL_SCOPE.catalog];

/** The showing form of a reply, as the guards hold it on this host. */
const SHOW_RULE = "=o2b4 ? or a bare =o2b4: show the item, record nothing.";
const BOOTSTRAP = "Call brain_context first when this session opened without";
/** The same advice in the full text, for a session whose writer server is missing. */
const SHORT_BOOTSTRAP = "Call brain_context first when no digest opened the session.";
const WORKSPACE_RULE = "Pass workspace, the directory you work in, on every board call.";
const MEMORY_CONTRACT = "Memory contract: call brain_feedback";
const DIGEST_LINE =
  "A dream digest is available: read o2b://digest/latest or call brain_brief with view=digest.";

const reportFor = (scope: ToolScope): ToolCapabilityReport =>
  evaluateToolCapabilities(buildToolTable(scope), { scope, serverName: "budget-test" }).report;

interface Launch {
  readonly agent?: string;
  readonly harness?: "claude-code" | "codex";
  readonly purpose?: string;
  readonly report?: ToolCapabilityReport;
}

/** The text of one scope without a vault, so without a digest. */
const said = (scope: ToolScope, launch: Launch = {}): string =>
  buildInstructions({
    agent: launch.agent ?? SHORT_AGENT,
    scope,
    ...(launch.harness === undefined ? {} : { harness: launch.harness }),
    ...(launch.purpose === undefined ? {} : { purpose: launch.purpose }),
    capabilities: launch.report ?? reportFor(scope),
  });

/** The sentences of `text` long enough to be a rule and no turn of phrase. */
function longSentences(text: string): Set<string> {
  return new Set(
    text
      .split(PARAGRAPH_BREAK)
      .flatMap((paragraph) => paragraph.split(/(?<=[.!?:]) (?=\S)/u))
      .filter((sentence) => sentence.length >= 40),
  );
}

/** One line for each text of `texts` that ends past the cut: its scope and its length. */
const pastTheCut = (texts: Readonly<Record<string, string>>): string[] =>
  Object.entries(texts)
    .filter(([, text]) => text.length > GUARD_CUT)
    .map(([scope, text]) => `${scope}: ${text.length} characters, past ${GUARD_CUT}`);

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

/** A vault whose last dream run left a digest nobody read. */
function digestVault(): StoreEnv {
  const made = (env = makeStoreEnv("o2b-instruction-budget-", { legacyTree: false }));
  switchDevice(made.storeRoot);
  const run = "dream-2026-11-28-100000";
  const runPath = machineStatePath(made.vault, "Brain/log/dream-runs", `${run}.jsonl`);
  mkdirSync(dirname(runPath), { recursive: true });
  writeFileSync(runPath, '{"phase":"started"}\n{"phase":"finalized"}\n');
  const appended = appendLogEvent(
    made.vault,
    {
      timestamp: "2026-11-28T10:00:00Z",
      eventType: "dream",
      body: { run_id: run, new_unconfirmed: ["[[pref-release-notes|Keep them short]]"] },
    },
    { configPath: made.configPath, deviceId: "dev-a" },
  );
  expect(appended.stored).toBe("store");
  return made;
}

/** The longest text of each scope: every tool, the longest name and purpose, a pending digest. */
function longestTexts(harness?: "claude-code"): Record<string, string> {
  const { vault, configPath } = digestVault();
  return Object.fromEntries(
    SCOPES.map((scope) => [
      scope,
      buildInstructions({
        agent: LONG_AGENT,
        vault,
        configPath,
        boardSource: testBoard(configPath).source,
        reach: TRANSPORT_REACH.local,
        scope,
        purpose: LONG_PURPOSE,
        ...(harness === undefined ? {} : { harness }),
        capabilities: reportFor(scope),
      }),
    ]),
  );
}

/** The scope and the harness each server of the plugin is started with. */
function pluginLaunches(): { readonly scope: ToolScope; readonly harness: "claude-code" }[] {
  const manifest = JSON.parse(
    readFileSync(join(import.meta.dir, "../../.claude-plugin/plugin.json"), "utf8"),
  ) as { mcpServers: Record<string, { args: string[] }> };
  return Object.values(manifest.mcpServers).map(({ args }) => {
    const value = (flag: string) =>
      args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
    expect(value("--harness")).toBe(HOST);
    return { scope: (value("--scope") ?? TOOL_SCOPE.full) as ToolScope, harness: HOST };
  });
}

describe("the two servers of the plugin", () => {
  const shared = [IDENTITY_RULE, ...PULSE_CORE_SENTENCES, ...PULSE_GUARD_SENTENCES, SHOW_RULE];

  test("share the identity line, the core and the guards, and no other sentence", () => {
    const launches = pluginLaunches();
    expect(launches.map(({ scope }) => scope)).toEqual([TOOL_SCOPE.full, TOOL_SCOPE.writer]);
    const [full, writer] = launches.map(({ scope, harness }) =>
      longSentences(said(scope, { harness, purpose: LONG_PURPOSE })),
    ) as [Set<string>, Set<string>];
    const both = [...full].filter((sentence) => writer.has(sentence));
    const allowed = longSentences(shared.join(" "));
    allowed.add(`You are @${SHORT_AGENT} on this Open Second Brain vault.`);
    expect(both.filter((sentence) => !allowed.has(sentence))).toEqual([]);
    expect([...allowed].filter((sentence) => !both.includes(sentence))).toEqual([]);
  });

  test("the catalog text shares no more with the writer's", () => {
    const [catalog, writer] = [TOOL_SCOPE.catalog, TOOL_SCOPE.writer].map((scope) =>
      longSentences(said(scope, { harness: HOST, purpose: LONG_PURPOSE })),
    ) as [Set<string>, Set<string>];
    const allowed = longSentences(shared.join(" "));
    allowed.add(`You are @${SHORT_AGENT} on this Open Second Brain vault.`);
    expect([...catalog].filter((one) => writer.has(one) && !allowed.has(one))).toEqual([]);
  });

  test("a sentence that stands in both is found", () => {
    const added = "A sentence of more than forty characters that two servers say.";
    const [one, two] = [`${PULSE_CORE} ${added}`, `${PULSE_GUARDS} ${added}`].map(longSentences);
    expect([...one!].filter((sentence) => two!.has(sentence))).toEqual([added]);
  });

  test.each(SCOPES)("%s: core and guards with all three forms of a reply, whole", (scope) => {
    const paragraphs = said(scope, { harness: HOST }).split(PARAGRAPH_BREAK);
    const core = paragraphs.indexOf(PULSE_CORE);
    expect(core).toBeGreaterThan(0);
    expect(paragraphs[core + 1]).toBe(`${PULSE_GUARDS} ${SHOW_RULE}`);
  });
});

describe("what stands where on Claude Code", () => {
  const paragraphs = (scope: ToolScope): string[] =>
    said(scope, { harness: HOST, purpose: LONG_PURPOSE })
      .split(PARAGRAPH_BREAK)
      .map((paragraph) => paragraph.slice(0, 24));

  test("the writer's text: the start of a session and the rarer rules", () => {
    expect(paragraphs(TOOL_SCOPE.writer)).toEqual([
      "You are @pin-agent on th",
      "Call brain_context first",
      "Pulse board: a line of t",
      "A token of another proje",
      "Vault purpose, in the ow",
      "When the board needs a c",
    ]);
    const text = said(TOOL_SCOPE.writer, { harness: HOST, purpose: LONG_PURPOSE });
    expect(text.split(PURPOSE_PARAGRAPH)).toHaveLength(2);
    expect(text).toContain(BOOTSTRAP);
  });

  test("the full text: the call for the rules, the memory contract and the task board", () => {
    expect(paragraphs(TOOL_SCOPE.full)).toEqual([
      "You are @pin-agent on th",
      "Call brain_context first",
      "Pulse board: a line of t",
      "A token of another proje",
      "Memory contract: call br",
      "Task board: brain_board ",
    ]);
    const text = said(TOOL_SCOPE.full, { harness: HOST });
    expect(text.split(PARAGRAPH_BREAK)[1]).toBe(SHORT_BOOTSTRAP);
    for (const scope of [TOOL_SCOPE.writer, TOOL_SCOPE.catalog])
      expect(said(scope, { harness: HOST })).not.toContain(SHORT_BOOTSTRAP);
  });

  test("the full text without brain_context does not ask for it", () => {
    const { report } = evaluateToolCapabilities(buildToolTable(TOOL_SCOPE.full), {
      scope: TOOL_SCOPE.full,
      serverName: "budget-test",
      window: { disabledTools: ["brain_context"] },
    });
    const text = said(TOOL_SCOPE.full, { harness: HOST, report });
    expect(text).not.toContain(SHORT_BOOTSTRAP);
  });

  test("the catalog text: the way to a tool that is not listed, and the task board", () => {
    expect(paragraphs(TOOL_SCOPE.catalog)).toEqual([
      "You are @pin-agent on th",
      "Pulse board: a line of t",
      "A token of another proje",
      "This host can call only ",
      "Task board: brain_board ",
    ]);
    const text = said(TOOL_SCOPE.catalog, { harness: HOST });
    expect(text).toContain("`o2b tool-call <name>`");
    expect(text).not.toMatch(/callable|tools\/call/iu);
  });

  test.each(BOARD_SCOPES)("%s: the first eight sentences of the board's contract", (scope) => {
    const eight = BOARD_CONTRACT_SEGMENT.split(/(?<=\.) /u)
      .slice(0, 8)
      .join(" ");
    expect(eight).toStartWith([BOARD_FIRST_SENTENCE, ...BOARD_GUARD_SENTENCES].join(" "));
    expect(eight).toEndWith("relay a correction with close and the user's words.");
    expect(eight).toContain(` ${WORKSPACE_RULE} `);
    // The full text leaves the one on workspace to the tool; the call for the rules has its room.
    const held = scope === TOOL_SCOPE.full ? eight.replace(` ${WORKSPACE_RULE}`, "") : eight;
    expect(said(scope, { harness: HOST }).split(PARAGRAPH_BREAK)).toContain(held);
  });

  test("the pending digest is announced once, by the writer's server", () => {
    const texts = longestTexts(HOST);
    expect(SCOPES.filter((scope) => texts[scope]!.includes(DIGEST_LINE))).toEqual([
      TOOL_SCOPE.writer,
    ]);
    env!.cleanup();
    const others = longestTexts();
    expect(SCOPES.filter((scope) => others[scope]!.includes(DIGEST_LINE))).toEqual([...SCOPES]);
  });

  test("the server hands the harness of its launch to the text", async () => {
    const { configPath } = digestVault();
    const ask = async (harness?: "claude-code"): Promise<string> => {
      const server = new MCPServer(
        { vault: null, configPath },
        harness === undefined ? {} : { harness },
      );
      const answer = (await server.handleRequest({
        jsonrpc: JSONRPC_VERSION,
        id: 1,
        method: "initialize",
        params: { protocolVersion: PROTOCOL_VERSION },
      })) as { result: { instructions: string } };
      return answer.result.instructions;
    };
    expect(await ask(HOST)).not.toContain("Consolidated read views:");
    expect(await ask()).toContain("Consolidated read views:");
  });
});

describe("nothing stands past the cut of Claude Code", () => {
  test("the longest text of each scope", () => {
    const texts = longestTexts(HOST);
    expect(pastTheCut(texts)).toEqual([]);
    expect(Object.fromEntries(SCOPES.map((scope) => [scope, texts[scope]!.length]))).toEqual({
      full: 4092,
      writer: 4032,
      catalog: 3752,
    });
    for (const scope of SCOPES) {
      const text = texts[scope]!;
      expect(endOf(text, PULSE_CORE)!, scope).toBeLessThanOrEqual(CORE_CUT);
      for (const guard of GUARDING_SENTENCES.filter((one) => one.scopes.includes(scope)))
        expect(endOf(text, guard.text), guard.text).not.toBeNull();
    }
  });

  test("a sentence added to one scope is reported with its scope and the length", () => {
    const texts = longestTexts(HOST);
    const added = ` ${"One sentence more than fits here. ".repeat(2)}`;
    const full = texts["full"]! + added;
    expect(pastTheCut({ ...texts, full })).toEqual([
      `full: ${full.length} characters, past ${GUARD_CUT}`,
    ]);
  });

  test("under the profile working the way to a withheld tool stands before the cut too", () => {
    const { scope, window } = resolveToolSurface({ profileName: "working" });
    const { report } = evaluateToolSurface({ scope, serverName: "budget-test", window: window! });
    const text = said(scope, { agent: LONG_AGENT, harness: HOST, report });
    expect(pastTheCut({ working: text })).toEqual([]);
    const way = text.split(PARAGRAPH_BREAK).at(-1)!;
    expect(way).toContain("`o2b tool-call <name>`");
    expect(way).toContain("`mcp_tool_profile`");
    expect(way).toContain("`full`");
    // Every rule of both boards stands as in the full text; the memory contract gives way.
    const full = said(TOOL_SCOPE.full, { agent: LONG_AGENT, harness: HOST });
    const kept = (whole: string) =>
      whole.split(PARAGRAPH_BREAK).filter((one) => !one.startsWith(MEMORY_CONTRACT));
    expect(kept(text)).toEqual([...kept(full), way]);
    for (const duty of ["brain_apply_evidence right after", "brain_note for", "Skip Brain calls"])
      expect(text).toContain(duty);
  });

  test("what the memory contract leaves out under working stands in the tools' descriptions", () => {
    const tools = new Map(buildToolTable(TOOL_SCOPE.full).map((tool) => [tool.name, tool]));
    const feedback = tools.get("brain_feedback")!.description;
    expect(feedback).toContain("look for an existing one first");
    expect(feedback).toContain("`about` says whom it is about");
    const { properties } = tools.get("brain_apply_evidence")!.inputSchema as {
      properties: { result: { enum: string[] } };
    };
    expect(properties.result.enum).toEqual(["applied", "violated", "outdated"]);
  });
});

/**
 * The first 32 digits of the SHA-256 of what 2.7.1 says to the agent
 * `pin-agent`, without and with a purpose of 110 letters `p`.
 */
const SAID_BY_2_7_1: ReadonlyArray<readonly [ToolScope, string, string]> = [
  ["full", "a4a1011e4f9f94201428d6f8372bb968", "017aa48816386c3972746d79e5ec57e3"],
  ["writer", "a0b108724c54900be67a6ceae36b653f", "089659e26131a8cf1d513c0942fb2a7d"],
  ["catalog", "4eefca9c0df368a458cb91eccbe793bc", "75c9a944f46c3b3f6a4c0a98e6a5d954"],
];

describe("another host reads the texts of 2.7.1", () => {
  const before =
    "A child session or a subagent never writes the board: it reads it and puts its questions " +
    "for the owner into its report, which its parent raises or decides.";
  const digest = (text: string): string =>
    createHash("sha256").update(text).digest("hex").slice(0, 32);

  test.each(SAID_BY_2_7_1)(
    "%s, apart from the sentence on child sessions",
    (scope, plain, purposed) => {
      for (const harness of [undefined, "codex"] as const) {
        const launch = harness === undefined ? {} : { harness };
        const texts = [said(scope, launch), said(scope, { ...launch, purpose: LONG_PURPOSE })];
        for (const text of texts) expect(text.split(CHILD_RULE)).toHaveLength(2);
        expect(texts.map((text) => digest(text.replace(CHILD_RULE, before)))).toEqual([
          plain,
          purposed,
        ]);
      }
    },
  );
});

/** A property description of `brain_pulse`, by its path. */
function pulseField(...path: ReadonlyArray<string>): string {
  const tool = buildToolTable(TOOL_SCOPE.writer).find(({ name }) => name === "brain_pulse")!;
  let node: unknown = tool.inputSchema;
  for (const key of path) node = (node as Record<string, unknown>)[key];
  return (node as { readonly description: string }).description;
}

/** A rule of the tail that the writer's text leaves to the description of a field. */
interface MovedRule {
  readonly sentence: string;
  readonly field: ReadonlyArray<string>;
  /** What of the description states the rule. */
  readonly states: ReadonlyArray<string>;
}

const CHANGE_FIELDS = ["properties", "changes", "items", "properties"];
const MOVED_RULES: ReadonlyArray<MovedRule> = [
  {
    sentence: PULSE_TAIL_SENTENCES[6]!,
    field: [...CHANGE_FIELDS, "spoken_text"],
    states: [
      "Required with change_text",
      "a short sentence for the ear on what changed and what it concerns",
      "numbers, names as words",
      "no address, file, token, code or mark",
    ],
  },
  {
    sentence: PULSE_TAIL_SENTENCES[7]!,
    field: ["properties", "owner_language"],
    states: ["write, optional: its tag, such as en or en-GB"],
  },
];

describe("what a field's description says is not repeated", () => {
  const writer = said(TOOL_SCOPE.writer, { harness: HOST });

  test.each(MOVED_RULES)(
    "$field.4$field.1: the rule left the text",
    ({ sentence, field, states }) => {
      expect(said(TOOL_SCOPE.writer)).toContain(sentence);
      expect(writer).not.toContain(sentence);
      for (const part of states) expect(pulseField(...field)).toContain(part);
    },
  );

  test("no other sentence of the tail left it, and the showing form stands in the guards", () => {
    const left = PULSE_TAIL_SENTENCES.filter((sentence) => !writer.includes(sentence));
    expect(left).toEqual([PULSE_TAIL_SENTENCES[2]!, ...MOVED_RULES.map((rule) => rule.sentence)]);
    expect(PULSE_TAIL_SENTENCES[2]!).toStartWith("=o2b4 ? or a bare =o2b4");
    expect(writer).toContain(SHOW_RULE);
    for (const kept of [OWNER_COMMAND_RULE, ASK_BOUNDARY_RULE]) expect(writer).toContain(kept);
  });

  test("the rules for change_text stand in the writer's text, and the field states them beside the others", () => {
    expect(writer).toContain(CHANGE_TEXT_RULE);
    expect(writer).toContain(
      "A change text is read aloud to the owner: on a raise it is the item's gist",
    );
    expect(writer).toContain("no reference to earlier messages; name each in words.");
    for (const scope of BOARD_SCOPES)
      expect(said(scope, { harness: HOST })).not.toContain(CHANGE_TEXT_RULE);
    const field = pulseField(...CHANGE_FIELDS, "change_text");
    expect(field).toContain("read aloud: a raise's gist, else what changed and for what");
    expect(field).toContain("no addresses, files, tokens, ids, code");
    expect(pulseField("properties", "changes")).toContain("no reference to earlier messages");
  });
});

describe("the task board's rules that left the text", () => {
  const board = buildToolTable(TOOL_SCOPE.full).find(({ name }) => name === "brain_board")!;
  const { properties } = board.inputSchema as unknown as {
    properties: Record<string, { description: string; enum?: string[] }>;
  };

  test("the description says to claim a card before work and to note progress", () => {
    expect(board.description).toContain("Claim a card before work; note progress.");
    expect(board.description.length).toBeLessThanOrEqual(TOOL_DESCRIPTION_MAX);
  });

  test("the description and the parameter say to pass the workspace", () => {
    expect(board.description).toContain("Pass workspace, your working directory.");
    expect(properties["workspace"]!.description).toBe(
      "The absolute path of the directory you work in; the board resolves its project.",
    );
  });

  test("the parameters say how the board is shown", () => {
    expect(properties["surface"]!.description).toContain("open: where to show the board");
    expect(properties["layout"]!.description).toContain("one table");
    expect(properties["layout"]!.enum).toContain("table");
  });
});
