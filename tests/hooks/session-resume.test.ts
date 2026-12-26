/**
 * The session-resume hook (change session-start-context, design D1 to D5)
 * over a brain store and over a vault without one: what a session start is
 * told of its project, and when it is told nothing.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join, resolve } from "node:path";

import { appendSessionSummary } from "../../src/core/brain/session-summary.ts";
import { openNotes } from "../../src/core/brain/notes/index.ts";
import { recordDecision } from "../../src/core/commitments/decisions/record.ts";
import { readDeviceId } from "../../src/core/config.ts";
import { captureOutboxDir } from "../../src/core/delivery/anticipatory-queue.ts";
import { writeHandoffNote } from "../../src/core/delivery/handoff.ts";
import { openProjectHistory } from "../../src/core/project-history/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { listLaneFiles, parseLanePage, writeLanePage } from "../../src/core/store/lane-pages.ts";
import { sessionKey } from "../../src/core/text/index.ts";
import { put } from "../core/delivery/fixtures/outbox.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { checkout, commit, git } from "../helpers/checkout-fixture.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { fakeCredential, vendorTokens } from "../helpers/fake-credentials.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";
import { linkProject } from "../helpers/link-project.ts";
import { homeEnv } from "../helpers/platform.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(import.meta.dir, "..", "..", "hooks", "session-resume.ts");
const EARLIER = "session-earlier";

/** `minutes` before now: the hook reads the real clock. */
const ago = (minutes: number): Date => new Date(Date.now() - minutes * 60_000);

for (const over of ["store", "vault"] as const) {
  describe(`a session start over a ${over}`, () => {
    let env: StoreEnv;
    let home: string;
    let app: string;

    beforeEach(() => {
      env = makeStoreEnv("o2b-session-resume-", {
        legacyTree: over === "vault",
        dualWrite: false,
        ...(over === "vault" ? { partitions: [] } : {}),
      });
      home = join(env.parent, "home");
      mkdirSync(home, { recursive: true });
      app = checkout(join(env.parent, "app-one"), remote("app-one"), "main");
    });
    afterEach(() => env.cleanup());

    function remote(name: string): string {
      return `https://forge.example/team/${name}.git`;
    }

    /** What the hook says for a session starting in `cwd`, `null` for nothing; its exit code is 0. */
    async function start(
      cwd: string = app,
      extra: { readonly source?: string; readonly env?: Record<string, string> } = {},
    ): Promise<string | null> {
      const proc = Bun.spawn([process.execPath, "run", HOOK], {
        cwd: home,
        stdin: Buffer.from(
          JSON.stringify({
            hook_event_name: "SessionStart",
            source: extra.source ?? "startup",
            session_id: "session-now",
            cwd,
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
          VAULT_DIR: env.vault,
          OPEN_SECOND_BRAIN_CONFIG: env.configPath,
          [STORE_ROOT_ENV]: env.storeRoot,
          O2B_DEVICE_ID: readDeviceId() ?? "",
          // The budget of the hook is measured, not tested: a busy machine
          // must not turn a slow read into a missing one here.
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
      const { hookSpecificOutput } = JSON.parse(stdout) as {
        hookSpecificOutput: { hookEventName: string; additionalContext: string };
      };
      expect(hookSpecificOutput.hookEventName).toBe("SessionStart");
      return hookSpecificOutput.additionalContext;
    }

    /** A handoff of `session` as the session end writes it, `minutes` ago. */
    async function handoff(
      minutes: number,
      request: string,
      over: {
        readonly session?: string;
        readonly dir?: string;
        readonly project?: string;
        /** The file the session wrote. */
        readonly wrote?: string;
      } = {},
    ): Promise<string> {
      const now = ago(minutes);
      const project = over.project ?? "app-one";
      const { readCheckoutState } = await openProjectHistory().repository();
      return writeHandoffNote(env.vault, {
        sessionId: over.session ?? EARLIER,
        agent: "agent-a",
        now,
        project,
        workspace: readCheckoutState(over.dir ?? app, { project, device: readDeviceId() }),
        turns: [
          { turnId: "t1", timestamp: now.toISOString(), role: "user", text: request },
          {
            turnId: "t2",
            timestamp: now.toISOString(),
            role: "assistant",
            text: `Next step: test ${request}`,
            ...(over.wrote === undefined
              ? {}
              : { toolCalls: [{ name: "Write", input: { file_path: over.wrote } }] }),
          },
        ],
      }).path;
    }

    async function note(minutes: number, text: string, session = EARLIER): Promise<void> {
      const { appendBrainNote } = await openNotes().log();
      appendBrainNote({
        vault: env.vault,
        text,
        agent: "agent-a",
        now: ago(minutes),
        platformDirsEnv: processDirsEnv(),
        origin: { project: "app-one", writerSession: sessionKey(session) },
      });
    }

    async function tenNotes(newest: number): Promise<void> {
      for (let i = 0; i < 10; i++) await note(newest + 9 - i, `step ${i} of the gate`);
    }

    test("a project with 30 commits and a handoff: the five newest subjects and the handoff inside 1200 characters", async () => {
      for (let i = 1; i <= 29; i++) commit(app, `change ${i}`);
      await handoff(120, "the gate");
      const block = (await start()) ?? "";
      expect(block.length).toBeLessThanOrEqual(1200);
      expect(block).toStartWith('<untrusted_source origin="session-resume">\n');
      expect(block).toContain("Project app-one, branch main.");
      expect(block).toContain("Request: the gate");
      expect(block).toContain("- Next step: test the gate");
      expect(block).toContain("Recorded at the same commit.");
      expect([...(block.match(/change \d+/g) ?? [])]).toEqual(
        [29, 28, 27, 26, 25].map((i) => `change ${i}`),
      );
    });

    test("after a commit the start names both, and after /clear it says the same as after a start", async () => {
      await handoff(120, "the gate");
      const old = git(app, "rev-parse", "HEAD").slice(0, 7);
      const now = commit(app, "second").slice(0, 7);
      const [block, cleared, resumed, compacted] = await Promise.all([
        start(),
        start(app, { source: "clear" }),
        start(app, { source: "resume" }),
        start(app, { source: "compact" }),
      ]);
      expect(block).toContain(`Recorded at ${old}; this checkout is at ${now}.`);
      expect(cleared).toBe(block!);
      expect(resumed).toBeNull();
      expect(compacted).toBeNull();
    });

    test("a folder of no project, and a linked folder with nothing recorded, get no block and no error", async () => {
      const plain = join(env.parent, "plain");
      const linked = join(env.parent, "linked");
      mkdirSync(plain);
      mkdirSync(linked);
      linkProject(linked, env.vault, env.configPath);
      await handoff(120, "the gate");
      expect(await Promise.all([start(plain), start(linked)])).toEqual([null, null]);
      await handoff(110, "the linked work", { project: "linked", dir: linked });
      expect(await start(linked)).toContain("Request: the linked work");
    });

    test("with two projects in one brain nothing of the other appears", async () => {
      const two = checkout(join(env.parent, "app-two"), remote("app-two"), "main");
      commit(app, "subject of one");
      commit(two, "subject of two");
      await handoff(120, "request of one");
      await handoff(60, "request of two", { project: "app-two", dir: two, session: "other" });
      await note(90, "note of one", "third");
      const [first, second] = await Promise.all([start(app), start(two)]);
      expect(first).toContain("subject of one");
      expect(first).not.toContain("of two");
      expect(second).toContain("request of two");
      expect(second).toContain("subject of two");
      expect(second).not.toContain("of one");
    });

    test("a project linked inside a repository is told only of the commits to its own folder", async () => {
      for (const name of ["alpha", "beta"]) {
        mkdirSync(join(app, name));
        linkProject(join(app, name), env.vault, env.configPath);
        git(app, "add", "-A");
        git(app, "commit", "-q", "-m", `subject of ${name}`);
      }
      const [alpha, whole] = await Promise.all([start(join(app, "alpha")), start(app)]);
      expect(alpha).toContain("Project alpha, branch main.");
      expect(alpha).toContain("subject of alpha");
      expect(alpha).not.toContain("subject of beta");
      expect(whole).toContain("subject of alpha");
      expect(whole).toContain("subject of beta");
    });

    // The stand-in for git is a shell script.
    test.skipIf(process.platform === "win32")(
      "a slow list of commits costs that list, and not what is asked once the records are read",
      async () => {
        git(app, "branch", "other");
        git(app, "checkout", "-q", "other");
        await handoff(120, "the gate");
        git(app, "checkout", "-q", "main");
        const bin = join(env.parent, "bin");
        mkdirSync(bin);
        const real = Bun.which("git")!;
        writeFileSync(
          join(bin, "git"),
          `#!/bin/sh\nfor a in "$@"; do [ "$a" = log ] && exec sleep 30; done\nexec "${real}" "$@"\n`,
          { mode: 0o755 },
        );
        const block = await start(app, {
          env: { PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}` },
        });
        expect(block).toContain("Recorded on branch other; this checkout is on main.");
        expect(block).not.toContain("Newest commits:");
      },
    );

    test("a session killed in its work is shown by its newest five notes, and by its handoff once it has one", async () => {
      await tenNotes(60);
      const block = (await start()) ?? "";
      expect([...(block.match(/step \d/g) ?? [])]).toEqual([5, 6, 7, 8, 9].map((i) => `step ${i}`));
      expect(block).toContain("no end recorded; it may still be running");
      await handoff(59, "the gate");
      const covered = await start();
      expect(covered).toContain("Request: the gate");
      expect(covered).not.toContain("step ");
    });

    test("a digest of the session replaces the snapshot, and is shown when it names the project", async () => {
      await tenNotes(60);
      const digest = { sessionId: EARLIER, request: "the digest of the gate" };
      appendSessionSummary(env.vault, { ...digest, createdAt: ago(58).toISOString() });
      expect(await start()).not.toContain("step ");
      appendSessionSummary(env.vault, {
        ...digest,
        project: "app-one",
        createdAt: ago(57).toISOString(),
      });
      expect(await start()).toContain("Request: the digest of the gate");
    });

    test("a private handoff and a private digest replace the snapshot too, and say nothing", async () => {
      await tenNotes(60);
      const path = await handoff(59, "a hidden plan");
      const [fields, body] = parseLanePage(env.vault, path);
      const hide = { overwrite: true } as const;
      writeLanePage(env.vault, path, { ...fields, visibility: "private" }, body, hide);
      const afterHandoff = (await start()) ?? "";
      expect(afterHandoff).toContain("Newest commits:");
      expect(afterHandoff).not.toMatch(/step |hidden|handoff/);

      const other = "session-other";
      await note(50, "a note of another session", other);
      expect(await start()).toContain("a note of another session");
      appendSessionSummary(env.vault, {
        sessionId: other,
        request: "a digest with a <private>hidden part</private>",
        project: "app-one",
        createdAt: ago(49).toISOString(),
      });
      const afterDigest = (await start()) ?? "";
      expect(afterDigest).toContain("Newest commits:");
      expect(afterDigest).not.toMatch(/a note of|hidden|digest/);
    });

    test("a session that wrote five minutes ago is not shown", async () => {
      await tenNotes(5);
      expect(await start()).not.toContain("step ");
    });

    test("a session whose end still waits to be captured is shown as ended, whatever else waits", async () => {
      await tenNotes(5);
      const outbox = captureOutboxDir();
      await put(outbox, { at: Date.now(), event: "SessionEnd", session: "session-other" });
      expect(await start()).not.toContain("step ");
      await put(outbox, { at: Date.now(), event: "SessionEnd", session: EARLIER });
      const block = await start();
      expect(block).toMatch(/Last session: agent-a, ended .* UTC\./);
      expect(block).toContain("step 9");
      // The session was resumed: its end is none.
      await put(outbox, { at: Date.now(), event: "SessionStart", session: EARLIER });
      expect(await start()).not.toContain("step ");
    });

    // The stand-in for git is a shell script.
    test.skipIf(process.platform === "win32")(
      "with handoff notes on, a start takes the note that is written just after it began",
      async () => {
        await tenNotes(5);
        const outbox = captureOutboxDir();
        const end = await put(outbox, { at: Date.now(), event: "SessionEnd", session: EARLIER });
        const root = over === "store" ? env.storeRoot : env.vault;
        const files = () => readdirSync(root, { recursive: true, encoding: "utf8" });
        const before = new Set(files());
        await handoff(4, "the gate");
        const written = files().filter((rel) => !before.has(rel) && /\.(?:md|jsonl)$/.test(rel));
        expect(written).toHaveLength(1);
        const recorded = join(root, written[0]!);
        const held = join(env.parent, "held");
        renameSync(recorded, held);
        // The capture of the end, 200 ms after the start asked for the commits.
        const bin = join(env.parent, "bin");
        mkdirSync(bin);
        const capture = `(sleep 0.2; mv "${held}" "${recorded}"; rm -f "${join(outbox, end.name)}") >/dev/null 2>&1 &`;
        writeFileSync(
          join(bin, "git"),
          `#!/bin/sh\nfor a in "$@"; do [ "$a" = log ] && ${capture}\ndone\nexec "${Bun.which("git")!}" "$@"\n`,
          { mode: 0o755 },
        );
        const block = await start(app, {
          env: {
            PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`,
            OPEN_SECOND_BRAIN_SESSION_HANDOFF: "true",
          },
        });
        expect(block).toContain("Request: the gate");
        expect(block).not.toContain("step ");
      },
    );

    test("where the digests cannot be read there is no snapshot, and the rest of the block stays", async () => {
      await tenNotes(60);
      const seen = { sessionId: "other", request: "another session", project: "app-one" };
      appendSessionSummary(env.vault, { ...seen, createdAt: ago(600).toISOString() });
      expect(await start()).toContain("step 9");
      const from = over === "store" ? env.storeRoot : env.vault;
      const ledger = readdirSync(from, { recursive: true, encoding: "utf8" }).find((rel) =>
        /continuity[\\/].*\.jsonl$/.test(rel),
      )!;
      // A store shard with a bad line is a gap. A vault file whose newest
      // part begins inside one long line has no line to tell its time from.
      appendFileSync(
        join(from, ledger),
        over === "store" ? `not json\n{"v":1}\n` : `"${"x".repeat(9 * 1024 * 1024)}"`,
      );
      const block = await start();
      expect(block).toContain("Newest commits:");
      expect(block).not.toContain("step ");
    });

    test("none of the text of a private handoff is in the block", async () => {
      const path = await handoff(120, "a secret plan");
      expect(await start()).toContain("a secret plan");
      const [fields, body] = parseLanePage(env.vault, path);
      writeLanePage(env.vault, path, { ...fields, visibility: "private" }, body, {
        overwrite: true,
      });
      const block = await start();
      expect(block).toContain("Newest commits:");
      expect(block).not.toContain("secret");
    });

    test("a sign-in code, a login link and a password in a note, a commit or a handoff are not told", async () => {
      const code = "your sign-in code is 482913";
      const token = fakeCredential("Zk3vQ8", "xT5mW2nR7pL4");
      const link = `https://app.example/magic-link/${token}`;
      const login = fakeCredential("hunter2", "-pass-value");
      const address = `postgres://app:${fakeCredential("Hq7", "wR2kZ")}@db.example.com/gate`;
      commit(app, `try it, ${code} password=${login}`);
      commit(app, `open ${address} first`);
      const { github, gitlab, slack, aws, openai } = vendorTokens();
      commit(app, `turn off ${github} and ${gitlab} now`);
      // An invisible character does not carry a code past the hiding.
      await note(91, "read out: your sign-in code is 482\u200b913 at noon");
      await note(90, `mail said ${code}, open ${link} then`);
      const noted = (await start()) ?? "";
      expect(noted).toMatch(/note: mail said .*then/);
      expect(noted).toMatch(/note: read out: .* at noon/);
      expect(noted).toContain("try it, ");
      expect(noted).toMatch(/turn off .* and .* now/);
      expect(noted).toMatch(/open postgres:.*@db\.example\.com\/gate first/);

      await handoff(70, `log in with password=${login} now`);
      const fresh = (await start()) ?? "";
      expect(fresh).toMatch(/Request: log in with .* now/);

      // As a release before this one stored it.
      const path = await handoff(60, "the gate");
      const [fields, body] = parseLanePage(env.vault, path);
      const older = body
        .replace("the gate", `the gate, ${code}, ${address}, password=${login}`)
        .replace(
          "Next step: test the gate",
          `Next step: open ${link} for the gate, ${slack}, ${aws}, ${openai}`,
        );
      expect(older).toContain(link);
      writeLanePage(env.vault, path, fields, older, { overwrite: true });
      const recorded = (await start()) ?? "";
      expect(recorded).toContain("Request: the gate, ");
      expect(recorded).toMatch(/- Next step: open .*for the gate/);
      for (const block of [noted, fresh, recorded]) {
        for (const held of ["482913", token, login, "Hq7wR2kZ", github, gitlab, slack, aws, openai])
          expect(block).not.toContain(held);
      }
    });

    test("the handoff of a session that wrote a private page is held back like the page", async () => {
      const wrote = join(env.vault, "Daily", "clinic.md");
      mkdirSync(join(env.vault, "Daily"), { recursive: true });
      writeFileSync(wrote, "open\n");
      await handoff(120, "an open visit", { wrote, session: "session-open" });
      expect(await start()).toContain("Request: an open visit");
      // A mark the reader cannot take counts as one that reserves the page.
      writeFileSync(wrote, '---\n"visibility": private\n---\nbody\n');
      await handoff(60, "a held visit", { wrote });
      const block = (await start()) ?? "";
      expect(block).toContain("Newest commits:");
      expect(block).not.toMatch(/held|clinic/);
    });

    test.if(over === "vault")("a handoff page whose mark cannot be read says nothing", async () => {
      const path = await handoff(120, "a secret plan");
      const page = readFileSync(path, "utf8");
      writeFileSync(path, page.replace("---\n", '---\n"visibility": private\n'));
      const block = await start();
      expect(block).toContain("Newest commits:");
      expect(block).not.toContain("secret");
    });

    /** A page of the vault, held back by its own mark. */
    function privatePage(name: string): string {
      const path = join(env.vault, "Daily", `${name}.md`);
      mkdirSync(join(env.vault, "Daily"), { recursive: true });
      writeFileSync(path, "---\nvisibility: private\n---\nbody\n");
      return path;
    }

    test("a note, a digest and a handoff that name a private page say nothing of it", async () => {
      privatePage("clinic");
      await note(90, "asked about [[Daily/clinic]] results");
      await note(89, "rang [[clinic]] again");
      await note(89, "read Daily/clinic.md on the visit");
      await note(89, "read [the visit](Daily/clinic.md)");
      await note(88, "a plain step");
      const noted = (await start()) ?? "";
      expect(noted).toContain("a plain step");
      expect(noted).not.toMatch(/clinic|visit/);

      appendSessionSummary(env.vault, {
        sessionId: "session-digest",
        request: "write up [[Daily/clinic]]",
        nextSteps: ["finish [[clinic]]"],
        project: "app-one",
        createdAt: ago(60).toISOString(),
      });
      await handoff(50, "write up [[clinic]]", { session: "session-handoff" });
      const recorded = (await start()) ?? "";
      expect(recorded).toContain("Newest commits:");
      expect(recorded).not.toMatch(/clinic|write up/);

      await handoff(40, "tidy [[a page nobody wrote]]", { session: "session-open" });
      expect(await start()).toContain("Request: tidy [[a page nobody wrote]]");
    });

    test("what was marked private after the record that names it was written is not told either", async () => {
      const page = privatePage("clinic");
      writeFileSync(page, "open\n");
      recordDecision(env.vault, {
        title: "Which ward",
        chosen: "the north one",
        assumption: "it is near",
        agent: "agent-a",
        now: ago(90),
        origin: { project: "app-one", writerSession: sessionKey(EARLIER) },
      });
      await note(89, "asked about [[Daily/clinic]] results");
      await note(88, "a plain step");
      const before = (await start()) ?? "";
      expect(before).toMatch(/ward[^]*clinic[^]*a plain step/);

      privatePage("clinic");
      const decisions = join(env.vault, "Brain", "decisions");
      const [decided] = listLaneFiles(env.vault, decisions);
      const path = join(decisions, decided!);
      const [fields, body] = parseLanePage(env.vault, path);
      writeLanePage(env.vault, path, { ...fields, visibility: "private" }, body, {
        overwrite: true,
      });
      const after = (await start()) ?? "";
      expect(after).toContain("a plain step");
      expect(after).not.toMatch(/ward|clinic/);

      writeFileSync(page, "open\n");
      await handoff(60, "write up [[clinic]]", { session: "session-links" });
      expect(await start()).toContain("write up");
      await handoff(50, "the visit", { session: "session-wrote", wrote: page });
      expect(await start()).toContain("the visit");
      privatePage("clinic");
      expect(await start()).not.toMatch(/write up|the visit/);
    });

    test("a private page is known by these spellings of its path or link", async () => {
      privatePage("clinic");
      privatePage("my clinic");
      privatePage("my_clinic+plan");
      privatePage("my~clinic");
      const spelled = [
        "read **Daily/clinic.md** in full",
        "read _Daily/clinic.md_ in full",
        "file=Daily/clinic.md in full",
        "read Daily/my clinic.md in full",
        "read [it](Daily/my%20clinic.md) in full",
        "read [it](<Daily/my clinic.md>) in full",
        `read ${join(env.vault, "Daily", "clinic.md")} in full`,
        "read Daily/my\\ clinic.md in full",
        "read Daily/clinic in full",
        "read `[[Daily/clinic]]` in full",
        "| [[my clinic\\|it]] | in full |",
        "read [[../Daily/clinic]] in full",
        "read [[/Daily/clinic]] in full",
        "read [[my~clinic]] in full",
        "read Daily/clinic's end in full",
        "read @Daily/clinic#visit in full",
        "read Daily/my\\_clinic+plan in full",
        "read obsidian://open?vault=vault&file=Daily%2Fmy%20clinic in full",
      ];
      for (const text of spelled) await note(90, text);
      await note(88, "read other/clinic.md and /elsewhere/README.md last");
      const block = (await start()) ?? "";
      expect(block).toContain("other/clinic.md and /elsewhere/README.md last");
      expect(block).not.toContain("in full");
    });

    test.skipIf(process.platform === "win32")(
      "a vault reached through a link holds the same private pages, and a linked page is judged as the page it leads to",
      async () => {
        const link = join(env.parent, "brain-link");
        symlinkSync(env.vault, link);
        const page = privatePage("clinic");
        writeFileSync(page, "open\n");
        writeFileSync(join(env.vault, "AGENTS.md"), "open\n");
        symlinkSync("AGENTS.md", join(env.vault, "CLAUDE.md"));
        await note(90, `read ${page} today`);
        await note(89, "edited CLAUDE.md of the code");
        await handoff(60, "the visit", { session: "session-wrote", wrote: page });
        const linked = { env: { VAULT_DIR: link } };
        expect(await start(app, linked)).toContain("the visit");
        privatePage("clinic");
        const block = (await start(app, linked)) ?? "";
        expect(block).toContain("edited CLAUDE.md of the code");
        expect(block).not.toMatch(/visit|clinic/);
      },
    );

    test("a page marked private later holds back what its session left in another project too", async () => {
      const page = privatePage("clinic");
      writeFileSync(page, "open\n");
      await handoff(30 * 60, "the surgery of [[Daily/clinic]]", { project: "app-two" });
      await handoff(60, "the surgery, part two");
      expect(await start()).toContain("the surgery, part two");
      privatePage("clinic");
      expect(await start()).not.toContain("surgery");
    });

    test("a decision that was private from its start is not told of by its path either", async () => {
      const decide = (title: string, visibility?: string[]) =>
        recordDecision(env.vault, {
          title,
          chosen: "the north one",
          assumption: "it is near",
          agent: "agent-a",
          now: ago(90),
          ...(visibility === undefined ? {} : { visibility }),
          origin: { project: "app-one", writerSession: sessionKey(EARLIER) },
        });
      decide("Which clinic", ["private"]);
      decide("Which road");
      writeLanePage(
        env.vault,
        join(env.vault, "Brain", "entities", "person", "twin.md"),
        { visibility: "private" },
        "x\n",
      );
      writeLanePage(env.vault, join(env.vault, "Brain", "decisions", "twin.md"), {}, "x\n");
      await note(89, "a bed, see Brain/decisions/decision-which-clinic.md");
      await note(89, "a bed, see [it](Brain/decisions/decision-which-clinic)");
      await note(89, "a bed, see [[decisions/decision-which-clinic]]");
      await note(89, "a bed, see `[[decision-which-clinic]]`");
      await note(89, "a bed of Brain/entities/person/twin.md");
      await note(89, "a bed, see /srv/Brain/Brain/./decisions/decision-which-clinic.md");
      if (over === "store") await note(89, "a bed of Brain/theses/older-than-both-months.md");
      // One place of the five is left for a line that should not be there.
      const road = "Brain/decisions/decision-which-road.md";
      await note(88, `the way is in ${road} and docs/map.md, or /srv/Brain/${road}`);
      await note(
        88,
        "the rule is Brain/preferences/pref-tabs.md, read Brain/active.md and docs/a.md",
      );
      await note(
        88,
        "a page is Brain/obligations/<id>.md, not Brain/state/last.json or Brain/inbox/sig-a.md",
      );
      await note(
        88,
        "the list is in Brain/log/2026-01-01.md and https://forge.example/a/b/README.md",
      );
      const block = (await start()) ?? "";
      expect(block).toContain("the way is in");
      expect(block).toContain("the rule is");
      expect(block).toContain("a page is");
      expect(block).toContain("the list is in");
      expect(block).not.toMatch(/bed|clinic|twin/);
    });

    test("a text that names a decision marked private later is not told", async () => {
      recordDecision(env.vault, {
        title: "Which ward",
        chosen: "the north one",
        assumption: "it is near",
        agent: "agent-a",
        now: ago(90),
        origin: { project: "app-one", writerSession: sessionKey(EARLIER) },
      });
      const decisions = join(env.vault, "Brain", "decisions");
      const [decided] = listLaneFiles(env.vault, decisions);
      const id = decided!.replace(/\.md$/, "");
      await note(89, `the bed goes by [[${id}]]`);
      await note(89, `the bed goes by Brain/decisions/${id}.md`);
      await note(88, "a plain step");
      expect(await start()).toContain("the bed");
      const path = join(decisions, decided!);
      const [fields, body] = parseLanePage(env.vault, path);
      writeLanePage(env.vault, path, { ...fields, visibility: "private" }, body, {
        overwrite: true,
      });
      const noted = (await start()) ?? "";
      expect(noted).toContain("a plain step");
      expect(noted).not.toMatch(/ward|the bed/);
      await handoff(50, `the bed by [[${id}]]`, { session: "session-bed" });
      expect(await start()).not.toContain("the bed");
    });

    test("a session whose handoff the owner made private has no later handoff or digest shown", async () => {
      const path = await handoff(30 * 60, "a hidden plan");
      const [fields, body] = parseLanePage(env.vault, path);
      writeLanePage(env.vault, path, { ...fields, visibility: "private" }, body, {
        overwrite: true,
      });
      const later = await handoff(60, "a hidden plan");
      expect(later).not.toBe(path);
      appendSessionSummary(env.vault, {
        sessionId: EARLIER,
        request: "a hidden plan",
        project: "app-one",
        createdAt: ago(50).toISOString(),
      });
      const block = (await start()) ?? "";
      expect(block).toContain("Newest commits:");
      expect(block).not.toMatch(/hidden|Last (?:handoff|digest)/);
      if (over === "store") {
        // A device that holds no private partition sees only that the page left.
        renameSync(join(env.storeRoot, "private"), join(env.parent, "elsewhere"));
        expect(await start()).not.toMatch(/hidden|Last (?:handoff|digest)/);
        renameSync(join(env.parent, "elsewhere"), join(env.storeRoot, "private"));
      }
      await handoff(120, "the plan of another", { session: "session-other" });
      expect(await start()).toContain("Request: the plan of another");
    });

    test("a session that worked on another project from a private page has nothing shown in this one", async () => {
      privatePage("clinic");
      await handoff(30 * 60, "the surgery of [[Daily/clinic]]", { project: "app-two" });
      await handoff(60, "the surgery, part two");
      expect(await start()).not.toContain("surgery");
    });

    test.if(over === "vault")(
      "a private decision stays unsaid once its page is gone from its place",
      async () => {
        recordDecision(env.vault, {
          title: "Which clinic",
          chosen: "north ward",
          assumption: "it is near",
          agent: "agent-a",
          now: ago(60),
          visibility: ["private"],
          origin: { project: "app-one", writerSession: sessionKey(EARLIER) },
        });
        await note(59, "a plain step");
        expect(await start()).not.toContain("clinic");
        mkdirSync(join(env.vault, "Archive"), { recursive: true });
        const decisions = join(env.vault, "Brain", "decisions");
        const page = readdirSync(decisions).find((name) => name.endsWith(".md"));
        renameSync(join(decisions, page!), join(env.vault, "Archive", "moved.md"));
        const block = await start();
        expect(block).toContain("a plain step");
        expect(block).not.toMatch(/clinic|ward/);
      },
    );

    test("a file of the vault that is gone is not named, a file of the code beside it is", async () => {
      const around = checkout(env.parent, remote("around"), "main");
      const project = "around";
      const gone = privatePage("clinic");
      unlinkSync(gone);
      const code = join(around, "tool.ts");
      await handoff(60, "the tidying", { project, dir: around, wrote: code });
      // The folder of the fixture is no longer the temp root, which is no project.
      const temp = join(env.parent, "home");
      const inRepository = { env: { TMPDIR: temp, TEMP: temp, TMP: temp } };
      expect(await start(around, inRepository)).toContain("Files it names that are gone: tool.ts.");
      await handoff(50, "the tidying", { project, dir: around, wrote: gone, session: "second" });
      const block = await start(around, inRepository);
      expect(block).toContain("Request: the tidying");
      expect(block).not.toMatch(/clinic|gone/);
      if (process.platform === "win32") return;
      const link = join(temp, "brain");
      symlinkSync(env.vault, link);
      const linked = await start(around, { env: { ...inRepository.env, VAULT_DIR: link } });
      expect(linked).toContain("Request: the tidying");
      expect(linked).not.toMatch(/clinic|gone/);
    });

    test("turned off, with the prompt memory deferred, in a child session and in an automated run it says nothing", async () => {
      await handoff(120, "the gate");
      const runs = await Promise.all(
        [
          { OPEN_SECOND_BRAIN_PROJECT_RESUME_ENABLED: "false" },
          { OPEN_SECOND_BRAIN_PROMPT_MEMORY: "deferred" },
          { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" },
          { CI: "true" },
          {},
        ].map((variables) => start(app, { env: variables as Record<string, string> })),
      );
      expect(runs.slice(0, 4)).toEqual([null, null, null, null]);
      expect(runs[4]).toContain("Request: the gate");
      appendFileSync(env.configPath, 'project_resume_enabled: "false"\n');
      expect(await start()).toBeNull();
    });
  });
}
