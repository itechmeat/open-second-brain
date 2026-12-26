/**
 * The report of a settled staged write from end to end (change
 * session-start-context, design D7): an agent stages through the tool
 * server, the operator settles at the review door, and the `session-resume`
 * hook of that agent's next session start says what became of the write.
 * Over a store and over a vault; off by default.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import { recordDecision } from "../../src/core/commitments/decisions/record.ts";
import { openNotes } from "../../src/core/brain/notes/index.ts";
import {
  deriveRuntimeAgentName,
  REVIEW_LANE,
  TRANSPORT_REACH,
} from "../../src/core/paths/index.ts";
import { parseLanePage, writeLanePage } from "../../src/core/store/lane-pages.ts";
import { storesStateDir } from "../../src/core/store/store-paths.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { checkout } from "../helpers/checkout-fixture.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { SNAPSHOT_GATE } from "../helpers/destructive-effects.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";
import { homeEnv } from "../helpers/platform.ts";
import { testRulePolicy as policy, testViewGuard } from "../helpers/rule-policy.ts";
import { interestFiles, settlement } from "../helpers/settled-reports.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 4);

const HOOK = resolve(import.meta.dir, "..", "..", "hooks", "session-resume.ts");
const AGENT = "agent-one";
const APPROVAL = "OPEN_SECOND_BRAIN_WRITE_APPROVAL_ENABLED";
const AGENT_NAME = "VAULT_AGENT_NAME";

const { applyPendingLane, listPendingPages, rejectPendingLane } = await openNotes().pending();

const savedApproval = process.env[APPROVAL];
const savedName = process.env[AGENT_NAME];

/** The name `o2b install` gives a host's tool servers, and Grok's hooks as well. */
const installedAs = (host: "codex" | "grok"): Record<string, string> => ({
  [AGENT_NAME]: deriveRuntimeAgentName(host, AGENT),
});

for (const over of ["store", "vault"] as const) {
  describe(`a staged write over a ${over}`, () => {
    let env: StoreEnv;
    let server: MCPServer;

    beforeEach(() => {
      env = makeStoreEnv("o2b-settled-writes-", {
        legacyTree: over === "vault",
        dualWrite: false,
        ...(over === "vault" ? { partitions: [] } : {}),
      });
      mkdirSync(join(env.parent, "home"), { recursive: true });
      appendFileSync(env.configPath, `agent_name: ${AGENT}\n`);
      process.env[APPROVAL] = "true";
      server = new MCPServer(
        { vault: env.vault, configPath: env.configPath },
        { reach: TRANSPORT_REACH.local },
      );
    });
    afterEach(() => {
      env.cleanup();
      if (savedApproval === undefined) delete process.env[APPROVAL];
      else process.env[APPROVAL] = savedApproval;
      if (savedName === undefined) delete process.env[AGENT_NAME];
      else process.env[AGENT_NAME] = savedName;
    });

    /** The owner asks for the reports. */
    function askForReports(): void {
      appendFileSync(env.configPath, 'write_approval.report_settled: "true"\n');
    }

    const folder = (agent = AGENT): string =>
      settlement.interestFolder(storesStateDir(), env.vault, agent);

    async function tool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<Record<string, unknown>> {
      const answer = (await server.callTool(name, args)) as Record<string, unknown>;
      return (answer["structuredContent"] ?? answer) as Record<string, unknown>;
    }

    /** Stage a note as the agent; its pending id. */
    async function stage(path: string, content = "awaiting review\n"): Promise<string> {
      const answer = await tool("brain_create_note", { path, content });
      expect(answer["outcome"]).toBe("staged");
      return String(answer["pending_id"]);
    }

    const apply = (id: string): unknown =>
      applyPendingLane(env.vault, id, SNAPSHOT_GATE, { policy, viewGuard: testViewGuard() });
    const reject = (id: string, reason: string): unknown =>
      rejectPendingLane(env.vault, id, reason, SNAPSHOT_GATE, { policy });

    /** What a session start of `agent` says of settled writes, or `null`. */
    async function start(
      extra: {
        readonly source?: string;
        readonly cwd?: string;
        readonly env?: Record<string, string>;
        readonly transcript?: string | null;
      } = {},
    ): Promise<string | null> {
      const home = join(env.parent, "home");
      const proc = Bun.spawn([process.execPath, "run", HOOK], {
        cwd: home,
        stdin: Buffer.from(
          JSON.stringify({
            hook_event_name: "SessionStart",
            source: extra.source ?? "startup",
            session_id: "session-now",
            cwd: extra.cwd ?? home,
            transcript_path: extra.transcript,
          }),
        ),
        stdout: "pipe",
        stderr: "pipe",
        env: {
          PATH: process.env["PATH"] ?? "",
          ...homeEnv(home),
          TMPDIR: env.parent,
          TEMP: env.parent,
          TMP: env.parent,
          XDG_STATE_HOME: join(env.parent, "state"),
          LOCALAPPDATA: join(env.parent, "state"),
          OPEN_SECOND_BRAIN_CONFIG: env.configPath,
          OPEN_SECOND_BRAIN_STORE_ROOT: env.storeRoot,
          OPEN_SECOND_BRAIN_PROJECT_RESUME_BUDGET_MS: "20000",
          ...lingerGuardEnv(),
          ...extra.env,
        },
      });
      const [stdout, stderr] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ]);
      expect([await proc.exited, stderr]).toEqual([0, ""]);
      if (stdout === "") return null;
      return (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
        .hookSpecificOutput.additionalContext;
    }

    test("the agent hears once that its note was applied, and nothing while it waits", async () => {
      askForReports();
      const id = await stage("Notes/Plan.md");
      expect(interestFiles(folder())).toHaveLength(1);
      expect(await start()).toBeNull();
      apply(id);
      const said = (await start()) ?? "";
      expect(said).toStartWith('<untrusted_source origin="settled-writes">\n');
      expect(said).toMatch(
        /Settled: note "Notes\/Plan\.md", staged \d{4}-\d{2}-\d{2}, was applied\./,
      );
      expect(await start()).toBeNull();
      expect(interestFiles(folder())).toEqual([]);
    });

    test("a rejection names its reason, on a resumed session too and with the project block turned off", async () => {
      askForReports();
      reject(await stage("Notes/Draft.md"), "duplicates the plan <private>of nobody</private>");
      const said = await start({
        source: "resume",
        env: { OPEN_SECOND_BRAIN_PROJECT_RESUME_ENABLED: "false" },
      });
      expect(said).toContain('note "Notes/Draft.md"');
      expect(said).toContain("was rejected: duplicates the plan");
      expect(said).not.toContain("of nobody");
    });

    test("a rejection is told without the sign-in code, the login link and the password in its reason", async () => {
      askForReports();
      const token = fakeCredential("Zk3vQ8", "xT5mW2nR7pL4");
      const login = fakeCredential("hunter2", "-pass-value");
      reject(
        await stage("Notes/Draft.md"),
        `it holds mail: your sign-in code is 482913, https://app.example/magic-link/${token} and password=${login} too`,
      );
      const said = (await start()) ?? "";
      expect(said).toMatch(/was rejected: it holds mail: .* too/);
      expect(said).not.toContain("482913");
      expect(said).not.toContain(token);
      expect(said).not.toContain(login);
    });

    test("a start after a compaction takes nothing", async () => {
      askForReports();
      apply(await stage("Notes/Plan.md"));
      expect(await start({ source: "compact" })).toBeNull();
      expect(await start()).toContain('note "Notes/Plan.md"');
    });

    test("a decision ledger that cannot be read costs the report and not the project block", async () => {
      askForReports();
      apply(await stage("Notes/Plan.md"));
      const app = checkout(join(env.parent, "home", "app-one"), null, "main");
      const month = new Date().toISOString().slice(0, 7);
      const shard =
        over === "store"
          ? join(env.storeRoot, "shared", "ledgers", "permissions", "dev-x", `${month}.jsonl`)
          : join(env.vault, "Brain", "logs", "decisions");
      if (over === "store") {
        mkdirSync(dirname(shard), { recursive: true });
        writeFileSync(shard, 'not json\n{"v":1}\n');
      } else {
        rmSync(shard, { recursive: true });
        writeFileSync(shard, "in the way\n");
      }
      const said = await start({ cwd: app });
      expect(said).toContain("Project app-one, branch main.");
      expect(said).not.toContain("Settled");
      rmSync(shard);
      expect(interestFiles(folder())).toHaveLength(1);
    });

    test("another agent, a child session and a deferred prompt memory say nothing and take nothing", async () => {
      askForReports();
      apply(await stage("Notes/Plan.md"));
      const others: Record<string, string>[] = [
        { VAULT_AGENT_NAME: "agent-two" },
        { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" },
        { OPEN_SECOND_BRAIN_PROMPT_MEMORY: "deferred" },
        { OPEN_SECOND_BRAIN_WRITE_APPROVAL_REPORT_SETTLED: "false" },
      ];
      const silent = await Promise.all(others.map((variables) => start({ env: variables })));
      expect(silent).toEqual([null, null, null, null]);
      expect(await start()).toContain('note "Notes/Plan.md"');
    });

    test("each host hears of what its own tool servers staged, under the name the installer gave them", async () => {
      askForReports();
      const transcripts = join(env.parent, "home", ".codex", "sessions", "2026", "06", "10");
      const hosts = [
        { note: "Notes/Codex.md", servers: installedAs("codex") },
        { note: "Notes/Grok.md", servers: installedAs("grok") },
        { note: "Notes/Own.md", servers: { [AGENT_NAME]: AGENT } },
      ];
      for (const { note, servers } of hosts) {
        process.env[AGENT_NAME] = servers[AGENT_NAME];
        apply(await stage(note));
      }

      const heard = [
        // Codex names no transcript for a session it does not keep.
        await start({ transcript: null }),
        await start({ transcript: join(transcripts, "rollout-1.jsonl") }),
        await start({ env: installedAs("grok") }),
        await start({
          transcript: join(env.parent, "home", ".claude", "projects", "p", "1.jsonl"),
        }),
      ];
      expect(heard.map((text) => text?.match(/Notes\/\w+\.md/g)?.join() ?? "nothing")).toEqual([
        "nothing",
        ...hosts.map(({ note }) => note),
      ]);
    });

    test("without the setting no interest is written and the next start says nothing", async () => {
      apply(await stage("Notes/Plan.md"));
      expect(interestFiles(folder())).toEqual([]);
      expect(await start()).toBeNull();
      askForReports();
      expect(await start()).toBeNull();
    });

    test("a private note is reported without its path and its reason", async () => {
      askForReports();
      const answer = await tool("brain_create_note", {
        path: "Notes/Secret plan.md",
        frontmatter: { visibility: "private" },
        content: "held back\n",
      });
      expect(readFileSync(interestFiles(folder())[0]!, "utf8")).not.toContain("target");
      reject(String(answer["pending_id"]), "names the secret");
      const said = (await start()) ?? "";
      expect(said).toMatch(
        /Settled: a private note, staged \d{4}-\d{2}-\d{2}, was rejected\.\n<\/untrusted_source>$/,
      );
    });

    test("what is private for its source or by a mark that cannot be read is reported without its path", async () => {
      askForReports();
      mkdirSync(join(env.vault, "Daily"), { recursive: true });
      writeFileSync(join(env.vault, "Daily", "visit.md"), "---\nvisibility: private\n---\nbody\n");
      await tool("brain_scaffold_stub", {
        action: "write",
        target: "Clinic",
        sources: ["Daily/visit.md"],
        apply: true,
      });
      const marked = await tool("brain_create_note", {
        path: "Notes/Clinic.md",
        content: '---\n"visibility": private\n---\nbody\n',
      });
      const interests = interestFiles(folder());
      expect(interests).toHaveLength(2);
      for (const file of interests) expect(readFileSync(file, "utf8")).not.toContain("Clinic");
      const id = String(marked["pending_id"]);
      const stub = `${id.slice(0, "note-0000-00-00-".length)}Clinic`;
      for (const pending of [stub, id]) reject(pending, "names the clinic");
      const said = (await start()) ?? "";
      expect(said.match(/Settled: a private note, staged [\d-]+, was rejected\./g)).toHaveLength(2);
      expect(said).not.toMatch(/clinic/i);
    });

    test("what became private after it was staged is reported without its path and its reason", async () => {
      askForReports();
      const pages = ["Marked", "Published", "Moved"];
      const [marked, published, moved] = await Promise.all(
        pages.map((name) => stage(`Notes/${name}.md`)),
      );
      const { entries } = listPendingPages(env.vault, REVIEW_LANE.notes);
      const { path } = entries.find(({ id }) => id === marked)!;
      const [fields, body] = parseLanePage(env.vault, path);
      writeLanePage(env.vault, path, { ...fields, visibility: "private" }, body, {
        overwrite: true,
      });
      reject(marked!, "about the illness");
      apply(published!);
      writeFileSync(
        join(env.vault, "Notes", "Published.md"),
        "---\nvisibility: private\n---\nbody\n",
      );
      apply(moved!);
      renameSync(join(env.vault, "Notes", "Moved.md"), join(env.vault, "elsewhere.md"));
      const said = (await start()) ?? "";
      expect(
        said.match(/Settled: a private note, staged [\d-]+, was (?:rejected|applied)\./g),
      ).toEqual(expect.arrayContaining([expect.stringContaining("rejected")]));
      expect(said.match(/a private note/g)).toHaveLength(3);
      expect(said).not.toMatch(/Marked|Published|Moved|illness/);
    });

    test("a rejection whose reason names a private page is reported without the reason and the path", async () => {
      askForReports();
      mkdirSync(join(env.vault, "Daily"), { recursive: true });
      writeFileSync(join(env.vault, "Daily", "clinic.md"), "---\nvisibility: private\n---\nx\n");
      reject(await stage("Notes/One.md"), "repeats [[Daily/clinic]] on the visit");
      reject(await stage("Notes/Two.md"), "repeats [[clinic]]");
      reject(await stage("Notes/Three.md"), "Daily/clinic.md");
      const said = (await start()) ?? "";
      expect(said.match(/Settled: a private note, staged [\d-]+, was rejected\./g)).toHaveLength(3);
      reject(await stage("Notes/Four.md"), "repeats Daily/clinic.md on the visit");
      reject(await stage("Notes/Five.md"), "repeats [the visit](Daily/clinic.md)");
      const more = (await start()) ?? "";
      expect(more.match(/Settled: a private note, staged [\d-]+, was rejected\./g)).toHaveLength(2);
      expect(more).not.toMatch(/clinic|visit|Notes/);
      expect(said).not.toMatch(/clinic|visit|Notes/);
    });

    test("a reason that names a private page in another spelling is not told, one that names a file elsewhere is", async () => {
      askForReports();
      mkdirSync(join(env.vault, "Daily"), { recursive: true });
      writeFileSync(join(env.vault, "Daily", "my clinic.md"), "---\nvisibility: private\n---\nx\n");
      reject(await stage("Notes/One.md"), "repeats **Daily/my clinic.md**");
      reject(await stage("Notes/Two.md"), "repeats [it](Daily/my%20clinic.md)");
      reject(await stage("Notes/Three.md"), "same as /elsewhere/code/README.md");
      const said = (await start()) ?? "";
      expect(said.match(/a private note/g)).toHaveLength(2);
      expect(said).not.toContain("clinic");
      expect(said).toContain('"Notes/Three.md"');
      expect(said).toContain("same as /elsewhere/code/README.md");
    });

    test("a reason that names a private decision by its path is not told, one that names an open one is", async () => {
      askForReports();
      for (const [title, visibility] of [["Which clinic", ["private"]], ["Which road"]] as const) {
        recordDecision(env.vault, {
          title,
          chosen: "the north one",
          assumption: "it is near",
          agent: "agent-a",
          now: new Date(),
          ...(visibility === undefined ? {} : { visibility: [...visibility] }),
        });
      }
      reject(await stage("Notes/One.md"), "repeats Brain/decisions/decision-which-clinic.md there");
      reject(await stage("Notes/Two.md"), "repeats [[decisions/decision-which-clinic]]");
      reject(
        await stage("Notes/Four.md"),
        "repeats /srv/Brain/Brain/decisions/decision-which-clinic.md",
      );
      reject(
        await stage("Notes/Three.md"),
        "repeats Brain/decisions/decision-which-road.md and docs/map.md there",
      );
      const said = `${await start()}${await start()}`;
      writeLanePage(
        env.vault,
        join(env.vault, "Brain", "entities", "Brain", "ward.md"),
        { visibility: "private" },
        "x\n",
      );
      reject(await stage("Notes/Five.md"), "repeats `[[decision-which-clinic]]`");
      reject(await stage("Notes/Six.md"), "repeats Brain/entities/Brain/ward.md");
      expect((await start())?.match(/a private note/g)).toHaveLength(2);
      expect(said.match(/a private note/g)).toHaveLength(3);
      expect(said).not.toContain("clinic");
      expect(said).toContain("which-road.md and docs/map.md there");
    });

    test("a batch, a stub and a source page register, the entity pages of an extraction do not", async () => {
      askForReports();
      await tool("brain_write_batch", {
        operations: [{ op: "create_note", path: "Notes/Batch.md", content: "batch\n" }],
      });
      expect(interestFiles(folder())).toHaveLength(1);
      await tool("brain_scaffold_stub", { action: "write", target: "Missing page", apply: true });
      expect(interestFiles(folder())).toHaveLength(2);
      mkdirSync(join(env.vault, "Articles"), { recursive: true });
      writeFileSync(join(env.vault, "Articles", "gate.md"), "bytes of the source\n");
      const ingested = await tool("brain_ingest_source", {
        source_path: "Articles/gate.md",
        summary: "How the gate works.",
        entities: [{ category: "concept", name: "Gate" }],
      });
      expect(interestFiles(folder())).toHaveLength(3);
      apply(String(ingested["pending_id"]));
      expect(await start()).toMatch(/Settled: source page "Brain\/sources\/[^"]+", staged/);
    });

    test("a folder that cannot be written costs the report and not the staging", async () => {
      askForReports();
      mkdirSync(dirname(dirname(folder())), { recursive: true });
      writeFileSync(dirname(folder()), "in the way\n");
      expect(await stage("Notes/Plan.md")).toContain("note-");
    });
  });
}

test("the report names a note and a source page, so a new review lane that stages for an agent needs a word there", () => {
  expect(Object.values(REVIEW_LANE).toSorted()).toEqual(["ingest", "notes", "signals"]);
});
