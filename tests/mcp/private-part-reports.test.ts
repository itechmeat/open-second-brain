/**
 * A report made of links, tags, names or checks of a page tells a remote caller
 * nothing that rests on a private part of the page: its answer is the one the
 * same page gives when the part was never there but its placeholder is. The
 * first question of each case, at local reach, shows that the part does count.
 */

import { expect, test } from "bun:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { stripPrivateRegions } from "../../src/core/redactor.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";
import { callTool, indexAt, request } from "./remote-reader-fixture.ts";

pinHome("o2b-part-reports-");
const makeTemp = tempDirs();
const { local, remote } = TRANSPORT_REACH;

type Pages = Readonly<Record<string, string>>;
type Args = Record<string, unknown>;

const rule = (id: string, body: string): string =>
  `---\nkind: brain-preference\nid: ${id}\ntitle: Clinic plan\ntopic: ${id}\nprinciple: ${id}\nstatus: confirmed\n---\n\n${body}\n`;
const scan = (detector: string): Args => ({ mode: "scan", detectors: [detector] });

const CASES: ReadonlyArray<readonly [what: string, tool: string, args: Args, pages: Pages]> = [
  [
    "a mention without a link",
    "brain_unlinked_mentions",
    { id: "pref-plan" },
    {
      "Brain/preferences/pref-plan.md": rule("pref-plan", "The plan."),
      "Brain/preferences/pref-other.md": rule(
        "pref-other",
        "Open.\n\n<private>\nThe Clinic plan is late.\n</private>",
      ).replace("title: Clinic plan", "title: Other"),
    },
  ],
  [
    "a note nobody links to",
    "brain_idea_discovery",
    {},
    {
      "Brain/notes/lonely.md": "# Lonely\n\nOpen.\n",
      "Brain/notes/other.md": "# Other\n\n<private>see [[lonely]]</private>\n",
    },
  ],
  [
    "tags in the text",
    "brain_hygiene",
    scan("tags"),
    { "notes/a.md": "# A\n\n#clinic\n\n<private>#Clinic</private>\n", "notes/b.md": "#clinic\n" },
  ],
  [
    "tags of the head",
    "brain_hygiene",
    scan("frontmatter-tags"),
    { "notes/a.md": "---\ntags: [<private>the clinic, a doctor</private>]\n---\n\n# A\n" },
  ],
  [
    "the check of a written page",
    "brain_append_note",
    { path: "notes/a.md", content: "More." },
    { "notes/a.md": "---\ntitle: A\n---\n\n<private>[[pref-nowhere]]</private>\n" },
  ],
  [
    "names its sources do not hold",
    "brain_deep_synthesis",
    { topic: "lattice" },
    {
      "Brain/entities/person/ent-person-somebody.md":
        '---\nkind: brain-entity\nentity_id: ent-person-somebody\ncategory: person\nname: Somebody Known\naliases: []\nstatus: active\ncreated_at: "2026-01-02T00:00:00Z"\nupdated_at: "2026-01-02T00:00:00Z"\n---\n\n# Somebody Known\n',
      "notes/claim.md": "# Claim\n\nlattice: Somebody Known said so in [[source]].\n",
      "notes/source.md": "# Source\n\nOpen.\n\n<private>Somebody Known was there.</private>\n",
    },
  ],
  [
    "a loop opened or closed in a note",
    "brain_brief",
    { view: "today" },
    {
      "notes/a.md":
        "# A\n\n@o2b loop pay the rent id=rent\n@o2b loop call <private>the clinic</private> back id=back\n\n<private>\n@o2b loop see the doctor id=doctor\n@o2b loop close id=rent\n</private>\n",
    },
  ],
];

const OLD = new Date("2026-01-02T00:00:00Z");

async function answer(
  reach: TransportReach,
  pages: Pages,
  tool: string,
  args: Args,
): Promise<string> {
  const root = makeTemp("o2b-part-reports-");
  const vault = join(root, "vault");
  const configPath = join(root, "config.yaml");
  const all = {
    "Brain/_brain.yaml": "schema_version: 1\nnotes:\n  read_paths:\n    - notes\n",
    ...pages,
  };
  for (const [rel, text] of Object.entries(all)) {
    const path = join(vault, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    utimesSync(path, OLD, OLD);
  }
  writeFileSync(configPath, `vault: ${vault}\n`);
  await indexAt({ vault, configPath }, false);
  const text = await callTool({ vault, configPath }, reach, tool, args);
  expect(text).not.toContain('"error":');
  return text
    .replaceAll(root, "")
    .replace(/[0-9a-f]{8,}/gu, "#")
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, "T")
    .replace(/(score|_ms|bytes)(\\*": ?)[\d.]+/gu, "$1$2N");
}

test.each([...CASES])("%s", async (_what, tool, args, pages) => {
  const cut = Object.fromEntries(
    Object.entries(pages).map(([rel, text]) => [rel, stripPrivateRegions(text)]),
  );
  expect(await answer(local, pages, tool, args)).not.toBe(await answer(local, cut, tool, args));
  expect(await answer(remote, pages, tool, args)).toBe(await answer(remote, cut, tool, args));
});

test("a row of the procedures says what the page says without its private part", async () => {
  const root = makeTemp("o2b-part-procedures-");
  const at = { vault: join(root, "vault"), configPath: join(root, "config.yaml") };
  const path = join(at.vault, "Brain", "procedures", "visit.md");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(at.configPath, `vault: ${at.vault}\n`);
  writeFileSync(
    path,
    "---\ntriggers: [<private>first, clinic, last</private>]\n---\n\n<private>\n# Clinic visit\n</private>\n\n# Visit\n",
  );
  writeFileSync(
    join(dirname(path), "backup.md"),
    "---\ntags: [weekly]\n---\n\n# Backup\n\n<private>at home</private>\n",
  );
  // The index is built from the whole page, for every later caller.
  await callTool(at, local, "brain_procedural_memory", { operation: "reconcile" });
  const list = (reach: TransportReach): Promise<string> =>
    callTool(at, reach, "brain_procedural_memory", { operation: "list" });
  expect(await list(local)).toMatch(/Clinic visit[^]*clinic/);
  const shown = await list(remote);
  expect(shown).toContain("Visit");
  expect(shown).not.toMatch(/clinic/i);
  // The stored graph and hints name what the whole page names; a page whose
  // private part names nothing of them keeps its node.
  for (const operation of ["show", "hints"]) {
    const graph = (reach: TransportReach): Promise<string> =>
      callTool(at, reach, "brain_procedural_graph", { operation });
    expect(await graph(local)).toMatch(/clinic/i);
    expect(await graph(remote)).not.toMatch(/clinic/i);
    expect(await graph(remote)).toMatch(/backup/i);
  }
});

test("a write session describes its target without the private part", async () => {
  const describe = async (reach: TransportReach, text: string): Promise<unknown> => {
    const root = makeTemp("o2b-part-session-");
    const at = { vault: join(root, "vault"), configPath: join(root, "config.yaml") };
    const target = "Brain/notes/visit.md";
    mkdirSync(join(at.vault, "Brain", "notes"), { recursive: true });
    writeFileSync(at.configPath, `vault: ${at.vault}\n`);
    writeFileSync(join(at.vault, target), text);
    const { result } = await request(at, reach, "tools/call", {
      name: "brain_write_session",
      arguments: { op: "open", target, intent: "merge" },
    });
    return (result?.["structuredContent"] as Record<string, unknown> | undefined)?.["existing"];
  };
  const page = (word: string): string => `<private>\n# ${word}\n</private>\n\n# Visit\n`;
  expect(await describe(local, page("Clinic"))).toMatchObject({ first_heading: "Clinic" });
  const shown = await describe(remote, page("Clinic"));
  expect(shown).toMatchObject({ first_heading: "Visit" });
  expect(await describe(remote, page("Appointment"))).toEqual(shown);
});
