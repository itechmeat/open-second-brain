/**
 * The state of the checkout in session digests and handoffs (change
 * session-start-context, design D4): what is stored, what never is, and
 * that neither the identity of a digest nor an answer about one changes.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { listContinuityRecords } from "../../../src/core/audit/continuity/store.ts";
import { checkoutStateOf } from "../../../src/core/audit/lineage/git-identity.ts";
import {
  appendSessionSummary,
  getSessionSummary,
} from "../../../src/core/brain/session-summary.ts";
import { writeHandoffNote } from "../../../src/core/delivery/handoff.ts";
import { openProjectHistory } from "../../../src/core/project-history/index.ts";
import { parseFrontmatterTextWithNotices } from "../../../src/core/vault.ts";
import {
  checkout,
  commit,
  FIXTURE_BRANCH as BRANCH,
  FIXTURE_PRIVATE_PARTS,
  git,
} from "../../helpers/checkout-fixture.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let root: string;
let vault: string;
let repo: string;

async function stateOf(dir: string, project = "app-one", device: string | null = "dev-1") {
  const { readGitWorkspaceIdentity } = await openProjectHistory().repository();
  return checkoutStateOf(readGitWorkspaceIdentity(dir), { project, device });
}

function digests(): ReadonlyArray<Readonly<Record<string, unknown>>> {
  return listContinuityRecords(vault, { kind: "session_summary_digest" }).map((r) => r.payload);
}

/** Every byte the vault holds, as one text. */
function storedText(dir: string = vault): string {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"))
    .join("\n");
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-workspace-"));
  vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  repo = checkout(join(root, "clone"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("the state of a checkout", () => {
  test("names the repository by project and a hash, the branch by a hash alone, the commit in full", async () => {
    const state = await stateOf(repo);
    expect(state).toEqual({
      repository: expect.stringMatching(/^app-one@[0-9a-f]{8}$/),
      branch: expect.stringMatching(/^[0-9a-f]{12}$/),
      commit: git(repo, "rev-parse", "HEAD"),
      device: "dev-1",
    });
  });

  test("two clones agree over any transport; two repositories of one name do not", async () => {
    const ssh = checkout(join(root, "ssh"), "git@forge.example:owner-name/app-one.git", BRANCH);
    const other = checkout(
      join(root, "other"),
      "https://forge.example/someone-else/app-one.git",
      BRANCH,
    );
    const here = await stateOf(repo);
    expect((await stateOf(ssh))?.repository).toBe(here!.repository!);
    expect((await stateOf(ssh))?.branch).toBe(here!.branch!);
    expect((await stateOf(other))?.repository).not.toBe(here!.repository!);
    expect((await stateOf(other))?.branch).not.toBe(here!.branch!);
  });

  test("what git cannot attest is left out, and outside a repository there is no state", async () => {
    const bare = checkout(join(root, "no-remote"), null, "main");
    git(bare, "checkout", "-q", "--detach");
    expect(await stateOf(bare)).toEqual({
      repository: "app-one",
      commit: git(bare, "rev-parse", "HEAD"),
      device: "dev-1",
    });
    const folder = join(root, "plain");
    mkdirSync(folder);
    expect(await stateOf(folder)).toBeNull();
  });
});

describe("a session digest", () => {
  const INPUT = { sessionId: "s-1", request: "Add the gate", nextSteps: ["Wire the docs"] };

  test("stores the state and no branch name, remote, host, owner or credential", async () => {
    appendSessionSummary(vault, { ...INPUT, workspace: (await stateOf(repo))! });
    const [payload] = digests();
    expect(payload!["workspace"]).toEqual({ ...(await stateOf(repo)) });
    const bytes = storedText();
    for (const secret of FIXTURE_PRIVATE_PARTS) {
      expect(bytes).not.toContain(secret);
    }
  });

  test("keeps its identity: a retry after a commit is the same digest, with the hashes it had without a state", async () => {
    const first = appendSessionSummary(vault, { ...INPUT, workspace: (await stateOf(repo))! });
    commit(repo, "second");
    const again = appendSessionSummary(vault, { ...INPUT, workspace: (await stateOf(repo))! });
    expect(again.id).toBe(first.id);
    expect(digests()).toHaveLength(1);

    const plainVault = join(root, "plain-vault");
    mkdirSync(join(plainVault, "Brain"), { recursive: true });
    appendSessionSummary(plainVault, INPUT);
    const plain = listContinuityRecords(plainVault, { kind: "session_summary_digest" })[0]!.payload;
    const stored = digests()[0]!;
    expect(stored["content_hash"]).toBe(plain["content_hash"]!);
    expect(stored["dedupe_key"]).toBe(plain["dedupe_key"]!);
    expect("workspace" in plain).toBe(false);
  });

  test("is answered without its state", async () => {
    const written = appendSessionSummary(vault, { ...INPUT, workspace: (await stateOf(repo))! });
    expect(JSON.stringify(written)).not.toContain("workspace");
    expect(JSON.stringify(getSessionSummary(vault, "s-1"))).not.toContain("workspace");
  });
});

describe("a handoff", () => {
  const TURNS = [
    {
      turnId: "t1",
      timestamp: "2026-06-03T11:00:00Z",
      role: "user" as const,
      text: "Add the gate",
    },
  ];
  const fields = (path: string): Record<string, unknown> =>
    parseFrontmatterTextWithNotices(readFileSync(path, "utf8"))[0] as Record<string, unknown>;

  test("carries the project and the state in flat fields", async () => {
    const state = (await stateOf(repo))!;
    const { path } = writeHandoffNote(vault, {
      sessionId: "s-1",
      agent: "agent-a",
      turns: TURNS,
      project: "app-one",
      workspace: state,
    });
    expect(fields(path)).toMatchObject({
      project: "app-one",
      workspace_repository: state.repository,
      workspace_branch: state.branch,
      workspace_commit: state.commit,
      workspace_device: "dev-1",
    });
    expect(storedText()).not.toContain(BRANCH);
  });

  test("written again with another state keeps nothing of the one before", async () => {
    const write = (workspace: { repository?: string; branch?: string; commit?: string }) =>
      writeHandoffNote(vault, { sessionId: "s-1", agent: "agent-a", turns: TURNS, workspace });
    write((await stateOf(repo))!);
    const { path } = write({ repository: "app-one" });
    const now = fields(path);
    expect(now["workspace_repository"]).toBe("app-one");
    expect("workspace_branch" in now).toBe(false);
    expect("workspace_commit" in now).toBe(false);
  });
});
