/**
 * `o2b brain rules restore`: the preview says which rules come back and why,
 * and gives the call that brings them back; the apply holds to that preview;
 * each refusal is named and answers with another exit code than 0. And the
 * doctor, which counts the rules a preview would list.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { appendLogEvent } from "../../src/core/brain/log.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { reachServer } from "../helpers/reach-log-fixture.ts";
import { runCli } from "../helpers/run-cli.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const { moveToRetired, readRuleSummary, storePreferenceEntry, writePreference } =
  await openRules().groups("preferences", "dreamPass", "subjects");

const CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];

let env: StoreEnv | undefined;
afterEach(() => {
  // A tool server of these tests puts its own in.
  if (CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = CONFIG;
  env?.cleanup();
  env = undefined;
});

const RETIRED = "2026-07-20T03:00:00Z";

type Reason = Parameters<typeof moveToRetired>[2];

/** A rule the pass retired on 20 July, last used as far as it knew in January. */
function retired(slug: string, reason: Reason = "stale-no-evidence"): void {
  writePreference(
    env!.vault,
    {
      slug,
      topic: `topic ${slug}`,
      principle: `Words of ${slug}`,
      created_at: "2026-01-01T00:00:00Z",
      unconfirmed_until: "2026-01-15T00:00:00Z",
      status: "confirmed",
      confirmed_at: "2026-01-10T00:00:00Z",
      last_evidence_at: null,
      evidenced_by: [],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: env!.configPath,
      authority: "agent",
    },
  );
  moveToRetired(env!.vault, join(env!.vault, "Brain", "preferences", `pref-${slug}.md`), reason, {
    now: new Date(RETIRED),
    retired_by: "[[Brain/log/2026-07-20]]",
    authority: "agent",
  });
}

/** A use another machine recorded, dated 13 July. */
function used(slug: string): void {
  appendLogEvent(env!.vault, {
    timestamp: "2026-07-13T09:00:00Z",
    eventType: "apply-evidence",
    body: {
      preference: `[[pref-${slug}]]`,
      artifact: "[[note]]",
      agent: "claude",
      result: "applied",
    },
  });
}

function machine(options: { readonly files?: boolean } = {}): void {
  env = makeStoreEnv("o2b-rules-restore-", {
    dualWrite: false,
    legacyTree: options.files === true,
  });
  if (options.files !== true) switchDevice(env.storeRoot);
}

const restore = (...args: ReadonlyArray<string>) =>
  runCli(["brain", "rules", "restore", ...args], {
    env: { OPEN_SECOND_BRAIN_CONFIG: env!.configPath },
  });

const statusOf = (slug: string): unknown =>
  storePreferenceEntry(slug, env!.configPath)!.state.fields["status"];

/** The call a preview names, without the program's own name. */
const nextCall = (stdout: string): string[] =>
  /^next: o2b brain rules restore (.+)$/m.exec(stdout)![1]!.split(" ");

test("the preview names the rule, its class and the use, and its next call brings it back", async () => {
  machine();
  retired("late");
  used("late");
  retired("broken", "quarantine-violated");
  retired("quiet");
  const preview = await restore();
  expect(preview.returncode).toBe(0);
  const lines = preview.stdout.trimEnd().split("\n");
  expect(lines.slice(0, 4)).toEqual([
    "1 rule(s) can come back",
    "pref-late: retired as unused on 2026-07-20, but applied on 2026-07-13; comes back confirmed",
    "1 rule(s) need your decision and stay retired",
    "pref-broken: retired for violations",
  ]);
  expect(lines[4]).toMatch(/^hash: [0-9a-f]{64}$/);
  expect(preview.stdout).not.toContain("quiet");
  expect(statusOf("late")).toBe("retired");

  const { storeId } = openStore({ root: env!.storeRoot, device: "dev-a" });
  expect(readRuleSummary(storeId)).toBeNull();
  const applied = await restore(...nextCall(preview.stdout));
  // The next session says that the rule that came back waits to be classified.
  expect(readRuleSummary(storeId)).toMatchObject({ unclassified: 1 });
  expect([applied.returncode, applied.stdout]).toEqual([
    0,
    "1 rule(s) brought back\npref-late: brought back\n",
  ]);
  expect([statusOf("late"), statusOf("broken"), statusOf("quiet")]).toEqual([
    "confirmed",
    "retired",
    "retired",
  ]);
  const after = await restore();
  expect([after.returncode, after.stdout.split("\n")[0]]).toEqual([0, "no rule can come back"]);
});

test("the next call acts on the config the preview was given", async () => {
  machine();
  retired("late");
  used("late");
  const { stdout } = await runCli(["brain", "rules", "restore", "--config", env!.configPath]);
  expect(nextCall(stdout)).toContain("--config");
  expect(stdout).toContain(env!.configPath);
});

test("--json gives the plan, and the apply its result", async () => {
  machine();
  for (const slug of ["late", "other"]) {
    retired(slug);
    used(slug);
  }
  const plan = JSON.parse((await restore("pref-late", "--json")).stdout);
  expect(plan).toMatchObject({
    restorable: [
      {
        preference: "pref-late",
        reason: "stale-no-evidence",
        because: { kind: "use", at: "2026-07-13T09:00:00Z", result: "applied" },
        status: "confirmed",
      },
    ],
    undecided: [],
    refused: [],
    unreadable: [],
  });
  const applied = await restore("pref-late", "--json", "--apply", "--expect-hash", plan.hash);
  expect(applied.returncode).toBe(0);
  expect(JSON.parse(applied.stdout)).toMatchObject({ restored: ["pref-late"], left: [] });
  expect([statusOf("late"), statusOf("other")]).toEqual(["confirmed", "retired"]);
});

test("a rule that is named and does not come back is refused with its reason", async () => {
  machine();
  retired("late");
  used("late");
  retired("quiet");
  const named = await restore("pref-late", "quiet", "pref-none");
  expect(named.returncode).toBe(1);
  expect(named.stdout).toContain("pref-quiet: refused, no use the pass had not seen\n");
  expect(named.stdout).toContain("pref-none: refused, no such rule\n");
  expect(named.stdout).not.toContain("hash:");
});

test("an apply needs the hash of the plan as it is now", async () => {
  machine();
  retired("late");
  used("late");
  const preview = await restore("--json");
  const { hash } = JSON.parse(preview.stdout);
  for (const args of [["--apply"], ["--expect-hash", hash], ["--apply", "--dry-run"]]) {
    expect([args, (await restore(...args)).returncode]).toEqual([args, 2]);
  }
  const other = await restore("--apply", "--expect-hash", "0".repeat(64));
  expect(other.returncode).toBe(1);
  expect(other.stderr).toContain("the plan is not the one this hash names");
  retired("second");
  used("second");
  const moved = await restore("--apply", "--expect-hash", hash, "--json");
  expect(moved.returncode).toBe(1);
  expect(JSON.parse(moved.stdout)).toMatchObject({ restored: [], apply_refused: "other-plan" });
  expect([statusOf("late"), statusOf("second")]).toEqual(["retired", "retired"]);
});

test("a machine whose memory is kept as files refuses the command by name", async () => {
  machine({ files: true });
  const res = await restore();
  expect(res.returncode).toBe(1);
  expect(res.stderr).toContain("brain rules restore: ");
  expect(res.stderr).toContain("is not in the brain store");
});

test("a flag of another action is refused, as it would seem to choose the rules", async () => {
  machine();
  retired("one");
  used("one");
  for (const flag of [
    ["--limit", "1"],
    ["--after", "x"],
    ["--project", "shop"],
  ]) {
    const refused = await runCli([
      "brain",
      "rules",
      "restore",
      ...flag,
      "--config",
      env!.configPath,
    ]);
    expect(refused.returncode).toBe(2);
    expect(refused.stderr).toContain(`brain rules restore has no ${flag[0]}`);
  }
});

test("the flags of the restore belong to no other action of the verb", async () => {
  machine();
  const res = await runCli(["brain", "rules", "check", "--apply"], {
    env: { OPEN_SECOND_BRAIN_CONFIG: env!.configPath },
  });
  expect(res.returncode).toBe(2);
});

/** What the doctor says of rules that can come back, at the shell and to a caller of its tool. */
async function doctorSays(): Promise<{ shell: string[]; local: string[]; remote: string }> {
  const code = "rules-restorable";
  const messages = (report: { warnings: { code: string; message: string }[] }): string[] =>
    report.warnings.filter((issue) => issue.code === code).map((issue) => issue.message);
  const run = await runCli(["brain", "doctor", "--json"], {
    env: { OPEN_SECOND_BRAIN_CONFIG: env!.configPath },
  });
  const ask = async (reach?: "local"): Promise<{ structuredContent: unknown }> =>
    (await reachServer(env!, reach).callTool("brain_doctor", {})) as never;
  return {
    shell: messages(JSON.parse(run.stdout)),
    local: messages((await ask("local")).structuredContent as never),
    remote: JSON.stringify(await ask()),
  };
}

test("the doctor counts the rules that can come back and names the command, at local reach alone", async () => {
  machine();
  retired("quiet");
  const none = await doctorSays();
  expect([none.shell, none.local]).toEqual([[], []]);
  retired("late");
  used("late");
  const one = await doctorSays();
  const line = "1 rule(s) the pass retired can come back; o2b brain rules restore lists them";
  expect([one.shell, one.local]).toEqual([[line], [line]]);
  expect(one.remote).not.toContain("restor");
  expect(await restore().then((preview) => preview.stdout)).toContain("1 rule(s) can come back");
});
