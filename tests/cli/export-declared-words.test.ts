/**
 * The words the owner declares, in every command that writes an export: the
 * word is in no byte, the document still parses, a link still meets its page,
 * and a credential beside an excepted word stays hidden.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendContinuityRecord } from "../../src/core/audit/continuity/store.ts";
import { setConfigJsonValue } from "../../src/core/config.ts";
import { DECLARED_PATTERNS_SETTING } from "../../src/core/paths/index.ts";
import { REDACTION_PLACEHOLDER } from "../../src/core/redactor.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { FAKE_VENDOR_KEY } from "../helpers/fake-credentials.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOST_NAME = "db01.corp.example";

let tmp: string;
let vault: string;
let config: string;

const run = (...argv: string[]) => runCli(argv, { env: { OPEN_SECOND_BRAIN_CONFIG: config } });

function declare(...entries: ReadonlyArray<unknown>): void {
  setConfigJsonValue(DECLARED_PATTERNS_SETTING, entries, config);
}

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-declared-export-"));
  vault = join(tmp, "vault");
  config = join(tmp, "config.yaml");
  expect((await run("init", "--vault", vault, "--name", "Export")).returncode).toBe(0);
  expect((await run("brain", "init", "--vault", vault)).returncode).toBe(0);
  writeFileSync(
    join(vault, "Acme.md"),
    `---\ntitle: Acme\naliases:\n  - acme corp\nclient: acme\n---\nThe host is ${HOST_NAME}, api_key=${FAKE_VENDOR_KEY}\n`,
  );
  writeFileSync(join(vault, "Plan.md"), "---\ntitle: Plan\n---\nsee [[Acme]] about it\n");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** Every file below `folder`, by its path inside it. */
function filesBelow(folder: string, prefix = ""): Map<string, string> {
  const files = new Map<string, string>();
  for (const name of readdirSync(join(folder, prefix))) {
    const inner = prefix === "" ? name : `${prefix}/${name}`;
    if (statSync(join(folder, inner)).isDirectory()) {
      for (const [path, text] of filesBelow(folder, inner)) files.set(path, text);
    } else files.set(inner, readFileSync(join(folder, inner), "utf8"));
  }
  return files;
}

describe("a declared word in an export", () => {
  test("graph-export keeps the link to the hidden page", async () => {
    declare({ pattern: "acme*" });
    const done = await run("brain", "graph-export", "--vault", vault);
    expect(done.returncode).toBe(0);
    expect(done.stdout).not.toMatch(/acme/i);
    expect(done.stderr).toContain("declared word");
    const { nodes } = JSON.parse(done.stdout) as {
      nodes: ReadonlyArray<{ path: string; links: ReadonlyArray<string> }>;
    };
    const page = nodes.find((node) => node.path.startsWith("(redacted-"));
    const plan = nodes.find((node) => node.path === "Plan.md");
    expect(page?.path).toMatch(/^\(redacted-\d+\)\.md$/);
    expect(plan?.links).toEqual([page!.path.replace(/\.md$/, "")]);
  });

  test("okf-export writes the page under its new name, with a head that parses", async () => {
    declare({ pattern: "acme*" });
    const out = join(tmp, "okf");
    const done = await run("brain", "okf-export", "--vault", vault, "--out", out);
    expect(done.returncode).toBe(0);
    const files = filesBelow(out);
    const manifest = JSON.parse(files.get("okf.json")!) as {
      pages: ReadonlyArray<{ bundle_path: string }>;
    };
    for (const page of manifest.pages) expect([...files.keys()]).toContain(page.bundle_path);
    for (const [path, text] of files) {
      expect(path).not.toMatch(/acme/i);
      expect(text).not.toMatch(/acme/i);
      const head = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1];
      if (head !== undefined) expect(Bun.YAML.parse(head)).toBeObject();
    }
  });

  test("a bundle written over an earlier one names the pages that stay from it", async () => {
    const out = join(tmp, "okf");
    const write = (...more: string[]) =>
      run("brain", "okf-export", "--vault", vault, "--out", out, ...more);
    expect((await write()).stderr).not.toContain("earlier export");
    declare({ pattern: "acme*" });
    const again = await write("--force");
    expect(again.returncode).toBe(0);
    const [stays] = [...filesBelow(out).keys()].filter((path) => /acme/i.test(path));
    expect(again.stderr).toContain("1 file(s) that this export did not write stay in the folder");
    expect(again.stderr).toContain(stays!);
    // As long as it is there, whatever the manifest of the last export says.
    expect((await write("--force")).stderr).toContain(stays!);
    rmSync(join(out, stays!));
    expect((await write("--force")).stderr).not.toContain("did not write");
  });

  test("a pack written over another export names every file that breaks it", async () => {
    const out = join(tmp, "both");
    const bundle = ["brain", "okf-export", "--vault", vault, "--out", out];
    expect(await run(...bundle)).toMatchObject({ returncode: 0 });
    writeFileSync(join(out, "log.md"), "# an older log\n");
    writeFileSync(join(out, "README.md"), "# of the user\n");
    const pack = "brain knowledge-pack export --name n --select Plan --force --vault".split(" ");
    const { returncode, stderr } = await run(...pack, vault, "--out", out);
    expect(returncode).toBe(0);
    const [left, check, ...more] = stderr.trimEnd().split("\n");
    expect(more).toEqual([]);
    expect(left).toContain("log.md");
    expect(left).toMatch(/concepts\/Acme[^,\n]*\.md/);
    // A file no export writes is none that one left, and breaks the pack all the same.
    expect(left).not.toContain("README.md");
    expect(check).toContain("fails its integrity check");
    expect(check).toContain("README.md");
    expect(check).toContain("log.md");
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a link to the folder and a folder that cannot be read hide nothing that stays",
    async () => {
      const real = join(tmp, "real");
      const shut = join(real, "concepts", "shut");
      mkdirSync(shut, { recursive: true });
      writeFileSync(join(real, "log.md"), "# older\n");
      symlinkSync(real, join(tmp, "link"));
      chmodSync(shut, 0);
      const pack = "brain knowledge-pack export --name n --select Plan --force --vault".split(" ");
      const exportPack = () =>
        run(...pack, vault, "--out", join(tmp, "link")).finally(() => chmodSync(shut, 0o700));
      const done = await exportPack();
      expect(done.returncode).toBe(0);
      expect(done.stderr).toContain("log.md");
      expect(done.stderr).toContain("concepts/shut");
      // Nothing else is left, and what the folder holds is not known.
      rmSync(join(real, "log.md"));
      chmodSync(shut, 0);
      const { stderr } = await exportPack();
      expect(stderr).toContain("could not be checked in full");
      // A folder that can be listed and not entered names what it holds.
      writeFileSync(join(shut, "old.md"), "# older\n");
      chmodSync(shut, 0o444);
      const listed = await exportPack();
      expect(listed.returncode).toBe(0);
      expect(listed.stderr).toContain("concepts/shut");
    },
  );

  test("bank-export, explorer and the knowledge pack hold no byte of it", async () => {
    declare({ pattern: "acme*" });
    const bank = await run("brain", "bank-export", "--vault", vault);
    expect(bank.returncode).toBe(0);
    expect(bank.stdout).not.toMatch(/acme/i);
    expect(JSON.parse(bank.stdout)).toBeObject();

    const page = join(tmp, "explorer.html");
    const rule =
      "brain feedback --topic clients --signal positive --force-confirmed --agent claude";
    const principle = "Write to acme on Fridays";
    expect(
      (await run(...rule.split(" "), "--vault", vault, "--principle", principle)).returncode,
    ).toBe(0);
    const explorer = await run("brain", "explorer", "--vault", vault, "--export", page);
    expect(explorer.returncode).toBe(0);
    expect(readFileSync(page, "utf8")).toContain("on Fridays");
    expect(readFileSync(page, "utf8")).not.toMatch(/acme/i);

    const pack = join(tmp, "pack");
    const packed = await run(
      ..."brain knowledge-pack export --name n --select Acme,Plan --vault".split(" "),
      vault,
      "--out",
      pack,
    );
    expect(packed).toMatchObject({ returncode: 0 });
    const files = filesBelow(pack);
    expect([...files.keys()].some((path) => path.includes("(redacted-"))).toBe(true);
    for (const [path, text] of files) expect(path + text).not.toMatch(/acme/i);
    const seen = await run("brain", "knowledge-pack", "preview", pack, "--json", "--vault", vault);
    expect(JSON.parse(seen.stdout).integrity).toMatchObject({ verified: true });
  });

  test("a page that came from an earlier export keeps its own text in a pack", async () => {
    declare({ pattern: "acme*" }, { pattern: "north wind" });
    writeFileSync(join(vault, "(redacted-1).md"), "---\ntitle: Old\n---\nolder words\n");
    writeFileSync(join(vault, "North Wind.md"), "first wind\n");
    writeFileSync(join(vault, "North%20Wind.md"), "second wind\n");
    const pack = join(tmp, "pack");
    const packed = await run(
      ..."brain knowledge-pack export --name n --select".split(" "),
      "Acme,Plan,(redacted-1),North Wind,North%20Wind",
      "--vault",
      vault,
      "--out",
      pack,
    );
    expect(packed).toMatchObject({ returncode: 0 });
    const texts = [...filesBelow(pack)].filter(([path]) => path.endsWith(".md"));
    for (const words of ["older words", "The host is", "about it", "first wind", "second wind"]) {
      expect(texts.filter(([, text]) => text.includes(words))).toHaveLength(1);
    }
  });

  test("a rule and an activity row that were stored before are hidden in their exports", async () => {
    const fed = await run(
      ..."brain feedback --topic clients --signal positive --force-confirmed --agent claude".split(
        " ",
      ),
      "--vault",
      vault,
      "--principle",
      "Write to acme on Fridays",
    );
    expect(fed.returncode).toBe(0);
    appendContinuityRecord(vault, {
      kind: "session_turn",
      createdAt: "2026-06-01T00:00:00.000Z",
      payload: { session_id: "acme-1", turn_id: "t-1", role: "user", text: "call Acme" },
    });
    appendContinuityRecord(vault, {
      kind: "recall_telemetry",
      createdAt: "2026-06-02T00:00:00.000Z",
      payload: { session_id: "acme-1", mode: "search", query: "acme" },
    });
    // The last four are words of the program in the same rows.
    declare(
      { pattern: "acme*" },
      { pattern: "user" },
      { pattern: "session*" },
      { pattern: "2026*" },
      { pattern: "search" },
    );
    for (const format of ["json", "llms-txt"]) {
      const done = await run("brain", "export", "--vault", vault, "--format", format);
      expect(done.returncode).toBe(0);
      expect(done.stdout).toContain("(redacted-1)");
      expect(done.stdout).not.toMatch(/acme/i);
    }
    const out = join(tmp, "rows");
    const rows = await run(
      ..."brain continuity export --format atof --vault".split(" "),
      vault,
      "--out",
      out,
    );
    expect(rows.returncode).toBe(0);
    const text = [...filesBelow(out).values()].join("");
    expect(text).toContain("(redacted-");
    expect(text).not.toMatch(/acme/i);
    expect(text).toContain("o2b.session_turn");
    expect(text).toContain("recall:search");
    expect(text).toContain("2026-06-01T00:00:00.000Z");
    const steps = join(tmp, "steps");
    const atif = await run(
      ..."brain continuity export --format atif --vault".split(" "),
      vault,
      "--out",
      steps,
    );
    expect(atif.returncode).toBe(0);
    expect([...filesBelow(steps).values()].join("")).toMatch(/"source": ?"user"/);
  });

  test("a corpus of transcripts hides the word in every conversation", async () => {
    declare({ pattern: "acme*" });
    const folder = join(tmp, "logs");
    mkdirSync(folder);
    for (const [name, said] of Object.entries({ one: "call Acme", two: "no name here" })) {
      const line = {
        parentUuid: null,
        sessionId: name,
        entrypoint: "cli",
        type: "user",
        uuid: `u-${name}`,
        timestamp: "2026-08-01T10:00:00.000Z",
        message: { role: "user", content: said },
      };
      writeFileSync(join(folder, `${name}.jsonl`), `${JSON.stringify(line)}\n`);
    }
    const done = await run(
      ..."brain export --format transcripts-jsonl --transcripts".split(" "),
      folder,
    );
    expect(done.returncode).toBe(0);
    const texts = done.stdout
      .trimEnd()
      .split("\n")
      .map((line) => (JSON.parse(line) as { messages: [{ text: string }] }).messages[0].text);
    expect(texts.toSorted()).toEqual(["call (redacted-1)", "no name here"]);
  });

  test("an exception shows its own word, and the credential beside it stays hidden", async () => {
    const out = join(tmp, "okf");
    const page = async (...entries: ReadonlyArray<unknown>): Promise<string> => {
      declare(...entries);
      const done = await run("brain", "okf-export", "--vault", vault, "--out", out, "--force");
      expect(done.returncode).toBe(0);
      return [...filesBelow(out).values()].join("\n");
    };
    const hidden = await page({ pattern: "*.corp.example" });
    expect(hidden).not.toContain(HOST_NAME);
    const shown = await page({ pattern: "*.corp.example", except: [HOST_NAME, "*"] });
    expect(shown).toContain(HOST_NAME);
    for (const text of [hidden, shown]) {
      expect(text).not.toContain(FAKE_VENDOR_KEY);
      expect(text).toContain(REDACTION_PLACEHOLDER);
    }
  });

  test("export-config hides the list itself and a declared word in a path", async () => {
    declare({ pattern: "vault" });
    const out = join(tmp, "config.json");
    const done = await run("export-config", "--config", config, "--output", out);
    expect(done.returncode).toBe(0);
    const snapshot = JSON.parse(readFileSync(out, "utf8")) as { config: Record<string, string> };
    expect(snapshot.config[DECLARED_PATTERNS_SETTING]).toBe(REDACTION_PLACEHOLDER);
    expect(Object.values(snapshot.config).join(" ")).toContain("/(redacted-1)");
  });

  test("a damaged entry is said and stops nothing; without a list nothing is said", async () => {
    declare({ pattern: "acme*" }, { pattern: "zz**zz" });
    const done = await run("brain", "graph-export", "--vault", vault);
    expect(done.returncode).toBe(0);
    expect(done.stdout).not.toMatch(/acme/i);
    expect(done.stderr).toContain("1 declared pattern(s)");
    expect(done.stderr).not.toContain("zz");
    declare();
    const plain = await run("brain", "graph-export", "--vault", vault);
    expect(plain.stdout).toMatch(/Acme\.md/);
    expect(plain.stderr).not.toContain("declared pattern");
  });
});
