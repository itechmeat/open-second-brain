/**
 * A dream pass on an unswitched brain keeps every text it finds (change
 * `dream-one-brain`): a retire and a consumed signal whose name is taken
 * replace nothing, and a retire that could not be written is never
 * reported as done.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readDeviceId } from "../../src/core/config.ts";
import {
  brainDirs,
  preferencePath,
  processedSignalPath,
  retiredPath,
} from "../../src/core/brain/paths.ts";
import { runDoctor } from "../../src/core/brain/doctor/run.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../src/core/runtime/markdown-neutralize-mode.ts";
import { dream } from "../helpers/dream.ts";
import { attestationIndexStamp } from "../helpers/host-inputs.ts";
import { diagnosticHost } from "../helpers/diagnostic-host.ts";
import { searchOperations } from "../helpers/search-ports.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../helpers/platform.ts";
import { doctorRulePolicy as testRulePolicy } from "../helpers/doctor-policy.ts";

const { parsePreference, parseSignal, writePreference, writeSignal } = await openRules().groups(
  "preferences",
  "signals",
);

let root = "";
let vault = "";
let configPath = "";
let savedConfig: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "dream-kept-"));
  vault = join(root, "vault");
  configPath = join(root, "config.yaml");
  mkdirSync(vault);
  writeFileSync(configPath, `vault: ${vault}\n`);
  savedConfig = process.env["OPEN_SECOND_BRAIN_CONFIG"];
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  if (savedConfig === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = savedConfig;
  rmSync(root, { recursive: true, force: true });
});

const context = () => ({
  policy: testRulePolicy,
  platformDirsEnv: processDirsEnv(),
  readDeviceId,
  configPath,
});

const pass = (day: string) =>
  dream(vault, { ...context(), now: new Date(`${day}T20:00:00Z`), agentName: "tester" });

/** A trial rule whose deadline passed on 10 May. */
function expiredTrial(): string {
  writePreference(
    vault,
    {
      slug: "trial",
      topic: "trial",
      principle: "Trial rule",
      created_at: "2026-05-01T00:00:00Z",
      unconfirmed_until: "2026-05-10T00:00:00Z",
      status: "unconfirmed",
      evidenced_by: [],
    },
    context(),
  );
  return preferencePath(vault, "trial");
}

function signal(slug: string, principle: string, day = "2026-05-14"): string {
  return writeSignal(
    vault,
    {
      topic: "indent",
      signal: "negative",
      agent: "tester",
      principle,
      created_at: `${day}T10:00:00Z`,
      date: day,
      slug,
    },
    context(),
  ).path;
}

const logText = (): string =>
  readdirSync(brainDirs(vault).log)
    .filter((name) => name.endsWith(".md"))
    .map((name) => readFileSync(join(brainDirs(vault).log, name), "utf8"))
    .join("\n");

describe("a retire whose page exists", () => {
  test("keeps another text and takes a free name, once", () => {
    const active = expiredTrial();
    const kept = "---\nkind: brain-retired\nid: ret-trial\n---\nan earlier rule\n";
    writeFileSync(retiredPath(vault, "trial"), kept);

    const first = pass("2026-05-14");

    expect(first.retired).toEqual([{ id: "ret-trial-2", reason: "expired-unconfirmed" }]);
    expect(readFileSync(retiredPath(vault, "trial"), "utf8")).toBe(kept);
    const page = readFileSync(retiredPath(vault, "trial-2"), "utf8");
    expect(page).toContain("id: ret-trial-2");
    expect(page).toContain("Trial rule");
    expect(existsSync(active)).toBe(false);
    expect(logText()).toContain("[[ret-trial-2|Trial rule]]");
    expect(pass("2026-05-15").changed).toBe(false);
  });

  test("completes the same retire a stopped run left half done", () => {
    const active = expiredTrial();
    const before = readFileSync(active, "utf8");
    pass("2026-05-14");
    const landed = readFileSync(retiredPath(vault, "trial"), "utf8");
    // The state a stop between the two halves leaves: both pages.
    writeFileSync(active, before);

    const again = pass("2026-05-15");

    expect(again.retired).toEqual([{ id: "ret-trial", reason: "expired-unconfirmed" }]);
    expect(readFileSync(retiredPath(vault, "trial"), "utf8")).toBe(landed);
    expect(existsSync(active)).toBe(false);
    expect(existsSync(retiredPath(vault, "trial-2"))).toBe(false);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a retire that cannot be written is a warning with its reason, never a retire",
    () => {
      const active = expiredTrial();
      const folder = brainDirs(vault).retired;
      chmodSync(folder, 0o555);
      try {
        const run = pass("2026-05-14");
        expect(run.retired).toEqual([]);
        expect(run.warnings.map((w) => w.code)).toEqual(["retire-failed"]);
        expect(run.warnings[0]!.message).toContain("pref-trial");
        expect(run.warnings[0]!.message).toContain("EACCES");
        expect(existsSync(active)).toBe(true);
        expect(logText()).not.toContain("ret-trial");
      } finally {
        chmodSync(folder, 0o755);
      }
      expect(pass("2026-05-15").retired.map((r) => r.id)).toEqual(["ret-trial"]);
    },
  );
});

/** Three signals, a pass, and the first name written again the same day. */
function secondSignalOfTheDay(): string {
  for (const slug of ["a", "b", "c"]) signal(slug, "Use tabs");
  expect(pass("2026-05-14").moved_to_processed).toHaveLength(3);
  return signal("a", "Use tabs, again");
}

describe("a consumed signal whose name is taken in processed/", () => {
  test("keeps both signals, each under an id of its own", () => {
    const first = processedSignalPath(vault, "2026-05-14", "a");
    const again = secondSignalOfTheDay();
    const kept = readFileSync(first, "utf8");
    const written = readFileSync(again, "utf8");

    const run = pass("2026-05-15");

    expect(run.moved_to_processed).toEqual(["sig-2026-05-14-a-2"]);
    expect(readFileSync(first, "utf8")).toBe(kept);
    const second = processedSignalPath(vault, "2026-05-14", "a-2");
    expect(readFileSync(second, "utf8")).toBe(
      written.replace("id: sig-2026-05-14-a\n", "id: sig-2026-05-14-a-2\n"),
    );
    expect(parseSignal(second).id).toBe("sig-2026-05-14-a-2");
    expect(readdirSync(brainDirs(vault).inbox).filter((n) => n.endsWith(".md"))).toEqual([]);
    const report = runDoctor(
      vault,
      {
        ...context(),
        searchOperations,
        protectToOwner: restrictToOwner,
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      configPath,
    );
    const codes = [...report.errors, ...report.warnings].map((issue) => issue.code);
    expect(codes).not.toContain("duplicate-id");
    expect(codes).not.toContain("id-filename-mismatch");
  });

  test("a new rule cites the signal under the name it is kept by", () => {
    const taken = processedSignalPath(vault, "2026-05-16", "a");
    mkdirSync(brainDirs(vault).processed, { recursive: true });
    const other = readFileSync(signal("a", "Another device's words", "2026-05-16"), "utf8");
    rmSync(join(brainDirs(vault).inbox, "sig-2026-05-16-a.md"));
    writeFileSync(taken, other);
    for (const slug of ["a", "b", "c"]) signal(slug, "Use tabs", "2026-05-16");

    const run = pass("2026-05-16");

    expect(run.new_unconfirmed).toHaveLength(1);
    const rule = parsePreference(preferencePath(vault, run.new_unconfirmed[0]!.slice(5)));
    expect([...rule.evidenced_by].toSorted()).toEqual([
      "[[sig-2026-05-16-a-2]]",
      "[[sig-2026-05-16-b]]",
      "[[sig-2026-05-16-c]]",
    ]);
    expect(readFileSync(taken, "utf8")).toBe(other);
    for (const link of rule.evidenced_by) {
      expect(existsSync(join(brainDirs(vault).processed, `${link.slice(2, -2)}.md`))).toBe(true);
    }
  });

  test("only the id line of a renamed page changes", () => {
    const again = secondSignalOfTheDay();
    const edited = readFileSync(again, "utf8")
      .replace("---\n", "---\n# a note by hand\nextra: |\n  kept as written\n")
      .concat("\n\ntrailing text  \n\n");
    writeFileSync(again, edited);
    pass("2026-05-15");
    expect(readFileSync(processedSignalPath(vault, "2026-05-14", "a-2"), "utf8")).toBe(
      edited.replace("id: sig-2026-05-14-a\n", "id: sig-2026-05-14-a-2\n"),
    );
  });

  test.each(["  id: ", "id : "])("an id line written as %p is renamed too", (key) => {
    const again = secondSignalOfTheDay();
    // A line of the body that looks like one stays.
    const edited = `${readFileSync(again, "utf8").replace("\nid: ", `\n${key}`)}\nid: of the body\n`;
    writeFileSync(again, edited);
    expect(pass("2026-05-15").moved_to_processed).toEqual(["sig-2026-05-14-a-2"]);
    const kept = readFileSync(processedSignalPath(vault, "2026-05-14", "a-2"), "utf8");
    expect(parseSignal(processedSignalPath(vault, "2026-05-14", "a-2")).id).toBe(
      "sig-2026-05-14-a-2",
    );
    expect(kept).toContain("\nid: of the body\n");
  });

  test("a pass stopped between the new id and the new name is finished by the next", () => {
    const again = secondSignalOfTheDay();
    const first = readFileSync(processedSignalPath(vault, "2026-05-14", "a"), "utf8");
    const halfway = readFileSync(again, "utf8").replace(
      "id: sig-2026-05-14-a\n",
      "id: sig-2026-05-14-a-2\n",
    );
    writeFileSync(again, halfway);
    expect(pass("2026-05-15").moved_to_processed).toEqual(["sig-2026-05-14-a-2"]);
    expect(readFileSync(processedSignalPath(vault, "2026-05-14", "a"), "utf8")).toBe(first);
    expect(readFileSync(processedSignalPath(vault, "2026-05-14", "a-2"), "utf8")).toBe(halfway);
    expect(existsSync(again)).toBe(false);
  });

  test("a page of that name that cannot be read is kept, and the pass goes on", () => {
    // A folder under a page's name reads as no page on every platform.
    const taken = processedSignalPath(vault, "2026-05-14", "a");
    mkdirSync(taken, { recursive: true });
    for (const slug of ["a", "b", "c"]) signal(slug, "Use tabs");
    expect(pass("2026-05-14").moved_to_processed.toSorted()).toEqual([
      "sig-2026-05-14-a-2",
      "sig-2026-05-14-b",
      "sig-2026-05-14-c",
    ]);
    expect(readdirSync(taken)).toEqual([]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a page that cannot be renamed stops the pass before a rule cites the new id",
    () => {
      mkdirSync(brainDirs(vault).processed, { recursive: true });
      const taken = processedSignalPath(vault, "2026-05-16", "a");
      writeFileSync(taken, "---\nkind: brain-signal\n---\nanother text\n");
      for (const slug of ["a", "b", "c"]) signal(slug, "Use tabs", "2026-05-16");
      const inbox = brainDirs(vault).inbox;
      const before = readFileSync(join(inbox, "sig-2026-05-16-a.md"), "utf8");
      chmodSync(inbox, 0o555);
      try {
        expect(() => pass("2026-05-16")).toThrow(
          "signal sig-2026-05-16-a.md could not be renamed to sig-2026-05-16-a-2",
        );
      } finally {
        chmodSync(inbox, 0o755);
      }
      const rules = (): string[] =>
        readdirSync(brainDirs(vault).preferences).filter((name) => name.endsWith(".md"));
      expect(rules()).toEqual([]);
      expect(readFileSync(join(inbox, "sig-2026-05-16-a.md"), "utf8")).toBe(before);
      expect(pass("2026-05-16").new_unconfirmed).toHaveLength(1);
      expect(rules()).toHaveLength(1);
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "an archived signal that cannot be renamed stays in the inbox, and the pass goes on",
    () => {
      expiredTrial();
      const stale = signal("a", "Use tabs", "2026-01-01");
      const before = readFileSync(stale, "utf8");
      mkdirSync(brainDirs(vault).processed, { recursive: true });
      mkdirSync(brainDirs(vault).archived, { recursive: true });
      writeFileSync(processedSignalPath(vault, "2026-01-01", "a"), "another text\n");
      const inbox = brainDirs(vault).inbox;
      const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
      chmodSync(inbox, 0o555);
      try {
        expect(pass("2026-05-14").retired.map((r) => r.id)).toEqual(["ret-trial"]);
        expect(stderr.mock.calls.map(([text]) => String(text)).join("")).toContain(
          "signal sig-2026-01-01-a.md could not be renamed to sig-2026-01-01-a-2",
        );
      } finally {
        stderr.mockRestore();
        chmodSync(inbox, 0o755);
      }
      expect(readFileSync(stale, "utf8")).toBe(before);
      pass("2026-05-15");
      expect(readdirSync(brainDirs(vault).archived)).toEqual(["sig-2026-01-01-a-2.md"]);
    },
  );

  test.skipIf(IS_WINDOWS)("a renamed signal keeps the permissions of its file", () => {
    const again = secondSignalOfTheDay();
    chmodSync(again, 0o664);
    const umask = process.umask(0o022);
    try {
      expect(pass("2026-05-15").moved_to_processed).toEqual(["sig-2026-05-14-a-2"]);
    } finally {
      process.umask(umask);
    }
    expect(statSync(processedSignalPath(vault, "2026-05-14", "a-2")).mode & 0o777).toBe(0o664);
  });

  /** The pages directly in the inbox. */
  const inboxPages = (): string[] =>
    readdirSync(brainDirs(vault).inbox).filter((name) => name.endsWith(".md"));

  test("a name another signal takes during the rename keeps both texts", () => {
    const again = secondSignalOfTheDay();
    const before = readFileSync(again, "utf8");
    const taken = join(brainDirs(vault).inbox, "sig-2026-05-14-a-2.md");
    const open = fs.openSync;
    const race = spyOn(fs, "openSync").mockImplementation(((path, flags, mode) => {
      if (path === taken) writeFileSync(taken, "another text\n");
      return open(path, flags, mode);
    }) as typeof fs.openSync);
    try {
      expect(() => pass("2026-05-15")).toThrow("the name was taken since the scan");
    } finally {
      race.mockRestore();
    }
    expect(readFileSync(again, "utf8")).toBe(before);
    expect(readFileSync(taken, "utf8")).toBe("another text\n");
  });

  test("a claimed name another writer fills before the rename keeps both texts", () => {
    const again = secondSignalOfTheDay();
    const before = readFileSync(again, "utf8");
    const claimed = join(brainDirs(vault).inbox, "sig-2026-05-14-a-2.md");
    const rename = fs.renameSync;
    const race = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      rename(from, to);
      // The new id was just written: the rename onto the claim comes next.
      if (to === again && !existsSync(claimed)) throw new Error("the name was not claimed");
      if (to === again) writeFileSync(claimed, "another text\n");
    });
    try {
      expect(() => pass("2026-05-15")).toThrow("the name was taken since the scan");
    } finally {
      race.mockRestore();
    }
    expect(readFileSync(again, "utf8")).toBe(before);
    expect(readFileSync(claimed, "utf8")).toBe("another text\n");
  });

  test("a page replaced between its new id and its new name stays, and no id is cited for it", () => {
    const again = secondSignalOfTheDay();
    const claimed = join(brainDirs(vault).inbox, "sig-2026-05-14-a-2.md");
    const edited = readFileSync(again, "utf8").replace("tester", "somebody else");
    const rename = fs.renameSync;
    const race = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      rename(from, to);
      // An editor or a sync client puts its own version there right after.
      if (to === again) writeFileSync(again, edited);
    });
    try {
      // The whole message: nothing was left to restore, so no failed restore is reported.
      expect(() => pass("2026-05-15")).toThrow(/: the page changed while it was renamed$/);
    } finally {
      race.mockRestore();
    }
    const { preferences } = brainDirs(vault);
    const rules = readdirSync(preferences).filter((name) => name.endsWith(".md"));
    expect(rules).not.toEqual([]);
    for (const rule of rules) {
      expect(readFileSync(join(preferences, rule), "utf8")).not.toContain("sig-2026-05-14-a-2");
    }
    expect(readFileSync(again, "utf8")).toBe(edited);
    expect(existsSync(claimed)).toBe(false);
    expect(pass("2026-05-15").moved_to_processed).toEqual(["sig-2026-05-14-a-2"]);
    expect(readFileSync(processedSignalPath(vault, "2026-05-14", "a-2"), "utf8")).toContain(
      "somebody else",
    );
  });

  test.each([
    ["is still empty", undefined],
    ["was filled by another writer", "another text\n"],
  ])("a failed rename restores the page when its claimed name %s", (_state, other) => {
    const again = secondSignalOfTheDay();
    const before = readFileSync(again, "utf8");
    const claimed = join(brainDirs(vault).inbox, "sig-2026-05-14-a-2.md");
    const rename = fs.renameSync;
    const failing = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (to !== claimed) return rename(from, to);
      if (other !== undefined) writeFileSync(claimed, other);
      throw Object.assign(new Error("no rename"), { code: "EIO" });
    });
    try {
      expect(() => pass("2026-05-15")).toThrow("could not be renamed to sig-2026-05-14-a-2");
    } finally {
      failing.mockRestore();
    }
    expect(readFileSync(again, "utf8")).toBe(before);
    expect(existsSync(claimed) ? readFileSync(claimed, "utf8") : undefined).toBe(other);
    if (other !== undefined) return;
    expect(pass("2026-05-15").moved_to_processed).toEqual(["sig-2026-05-14-a-2"]);
    expect(inboxPages()).toEqual([]);
  });

  test("a claimed name that cannot be removed does not keep the page from being restored", () => {
    const again = secondSignalOfTheDay();
    const before = readFileSync(again, "utf8");
    const claimed = join(brainDirs(vault).inbox, "sig-2026-05-14-a-2.md");
    const { renameSync: rename, unlinkSync: unlink } = fs;
    const refuse = (what: string) => {
      throw Object.assign(new Error(`no ${what}`), { code: "EIO" });
    };
    const renaming = spyOn(fs, "renameSync").mockImplementation((from, to) =>
      to === claimed ? refuse("rename") : rename(from, to),
    );
    const unlinking = spyOn(fs, "unlinkSync").mockImplementation((path) =>
      path === claimed ? refuse("unlink") : unlink(path),
    );
    try {
      expect(() => pass("2026-05-15")).toThrow(
        "no rename; the rename could not be rolled back: no unlink",
      );
    } finally {
      renaming.mockRestore();
      unlinking.mockRestore();
    }
    expect(readFileSync(again, "utf8")).toBe(before);
  });

  test("the same page twice is one signal and keeps its name", () => {
    const again = secondSignalOfTheDay();
    writeFileSync(again, readFileSync(processedSignalPath(vault, "2026-05-14", "a"), "utf8"));
    expect(pass("2026-05-15").moved_to_processed).toEqual(["sig-2026-05-14-a"]);
    expect(existsSync(processedSignalPath(vault, "2026-05-14", "a-2"))).toBe(false);
  });
});
