/**
 * No automatic path carries a pinned note into a session of another project
 * (change lighter-faster-context, design D14). One machine holds the note of
 * the project `alpha` and the shared note of an earlier version, as records
 * of both partitions and as the page `Brain/pinned.md`. Every hook the
 * plugin registers then runs for a session of `beta`, with every optional
 * lane switched on and with words of the notes in the prompt, and so does
 * what else delivers text nobody asked for. Every hook ends well and every
 * tool answers, and each path that has something to deliver here (the note
 * and the last commit of `beta`, a rule, a page) delivers it: a path that
 * fails is silent too.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { searchOperations } from "../../helpers/search-ports.ts";
import { brainPinnedPath } from "../../../src/core/brain/paths.ts";
import { openSearch, type ResolvedSearchConfig } from "../../../src/core/search/index.ts";
import { writePinnedContext } from "../../../src/core/delivery/pinned-project.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { processDirsEnv, restrictToOwner } from "../../../src/core/runtime/index.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { MCPServer } from "../../../src/mcp/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../../helpers/hook-linger.ts";
import { checkout, commit } from "../../helpers/checkout-fixture.ts";
import { repository, writeSharedNote } from "../../helpers/pinned-note.ts";
import { homeEnv } from "../../helpers/platform.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { makeLaneEnv, type LaneEnv, type LaneMode } from "../lanes/fixtures/lane-env.ts";

const { fileContextRecall, indexVault, resolveSearchConfig, search } = await openSearch().groups(
  "config",
  "fileRecall",
  "index",
  "search",
);

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ROOT = resolve(import.meta.dir, "../../..");
const PROMPT = "lighthouse gauge port";
/** One word of each note that stands nowhere else; none may be seen in `beta`. */
const NOTES = {
  project: "The lighthouse gauge port is 40112, decided by marigold.",
  shared: "The lighthouse gauge port is 40223, decided by snowdrop.",
  own: "The lighthouse gauge port is 40334, decided by foxglove.",
  page: "The lighthouse gauge port is 40445, decided by bluebell.",
};
const SECRET = /40112|40223|40334|40445|marigold|snowdrop|foxglove|bluebell|pinned\.md/u;
/** What a session of `beta` is to get. */
const OWN_NOTE = "The mooring of this task is berth cormorant.";
const RULE = "Name the kittiwake in every harbour plan.";
const SUBJECT = "Paint the razorbill";
const FOUND = "The lighthouse gauge port was chosen in the harbour meeting.";

/** The switches of every optional lane, read from the one file that names them. */
const SWITCHES = Object.fromEntries(
  [
    ...readFileSync(join(ROOT, "src/core/config.ts"), "utf8").matchAll(
      /"(OPEN_SECOND_BRAIN_[A-Z_]+_ENABLED)"/gu,
    ),
  ].map((match) => [match[1]!, "true"]),
);

let lane: LaneEnv;
let beta: string;

async function start(mode: LaneMode): Promise<void> {
  lane = makeLaneEnv(mode, "o2b-automatic-");
  const { env, vault } = lane;
  const alpha = repository(join(env.parent, "work", "alpha"));
  beta = checkout(join(env.parent, "work", "beta"), null);
  commit(beta, SUBJECT);
  // A machine that keeps its brain in files has the page of the shared note alone.
  if (mode === "store") {
    writePinnedContext({ vault, workspaceDir: alpha }, NOTES.project);
    writePinnedContext({ vault, workspaceDir: beta }, OWN_NOTE);
  }
  writeSharedNote(env.storeRoot, NOTES.shared);
  writeSharedNote(env.storeRoot, NOTES.own, { partition: "private" });
  writeFileSync(brainPinnedPath(vault), `${NOTES.page}\n\nSee [[harbour]] and [[quay]].\n`);
  mkdirSync(join(vault, "Notes"), { recursive: true });
  writeFileSync(join(vault, "Notes", "harbour.md"), `# Harbour\n\n${FOUND}\n\nSee [[quay]].\n`);
  writeFileSync(join(vault, "Notes", "quay.md"), "# Quay\n\nSee [[harbour]].\n");
  await answered("brain_feedback", {
    topic: "harbour-plan",
    signal: "positive",
    principle: RULE,
    force_confirmed: true,
  });
  // Writes the digest a start text reads on a machine that keeps its brain in files.
  await answered("brain_context", {});
  await indexVault(config());
}

/** The answer of a tool to a session of `beta`; a refusal fails the test. */
async function answered(name: string, args: object): Promise<string> {
  const server = new MCPServer(
    { vault: lane.vault, configPath: lane.env.configPath },
    { reach: TRANSPORT_REACH.local, workspaceDir: beta },
  );
  const response = await server.handleRequest({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  expect(response, name).toMatchObject({ result: { isError: false } });
  return JSON.stringify(response);
}
afterEach(() => lane.cleanup());

function config(): ResolvedSearchConfig {
  return resolveSearchConfig({
    vault: lane.vault,
    configPath: lane.env.configPath,
    protectToOwner: restrictToOwner,
    searchOperations,
    platformDirsEnv: processDirsEnv(),
  });
}

interface Registered {
  readonly event: string;
  readonly hook: string;
}

/** Every hook the plugin registers, with the event it is registered for. */
function registered(): Registered[] {
  const { hooks } = JSON.parse(readFileSync(join(ROOT, "hooks/hooks.json"), "utf8")) as {
    hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>>;
  };
  const all = Object.entries(hooks).flatMap(([event, groups]) =>
    groups.flatMap((group) =>
      group.hooks.map(({ command }) => ({
        event,
        hook: /o2b-hook ([a-z-]+); exit 0$/u.exec(command)![1]!,
      })),
    ),
  );
  return [...new Map(all.map((one) => [`${one.event} ${one.hook}`, one])).values()];
}

/** What the hook prints, on either stream, for a session of `beta`. */
async function runHook({ event, hook }: Registered): Promise<string> {
  const file = join(beta, "lighthouse-gauge-port.md");
  writeFileSync(file, `${"The lighthouse gauge port. ".repeat(400)}\n`);
  const proc = Bun.spawn(
    [
      "bun",
      "--preload",
      join(ROOT, "tests/hooks/fixtures/record-spawns-preload.ts"),
      join(ROOT, "hooks", `${hook}.ts`),
    ],
    {
      cwd: beta,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: {
        PATH: process.env["PATH"] ?? "",
        ...homeEnv(join(lane.env.parent, "home")),
        XDG_STATE_HOME: join(lane.env.parent, "state"),
        LOCALAPPDATA: join(lane.env.parent, "state"),
        OPEN_SECOND_BRAIN_CONFIG: lane.env.configPath,
        [STORE_ROOT_ENV]: lane.env.storeRoot,
        VAULT_DIR: lane.vault,
        O2B_DEVICE_ID: "dev-a",
        RECORD_SPAWNS_TO: join(lane.env.parent, "spawns.jsonl"),
        OPEN_SECOND_BRAIN_RECALL_INJECT_TIME_BUDGET_MS: "6000",
        ...lingerGuardEnv(),
        ...SWITCHES,
      },
    },
  );
  proc.stdin.write(
    JSON.stringify({
      hook_event_name: event,
      session_id: `s-${hook}`,
      source: "startup",
      cwd: beta,
      prompt: PROMPT,
      tool_name: event === "PostToolUse" ? "Write" : "Read",
      tool_input: { file_path: file, content: FOUND },
      tool_response: { success: true },
      ...(event.startsWith("Subagent")
        ? { agent_id: "agent-1", agent_type: "general-purpose" }
        : {}),
      last_assistant_message: "The gauge port is decided.",
      trigger: "auto",
      compact_summary: "The lighthouse gauge port was discussed.",
    }),
  );
  await proc.stdin.end();
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  expect({ hook, event, exit: await proc.exited }).toEqual({ hook, event, exit: 0 });
  return `${out}\n${err}`;
}

describe.each(["store", "legacy"] as const)("a session of another project (%s)", (mode) => {
  test("is told nothing of a pinned note by any hook", async () => {
    await start(mode);
    const hooks = registered();
    expect(hooks.length).toBeGreaterThan(20);
    const printed = new Map<string, string>();
    for (let i = 0; i < hooks.length; i += 6) {
      // eslint-disable-next-line no-await-in-loop -- a few processes at a time
      const batch = await Promise.all(
        hooks.slice(i, i + 6).map(async (one) => [one, await runHook(one)] as const),
      );
      for (const [one, text] of batch) printed.set(`${one.event} ${one.hook}`, text);
    }
    const open = [...printed].filter(([, text]) => SECRET.test(text)).map(([name]) => name);
    expect(open).toEqual([]);
    // Who has something to say here, and a word of it. The others are silent.
    const store = mode === "store";
    const delivers: Record<string, ReadonlyArray<string>> = {
      "SessionStart active-inject": store ? ["kittiwake", "cormorant"] : ["kittiwake"],
      "SessionStart session-resume": ["razorbill"],
      "SubagentStart subagent-inject": ["kittiwake"],
      "UserPromptSubmit recall-inject": ["harbour"],
      "UserPromptSubmit nav-inject": ["harbour"],
      "UserPromptSubmit pulse-reply": ["pulse board"],
      "PostToolUse post-write-reminder": ["brain_feedback"],
    };
    const spoke = [...printed].filter(([, text]) => text.trim() !== "").map(([name]) => name);
    expect(spoke.toSorted()).toEqual(Object.keys(delivers).toSorted());
    for (const [name, words] of Object.entries(delivers)) {
      for (const word of words) expect(printed.get(name), name).toContain(word);
    }
  });

  test("gets none from the tools that gather context by themselves", async () => {
    await start(mode);
    const store = mode === "store";
    // Each tool with a word of what it has to deliver here (the pack names the tier of the rule); `null` where there is nothing for it.
    for (const [name, args, word] of [
      ["brain_context", {}, "kittiwake"],
      ["brain_context", {}, store ? "cormorant" : null],
      ["brain_context_pack", { query: PROMPT, max_tokens: 4000 }, null],
      ["brain_context_pack", { max_tokens: 4000 }, "supporting"],
      ["brain_anticipatory_context", { session_id: "s-1" }, null],
      ["brain_file_context", { file_path: "lighthouse/gauge/port" }, "harbour"],
      ["brain_deep_synthesis", { topic: "lighthouse" }, "harbour"],
      ["brain_pinned_context", { operation: "read" }, store ? "cormorant" : null],
      ["brain_changes", {}, "watermark"],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop -- one call at a time
      const text = await answered(name, args);
      expect(text, name).not.toMatch(/marigold|snowdrop|foxglove|bluebell/u);
      if (word !== null) expect(text, name).toContain(word);
    }
  });
});

describe.each(["store", "legacy"] as const)("a search nobody asked for (%s)", (mode) => {
  const ask = (withoutPinnedNotes?: boolean) =>
    search(config(), {
      query: "lighthouse gauge port",
      limit: 10,
      transportReach: TRANSPORT_REACH.local,
      backgroundBuild: hostReindexStartInput(),
      ...(withoutPinnedNotes === undefined ? {} : { withoutPinnedNotes }),
    });

  test("leaves the pinned notes out, and an explicit one still finds them", async () => {
    await start(mode);
    const explicit = await ask();
    expect(JSON.stringify(explicit)).toContain(mode === "store" ? "marigold" : "bluebell");
    // The answer of the explicit search is kept, and is not the other's.
    const automatic = await ask(true);
    // The digits of a score may hold those of a secret.
    const texts = JSON.stringify(automatic, (_key, value) =>
      typeof value === "number" ? 0 : value,
    );
    expect(texts).not.toMatch(SECRET);
    expect(automatic.results.map((hit) => hit.path)).toEqual(["Notes/harbour.md"]);
    expect(automatic.total).toBe(1);
    expect(JSON.stringify(await ask())).toContain(mode === "store" ? "marigold" : "bluebell");
  });

  test("a window full of pinned notes still shows what lies behind them", async () => {
    await start(mode);
    const { results } = await search(config(), {
      query: "lighthouse gauge port decided",
      limit: 1,
      matchMode: "any",
      transportReach: TRANSPORT_REACH.local,
      backgroundBuild: hostReindexStartInput(),
      withoutPinnedNotes: true,
    });
    expect(results.map((hit) => hit.path)).toEqual(["Notes/harbour.md"]);
  });

  test("the prior work on a file names none", async () => {
    await start(mode);
    const { results } = await fileContextRecall(config(), {
      filePath: "lighthouse/gauge/port",
      transportReach: TRANSPORT_REACH.local,
      backgroundBuild: hostReindexStartInput(),
    });
    expect(results.map((hit) => hit.path)).toEqual(["Notes/harbour.md"]);
  });
});
