/**
 * The store-backed privacy judge (task 2.10, design D14 item 18): once a
 * machine is store-only, preference and signal references are judged from
 * the store's folds, not from legacy pages, and a reference the folds
 * cannot resolve stays private. An unswitched machine keeps judging the
 * legacy pages.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { chmodSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import { isPrivatePreference } from "../../../src/core/store/dual-write-records.ts";
import { operationPrivacy } from "../../../src/core/store/operation-privacy.ts";
import {
  claimSourceIsPrivate,
  logRefsNamePrivatePage,
  rowNamesPrivatePage,
} from "../../../src/core/store/reference-privacy.ts";
import {
  judgesFromStore,
  storePreferenceIdIsKnownPrivate,
  storePreferenceIdIsPrivate,
  storeSignalIdIsPrivate,
} from "../../../src/core/store/store-privacy.ts";
import { DEVICE_SWITCHED_KIND } from "../../../src/core/store/store-only.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { makeStoreEnv, type StoreEnv } from "./fixtures/store-env.ts";
import { markdownLinksTo, wikilinksTo } from "../../helpers/note-spellings.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";

let env: StoreEnv | undefined;

afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function append(
  partition: "shared" | "private",
  kind: string,
  body: Record<string, unknown>,
  stream: "events" | "settings" = "events",
): void {
  appendRecord(openStore({ root: env!.storeRoot, device: "dev-a" }), {
    partition,
    stream,
    kind,
    agent: "test",
    body,
  });
}

function preference(partition: "shared" | "private", slug: string, extra = {}): void {
  append(partition, "preference-set", {
    authority: "agent",
    preference: `pref-${slug}`,
    fields: { principle: `principle ${slug}`, status: "confirmed", ...extra },
  });
}

function signal(partition: "shared" | "private", id: string, extra = {}): void {
  append(partition, "signal", {
    id,
    path: `Brain/inbox/${id}.md`,
    staged: false,
    frontmatter: { id, principle: "p", ...extra },
    raw: null,
  });
}

/** A legacy preference page that says the opposite of the store. */
function legacyPage(slug: string, visibility: "private" | null): void {
  const dir = join(env!.vault, "Brain", "preferences");
  mkdirSync(dir, { recursive: true });
  const vis = visibility === null ? "" : `visibility: ${visibility}\n`;
  writeFileSync(
    join(dir, `pref-${slug}.md`),
    `---\nkind: brain-preference\nid: pref-${slug}\n${vis}---\n\nbody\n`,
  );
}

function switchThisDevice(): void {
  append("shared", DEVICE_SWITCHED_KIND, { authority: "human", device: "dev-a" }, "settings");
}

describe("on a store-only machine", () => {
  test("a shared preference names nothing private, a private one does, an unknown one does", () => {
    env = makeStoreEnv("o2b-store-privacy-");
    switchThisDevice();
    preference("shared", "open");
    preference("private", "secret");
    preference("shared", "marked", { visibility: "private" });
    expect(logRefsNamePrivatePage(env.vault, ["[[pref-open]]"])).toBe(false);
    expect(logRefsNamePrivatePage(env.vault, ["ret-open"])).toBe(false);
    expect(logRefsNamePrivatePage(env.vault, ["[[pref-secret]]"])).toBe(true);
    expect(logRefsNamePrivatePage(env.vault, ["pref-marked"])).toBe(true);
    expect(logRefsNamePrivatePage(env.vault, ["[[pref-nowhere]]"])).toBe(true);
    expect(isPrivatePreference(env.vault, "open")).toBe(false);
    expect(isPrivatePreference(env.vault, "nowhere")).toBe(true);
  });

  test("the legacy pages are not read", () => {
    env = makeStoreEnv("o2b-store-privacy-");
    switchThisDevice();
    preference("shared", "open");
    preference("private", "secret");
    legacyPage("open", "private");
    legacyPage("secret", null);
    expect(logRefsNamePrivatePage(env.vault, ["[[pref-open]]"])).toBe(false);
    expect(logRefsNamePrivatePage(env.vault, ["[[pref-secret]]"])).toBe(true);
  });

  test("a path to a preference page is judged by the fold, not the legacy page", () => {
    env = makeStoreEnv("o2b-store-privacy-");
    switchThisDevice();
    preference("private", "secret");
    legacyPage("secret", null);
    expect(logRefsNamePrivatePage(env.vault, ["Brain/preferences/pref-secret.md"])).toBe(true);
    expect(logRefsNamePrivatePage(env.vault, ["[[Brain/preferences/pref-secret]]"])).toBe(true);
    expect(claimSourceIsPrivate(env.vault, "[[Brain/preferences/pref-secret]]")).toBe(true);
    // A preference the fold does not hold, its page gone: private.
    expect(logRefsNamePrivatePage(env.vault, ["Brain/retired/ret-gone.md"])).toBe(true);
  });

  test("a removed preference marked private by its fields stays private", () => {
    env = makeStoreEnv("o2b-store-privacy-");
    switchThisDevice();
    preference("shared", "marked", { visibility: "private" });
    append("shared", "preference-remove", { authority: "agent", preference: "pref-marked" });
    expect(storePreferenceIdIsPrivate("pref-marked")).toBe(true);
  });

  // POSIX modes only, and root reads a 0000 file anyway.
  test.skipIf(CHMOD_CANNOT_DENY)(
    "while an events shard cannot be read every entity is private, and the read is retried",
    () => {
      env = makeStoreEnv("o2b-store-privacy-");
      switchThisDevice();
      preference("shared", "open");
      appendRecord(openStore({ root: env.storeRoot, device: "dev-b" }), {
        partition: "shared",
        stream: "events",
        kind: "note",
        agent: "test",
        body: {},
      });
      const shard = readdirSync(join(env.storeRoot, "shared", "events", "dev-b")).map((n) =>
        join(env!.storeRoot, "shared", "events", "dev-b", n),
      )[0]!;
      chmodSync(shard, 0o000);
      try {
        expect(storePreferenceIdIsPrivate("pref-open")).toBe(true);
      } finally {
        chmodSync(shard, 0o644);
      }
      // Readable again with the same size and mtime: not served from a cache.
      expect(storePreferenceIdIsPrivate("pref-open")).toBe(false);
    },
  );

  test("signals resolve through the store's signal records", () => {
    env = makeStoreEnv("o2b-store-privacy-");
    switchThisDevice();
    signal("shared", "sig-2026-11-06-open");
    signal("private", "sig-2026-11-06-secret");
    signal("shared", "sig-2026-11-06-marked", { access: "private" });
    expect(logRefsNamePrivatePage(env.vault, ["[[sig-2026-11-06-open]]"])).toBe(false);
    expect(logRefsNamePrivatePage(env.vault, ["sig-2026-11-06-secret"])).toBe(true);
    expect(logRefsNamePrivatePage(env.vault, ["[[sig-2026-11-06-marked]]"])).toBe(true);
    expect(logRefsNamePrivatePage(env.vault, ["[[sig-2026-11-06-unknown]]"])).toBe(true);
    expect(claimSourceIsPrivate(env.vault, "[[sig-2026-11-06-open]]")).toBe(false);
  });

  test("an operation verdict judges a row's references from the folds", () => {
    env = makeStoreEnv("o2b-store-privacy-");
    switchThisDevice();
    preference("shared", "open");
    const open = operationPrivacy(env.vault, { content: [{ value: { ref: "[[pref-open]]" } }] });
    const unknown = operationPrivacy(env.vault, { content: [{ value: { ref: "pref-gone" } }] });
    expect(open()).toBe(false);
    expect(unknown()).toBe(true);
  });

  test("with no readable store every preference and signal reference is private", () => {
    env = makeStoreEnv("o2b-store-privacy-");
    switchThisDevice();
    preference("shared", "open");
    signal("shared", "sig-2026-11-06-open");
    expect(judgesFromStore(env.vault)).toBe(true);
    expect(logRefsNamePrivatePage(env.vault, ["[[pref-open]]"])).toBe(false);
    // The store root is gone (unsynced, unmounted): nothing can be judged,
    // so the store judge fails closed.
    rmSync(env.storeRoot, { recursive: true, force: true });
    expect(storePreferenceIdIsPrivate("pref-open")).toBe(true);
    expect(storeSignalIdIsPrivate("sig-2026-11-06-open")).toBe(true);
    expect(storePreferenceIdIsKnownPrivate("pref-open")).toBe(true);
  });
});

test("a link names its note in a table row, and by a name with a dot in it", () => {
  env = makeStoreEnv("o2b-store-privacy-");
  mkdirSync(join(env.vault, "Notes"), { recursive: true });
  for (const name of ["hush.md", "hush.draft.md"]) {
    writeFileSync(join(env.vault, "Notes", name), "---\nvisibility: [private]\n---\n\nText.\n");
  }
  writeFileSync(join(env.vault, "Notes", "open.md"), "Text.\n");
  expect(logRefsNamePrivatePage(env.vault, ["[[hush\\|a label]]"])).toBe(true);
  expect(logRefsNamePrivatePage(env.vault, ["[[open\\|a label]]"])).toBe(false);
  expect(logRefsNamePrivatePage(env.vault, ["[[notes/hush.draft]]"])).toBe(true);
  expect(logRefsNamePrivatePage(env.vault, ["[[src/cli/main.ts:12]]"])).toBe(false);
});

test("a row is private when any link in it, however it is written, leads to a private note", () => {
  env = makeStoreEnv("o2b-store-privacy-");
  mkdirSync(join(env.vault, "Notes", "deep"), { recursive: true });
  const page = "---\nvisibility: [private]\n---\n\nText.\n";
  writeFileSync(join(env.vault, "Notes", "deep", "Cavern.md"), page);
  writeFileSync(join(env.vault, "Notes", "deep", "Meadow.md"), "Text.\n");
  const linksTo = (path: string) => [
    ...wikilinksTo(path),
    ...markdownLinksTo(path),
    `[it](obsidian://open?vault=v&file=${encodeURIComponent(path)})`,
  ];
  const judged = (link: string): ReadonlyArray<boolean> => [
    logRefsNamePrivatePage(env!.vault, [link]),
    rowNamesPrivatePage(env!.vault, { artifact: link }),
    rowNamesPrivatePage(env!.vault, { text: `read ${link} today` }),
  ];
  const hidden = linksTo("Notes/deep/Cavern");
  expect(hidden.filter((link) => judged(link).includes(false))).toEqual([]);
  const open = [
    ...linksTo("Notes/deep/Meadow"),
    "[it](nowhere.md)",
    "[it](https://a.example/b.md)",
  ];
  expect(open.filter((link) => judged(link).includes(true))).toEqual([]);
});

test("a link to a file of code reads no note, and finds one that is called so", () => {
  env = makeStoreEnv("o2b-store-privacy-");
  const { vault } = env;
  const deep = join(vault, "Notes", "deep");
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(vault, "Notes", "open.md"), "Text.\n");
  const read = spyOn(fs, "readFileSync");
  const readsNote = (link: string): boolean => {
    read.mockClear();
    expect(rowNamesPrivatePage(vault, { artifact: link }), link).toBe(false);
    return read.mock.calls.some(([path]) => String(path).endsWith("open.md"));
  };
  try {
    for (const link of [
      "[[src/cli/main.ts:12-14]]",
      "[[src/cli/main.ts]]",
      "[[src\\cli\\main.ts]]",
      "[it](src/main.ts)",
    ]) {
      expect(readsNote(link), link).toBe(false);
    }
    expect(readsNote("[[nowhere]]")).toBe(true);
  } finally {
    read.mockRestore();
  }
  for (const name of ["Node.js", "package.json"]) {
    writeFileSync(join(deep, `${name}.md`), "---\nvisibility: [private]\n---\n\nText.\n");
    for (const link of [
      ...wikilinksTo(`Notes/deep/${name}`),
      ...markdownLinksTo(`Notes/deep/${name}`),
    ]) {
      expect(rowNamesPrivatePage(vault, { text: `read ${link} today` }), link).toBe(true);
    }
  }
});

test("a link that can lead to no file names nothing, and one that cannot be asked about is private", () => {
  env = makeStoreEnv("o2b-store-privacy-");
  const { vault } = env;
  mkdirSync(join(vault, "Notes"), { recursive: true });
  writeFileSync(join(vault, "Notes", "open.md"), "Text.\n");
  for (const link of [
    "[[Notes/open.md/Part]]",
    "[it](a%00/b.md)",
    `[[a/${"x".repeat(5000)}]]`,
    `![shot](data:image/png;base64,${"iVBOR/w0KGgo".repeat(500)})`,
    `see list[at](a/b ${"and more words ".repeat(400)}`,
  ]) {
    expect(rowNamesPrivatePage(vault, { text: link }), link.slice(0, 40)).toBe(false);
    expect(logRefsNamePrivatePage(vault, [link]), link.slice(0, 40)).toBe(false);
  }
  if (CHMOD_CANNOT_DENY) return;
  symlinkSync("loop", join(vault, "loop"));
  mkdirSync(join(vault, "locked"));
  chmodSync(join(vault, "locked"), 0o000);
  try {
    for (const link of ["[it](loop/a.md)", "[it](locked/a.md)"]) {
      expect(rowNamesPrivatePage(vault, { text: link }), link).toBe(true);
    }
  } finally {
    chmodSync(join(vault, "locked"), 0o755);
  }
});

describe("with no vault", () => {
  test("a page reference cannot be judged and is private; free text names nothing", () => {
    env = makeStoreEnv("o2b-store-privacy-", { legacyTree: false, configureVault: false });
    preference("shared", "open");
    expect(rowNamesPrivatePage(null, { note: "[[Some Note]]" })).toBe(true);
    expect(rowNamesPrivatePage(null, { note: "see [it](notes/page.md)" })).toBe(true);
    expect(rowNamesPrivatePage(null, { note: "see [it](https://a.example/b.md)" })).toBe(false);
    expect(rowNamesPrivatePage(null, { note: "see [it](src/main.ts)" })).toBe(false);
    expect(rowNamesPrivatePage(null, { note: "plain words" })).toBe(false);
    expect(rowNamesPrivatePage(null, { ref: "[[pref-open]]" })).toBe(false);
    expect(claimSourceIsPrivate(null, "notes/page.md")).toBe(true);
  });
});

describe("on an unswitched machine", () => {
  test("the legacy pages still decide", () => {
    env = makeStoreEnv("o2b-store-privacy-");
    preference("private", "open");
    legacyPage("open", null);
    expect(logRefsNamePrivatePage(env.vault, ["[[pref-open]]"])).toBe(false);
    expect(logRefsNamePrivatePage(env.vault, ["[[pref-nowhere]]"])).toBe(true);
  });
});
