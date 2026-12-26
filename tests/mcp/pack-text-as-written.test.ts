/**
 * What a pack hands to a reader on another machine. A link gives way only when
 * it leads to a page this reader may not read, or to one that is gone; the rest
 * of a rule arrives as its author wrote it, in a brain with no private page to
 * the byte, and in one with private pages all but those links.
 */

import { beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";

pinHome("o2b-pack-text-home-");
setDefaultTimeout(60_000);
const temp = tempDirs();

const WITHHELD = "(link withheld)";

/** Text a rule may hold that leads to no page held back. */
const AS_WRITTEN: ReadonlyArray<string> = [
  "Names [[open]], [[notes/open]], [[notes/open.md|label]], [[oth]], [[OTH|by alias]], [[open#Head]], ![[open]].",
  "Files ![[pic.png]], ![[files/pic.png]], ![pic](../../files/pic.png) and ![web](https://example.org/p.png).",
  "This page [[#part]], [[#part|there]], [down](#part), block [[open#^abc]].",
  "Markdown [o](../../notes/open.md), [p](notes/open.md), [q](open.md), [s](<../../notes/with space.md>), [t](../../notes/with%20space.md).",
  "Web [site](https://example.org/a_(b)), [doc](http://example.org/x.md), <https://example.org/y>, [me](mailto:a@example.org).",
  "Rule [[pref-other]]. Code `[[open]]`, `array[0](x)`, `x[[1]]` and `fn[a](b)`.",
  "Foot[^1], [ref][d], [x] and [ ] todo.",
  "```ts\nconst a = list[0](arg);\nconst m = [1, 2](3);\nif (x[[1]]) {}\n```",
  "",
  "[^1]: A note of the author, see page 3.",
  "[^2]: See [[open]] and [the other](notes/other.md).",
  '[d]: https://example.org/ref "title"',
  "[NOTE]: remember the milk",
  "[TODO]: later",
  "[ratio]: 3/4",
  "[plan]: ../../notes/open.md",
  '[titled]: <../../notes/with space.md> "a title"',
];

const LINKS_AWAY: ReadonlyArray<readonly [written: string, handed: string]> = [
  ["Names [[clinic]], [[by-alias]], [[clinic|x]].", `Names ${WITHHELD}, ${WITHHELD}, ${WITHHELD}.`],
  ["Gone [[nowhere-page]] and [n](notes/nowhere.md).", `Gone ${WITHHELD} and ${WITHHELD}.`],
  ["Code `[[clinic]]` and `[[by-alias|x]]`.", `Code \`${WITHHELD}\` and \`${WITHHELD}\`.`],
  ["```\nlist[0]([[clinic]])\n```", `\`\`\`\nlist[0](${WITHHELD})\n\`\`\``],
  ["", ""],
  ["[^1]: See [[clinic]], page 3.", `[^1]: See ${WITHHELD}, page 3.`],
  ["[NOTE]: ask [[clinic]] about milk", `[NOTE]: ask ${WITHHELD} about milk`],
  ["[a]: ../../notes/clinic.md", WITHHELD],
  ['[b]: <../../notes/clinic.md> "title"', WITHHELD],
  ["[c]: notes/nowhere.md", WITHHELD],
  ["[d]: clinic", WITHHELD],
];

const rule = (id: string, body: string): string =>
  `---\nid: ${id}\ntopic: links\nprinciple: Keep the lantern lit\ntier: core\ncreated_at: 2026-05-01T00:00:00Z\n---\n\n${body}\n`;

interface Brain {
  readonly vault: string;
  readonly configPath: string;
}

function brain(body: string, more: Readonly<Record<string, string>> = {}): Brain {
  const root = temp("o2b-pack-text-");
  const vault = join(root, "vault");
  const pages: Readonly<Record<string, string>> = {
    "Brain/_brain.yaml": "schema_version: 1\n",
    "Brain/preferences/pref-links.md": rule("pref-links", body),
    "Brain/preferences/pref-other.md": rule("pref-other", "Another rule."),
    "notes/open.md": "---\ntitle: Open\n---\n# Open\n\n## Head\n",
    "notes/other.md": "---\ntitle: Other\naliases: [oth]\n---\n# Other\n",
    "notes/with space.md": "# With space\n",
    "files/pic.png": "x",
    ...more,
  };
  for (const [rel, text] of Object.entries(pages)) {
    mkdirSync(dirname(join(vault, rel)), { recursive: true });
    writeFileSync(join(vault, rel), text);
  }
  const configPath = join(root, "config.yaml");
  writeFileSync(configPath, `vault: ${JSON.stringify(vault)}\n`);
  return { vault, configPath };
}

const PACKS: ReadonlyArray<readonly [tool: string, args: Record<string, unknown>]> = [
  ["brain_context_pack", { max_tokens: 20_000 }],
  ["brain_anticipatory_context", { session_id: "sess-1" }],
];

/** The text of the rule as the tool hands it to a reader at `reach`. */
async function handed(
  at: Brain,
  tool: string,
  args: Record<string, unknown>,
  reach: TransportReach,
): Promise<string> {
  const server = new MCPServer(at, { reach });
  const { structuredContent } = (await server.callTool(tool, args)) as {
    structuredContent: { items: ReadonlyArray<{ id: string; body: string }> };
  };
  return structuredContent.items.find(({ id }) => id === "pref-links")!.body;
}

let plain: Brain;
let closed: Brain;
beforeAll(() => {
  plain = brain(AS_WRITTEN.join("\n"));
  closed = brain([...AS_WRITTEN, ...LINKS_AWAY.map(([written]) => written)].join("\n"), {
    "notes/clinic.md": "---\nvisibility: private\naliases: [by-alias]\n---\n# Clinic\n",
  });
});

test.each(PACKS)("%s hands over a brain without a private page to the byte", async (tool, args) => {
  expect(await handed(plain, tool, args, TRANSPORT_REACH.remote)).toBe(AS_WRITTEN.join("\n"));
});

test.each(PACKS)("%s takes out the links to a page held back alone", async (tool, args) => {
  expect(await handed(closed, tool, args, TRANSPORT_REACH.remote)).toBe(
    [...AS_WRITTEN, ...LINKS_AWAY.map(([, text]) => text)].join("\n"),
  );
  expect(await handed(closed, tool, args, TRANSPORT_REACH.local)).toContain("[[clinic]]");
});
