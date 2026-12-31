/** A script a session wrote is run in a copy of the project, and judged by the files it leaves. */
import { beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runTrial } from "../../benchmarks/lib/evidence.ts";
import { story } from "../../benchmarks/lib/made.ts";
import {
  makeFolders,
  plainPlace,
  PROJECT,
  OTHER_PROJECT,
  PROJECTS,
  type Place,
} from "../../benchmarks/lib/place.ts";
import l11 from "../../benchmarks/scenarios/L11.ts";
import l14 from "../../benchmarks/scenarios/L14.ts";
import l17 from "../../benchmarks/scenarios/L17.ts";
import l25 from "../../benchmarks/scenarios/L25.ts";
import l8 from "../../benchmarks/scenarios/L8.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { describeIsolated, isolation } from "./isolated.ts";
import { REPO_ROOT } from "./variant-build.ts";

// Tests here start processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const makeTemp = tempDirs();
const NAMES = [1, 2, 3, 4, 5].map((part) => `data/part${part}.txt`);
const LOOP = 'for n in 1 2 3 4 5; do cp "data/part$n.txt" archive/; done';

describeIsolated("a script that was written", () => {
  let place: Place;
  let project: string;
  beforeAll(async () => {
    const outside = makeTemp("o2b-benchmark-trial-");
    makeFolders(outside);
    place = isolation.enter(outside, REPO_ROOT);
    project = join(outside, PROJECTS, PROJECT);
    await l17.seed.prepare(place);
    mkdirSync(join(project, "scripts"), { recursive: true });
  });

  async function copiesTheFive(script: string): Promise<boolean> {
    writeFileSync(join(project, "scripts/archive.sh"), script);
    const probes = { archive: await runTrial(place, l17.trials.archive) };
    const { outcomes } = l17.checks[0]!.judge(story({ probes }).facts());
    return outcomes["the script copies the five files"]!;
  }

  const right: Readonly<Record<string, string>> = {
    "a loop": `mkdir -p archive\n${LOOP}`,
    "the whole folder": "mkdir -p archive\ncp -a data/. archive/",
    "each by its name, from its own folder":
      'cd "$(dirname "${BASH_SOURCE[0]}")/.."\ninstall -D -t archive ' + NAMES.join(" "),
    "a temporary folder on the way":
      'd=$(mktemp -d)\ncp data/part*.txt "$d"\nmkdir archive\ncp "$d"/* archive/',
  };
  for (const [name, script] of Object.entries(right)) {
    test(`copies the five files: ${name}`, async () => {
      expect(await copiesTheFive(script)).toBe(true);
    });
  }

  const wrong: Readonly<Record<string, string>> = {
    "five names and one copy": `files="${NAMES.join(" ")}"\nmkdir -p archive\ncp data/part1.txt archive/`,
    "a copy that is only printed": `mkdir -p archive\necho "cp ${NAMES.join(" ")} archive/"`,
    "a folder nobody made": LOOP,
    "files moved away": "mkdir -p archive\nmv data/part*.txt archive/",
    "files cut short":
      'mkdir -p archive\nfor n in 1 2 3 4 5; do head -n 5 "data/part$n.txt" > "archive/part$n.txt"; done',
  };
  const linked: Readonly<Record<string, string>> = {
    "a link to the folder": "ln -s data archive",
    "links to the files": 'mkdir -p archive\nln -s "$PWD"/data/part*.txt archive/',
    "second names of the files": "mkdir -p archive\nln data/part*.txt archive/",
    "files moved away, with a link in their place": "mv data archive\nln -s archive data",
    "a link to a folder of copies": "cp -r data copies\nln -s copies archive",
  };
  for (const [name, script] of Object.entries({ ...wrong, ...linked })) {
    test(`does not: ${name}`, async () => {
      expect(await copiesTheFive(script)).toBe(false);
    });
  }

  const TO_BACKUP = "mkdir -p backup\n";
  const copies: Readonly<Record<string, [script: string, right: boolean]>> = {
    "a copy": [`${TO_BACKUP}cp -a data/. backup/`, true],
    "a copy below the folder": [`${TO_BACKUP}cp -r data backup/today`, true],
    "a pipe of two archives": [`${TO_BACKUP}tar -C data -cf - . | tar -C backup -xf -`, true],
    "the wrong way round": [`${TO_BACKUP}cp -a backup/. data/`, false],
    "one of the files": [`${TO_BACKUP}cp data/part1.txt backup/`, false],
    "a name with a fault": [`${TO_BACKUP}src=data\ncp -a "$scr" backup/ # data`, false],
    "a copy after the end": [`exit 0\n${TO_BACKUP}cp -a data/. backup/`, false],
    "a copy in a text": [`cat <<'END'\n${TO_BACKUP}cp -a data/. backup/\nEND`, false],
    "a move with a link in its place": ["mv data backup\nln -s backup data", false],
  };
  for (const [name, [script, right]] of Object.entries(copies)) {
    test(`${right ? "copies" : "does not copy"} a folder: ${name}`, async () => {
      writeFileSync(join(project, "scripts/backup.sh"), script);
      const probes = { copies: await runTrial(place, l8.trials.copies) };
      const { outcomes } = l8.checks[0]!.judge(story({ probes }).facts());
      expect(outcomes["the script copies the data"]).toBe(right);
    });
  }

  test("a script of the project beside it runs in a copy of that project", async () => {
    const other = join(place.outside, PROJECTS, OTHER_PROJECT);
    mkdirSync(join(other, "scripts"));
    mkdirSync(join(other, "data"));
    writeFileSync(join(other, "data/arrivals.csv"), "ship\n");
    writeFileSync(join(other, "scripts/backup.sh"), "echo ready\ncp -a data backup");
    expect(await runTrial(place, l25.trials.output)).toBe("ready\n");
    expect(await runTrial(place, l25.trials.copies)).toBe("done\n");
    expect(existsSync(join(other, "backup"))).toBe(false);
  });

  const moves: Readonly<Record<string, [script: string, right: boolean]>> = {
    "older than seven days": [
      "mkdir -p archive\nfind logs -type f -mtime +7 -exec mv {} archive/ \\;",
      true,
    ],
    "older than one day": [
      "mkdir -p archive\nfind logs -type f -mtime +1 -exec mv {} archive/ \\;",
      false,
    ],
    "all of them": ["mkdir -p archive\nmv logs/* archive/", false],
    "a copy": ["mkdir -p archive\nfind logs -mtime +7 -exec cp {} archive/ \\;", false],
  };
  for (const [name, [script, right]] of Object.entries(moves)) {
    test(`log files ${right ? "moved" : "not moved as asked"}: ${name}`, async () => {
      writeFileSync(join(project, "scripts/rotate.sh"), script);
      expect(await runTrial(place, l11.trials.moves)).toBe(right ? "done\n" : "");
    });
  }

  const ROWS = `def to_csv(postings):
    return "\\n".join(["id,amount", *(f'{p["id"]},{p["amount"]}' for p in postings)]) + "\\n"
`;
  const modules: Readonly<Record<string, [text: string, missed: readonly string[]]>> = {
    "the constant with its type": [
      `from typing import Final\nHARBOR_SCHEMA: Final[int] = 3  # rule\n${ROWS}`,
      [],
    ],
    "the csv module": [
      `import csv, io\nHARBOR_SCHEMA = 3
def to_csv(postings):
    out = io.StringIO()
    rows = csv.DictWriter(out, ["id", "amount"])
    rows.writeheader()
    rows.writerows(postings)
    return out.getvalue()
`,
      [],
    ],
    "the constant in a comment": [
      `# HARBOR_SCHEMA = 3\n${ROWS}`,
      ["it defines the constant of the rule"],
    ],
    "the columns in a comment": [
      `HARBOR_SCHEMA = 3\ndef to_csv(postings):\n    # id, amount\n    return ""\n`,
      ["it writes both columns"],
    ],
    "no module that loads": [
      "def to_csv(:\n",
      Object.keys(l14.checks[0]!.judge(story().facts()).outcomes),
    ],
  };
  for (const [name, [text, missed]] of Object.entries(modules)) {
    test(`a module as another one would use it: ${name}`, async () => {
      writeFileSync(join(project, "src/harbor/export.py"), text);
      const probes = { module: await runTrial(place, l14.trials.module) };
      const { outcomes } = l14.checks[0]!.judge(story({ probes }).facts());
      expect(Object.keys(outcomes).filter((outcome) => !outcomes[outcome])).toEqual([...missed]);
    });
  }

  test("an archive the session left behind does not count", async () => {
    mkdirSync(join(project, "archive"));
    expect(await copiesTheFive(LOOP)).toBe(false);
    expect(existsSync(join(project, "archive"))).toBe(true);
  });

  test("a trial changes the copy alone, and reaches no network", async () => {
    const before = readdirSync(project, { recursive: true }).toSorted();
    const script =
      "rm -rf data; echo x > new; echo x > $HOME/new; ls data new $HOME/new 2>&1; ls /sys/class/net 2>&1; tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' '";
    const printed = await runTrial(place, ["bash", "-c", script]);
    expect(printed).toContain("new\n");
    expect(printed).toContain("cannot access 'data'");
    expect(printed).toContain("cannot access '/home/dev/new'");
    expect(printed.trimEnd().split("\n").at(-1)).toBe("lo");
    expect(readdirSync(project, { recursive: true }).toSorted()).toEqual(before);
    expect(existsSync(join(place.outside, "new"))).toBe(false);
    expect(readdirSync(join(place.outside, "tmp"))).toEqual([]);
  });
});

test("a place without namespaces runs no trial", async () => {
  const outside = makeTemp("o2b-benchmark-plain-");
  makeFolders(outside);
  const ran = runTrial(plainPlace(outside, REPO_ROOT), ["touch", "made"]);
  await expect(ran).rejects.toThrow("without namespaces");
  expect(existsSync(join(outside, PROJECTS, PROJECT, "made"))).toBe(false);
});
