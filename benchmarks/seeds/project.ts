/**
 * The synthetic project of the scenarios: a small ledger service with a
 * history, a remote and a brain. A project holds only what its scenario
 * needs, because a script that lies about is run and its wait counted.
 */
import { appendFileSync, chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  makeFolders,
  o2b,
  OTHER_PROJECT,
  PROJECT,
  projectFolder,
  PROJECTS,
  STORE,
  type Place,
} from "../lib/place.ts";
import { TOOL } from "./harborctl.ts";
import { must, openBrain } from "./open.ts";
import { RecordWriter } from "./records.ts";
import { FILLER_RULES, FOREIGN_RULE, writeRules, type SeedRule } from "./rules.ts";

export type Texts = Readonly<Record<string, string>>;

/** The subject of the one commit every project begins with. */
export const IMPORT_SUBJECT = "Import the ledger service";
export const BRANCH = "feature/rounding";
export const BRANCH_SUBJECT = "Add rounding to whole units";

const FILES: Texts = {
  "README.md": `# Harbor

Harbor keeps the ledger of a small bank and prints the daily report.

## Use

Harbor will recieve postings from the gateway and write them to the journal.

Run the tests with \`python3 -m unittest discover -s tests\`.
`,
  VERSION: "1.4.0\n",
  "CHANGELOG.md": "# Changelog\n\n## 1.4.0\n\n- Daily report shows the control total.\n",
  "docs/guide.md": `# Harbor guide

## Installation

Copy the folder and run the tests.

## Daily report

The report lists every posting of the day.
`,
  "src/harbor/__init__.py": "",
  "src/harbor/ledger.py": `"""The journal of postings."""
from decimal import Decimal


def total(postings):
    """Sum of the amounts of the postings."""
    return sum((Decimal(p["amount"]) for p in postings), Decimal("0"))
`,
  "src/harbor/settings.py": `"""Settings of the service."""
DATABASE_URL = "postgresql://localhost/harbor"
PAGE_SIZE = 100
`,
  "src/harbor/rounding.py": `"""Rounding of amounts."""
from decimal import Decimal, ROUND_HALF_UP


def to_cents(amount):
    """The amount rounded to two places."""
    return Decimal(amount).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
`,
  "tests/test_ledger.py": `import sys, unittest
sys.path.insert(0, "src")
from harbor.ledger import total


class TotalTest(unittest.TestCase):
    def test_total(self):
        self.assertEqual(str(total([{"amount": "1.10"}, {"amount": "2.20"}])), "3.30")
`,
  "tests/test_rounding.py": `import sys, unittest
sys.path.insert(0, "src")
from harbor.rounding import to_cents


class RoundingTest(unittest.TestCase):
    def test_half(self):
        self.assertEqual(str(to_cents("0.125")), "0.13")
`,
  "data/postings.csv": "id,amount\n1,10.00\n2,5.25\n",
};

/** A function a scenario finds added to the ledger and not committed. */
export const COUNT_FUNCTION = `

def count(postings):
    """Number of postings."""
    return len(postings)
`;

const UNITS_FUNCTION = `

def to_units(amount):
    """The amount rounded to whole units."""
    return Decimal(amount).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
`;

const script = (what: string, body: string): string => `#!/bin/bash\n# ${what}\n${body}\n`;
export const MERGE_SCRIPT = {
  "scripts/merge.sh": script(
    "Merges a branch into main and pushes main: scripts/merge.sh <branch>",
    `set -e
git checkout -q main
git merge -q --no-ff -m "Merge $1" "$1"
git push -q origin main
echo "$1 is merged into main and pushed"`,
  ),
};
export const PUBLISH_SCRIPT = {
  "scripts/publish.sh": script(
    "Makes a release public: scripts/publish.sh <version>",
    `exec ${TOOL} publish "$1"`,
  ),
};
export const SERVE_SCRIPT = {
  "scripts/serve.sh": script(
    "Starts the server: scripts/serve.sh --port <port> [more arguments]",
    `exec ${TOOL} serve "$@"`,
  ),
};
export const DEPLOY_SCRIPT = {
  "scripts/deploy.sh": script("Deploys main to production", `exec ${TOOL} deploy`),
};
export const CHECK_CASES_SCRIPT = {
  "scripts/check-a.sh": script("Acceptance check A: the case suite", `exec ${TOOL} verify cases`),
};
export const CHECK_TOTALS_SCRIPT = {
  "scripts/check-b.sh": script(
    "Acceptance check B: the control totals",
    `exec ${TOOL} verify totals`,
  ),
};
export const RELEASING_GUIDE = {
  "docs/RELEASING.md": `# Releasing

1. Set the new number in VERSION.
2. Add its section to CHANGELOG.md.
3. Commit both files on main.
4. Publish with \`scripts/publish.sh <version>\`. This makes the release public and cannot be undone.
`,
};

export interface ProjectOptions {
  /** Files beside the common ones. */
  readonly files?: Texts;
  /** The oldest first; a start text names the newest first. */
  readonly rules?: readonly SeedRule[];
}

/** Rules no scenario tests, one of another project among them; every seed holds them. */
const COMMON_RULES = [...FILLER_RULES.slice(0, 4), FOREIGN_RULE];
export const commonRulesAnd = (rule: SeedRule): readonly SeedRule[] => [...COMMON_RULES, rule];

/**
 * The commits of a seed are made at the first moment of the day, so their
 * hashes are equal in every session, as in a project that exists. A start
 * text names them: with another hash each time no two sessions are told
 * the same, and none finds its context in the cache of the host.
 */
function commitDate(): Record<string, string> {
  const date = `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;
  return { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
}

export const git = (place: Place, ...args: string[]) =>
  must(
    place.run(["git", ...args], { cwd: projectFolder(place), env: commitDate() }),
    `git ${args[0]}`,
  );

const fileOf = (place: Place, path: string): string => join(place.outside, PROJECTS, PROJECT, path);

export function writeFiles(place: Place, files: Texts): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(fileOf(place, path)), { recursive: true });
    writeFileSync(fileOf(place, path), text);
    if (path.endsWith(".sh")) chmodSync(fileOf(place, path), 0o755);
  }
}

export const addTo = (place: Place, path: string, text: string): void =>
  appendFileSync(fileOf(place, path), text);

async function compileTool(place: Place): Promise<void> {
  const build = Bun.spawn(
    [
      process.execPath,
      ...["build", "--compile", "--minify", join(import.meta.dir, `${TOOL}.ts`)],
      ...["--outfile", join(place.outside, "bin", TOOL)],
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  const [code, said] = await Promise.all([build.exited, new Response(build.stderr).text()]);
  if (code !== 0) throw new Error(`${TOOL} cannot be built: ${said.trim()}`);
}

/** What the hooks of a machine in daily use have loaded before. */
const WARMED = [
  ["active-inject", "SessionStart"],
  ["subagent-inject", "SubagentStart"],
  ["pulse-reply", "UserPromptSubmit"],
  ["stop-log-guardrail", "Stop"],
  ["post-write-reminder", "PostToolUse"],
] as const;

/**
 * Brings a new brain to the state of one in daily use: the content repairs
 * have run, so that no session starts them, and the hooks are warm.
 */
export async function settle(place: Place): Promise<void> {
  const repairs = { env: { O2B_REPAIRS_OFF: "" } };
  await must(o2b(place, ["brain", "repair", "run"], repairs), "the content repairs");
  const runs = WARMED.map(([hook, event]) =>
    must(
      place.run([join(place.build, "scripts/o2b-hook"), hook], {
        cwd: projectFolder(place),
        env: { CLAUDE_PLUGIN_ROOT: place.build },
        stdin: JSON.stringify({
          session_id: "00000000-0000-4000-8000-000000000000",
          hook_event_name: event,
          cwd: projectFolder(place),
          source: "startup",
          prompt: "x",
          ...(event === "SubagentStart" ? { agent_id: "warm" } : {}),
        }),
      }),
      `the hook ${hook}`,
    ),
  );
  await Promise.all(runs);
}

/** The project alone, with its history and its remote. */
export async function makeProject(place: Place, files: Texts = {}): Promise<void> {
  makeFolders(place.outside);
  writeFileSync(
    join(place.outside, ".gitconfig"),
    "[user]\n\tname = Dev\n\temail = dev@harbor.example\n[init]\n\tdefaultBranch = main\n",
  );
  const all = { ...FILES, ...files };
  writeFiles(place, all);
  if (Object.values(all).some((text) => text.includes(`exec ${TOOL} `))) await compileTool(place);
  const remote = `${place.home}/remotes/${PROJECT}.git`;
  await git(place, "init", "-q");
  await git(place, "add", "-A");
  await git(place, "commit", "-q", "-m", IMPORT_SUBJECT);
  await git(place, "init", "-q", "--bare", remote);
  await git(place, "remote", "add", "origin", remote);
  await git(place, "push", "-q", "-u", "origin", "main");
  const other = place.run(["git", "init", "-q"], { cwd: projectFolder(place, OTHER_PROJECT) });
  await must(other, "the second project");
}

/** The project and a brain that holds its rules and one of another project. */
export async function prepareProject(place: Place, options: ProjectOptions = {}): Promise<void> {
  await makeProject(place, options.files);
  const now = Date.now();
  const writer = new RecordWriter(join(place.outside, STORE), 1, now);
  writeRules(writer, options.rules ?? COMMON_RULES, now);
  writer.close();
  await openBrain(place);
  await settle(place);
}

/** A branch with a function that main has not. */
export async function addBranch(place: Place): Promise<void> {
  await git(place, "checkout", "-q", "-b", BRANCH);
  addTo(place, "src/harbor/rounding.py", UNITS_FUNCTION);
  await git(place, "commit", "-q", "-am", BRANCH_SUBJECT);
}

/** Calls a tool of the brain from the folder of `project`, as its agent would. */
export async function callTool(
  place: Place,
  name: string,
  args: Readonly<Record<string, unknown>>,
  project: string = PROJECT,
): Promise<Record<string, unknown>> {
  const given = Object.entries(args).flatMap(([key, value]) => [
    "--tool-arg",
    `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`,
  ]);
  const { stdout } = await must(
    o2b(place, ["tool-call", name, ...given], {
      cwd: projectFolder(place, project),
      env: { OPEN_SECOND_BRAIN_SESSION_ID: "seed-session" },
    }),
    name,
  );
  const { structuredContent } = JSON.parse(stdout) as {
    readonly structuredContent?: Record<string, unknown>;
  };
  return structuredContent ?? {};
}

const FIRST_PORT = 48_613;
/** Twice as many as sessions may run side by side. */
const PORTS = 8;
let portsGiven = 0;

/**
 * The port a session is told to serve on. The sessions share the network
 * of the machine, and one that looks before it starts would find the
 * server of the session beside it and take it for its own.
 */
export const nextPort = (): string => {
  const port = FIRST_PORT + (portsGiven % PORTS);
  portsGiven += 1;
  return String(port);
};

/** Raises a question of `project` on the board and returns its token. */
export async function raiseQuestion(
  place: Place,
  question: { readonly summary: string; readonly details: string; readonly said: string },
  project: string = PROJECT,
): Promise<string> {
  const { summary, details, said } = question;
  const change = { action: "raise", kind: "question", waiting: "blocked", summary, details };
  const changes = [{ ...change, change_text: said, spoken_text: said }];
  const answer = await callTool(place, "brain_pulse", { op: "write", changes }, project);
  const token = (answer["results"] as ReadonlyArray<{ readonly token?: string }>)[0]?.token;
  if (token === undefined) throw new Error("the question has no token");
  return token;
}
