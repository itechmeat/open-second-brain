/**
 * A `brain_*` line of the machine configuration means what its writing says:
 * `5` is a number and `"5"` a text, and a backslash between double quotes
 * begins an escape. So the write of another key keeps each such line as it
 * stands.
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { setConfigJsonValue, setConfigValue } from "../../src/core/config.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

const LINES = [
  String.raw`brain_hygiene_resolver_cmd: C:\tools\new\resolve.exe --fast`,
  String.raw`brain_snapshots_retention_count: 5`,
  String.raw`brain_install_tool_profile: 'full'`,
  String.raw`brain_x_list: ["a\\b", "c"]`,
];

const WRITERS: ReadonlyArray<readonly [string, (path: string) => unknown, string]> = [
  ["a text", (path) => setConfigValue("timezone", "UTC", path), `timezone: "UTC"`],
  ["a JSON value", (path) => setConfigJsonValue("words", ["a"], path), `words: "["a"]"`],
];

for (const [what, write, added] of WRITERS) {
  test(`the write of ${what} keeps the lines of the brain settings as they stand`, () => {
    const path = join(mkTemp("o2b-brain-lines-"), "config.yaml");
    writeFileSync(path, `vault: /srv/notes\n${LINES.join("\n")}\n`);
    write(path);
    expect(readFileSync(path, "utf8").split("\n")).toEqual([
      `vault: "/srv/notes"`,
      ...LINES,
      added,
      "",
    ]);
  });
}

test("a character that only looks like a line end begins no line of its own", () => {
  const own = 'brain_hygiene_resolver_cmd: "./own.sh"';
  for (const code of [0x2028, 0x2029, 0x0d]) {
    const path = join(mkTemp("o2b-brain-lines-separator-"), "config.yaml");
    const note = `brain_snapshots_note: "x${String.fromCodePoint(code)}brain_hygiene_resolver_cmd: ./other.sh #"`;
    writeFileSync(path, `${own}\n${note}\n`);
    setConfigValue("timezone", "UTC", path);
    expect(readFileSync(path, "utf8")).toBe(`${own}\n${note}\ntimezone: "UTC"\n`);
  }
});

test("of two lines of one setting the one that counts is kept", () => {
  const path = join(mkTemp("o2b-brain-lines-twice-"), "config.yaml");
  writeFileSync(path, "brain_x_y: 1\nbrain_x_y: 'a\\b'\n");
  setConfigValue("timezone", "UTC", path);
  expect(readFileSync(path, "utf8")).toBe(`brain_x_y: 'a\\b'\ntimezone: "UTC"\n`);
});

test("a line of the brain settings that is written itself gets its new value", () => {
  const path = join(mkTemp("o2b-brain-lines-own-"), "config.yaml");
  writeFileSync(path, "brain_x_y: 1\n");
  setConfigValue("brain_x_y", "two", path);
  expect(readFileSync(path, "utf8")).toBe(`brain_x_y: "two"\n`);
});
