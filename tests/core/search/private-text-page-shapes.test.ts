/**
 * What a provider on another machine gets of a page whose head or whose
 * private region is written in an unusual way. Read off the requests, like
 * `private-text-embedding.test.ts`: a page is held back when its visibility
 * cannot be told, a region is cut however long it is, and an ordinary page is
 * sent.
 */

import { afterEach, beforeEach, describe, expect, test, type Mock } from "bun:test";

import { openSearch } from "../../../src/core/search/index.ts";
import { recordEmbeddingRequests } from "../../helpers/embedding-recorder.ts";
import { FAKE_PROVIDER_KEY } from "../../helpers/fake-credentials.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { sqliteVecLoadable } from "../../helpers/sqlite-vec.ts";

const { indexVault } = await openSearch().groups("index");

let made: ReturnType<typeof createTempVault>;
let sent: string[];
let fetchDouble: Mock<typeof fetch>;

beforeEach(() => {
  made = createTempVault("priv-shapes");
  ({ sent, fetchDouble } = recordEmbeddingRequests());
});

afterEach(() => {
  fetchDouble.mockRestore();
  made.cleanup();
});

/** Which marks leave when `text` is one page and an open page stands beside it. */
async function sentOf(text: string): Promise<string[]> {
  writeMd(made.vault, "notes/page.md", text);
  writeMd(made.vault, "notes/open.md", "openmark\n");
  await indexVault(
    makeConfig({
      vault: made.vault,
      dbPath: made.dbPath,
      semantic: {
        enabled: true,
        provider: "openai-compat",
        baseUrl: "https://embeddings.invalid/v1",
        model: "fake-model",
        apiKey: FAKE_PROVIDER_KEY,
        dimension: 4,
      },
    }),
    { embeddings: true },
  );
  const all = sent.join("\n");
  return ["pagemark", "shellmark", "openmark"].filter((mark) => all.includes(mark));
}

const head = (...lines: string[]): string => `---\n${lines.join("\n")}\n---\npagemark\n`;

describe.skipIf(!sqliteVecLoadable())("a head that cannot be told is held back", () => {
  const HELD: Readonly<Record<string, string>> = {
    "a key with a tag": head("!!str visibility: private"),
    "a key with an anchor": head("&k visibility: private"),
    "a value with a tag": head("visibility: !!str private"),
    "a value that points elsewhere": head("x: &p private", "visibility: *p"),
    "a merged map": head("d: &d {visibility: private}", "<<: *d"),
    "a key with an escape": head('"\\x76isibility": private'),
    "a soft hyphen in the key": head("visi\u00adbility: private"),
    "a soft hyphen in the value": head("visibility: pri\u00advate"),
    "a direction mark before the key": head("\u200evisibility: private"),
    "a direction mark before the value": head("visibility: \u200eprivate"),
    "a direction isolate round the value": head("visibility: \u2066private\u2069"),
    "a joiner in the key": head("visi\u2060bility: private"),
    "a variation selector in the key": head("visibility\ufe0f: private"),
    "an unseen character before the fence": `\u200b${head("visibility: private")}`,
    "a comment before the head": `# written by hand\n${head("visibility: private")}`,
    "a directive before the head": `%YAML 1.2\n${head("visibility: private")}`,
    "a hidden comment before the head": `<!-- note -->\n${head("visibility: private")}`,
    "an informal marker after a comment": `# written by hand\n${head("access: secret")}`,
  };
  for (const [title, text] of Object.entries(HELD)) {
    test(title, async () => {
      expect(await sentOf(text)).toEqual(["openmark"]);
    });
  }
});

describe.skipIf(!sqliteVecLoadable())("an ordinary page is sent", () => {
  const SENT: Readonly<Record<string, string>> = {
    "a tag named access": head("title: x", "tags:", "  - access", "  - ops"),
    "a tag named visibility": head("tags:", "- visibility"),
    "an alias named Sensitivity": head("aliases:", '  - "Sensitivity"'),
    "a tag list on one line": head("tags: [access, visibility]"),
    "an address as the access": head("access: https://example.invalid/#a"),
    "access under two other keys": head("a:", "  access: read", "b:", "  access: write"),
    "an open value under a key in another case": head("Visibility: public"),
    "a sentence with a marker": head('quote: "access: denied"'),
    "a text that mentions access": head("description: >", "  about", "  access: how to get it"),
    "a title before a rule": "# access: how it works\n\npagemark\n\n---\n\nmore\n",
    "a hidden comment and no head": "<!-- visibility: private is explained below -->\n\npagemark\n",
    "a comment before an open head": `# written by hand\n${head("visibility: team")}`,
    "a joiner in an emoji of the title": head("title: \u{1f469}\u200d\u{1f4bb} notes"),
  };
  for (const [title, text] of Object.entries(SENT)) {
    test(title, async () => {
      expect(await sentOf(text)).toEqual(["pagemark", "openmark"]);
    });
  }
});

describe.skipIf(!sqliteVecLoadable())("a private region is cut however long it is", () => {
  const WORDS = "word ".repeat(1500);
  const LINES = 900;
  const region = (inside: string, end = "\n"): string =>
    `shellmark stays.${end}${end}<private>${end}${inside}</private>${end}`;
  const LONG: Readonly<Record<string, string>> = {
    "one long line": `shellmark <private>${WORDS}pagemark ${WORDS}</private>`,
    "one long word": `shellmark <private>${"x".repeat(6000)}pagemark${"y".repeat(6000)}</private>`,
    "a long line inside a longer one": `shellmark ${WORDS}<private>${WORDS}pagemark ${WORDS}</private>${WORDS}`,
    "a list": region("- item pagemark text\n".repeat(LINES)),
    "a table": region(`\n| a | b |\n|---|---|\n${"| pagemark | c |\n".repeat(LINES)}\n`),
    "a code block": region(`\`\`\`js\n${"let pagemark = 1;\n".repeat(LINES)}\`\`\`\n`),
    "Windows line ends": region("pagemark text\r\n".repeat(LINES), "\r\n"),
    "tabs and trailing spaces": region("\tpagemark\t\ttext  \n".repeat(LINES)),
    "decomposed letters": region("e\u0301 pagemark e\u0301\n".repeat(LINES)),
    "a callout": `shellmark stays.\n\n> <private>\n${"> pagemark text\n".repeat(LINES)}> </private>\n`,
    "headings inside": region("## pagemark head\n\ntext\n\n".repeat(LINES)),
    "a region that never closes": `shellmark stays.\n\n<private>\n\n${"pagemark text\n".repeat(LINES)}`,
  };
  for (const [title, text] of Object.entries(LONG)) {
    test(title, async () => {
      expect(await sentOf(text)).toEqual(["shellmark", "openmark"]);
    });
  }
});
