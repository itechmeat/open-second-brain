/**
 * The law of an update over the settings file of any host: it writes only
 * entries of ours that exist and are stale, gives none to a host without
 * one, leaves everything else in the file as it was, keeps the bytes from
 * before beside each file it changed, and changes nothing the second time.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import * as fc from "fast-check";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, utimesSync } from "node:fs";
import { dirname, join } from "node:path";

import { treeOf } from "../../helpers/host-install-fixture.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  FULL,
  JSON_HOSTS,
  THEN,
  WRITER,
  envOf,
  forget,
  install,
  parsed,
  placeIn,
  put,
  read,
  setProgram,
  update,
  verify,
  withHostCommands,
  withoutHostCommands,
  type Entry,
  type JsonHost,
  type Servers,
} from "./fixtures/host-files.ts";

/** How the user and the host lay out the file. */
interface Layout {
  readonly others: ReadonlyArray<string>;
  readonly oursFirst: boolean;
  readonly indent: number | string;
  readonly hostKey: boolean;
  readonly crlf: boolean;
}

type Edit = "none" | "removed" | "half" | "changed" | "misshaped";

interface Host {
  readonly name: string;
  readonly target: JsonHost["target"];
  readonly file: ReadonlyArray<string>;
  /** What a user can do to the entries of this host. */
  readonly edits: ReadonlyArray<Edit>;
  /** The file of a user before it had an entry of ours. */
  readonly before: (layout: Layout) => string;
  /** The file an install left, edited and saved again by the host. */
  readonly saved: (text: string, edit: Edit, layout: Layout) => string;
  /** What the file says beside our entries, and what the host keeps in them. */
  readonly rest: (text: string) => unknown;
  /** A file of ours beside it, which goes with the entries. */
  readonly beside?: ReadonlyArray<string>;
}

const OURS = [FULL, WRITER];
const PROXY = "/home/u/bin/with-proxy";

function jsonHost({ name, target, file, servers: path, hostKey }: JsonHost): Host {
  const serversOf = (root: Entry) =>
    path.reduce<Entry>((at, key) => (at[key] ??= {}) as Entry, root) as Servers;
  const comment = file.at(-1)!.endsWith(".jsonc") ? "// mine\n" : "";
  const write = (root: Entry, { indent }: Layout) =>
    `${comment}${JSON.stringify(root, null, indent)}\n`;
  return {
    name,
    target,
    file,
    edits: ["none", "removed", "half", "changed", "misshaped"],
    before: (layout) => {
      const root: Entry = { theme: "dark" };
      const servers = serversOf(root);
      for (const other of layout.others) servers[other] = { command: "x", args: ["1"] };
      return write({ ...root, last: 1.5 }, layout);
    },
    saved: (text, edit, layout) => {
      const root = parsed(text);
      const servers = serversOf(root);
      const ours = OURS.map((server) => [server, servers[server]!] as const);
      if (layout.hostKey) ours[1]![1][hostKey[0]] = hostKey[1];
      if (edit === "changed") setProgram(ours[0]![1], PROXY);
      const kept = edit === "removed" ? [] : edit === "half" ? ours.slice(0, 1) : ours;
      const others = Object.entries(servers).filter(([server]) => !OURS.includes(server));
      for (const server of Object.keys(servers)) delete servers[server];
      const order = layout.oursFirst ? [...kept, ...others] : [...others, ...kept];
      Object.assign(servers, Object.fromEntries(order));
      if (edit === "misshaped") root[path[0]!] = [];
      return write(root, layout);
    },
    rest: (text) => {
      const root = parsed(text);
      const servers = serversOf(root);
      const kept = OURS.map((server) => servers[server]?.[hostKey[0]]);
      for (const server of OURS) delete servers[server];
      return JSON.stringify([root, kept]);
    },
  };
}

const SWITCH = "# off until the audit is done, ask Ann\nenabled = false";
const APPROVAL = `
# ask me first
[mcp_servers.${FULL}.tools.brain_search]
approval_mode = "prompt"
`;
const table = (name: string) => new RegExp(`\\[mcp_servers\\.${name}\\]\\n(?:[^\\n[].*\\n)+\\n?`);

function tomlHost(
  name: string,
  target: Host["target"],
  file: ReadonlyArray<string>,
  beside?: ReadonlyArray<string>,
): Host {
  return {
    name,
    target,
    file,
    ...(beside && { beside }),
    edits: ["none", "removed", "half", "changed"],
    before: ({ others }) => {
      const tables = others.map((other) => `\n[mcp_servers.${other}]\ncommand = "x"\n`);
      return `# mine\n[ui]\ntheme = "dark"\n${tables.join("")}`;
    },
    saved: (text, edit, { oursFirst, hostKey, crlf }) => {
      let next = text;
      if (hostKey)
        next = next.replace(
          /^\[mcp_servers\.open-second-brain-writer\]\n(?:.+\n)+/m,
          `$&${SWITCH}\n`,
        );
      if (edit === "removed") next = next.replace(table(FULL), "");
      if (edit === "removed" || edit === "half") next = next.replace(table(WRITER), "");
      if (edit === "changed") next = next.replace(/^command = "(?!x").*$/m, `command = "${PROXY}"`);
      if (hostKey) next += APPROVAL;
      const later = 'model = "other"\n';
      next = oursFirst ? `${next}\n# for later\n[later]\n${later}` : `${later}${next}`;
      return crlf ? next.replaceAll("\n", "\r\n") : next;
    },
    rest: (text) => {
      const { mcp_servers = {}, ...root } = Bun.TOML.parse(text) as { mcp_servers?: Servers };
      const kept = OURS.map((name) => [
        mcp_servers[name]?.["enabled"],
        mcp_servers[name]?.["tools"],
      ]);
      for (const server of OURS) delete mcp_servers[server];
      // Each comment with the line it stands above.
      const comments = text
        .replaceAll("\r", "")
        .match(/^#.*\n.*/gm)!
        .toSorted();
      return { ...root, mcp_servers, kept, comments };
    },
  };
}

const BLOCK = /\n?# >>> open-second-brain managed >>>[\s\S]*<<<\n?/;
const AIDER: Host = {
  name: "Aider",
  target: "aider",
  file: [".aider.conf.yml"],
  edits: ["none", "removed", "changed"],
  before: ({ others }) => `model: one\n${others.map((other) => `${other}: 1\n`).join("")}`,
  saved: (text, edit, { oursFirst }) => {
    let next = text;
    if (edit === "removed") next = next.replace(BLOCK, "");
    if (edit === "changed") next = next.replace("read:\n", "read:\n  - notes.md\n");
    return oursFirst ? `${next}dark-mode: true\n` : `dark-mode: true\n${next}`;
  },
  rest: (text) => text.replace(BLOCK, "\n").replaceAll(/\n+/g, "\n"),
};

const HOSTS: ReadonlyArray<Host> = [
  ...JSON_HOSTS.map(jsonHost),
  tomlHost("Codex", "codex", [".codex", "config.toml"]),
  tomlHost(
    "Grok Build",
    "grok",
    [".grok", "config.toml"],
    [".grok", "hooks", "open-second-brain.json"],
  ),
  AIDER,
];

const HOUR = 3_600_000;
const situation = (host: Host) =>
  fc.record({
    edit: fc.constantFrom(...host.edits),
    /** The vault was moved since, so every entry names a folder that is gone. */
    moved: fc.boolean(),
    lost: fc.constantFrom("nothing", "hash", "record"),
    link: fc.boolean(),
    savedAt: fc.constantFrom(-HOUR, 0, HOUR),
    layout: fc.record({
      others: fc.uniqueArray(fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/), { maxLength: 3 }),
      oursFirst: fc.boolean(),
      indent: fc.constantFrom<number | string>(1, 2, 4, "\t"),
      hostKey: fc.boolean(),
      crlf: fc.boolean(),
    }),
  });

const mkTemp = tempDirs();
let parent = "";
beforeAll(() => {
  withoutHostCommands();
  parent = mkTemp("o2b-repair-law-");
});
afterAll(withHostCommands);

const RUNS = 100;
type Tree = Record<string, string>;
const changed = (from: Tree, to: Tree) =>
  Object.keys({ ...from, ...to })
    .filter((name) => from[name] !== to[name])
    .toSorted();

test.each(HOSTS.map((host) => [host.name, host] as const))(
  "%s: an update writes what is ours and stale, once, and nothing else",
  (_name, host) => {
    const law = fc.property(situation(host), ({ edit, moved, lost, link, savedAt, layout }) => {
      const root = mkdtempSync(join(parent, "r-"));
      const place = placeIn(root);
      const file = join(place.home, ...host.file);
      const real = link && !IS_WINDOWS ? join(place.home, "dotfiles", "settings") : file;
      put(real, host.before(layout));
      if (real !== file) {
        mkdirSync(dirname(file), { recursive: true });
        symlinkSync(real, file);
      }
      if (moved) {
        const former = placeIn(root, "former");
        install(host.target, envOf(former, THEN));
        rmSync(place.vault, { recursive: true });
        renameSync(former.vault, place.vault);
      } else install(host.target, envOf(place, THEN));
      put(real, host.saved(read(real), edit, layout));
      if (edit === "removed" && host.beside) rmSync(join(place.home, ...host.beside));
      const at = new Date(Date.now() + savedAt);
      utimesSync(real, at, at);
      if (lost !== "nothing") forget(place.vault, host.target, lost);

      const env = envOf(place, THEN);
      const before = treeOf(place.home);
      const first = update(host.target, env);
      const after = treeOf(place.home);

      const expected = {
        removed: "skipped",
        half: "error",
        changed: "error",
        misshaped: "error",
      } as const;
      const settled = edit === "none" ? "up-to-date" : expected[edit];
      const stale = edit === "none" && moved;
      expect(first.status).toBe(stale ? "applied" : settled);
      if (stale) {
        expect(verify(host.target, env).status).toBe("ok");
        const name = real.slice(place.home.length + 1).replaceAll("\\", "/");
        expect(host.rest(read(real))).toEqual(host.rest(before[name]!));
      }
      // Each changed file has its bytes from before beside it, and nothing else is new.
      const copies = (first.copies ?? []).map((copy) =>
        copy.slice(place.home.length + 1).replaceAll("\\", "/"),
      );
      const replaced = copies.map((copy) => copy.replace(/\.bak\.[\d-]+$/, ""));
      expect(changed(before, after)).toEqual([...copies, ...replaced].toSorted());
      expect(copies.map((copy) => after[copy])).toEqual(replaced.map((name) => before[name]));
      // The file beside a kept one is written all the same; the kept one is not.
      if (!stale) expect(replaced).not.toContain("dotfiles/settings");
      if (!stale) expect(replaced).not.toContain(host.file.join("/"));

      const whole = treeOf(root);
      expect(update(host.target, env).status).toBe(settled);
      expect(changed(whole, treeOf(root))).toEqual([]);
      rmSync(root, { recursive: true, force: true });
    });
    fc.assert(law, { numRuns: RUNS });
  },
  30_000,
);
