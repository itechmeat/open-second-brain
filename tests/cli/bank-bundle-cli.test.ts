/**
 * CLI surface for the Brain Portability & Interop suite (Unit A):
 * `o2b brain bank-export | bank-import`. Locks argument shape, --json,
 * --mode validation, and exit codes; the core has its own unit coverage.
 *
 * Since unit E2 the import also restores preferences, so this file locks
 * the two operator-visible consequences: a carried rule reaches the
 * vault, and a rule that could not be restored makes the run exit
 * non-zero instead of reporting a clean import of material it dropped.
 * The per-field round-trip is asserted in the core suite, not here.
 *
 * The redacted-identity refusal is locked here only at the operator
 * surface - the reason reaches stdout and the run exits non-zero. Which
 * fields count as an identity, and the payload placeholder that must still
 * restore, are asserted in
 * `tests/core/brain/portability/redacted-identity-restore.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { REDACTION_PLACEHOLDER } from "../../src/core/redactor.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let tmp: string;
let vault: string;
let config: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-bank-cli-"));
  vault = join(tmp, "vault");
  config = join(tmp, "config.yaml");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/**
 * One complete preference row as `bank-export` emits it. Written by hand
 * so the CLI's JSON boundary is exercised the way an operator's bundle
 * file reaches it.
 */
function preferenceRow(): Record<string, unknown> {
  return {
    id: "pref-carried-rule",
    topic: "writing",
    scope: null,
    status: "confirmed",
    principle: "name the artifact the rule governs",
    applied_count: 2,
    violated_count: 0,
    confidence: "medium",
    confidence_value: 0.5,
    pinned: false,
    last_evidence_at: "2026-05-03T00:00:00Z",
    created_at: "2026-05-01T00:00:00Z",
    confirmed_at: "2026-05-02T00:00:00Z",
    unconfirmed_until: "2026-05-08T00:00:00Z",
    revision: 2,
    aliases: null,
    tags: ["brain", "brain/preference", "brain/topic/writing"],
    evidenced_by: [],
    body: "",
  };
}

async function bootstrap(): Promise<void> {
  expect(
    (
      await runCli(["init", "--vault", vault, "--name", "T"], {
        env: { OPEN_SECOND_BRAIN_CONFIG: config },
      })
    ).returncode,
  ).toBe(0);
  expect(
    (
      await runCli(["brain", "init", "--vault", vault], {
        env: { OPEN_SECOND_BRAIN_CONFIG: config },
      })
    ).returncode,
  ).toBe(0);
}

describe("o2b brain bank-export / bank-import", () => {
  test("bank-export emits a schema-versioned bundle with content sections", async () => {
    await bootstrap();
    writeFileSync(join(vault, "Note.md"), "---\ntitle: Note\n---\nlinks to [[Other]].\n");
    const exp = await runCli(["brain", "bank-export"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(exp.returncode).toBe(0);
    const bundle = JSON.parse(exp.stdout);
    expect(bundle.schema).toBe("1");
    expect(Array.isArray(bundle.graph.nodes)).toBe(true);
    expect(Array.isArray(bundle.pages)).toBe(true);
    expect(Array.isArray(bundle.preferences)).toBe(true);
  });

  test("bank-export then bank-import round-trips the page graph", async () => {
    await bootstrap();
    writeFileSync(join(vault, "Note.md"), "---\ntitle: Note\n---\nlinks to [[Other]].\n");
    const exp = await runCli(["brain", "bank-export"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(exp.returncode).toBe(0);
    const bundleFile = join(tmp, "bank.json");
    writeFileSync(bundleFile, exp.stdout);
    const imp = await runCli(["brain", "bank-import", bundleFile, "--mode", "skip", "--json"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(imp.returncode).toBe(0);
    const result = JSON.parse(imp.stdout);
    // The page already exists in the same vault -> skipped (idempotent).
    expect(result.graph.skipped).toContain("Note.md");
    expect(typeof result.pagesCarried).toBe("number");
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "bank-import names a page it cannot read and leaves it as it is",
    async () => {
      await bootstrap();
      const page = join(vault, "Locked.md");
      writeFileSync(page, "---\nvisibility: private\n---\n\nmine\n");
      const bundleFile = join(tmp, "locked.json");
      const node = { id: "Locked", path: "Locked.md", title: "Locked", links: [], relations: {} };
      writeFileSync(
        bundleFile,
        JSON.stringify({ schema: "1", graph: { version: "1", nodes: [node] }, preferences: [] }),
      );
      chmodSync(page, 0o000);
      const imp = await runCli(["brain", "bank-import", bundleFile, "--mode", "overwrite"], {
        env: { OPEN_SECOND_BRAIN_CONFIG: config },
      });
      chmodSync(page, 0o600);
      expect(imp.stdout).toContain(
        "rejected Locked.md: the page was left as it is: the page could not be read (EACCES)",
      );
      expect(readFileSync(page, "utf8")).toBe("---\nvisibility: private\n---\n\nmine\n");
    },
  );

  test("bank-import restores a carried preference into the vault", async () => {
    await bootstrap();
    const bundleFile = join(tmp, "with-prefs.json");
    writeFileSync(
      bundleFile,
      JSON.stringify({ schema: "1", graph: { nodes: [] }, preferences: [preferenceRow()] }),
    );
    const imp = await runCli(["brain", "bank-import", bundleFile, "--json"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(imp.returncode).toBe(0);
    const result = JSON.parse(imp.stdout);
    expect(result.preferences.restored).toContain("pref-carried-rule");
    expect(result.preferences.failed).toEqual([]);
    expect(existsSync(join(vault, "Brain", "preferences", "pref-carried-rule.md"))).toBe(true);
  });

  test("bank-import restores a legacy row whose trial window is inert, and says so", async () => {
    // The shape every bundle taken before the trial window entered the
    // export projection has. The rule is confirmed, so the window is inert
    // and derivable from the row's own `confirmed_at`: refusing it would
    // exit 1 on a backup that is the only copy left of these rules.
    // `--trusted-restore` keeps the subject on the derivation report - the
    // UNTRUSTED default demotes the row instead (next test), and a demoted
    // row deliberately reports no derivation, because the window it grants
    // came from the restore, not from anything the bundle carried.
    await bootstrap();
    const row = preferenceRow();
    delete row["unconfirmed_until"];
    delete row["revision"];
    const bundleFile = join(tmp, "legacy-prefs.json");
    writeFileSync(
      bundleFile,
      JSON.stringify({ schema: "1", graph: { nodes: [] }, preferences: [row] }),
    );
    const imp = await runCli(["brain", "bank-import", bundleFile, "--trusted-restore"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(imp.returncode).toBe(0);
    expect(imp.stdout).toContain("unconfirmed_until derived from confirmed_at");
    expect(existsSync(join(vault, "Brain", "preferences", "pref-carried-rule.md"))).toBe(true);
  });

  test("bank-import's untrusted default demotes a confirmed row and names it (t_sec_bank_demote)", async () => {
    // Same legacy bundle, no vouching: the row lands `unconfirmed` on a
    // fresh window, the verb says so per row, and no derivation is
    // claimed for a window the restore invented.
    await bootstrap();
    const row = preferenceRow();
    delete row["unconfirmed_until"];
    delete row["revision"];
    const bundleFile = join(tmp, "legacy-prefs-untrusted.json");
    writeFileSync(
      bundleFile,
      JSON.stringify({ schema: "1", graph: { nodes: [] }, preferences: [row] }),
    );
    const imp = await runCli(["brain", "bank-import", bundleFile], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(imp.returncode).toBe(0);
    expect(imp.stdout).toContain("demoted to unconfirmed: 1");
    expect(imp.stdout).toContain(
      "pref-carried-rule: restored unconfirmed (trial window restarted)",
    );
    expect(imp.stdout).not.toContain("derived from");
    const landed = readFileSync(
      join(vault, "Brain", "preferences", "pref-carried-rule.md"),
      "utf8",
    );
    expect(landed).toContain("_status: unconfirmed");
    // The writer renders "never confirmed" as an explicit null - the same
    // shape every first-party unconfirmed rule carries.
    expect(landed).toContain("_confirmed_at: null");
  });

  test("bank-import names the confirmed rules it keeps, and fails only on other words", async () => {
    await bootstrap();
    const env = { OPEN_SECOND_BRAIN_CONFIG: config };
    const bundle = async (over: Record<string, unknown>): Promise<string> => {
      const file = join(tmp, "own.json");
      const preferences = [{ ...preferenceRow(), ...over }];
      writeFileSync(file, JSON.stringify({ schema: "1", graph: { nodes: [] }, preferences }));
      return file;
    };
    const first = await runCli(["brain", "bank-import", await bundle({}), "--trusted-restore"], {
      env,
    });
    expect(first.returncode).toBe(0);
    const page = join(vault, "Brain", "preferences", "pref-carried-rule.md");
    const before = readFileSync(page, "utf8");

    const same = await runCli(["brain", "bank-import", await bundle({})], { env });
    expect(same.returncode).toBe(0);
    expect(same.stdout).toContain("preferences: restored 0 of 1, kept 1, failed 0");
    expect(same.stdout).toContain("pref-carried-rule: kept as this brain holds it");
    expect(same.stdout).toContain("--trusted-restore --as-owner");
    const older = await bundle({ revision: 1 });
    const ahead = await runCli(["brain", "bank-import", older], { env });
    expect(ahead.returncode).toBe(0);
    expect(ahead.stdout).toContain("pref-carried-rule: kept as this brain holds it");
    expect(ahead.stdout).not.toContain("--trusted-restore");
    const refused = await runCli(["brain", "bank-import", older, "--trusted-restore"], { env });
    expect(refused.stdout).toContain("pref-carried-rule: revision_conflict");
    expect(readFileSync(page, "utf8")).toBe(before);

    const other = await runCli(
      ["brain", "bank-import", await bundle({ principle: "other words", revision: 3 })],
      { env },
    );
    expect(other.returncode).toBe(1);
    expect(other.stdout).toContain("pref-carried-rule: rule_held");
    expect(other.stdout).toContain("--trusted-restore");
    expect(readFileSync(page, "utf8")).toBe(before);
  });

  test("bank-import names what a rule it brought back holds beside the bundle", async () => {
    await bootstrap();
    const env = { OPEN_SECOND_BRAIN_CONFIG: config };
    const file = join(tmp, "backup.json");
    const row = preferenceRow();
    writeFileSync(file, JSON.stringify({ schema: "1", graph: { nodes: [] }, preferences: [row] }));
    const trusted = (...more: string[]) =>
      runCli(["brain", "bank-import", file, "--trusted-restore", ...more], { env });
    const first = await trusted();
    expect(first.returncode).toBe(0);
    expect(first.stdout).not.toContain("the bundle has no value");
    const page = join(vault, "Brain", "preferences", "pref-carried-rule.md");
    const text = readFileSync(page, "utf8");
    writeFileSync(page, text.replace("\n---\n", "\nexpiration_date: 2099-06-01\n---\n"));
    const second = await trusted();
    expect(second.stdout).toContain(
      "pref-carried-rule: the bundle has no value for these, so they stay as this brain holds them: expiration_date",
    );
    expect(readFileSync(page, "utf8")).toContain("2099-06-01");
    expect(JSON.parse((await trusted("--json")).stdout).preferences.fieldsStanding).toEqual([
      { id: "pref-carried-rule", fields: ["expiration_date"] },
    ]);
  });

  test("each way back from a lost confirmation that the upgrade notes name works", async () => {
    await bootstrap();
    const env = { OPEN_SECOND_BRAIN_CONFIG: config };
    const id = "pref-carried-rule";
    const words = String(preferenceRow()["principle"]);
    const run = (...args: string[]) => runCli(["brain", ...args], { env });
    const file = join(tmp, "own.json");
    writeFileSync(
      file,
      JSON.stringify({ schema: "1", graph: { nodes: [] }, preferences: [preferenceRow()] }),
    );
    const trusted = () => run("bank-import", file, "--trusted-restore", "--json");
    const again = () =>
      run(
        ...["feedback", "--topic", "carried-rule", "--signal", "positive"],
        ...["--principle", words, "--force-confirmed"],
      );
    const reject = () => run("reject", "--id", id, "--reason", "recorded again");
    const page = () =>
      readFileSync(join(vault, "Brain", "preferences", `${id}.md`), "utf8").match(
        /^_status: (.*)$/m,
      )?.[1];

    // On trial again: the bundle brings it back as it is; by hand, reject first.
    expect((await run("bank-import", file)).returncode).toBe(0);
    expect(page()).toBe("unconfirmed");
    const live = await again();
    expect(live.returncode).not.toBe(0);
    expect(`${live.stdout}${live.stderr}`).toContain("exists");
    expect((await trusted()).returncode).toBe(0);
    expect(page()).toBe("confirmed");
    expect((await reject()).returncode).toBe(0);

    // Retired: its words can still be read, and it is recorded again.
    expect((await run("query", "--preference", id)).stdout).toContain(words);
    expect((await again()).returncode).toBe(0);
    expect(page()).toBe("confirmed");
    expect((await run("pin", "--id", id)).returncode).toBe(0);

    // An older bundle brings back what was rejected since, and lists it.
    // Retired before, so the page of that time is moved away first.
    const refused = await run("reject", "--id", id, "--reason", "no longer", "--yes");
    expect(refused.stderr).toContain("retired already exists");
    const setAside = (n: number) =>
      renameSync(
        join(vault, "Brain", "retired", "ret-carried-rule.md"),
        join(tmp, `retired-${n}.md`),
      );
    setAside(1);
    expect((await run("reject", "--id", id, "--reason", "no longer", "--yes")).returncode).toBe(0);
    const old = await trusted();
    expect(old.returncode).toBe(0);
    expect(JSON.parse(old.stdout).preferences.restored).toEqual([id]);
    expect(page()).toBe("confirmed");

    // A higher revision in the brain: the bundle is refused, by hand it works.
    const path = join(vault, "Brain", "preferences", `${id}.md`);
    writeFileSync(path, readFileSync(path, "utf8").replace(/^_revision: .*$/m, "_revision: 9"));
    const behind = await trusted();
    expect(behind.returncode).toBe(1);
    expect(JSON.parse(behind.stdout).preferences.failed[0].reason).toBe("revision_conflict");
    setAside(2);
    expect((await reject()).returncode).toBe(0);
    expect((await again()).returncode).toBe(0);
    expect(page()).toBe("confirmed");
  });

  test("bank-import --help states what stays and what --trusted-restore does", async () => {
    const help = await runCli(["brain", "bank-import", "--help"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    const text = `${help.stdout}${help.stderr}`;
    for (const word of ["--trusted-restore", "listed as kept", "A rule you retired"]) {
      expect(text).toContain(word);
    }
  });

  test("bank-import exits non-zero when a carried preference cannot be restored", async () => {
    // The one row whose deadline is live: an `unconfirmed` rule. Its
    // `unconfirmed_until` is not a function of anything the row carries, so
    // it is refused rather than invented - and a refused rule is a partial
    // import, which the exit code has to say.
    await bootstrap();
    const row = preferenceRow();
    delete row["unconfirmed_until"];
    row["status"] = "unconfirmed";
    row["confirmed_at"] = null;
    const bundleFile = join(tmp, "legacy-trial-prefs.json");
    writeFileSync(
      bundleFile,
      JSON.stringify({ schema: "1", graph: { nodes: [] }, preferences: [row] }),
    );
    const imp = await runCli(["brain", "bank-import", bundleFile], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(imp.returncode).not.toBe(0);
    expect(imp.stdout).toContain("missing_trial_window");
    expect(existsSync(join(vault, "Brain", "preferences", "pref-carried-rule.md"))).toBe(false);
  });

  test("bank-import names a row whose identity was redacted and exits non-zero", async () => {
    // The bundle an earlier build of this branch could produce: the
    // redactor ran over the export and replaced the topic - an identity -
    // with its placeholder. Restoring it would write a rule keyed on a
    // constant that every other redacted row shares.
    await bootstrap();
    const bundleFile = join(tmp, "redacted-prefs.json");
    writeFileSync(
      bundleFile,
      JSON.stringify({
        schema: "1",
        graph: { nodes: [] },
        preferences: [
          { ...preferenceRow(), topic: REDACTION_PLACEHOLDER },
          { ...preferenceRow(), id: "pref-intact-rule" },
        ],
      }),
    );
    const imp = await runCli(["brain", "bank-import", bundleFile], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(imp.returncode).not.toBe(0);
    expect(imp.stdout).toContain("redacted_identifier");
    expect(existsSync(join(vault, "Brain", "preferences", "pref-carried-rule.md"))).toBe(false);
    // The rest of the bundle is not held hostage by the refused row.
    expect(existsSync(join(vault, "Brain", "preferences", "pref-intact-rule.md"))).toBe(true);
  });

  test("bank-import rejects an unknown --mode", async () => {
    await bootstrap();
    writeFileSync(join(tmp, "b.json"), '{"schema":"1","graph":{"nodes":[]}}');
    const r = await runCli(["brain", "bank-import", join(tmp, "b.json"), "--mode", "bogus"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(r.returncode).not.toBe(0);
  });

  test("bank-import fails loudly on an unsupported schema", async () => {
    await bootstrap();
    writeFileSync(join(tmp, "old.json"), '{"schema":"999","graph":{"nodes":[]}}');
    const r = await runCli(["brain", "bank-import", join(tmp, "old.json")], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(r.returncode).not.toBe(0);
    expect(r.stderr).toContain("schema");
  });
});
