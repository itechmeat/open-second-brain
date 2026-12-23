/**
 * `readableAtContextReach` binds the visibility rule and the gated
 * ownership rule to one request. It answers for vault files the caller
 * names as a source, so a page withheld at the caller's reach must read
 * as unreadable here exactly as it does on every read surface.
 */

import { beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

import { brainConfigPath } from "../../src/core/brain/paths.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import {
  readableAtContextReach,
  recordedRefShown,
  recordedSources,
  sourceReach,
} from "../../src/mcp/brain/reach-readable.ts";
import { requestRefView, sourceRefShown } from "../../src/mcp/brain/reach-events.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../helpers/platform.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";
import { codePointsMatching } from "../helpers/unicode-samples.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
pinHome("o2b-reach-readable-home-");

let vault: string;

beforeEach(() => {
  vault = mkTemp("o2b-reach-readable-vault-");
  mkdirSync(join(vault, "Notes"), { recursive: true });
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeFileSync(join(vault, "Notes", "open.md"), "---\ntitle: open\n---\nbody\n");
  writeFileSync(join(vault, "Notes", "secret.md"), "---\nvisibility: private\n---\nbody\n");
  writeFileSync(join(vault, "Notes", "theirs.md"), "---\nowner: other-agent\n---\nbody\n");
});

function ctx(reach: ServerContext["reach"], agentName = "me-agent"): ServerContext {
  return {
    protectToOwner: restrictToOwner,
    vault,
    configPath: null,
    repoRoot: null,
    agentName,
    ...(reach ? { reach } : {}),
  };
}

/** A public page in a fresh directory beside the vault, and its path from the vault. */
function outside(): { dir: string; rel: string } {
  const dir = mkTemp("o2b-reach-readable-outside-");
  const rel = join("..", basename(dir), "sibling.md");
  writeFileSync(join(dir, "sibling.md"), "---\ntitle: sibling\n---\nbody\n");
  return { dir, rel };
}

function setOwnerGate(mode: string): void {
  writeFileSync(
    brainConfigPath(vault),
    `schema_version: 1\nintegrity:\n  owner_scope_delivery: ${mode}\n`,
  );
}

describe("readableAtContextReach", () => {
  test("a private page is unreadable at remote reach and readable at local reach", () => {
    expect(readableAtContextReach(ctx(TRANSPORT_REACH.remote))("Notes/secret.md")).toBe(false);
    expect(readableAtContextReach(ctx(TRANSPORT_REACH.local))("Notes/secret.md")).toBe(true);
    expect(readableAtContextReach(ctx(TRANSPORT_REACH.remote))("Notes/open.md")).toBe(true);
  });

  test("a context with no minted reach answers as remote", () => {
    expect(readableAtContextReach(ctx(undefined))("Notes/secret.md")).toBe(false);
  });

  test("another owner's page is unreadable only when the ownership gate fails closed", () => {
    expect(readableAtContextReach(ctx(TRANSPORT_REACH.local))("Notes/theirs.md")).toBe(true);
    setOwnerGate("warn");
    expect(readableAtContextReach(ctx(TRANSPORT_REACH.local))("Notes/theirs.md")).toBe(true);
    setOwnerGate("fail");
    expect(readableAtContextReach(ctx(TRANSPORT_REACH.local))("Notes/theirs.md")).toBe(false);
    expect(
      readableAtContextReach(ctx(TRANSPORT_REACH.local, "other-agent"))("Notes/theirs.md"),
    ).toBe(true);
  });

  describe("a path that leaves the vault", () => {
    test("a public page beside the vault is not readable at remote reach", () => {
      const { rel } = outside();
      expect(readableAtContextReach(ctx(TRANSPORT_REACH.remote))(rel)).toBe(false);
    });

    test("an absolute path outside the vault is not readable at remote reach", () => {
      const { dir } = outside();
      expect(readableAtContextReach(ctx(TRANSPORT_REACH.remote))(join(dir, "sibling.md"))).toBe(
        false,
      );
    });

    test.skipIf(IS_WINDOWS)("a FIFO outside the vault is answered without reading it", () => {
      const dir = mkTemp("o2b-reach-readable-fifo-");
      const made = spawnSync("mkfifo", [join(dir, "pipe.md")]);
      expect(made.status).toBe(0);
      const rel = join("..", basename(dir), "pipe.md");
      // Before the containment check this read blocked the process for good.
      expect(readableAtContextReach(ctx(TRANSPORT_REACH.remote))(rel)).toBe(false);
    });
  });
});

/**
 * What may be put around a name: marks, characters nobody sees (a space of no
 * width, a tag, a variation selector, a joiner, a filler that counts as a letter),
 * a control character, a picture and a mark that joins the character before it.
 */
const PADDING = [
  ".",
  "-",
  "*",
  "\u200b",
  "\u00ad",
  "\u{e0020}",
  "\ufe0f",
  "\u034f",
  // A letter by its class that nobody sees.
  ...codePointsMatching(/(?=\p{L})\p{Default_Ignorable_Code_Point}/u, 1),
  "\u0001",
  "\u{1f600}",
  "\u0336",
  "\ue000",
];

describe("recordedRefShown", () => {
  const shownAt = (reach: ServerContext["reach"]): ((ref: string) => boolean) => {
    const context = ctx(reach);
    return recordedRefShown(
      vault,
      readableAtContextReach(context),
      requestRefView(context),
      sourceReach(context),
    );
  };

  test("a source outside the vault is looked at once, however often it is named", () => {
    const source = join(outside().dir, "sibling.md");
    const shown = shownAt(TRANSPORT_REACH.remote);
    const looks = spyOn(realpathSync, "native");
    try {
      expect(shown(source)).toBe(true);
      const first = looks.mock.calls.length;
      expect(first).toBeGreaterThan(0);
      for (let i = 0; i < 5; i += 1) expect(shown(source)).toBe(true);
      expect(looks.mock.calls.length).toBe(first);
    } finally {
      looks.mockRestore();
    }
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a source no one can look at is withheld below local reach",
    () => {
      const { dir } = outside();
      const shut = join(dir, "shut");
      mkdirSync(shut);
      symlinkSync(vault, join(shut, "alias"));
      const source = join(shut, "alias", "Notes", "secret.md");
      chmodSync(shut, 0);
      try {
        expect(shownAt(TRANSPORT_REACH.remote)(source)).toBe(false);
        expect(shownAt(TRANSPORT_REACH.remote)(`[[${source}]]`)).toBe(false);
        expect(shownAt(TRANSPORT_REACH.local)(source)).toBe(true);
        expect(shownAt(TRANSPORT_REACH.remote)(join(dir, "sibling.md"))).toBe(true);
        expect(shownAt(TRANSPORT_REACH.remote)(join(dir, "gone.md"))).toBe(true);
      } finally {
        chmodSync(shut, 0o700);
      }
    },
  );

  test.skipIf(IS_WINDOWS)(
    "a link that turns on itself is withheld, one that leads nowhere is not",
    () => {
      const { dir } = outside();
      symlinkSync(join(dir, "loop"), join(dir, "loop"));
      symlinkSync(join(dir, "nowhere"), join(dir, "dangling"));
      const shown = shownAt(TRANSPORT_REACH.remote);
      expect(shown(join(dir, "loop", "page.md"))).toBe(false);
      expect(shown(join(dir, "dangling", "page.md"))).toBe(true);
    },
  );

  test("a source that is gone is withheld below local reach alone", () => {
    for (const source of ["Notes/gone.md", "[[gone]]", "pref-gone"]) {
      expect([source, shownAt(TRANSPORT_REACH.remote)(source)]).toEqual([source, false]);
      expect([source, shownAt(TRANSPORT_REACH.local)(source)]).toEqual([source, true]);
    }
    expect(shownAt(undefined)("Notes/gone.md")).toBe(false);
  });

  test("a source longer than a path is not looked up at any reach that withholds", () => {
    const words = "word ".repeat(1000);
    const named = `Notes/open.md ${words}`;
    // A reader of everything has nothing withheld from it.
    expect(shownAt(TRANSPORT_REACH.local)(named)).toBe(true);
    expect(shownAt(TRANSPORT_REACH.remote)(named)).toBe(false);
    setOwnerGate("fail");
    expect(shownAt(TRANSPORT_REACH.local)(named)).toBe(false);
    const context = ctx(TRANSPORT_REACH.remote);
    const { spelledShown } = recordedSources(
      vault,
      readableAtContextReach(context),
      requestRefView(context),
      sourceReach(context),
    );
    expect(spelledShown(named)).toBe(false);
    // A name padded to that length is still a name, whatever pads it.
    for (const pad of PADDING) {
      const padded = `${pad.repeat(5000)}theirs${pad.repeat(5000)}`;
      expect([pad, shownAt(TRANSPORT_REACH.local)(padded)]).toEqual([pad, false]);
      expect([pad, spelledShown(padded)]).toEqual([pad, false]);
    }
    for (const nothing of [
      words,
      `https://example.com/?q=${"a".repeat(5000)}`,
      // A line of marks, and a text that is short once they are gone.
      "-".repeat(5000),
      "- ".repeat(2500),
      `${"a".repeat(4090)}${".".repeat(10)}`,
      `${".".repeat(5000)}plain`,
    ]) {
      expect(shownAt(TRANSPORT_REACH.local)(nothing)).toBe(true);
      expect(spelledShown(nothing)).toBe(true);
    }
  });

  test("a private name is withheld whatever stands around it, at any length", () => {
    for (const name of ["C++", "plan \u{1f525}", "\u2605"]) {
      writeFileSync(join(vault, "Notes", `${name}.md`), "---\nvisibility: private\n---\nbody\n");
    }
    const shown = shownAt(TRANSPORT_REACH.remote);
    for (const pad of PADDING) {
      for (const name of ["secret", "Notes/secret", "C++", "plan \u{1f525}", "\u2605"]) {
        for (const times of [3, 1500, 5000]) {
          const source = `${pad.repeat(times)}${name}${pad.repeat(times)}`;
          expect([pad, name, times, shown(source)]).toEqual([pad, name, times, false]);
        }
      }
    }
    // What only shares its letters with such a name, or is no more than marks, is not it.
    for (const other of ["C", "C#", "plan", "a plan", "secret too", "---", "\u{1f525}", "\u2606"]) {
      expect([other, shown(other)]).toEqual([other, true]);
    }
    for (const open of PADDING.map((pad) => `${pad.repeat(3)}open${pad.repeat(3)}`)) {
      expect([open, shown(open)]).toEqual([open, true]);
    }
  });

  test("padding with slashes or with marks of the last letter leaves a private name withheld", () => {
    for (const name of ["C++", "\u2605", "caf\u00e9", "(draft) x"]) {
      writeFileSync(join(vault, "Notes", `${name}.md`), "---\nvisibility: private\n---\nbody\n");
    }
    const shown = shownAt(TRANSPORT_REACH.remote);
    for (const name of ["secret", "C++", "\u2605", "caf\u00e9", "cafe\u0301", "(draft) x"]) {
      for (const [before, after] of [
        ["...//", "//..."],
        ["-/-", "-/-"],
        ["- / ", " / -"],
        ["", "\u0308\u0301"],
        ["", "\u0316\u0301"],
        ["-".repeat(5000), `${"\u0301\u0316".repeat(2500)}`],
        [".../".repeat(1500), "/...".repeat(1500)],
      ] as const) {
        const source = `${before}${name}${after}`;
        expect([name, before.length, after, shown(source)]).toEqual([
          name,
          before.length,
          after,
          false,
        ]);
      }
    }
    for (const open of [".../C/...", ".../open/...", "-/-\u2606-/-", "(draft) x\u0308"]) {
      expect([open, shown(open)]).toEqual([open, true]);
    }
  });

  test("a long run of combining marks is judged without normalising it", () => {
    const longest: number[] = [];
    const { normalize } = String.prototype;
    const spy = spyOn(String.prototype, "normalize").mockImplementation(function (
      this: string,
      form?: string,
    ) {
      longest.push(this.length);
      return normalize.call(this, form);
    });
    try {
      const shown = shownAt(TRANSPORT_REACH.remote);
      const marks = "\u0301\u0316".repeat(50_000);
      for (const source of [`a${marks}`, `${marks}a`, marks]) {
        expect(shown(source)).toBe(true);
      }
      expect(shown(`a${marks}a`)).toBe(true);
      // The form of a path, too long to be looked at.
      expect(shown(`a/${marks}/a`)).toBe(false);
      expect(shown(`secret${marks}`)).toBe(false);
      expect(shown(`${marks}/secret/${marks}`)).toBe(false);
    } finally {
      spy.mockRestore();
    }
    expect(longest.length).toBeGreaterThan(0);
    // The longest source that is looked at, by the work it takes and not by a clock.
    expect(Math.max(...longest)).toBeLessThanOrEqual(4096);
  });

  test("the links of the sources of one request are bounded, a source with one link is not", () => {
    setOwnerGate("fail");
    const shown = shownAt(TRANSPORT_REACH.local);
    const full = Array.from({ length: 200 }, (_, n) => `${n} ${"[[open]]".repeat(500)}`);
    const answers = full.map(shown);
    const kept = answers.indexOf(false);
    expect(kept).toBeGreaterThan(10);
    expect(answers.slice(kept)).toEqual(answers.slice(kept).map(() => false));
    // Asked again, each has the answer it had.
    expect(full.map(shown)).toEqual(answers);
    for (const source of ["Notes/open.md", "[[open]]", "see [[open]]"]) {
      expect([source, shown(source)]).toEqual([source, true]);
    }
    expect(shown("Notes/theirs.md")).toBe(false);
  });

  test("a signal that moved is another owner's at local reach too", () => {
    const moved = join(vault, "Brain", "inbox", "processed");
    mkdirSync(moved, { recursive: true });
    writeFileSync(join(moved, "sig-theirs.md"), "---\nowner: other-agent\n---\nText.\n");
    expect(shownAt(TRANSPORT_REACH.local)("Brain/inbox/sig-theirs.md")).toBe(true);
    setOwnerGate("fail");
    expect(shownAt(TRANSPORT_REACH.local)("Brain/inbox/sig-theirs.md")).toBe(false);
  });

  test("an operation that is missing is refused by name, not taken for a withheld page", () => {
    mkdirSync(join(vault, "Brain", "retired"), { recursive: true });
    writeFileSync(join(vault, "Brain", "retired", "ret-tabs.md"), "Text.\n");
    const refs = {
      visible: (ref: unknown): boolean => {
        if (String(ref).startsWith("Brain/")) throw new MissingOperationError("visible");
        return true;
      },
    };
    const reach = { belowLocal: true, vaultless: false };
    const shown = recordedRefShown(vault, () => true, refs, reach);
    expect(() => shown("[[pref-tabs]]")).toThrow(MissingOperationError);
  });

  test("a log page is withheld through another name of the vault when its folder is a link", () => {
    const { dir } = outside();
    const log = join(vault, "Brain", "log");
    mkdirSync(log);
    writeFileSync(join(log, "2026-06-01.md"), "Text.\n");
    renameSync(log, join(vault, "Notes", "log"));
    symlinkSync(join(vault, "Notes", "log"), log, "junction");
    symlinkSync(vault, join(dir, "alias"), "junction");
    const shown = shownAt(TRANSPORT_REACH.remote);
    expect(shown("Brain/log/2026-06-01.md")).toBe(false);
    expect(shown(join(dir, "alias", "Brain", "log", "2026-06-01.md"))).toBe(false);
    expect(shown(join(dir, "alias", "Notes", "open.md"))).toBe(true);
  });

  test("a link into the log is judged as the log, in every spelling", () => {
    mkdirSync(join(vault, "Brain", "log"));
    writeFileSync(join(vault, "Brain", "log", "2026-06-01.md"), "Text.\n");
    symlinkSync(join(vault, "Brain", "log"), join(vault, "Diary"), "junction");
    const shown = shownAt(TRANSPORT_REACH.remote);
    for (const page of ["Diary/2026-06-01.md", "Diary/2026-06-01", "./Diary/2026-06-01.md"]) {
      expect([page, shown(page), shown(`[[${page}]]`)]).toEqual([page, false, false]);
    }
    expect(shown("[[Notes/open.md]]")).toBe(true);
  });

  test("a retired rule is found by a dotted path when the folder of the rules is a link", () => {
    mkdirSync(join(vault, "Notes", "rules"));
    symlinkSync(join(vault, "Notes", "rules"), join(vault, "Brain", "preferences"), "junction");
    mkdirSync(join(vault, "Brain", "retired"));
    const page = (visibility: string): string =>
      `---\nkind: brain-retired\nid: ret-closed\nvisibility: [${visibility}]\n---\nText.\n`;
    const retired = join(vault, "Brain", "retired", "ret-closed.md");
    const answers = (): boolean[] => {
      const shown = sourceRefShown(ctx(TRANSPORT_REACH.remote));
      return ["", "./", "Notes/../"].map((dots) =>
        shown(`${dots}Brain/preferences/pref-closed.md`),
      );
    };
    writeFileSync(retired, page("public"));
    expect(answers()).toEqual([true, true, true]);
    writeFileSync(retired, page("private"));
    expect(answers()).toEqual([false, false, false]);
  });
});
