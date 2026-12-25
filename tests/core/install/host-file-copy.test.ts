/**
 * Every file of a host is kept as it was beside the changed one: the bytes
 * of the user, a name no other file has, readable by its owner alone. What
 * cannot be kept is not changed.
 */
import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { moveAside } from "../../../src/core/fs-atomic.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { treeOf } from "../../helpers/host-install-fixture.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  JSON_HOSTS,
  THEN,
  envOf,
  install,
  placeIn,
  put,
  uninstall,
  usersFile,
  withHostCommands,
  withoutHostCommands,
  type Place,
} from "./fixtures/host-files.ts";

const mkTemp = tempDirs();
let place: Place;
beforeEach(() => {
  withoutHostCommands();
  place = placeIn(mkTemp("o2b-host-copy-"));
});
afterAll(() => {
  setSystemTime();
  withHostCommands();
});

const HOSTS = [
  ...JSON_HOSTS.map((host) => ({ ...host, text: usersFile(host) })),
  {
    name: "Codex",
    target: "codex" as const,
    file: [".codex", "config.toml"],
    text: 'model = "one"\r\n',
  },
  {
    name: "Grok Build",
    target: "grok" as const,
    file: [".grok", "config.toml"],
    text: '# mine\n[mcp_servers.other]\ncommand = "x"\n',
  },
  {
    name: "Aider",
    target: "aider" as const,
    file: [".aider.conf.yml"],
    text: "# mine\nmodel: one\n",
  },
];

test("a folder that cannot be moved away is the one the error names", () => {
  const folder = join(place.home, "skill");
  put(join(folder, "SKILL.md"), "mine\n");
  const beside = join(place.home, "not there", "skill");
  expect(() => moveAside(folder, beside)).toThrow(`no copy of ${folder} could be made`);
  expect(readFileSync(join(folder, "SKILL.md"), "utf8")).toBe("mine\n");
});

test.each(HOSTS)(
  "$name: an install and an uninstall each keep the bytes they replaced",
  ({ target, file: parts, text }) => {
    const file = join(place.home, ...parts);
    put(file, text);
    const steps = [
      () => install(target, envOf(place, THEN)),
      () => uninstall(target, envOf(place, THEN)),
    ];
    for (const step of steps) {
      const before = readFileSync(file);
      const { copies = [] } = step();
      const copy = copies.find((path) => path.startsWith(`${file}.bak.`))!;
      expect(readFileSync(copy)).toEqual(before);
      expect(dirname(copy)).toBe(dirname(file));
      if (!IS_WINDOWS) expect(statSync(copy).mode & 0o777).toBe(0o600);
    }
  },
);

test("a second change in the same moment takes another name, and a file of that name stays", () => {
  setSystemTime(new Date("2026-05-20T12:00:00.000Z"));
  const file = join(place.home, ".cursor", "mcp.json");
  put(file, "{}\n");
  const theirs = `${file}.bak.${Date.now()}`;
  put(theirs, "a file of the user");
  const env = envOf(place, THEN);
  const copies = [install("cursor", env).copies, uninstall("cursor", env).copies].flat();
  setSystemTime();
  expect(copies).toEqual([`${theirs}-2`, `${theirs}-3`]);
  expect(readFileSync(theirs, "utf8")).toBe("a file of the user");
});

// A name this long has room for the file and none for the copy.
test.skipIf(IS_WINDOWS)(
  "a file that cannot be kept is not changed, and nothing is recorded",
  () => {
    const file = join(place.home, `${"a".repeat(246)}.yml`);
    put(file, "model: one\n");
    const env = envOf(place, THEN, { env: { AIDER_CONFIG: file } });
    expect(() => install("aider", env)).toThrow(`no copy of ${file} could be made`);
    expect(readFileSync(file, "utf8")).toBe("model: one\n");
    expect(readdirSync(place.home)).toEqual([basename(file)]);
    expect(Object.keys(treeOf(place.vault))).not.toContain(".open-second-brain/install.lock.json");
  },
);

describe("an instruction file", async () => {
  const { RULES_BLOCK_ID, removeRulesBlock, writeRulesBlock } = await openInstall().rulesBlock();

  test("keeps the bytes a block is written over and taken out of", () => {
    const file = join(place.home, "AGENTS.md");
    // A byte that is no UTF-8 text, as an old editor leaves it.
    writeFileSync(file, Buffer.from([0x23, 0x20, 0xe9, 0x0a]));
    const steps = [
      () => writeRulesBlock(file, RULES_BLOCK_ID.lessons, "a lesson"),
      () => removeRulesBlock(file, RULES_BLOCK_ID.lessons),
    ];
    for (const step of steps) {
      const before = readFileSync(file);
      expect(readFileSync(step().backupPath!)).toEqual(before);
    }
    expect(removeRulesBlock(file, RULES_BLOCK_ID.lessons).backupPath).toBeNull();
  });
});
