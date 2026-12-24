/**
 * What the machine already has, asserted rather than assumed.
 *
 * `RUNTIME_FACTS` is a declaration file: nine rows of things this build
 * claims to know about the runtimes it installs into. A declaration that
 * nothing checks is a comment, so this file checks the three properties
 * the rows are read for.
 *
 * 1. `unknown` is not `unbounded`. A row whose ceiling was never checked
 *    carries a reason and can never be read as "no limit" - that collapse
 *    is the fail-open profile selection the whole unit exists to prevent.
 * 2. Every cross-reference resolves: a declared tool profile is a real
 *    `TOOL_SURFACE_PROFILES` key, a declared session adapter is a real
 *    `SESSION_ADAPTER_ID` member. Both are held by a test rather than by
 *    the type system on purpose - the module is a LEAF, and importing the
 *    MCP profile table into it would close the cycle the architecture
 *    ratchet gates.
 * 3. Root derivation is pure. The roots are functions of an injected home
 *    and an injected environment map, exactly as `InstallEnv` already is,
 *    so a caller can ask where opencode's spool would be on a machine
 *    that is not this one. A `homedir()` call inside the module would
 *    make that unanswerable, so the last block reads the source and
 *    refuses it by name.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

import { IS_WINDOWS } from "../../helpers/platform.ts";
import { isSessionAdapterId, SESSION_ADAPTER_ID } from "../../../src/core/paths/index.ts";
import {
  INSTALL_TARGET_ID,
  INSTALL_TARGET_IDS,
  isInstallTargetId,
} from "../../../src/core/paths/index.ts";
import {
  isToolCeilingKind,
  resolveSessionRoots,
  runtimeFactsFor,
  RUNTIME_FACTS,
  SESSION_RUNTIME_ID,
  resolveSessionRootsFor,
  TOOL_CEILING_KIND,
  TOOL_CEILING_KINDS,
  type HostContext,
  type RuntimeFacts,
} from "../../../src/core/runtime/host-facts.ts";
import { TOOL_SURFACE_PROFILES } from "../../../src/mcp/profiles.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const MODULE_PATH = join(REPO_ROOT, "src", "core", "runtime", "host-facts.ts");

/** Strings shaped like plausible drift, not like obvious garbage. */
const NON_MEMBERS: ReadonlyArray<unknown> = Object.freeze([
  "",
  " ",
  "Cursor",
  "copilot",
  "Codex",
  null,
  undefined,
  42,
  {},
]);

/** Two unrelated hosts, so a derivation that ignores its input is visible. */
const ONE: HostContext = Object.freeze({
  home: "/home/one",
  platform: "linux",
  env: Object.freeze({}),
});
const TWO: HostContext = Object.freeze({
  home: "/home/two",
  platform: "linux",
  env: Object.freeze({
    GROK_HOME: "/home/two/grok-elsewhere",
    XDG_DATA_HOME: "/home/two/xdg-data",
  }),
});

const ROWS = Object.values(RUNTIME_FACTS);

/**
 * The bar a citation clears, taken from the sibling census in
 * `tests/core/architecture/state-surface-census.test.ts`.
 *
 * Every check below used to be `.trim() !== ""`, which `reason: "TODO"`
 * and `source: "for now"` both pass. That is not a pedantic gap here: the
 * `unknown` reason is the field the fail-open prevention rests on - it is
 * what `second_brain_capabilities` repeats to say WHY no profile was
 * selected - and a placeholder in it reaches the operator as the silence
 * this whole file exists to end.
 */
const MIN_CITATION_LENGTH = 80;
const LAZY_CITATION = /\bTODO\b|\bTBD\b|\bfor now\b|\blater\b|\bn\/a\b/i;

/** Why `text` is not a citation, or `null` when it is one. */
function citationDefect(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length < MIN_CITATION_LENGTH) {
    return `${trimmed.length} chars, under the ${MIN_CITATION_LENGTH} a citation needs`;
  }
  if (LAZY_CITATION.test(trimmed)) return "a placeholder, not an argument";
  return null;
}

describe("the install-target vocabulary", () => {
  test("the guard accepts every declared member", () => {
    const rejected = INSTALL_TARGET_IDS.filter((id) => !isInstallTargetId(id));
    expect(rejected.join(",")).toBe("");
  });

  test("the guard rejects non-members and non-strings", () => {
    const accepted = NON_MEMBERS.filter((value) => isInstallTargetId(value)).map((value) =>
      JSON.stringify(value),
    );
    expect(accepted.join(",")).toBe("");
  });

  test("the members list and the values object agree", () => {
    expect([...INSTALL_TARGET_IDS].toSorted()).toEqual(Object.values(INSTALL_TARGET_ID).toSorted());
  });

  test("codex is a member now that its adapter ships", () => {
    // The vocabulary is what `--target` is validated against, so a member
    // is only allowed to exist once the registry can find an adapter for
    // it - `tests/core/architecture/host-facts-census.test.ts` holds the
    // two populations equal. Codex was the standing example of the rule
    // while it had no adapter; it is now the example of the rule met.
    expect(isInstallTargetId("codex")).toBe(true);
    expect(runtimeFactsFor(INSTALL_TARGET_ID.codex).sessionAdapter).toBe(SESSION_ADAPTER_ID.codex);
  });
});

describe("the tool-ceiling vocabulary", () => {
  test("it has exactly three members", () => {
    expect([...TOOL_CEILING_KINDS].toSorted()).toEqual(["declared", "unbounded", "unknown"]);
  });

  test("the guard accepts every member and rejects everything else", () => {
    const wrong = [
      ...TOOL_CEILING_KINDS.filter((kind) => !isToolCeilingKind(kind)),
      ...NON_MEMBERS.filter((value) => isToolCeilingKind(value)).map((value) =>
        JSON.stringify(value),
      ),
    ];
    expect(wrong.join(",")).toBe("");
  });

  test("an unknown ceiling carries a reason and nothing that reads as a limit", () => {
    const silent: string[] = [];
    for (const row of ROWS) {
      if (row.toolCeiling.kind !== TOOL_CEILING_KIND.unknown) continue;
      const defect = citationDefect(row.toolCeiling.reason);
      if (defect !== null) silent.push(`${row.target}: ${defect}`);
      if ("maxTools" in row.toolCeiling) silent.push(`${row.target} carries maxTools`);
    }
    expect(silent.join("\n")).toBe("");
  });

  test("a declared ceiling carries a positive integer and cites where it is published", () => {
    const defects: string[] = [];
    for (const row of ROWS) {
      if (row.toolCeiling.kind !== TOOL_CEILING_KIND.declared) continue;
      const { maxTools, source } = row.toolCeiling;
      if (!Number.isSafeInteger(maxTools) || maxTools <= 0) {
        defects.push(`${row.target}: maxTools ${maxTools}`);
      }
      const defect = citationDefect(source);
      if (defect !== null) defects.push(`${row.target}: source is ${defect}`);
    }
    expect(defects.join("\n")).toBe("");
  });

  test("no row ships an unbounded ceiling today, and that is on purpose", () => {
    // Stated as an equality rather than left implicit. The filter in the
    // case below is empty over the live population, so without this line
    // that case reads as coverage when it is really a guard held in
    // reserve. The day a host publishes "no limit", this assertion is what
    // fails first and sends the author to the one below.
    const unbounded = ROWS.filter(
      (row) => row.toolCeiling.kind === TOOL_CEILING_KIND.unbounded,
    ).map((row) => row.target);
    expect(unbounded.join(",")).toBe("");
  });

  test("an unbounded ceiling cites where the absence of a limit is published", () => {
    // Run against a SYNTHETIC row, because no live row uses the member.
    // The predicate is the same one applied to the live population, so
    // the guard is proven to bite before it has anything to bite on -
    // otherwise the first host to declare `unbounded` would be checked by
    // an assertion nobody had ever seen fail.
    const sourceless = (rows: ReadonlyArray<RuntimeFacts>): ReadonlyArray<string> =>
      rows
        .filter(
          (row) =>
            row.toolCeiling.kind === TOOL_CEILING_KIND.unbounded &&
            citationDefect(row.toolCeiling.source) !== null,
        )
        .map((row) => row.target);

    const base = runtimeFactsFor(INSTALL_TARGET_ID.kiro);
    const silent: RuntimeFacts = {
      ...base,
      toolCeiling: { kind: TOOL_CEILING_KIND.unbounded, source: "  " },
    };
    // Long enough to be a citation but still a placeholder: the length
    // floor alone would let this one through.
    const lazy: RuntimeFacts = {
      ...base,
      toolCeiling: {
        kind: TOOL_CEILING_KIND.unbounded,
        source:
          "no limit is documented anywhere this build could find, so treat the surface as " +
          "unbounded for now",
      },
    };
    const sourced: RuntimeFacts = {
      ...base,
      toolCeiling: {
        kind: TOOL_CEILING_KIND.unbounded,
        source:
          "the host's own MCP documentation states that it applies no per-workspace tool limit " +
          "and forwards every registered server's whole surface to the model",
      },
    };
    expect(sourceless([silent]).join(",")).toBe(base.target);
    expect(sourceless([lazy]).join(",")).toBe(base.target);
    expect(sourceless([sourced]).join(",")).toBe("");
    expect(sourceless(ROWS).join(",")).toBe("");
  });

  test("cursor carries the published 40-tool workspace limit", () => {
    const ceiling = runtimeFactsFor(INSTALL_TARGET_ID.cursor).toolCeiling;
    expect(ceiling.kind).toBe(TOOL_CEILING_KIND.declared);
    expect(ceiling.kind === TOOL_CEILING_KIND.declared ? ceiling.maxTools : 0).toBe(40);
  });
});

describe("every row's cross-references resolve", () => {
  test("a declared tool profile is a real TOOL_SURFACE_PROFILES key", () => {
    const dangling = ROWS.filter(
      (row) => row.toolProfile !== null && TOOL_SURFACE_PROFILES[row.toolProfile] === undefined,
    ).map((row) => `${row.target}: ${row.toolProfile}`);
    expect(dangling.join("\n")).toBe("");
  });

  test("a declared session adapter is a real SESSION_ADAPTER_ID member", () => {
    const dangling = ROWS.filter(
      (row) => row.sessionAdapter !== null && !isSessionAdapterId(row.sessionAdapter),
    ).map((row) => `${row.target}: ${row.sessionAdapter}`);
    expect(dangling.join("\n")).toBe("");
  });

  test("every row is keyed by its own target id", () => {
    const mismatched = Object.entries(RUNTIME_FACTS)
      .filter(([key, row]) => key !== row.target)
      .map(([key, row]) => `${key} -> ${row.target}`);
    expect(mismatched.join("\n")).toBe("");
  });

  test("every row carries a label", () => {
    expect(ROWS.filter((row) => row.label.trim() === "").map((row) => row.target)).toEqual([]);
  });

  test("cursor declares the catalog profile and no session adapter", () => {
    // Cursor's transcripts live in a `state.vscdb` SQLite file and no
    // session adapter reads that format, so the row says `null` rather
    // than naming an adapter that would fail on the first file.
    const cursor = runtimeFactsFor(INSTALL_TARGET_ID.cursor);
    expect(`${cursor.toolProfile} ${cursor.sessionAdapter}`).toBe("catalog null");
  });

  test("grok and opencode name the adapters that actually parse their logs", () => {
    expect(runtimeFactsFor(INSTALL_TARGET_ID.grok).sessionAdapter).toBe(SESSION_ADAPTER_ID.grok);
    expect(runtimeFactsFor(INSTALL_TARGET_ID.opencode).sessionAdapter).toBe(
      SESSION_ADAPTER_ID.opencode,
    );
  });
});

describe("session roots", () => {
  test("every root names a glob and the format its files are in", () => {
    const defects: string[] = [];
    for (const row of ROWS) {
      for (const root of row.sessionRoots) {
        if (root.id.trim() === "") defects.push(`${row.target}: a root with no id`);
        if (root.glob.trim() === "") defects.push(`${row.target}/${root.id}: no glob`);
        if (root.format.trim() === "") defects.push(`${row.target}/${root.id}: no format`);
        if (root.adapter !== null && !isSessionAdapterId(root.adapter)) {
          defects.push(`${row.target}/${root.id}: adapter ${root.adapter}`);
        }
      }
    }
    expect(defects.join("\n")).toBe("");
  });

  test("root ids are unique within a row", () => {
    const duplicated: string[] = [];
    for (const row of ROWS) {
      const seen = new Set<string>();
      for (const root of row.sessionRoots) {
        if (seen.has(root.id)) duplicated.push(`${row.target}: ${root.id}`);
        seen.add(root.id);
      }
    }
    expect(duplicated.join("\n")).toBe("");
  });

  test("a row with no session adapter and no non-adapter format declares no roots", () => {
    // aider, pi, copilot-cli, gemini-cli, kiro and generic store no
    // transcripts this build can name. An empty list is the stated answer;
    // a root pointing at a directory that never exists would make
    // discovery report a miss instead of an absence.
    //
    // DERIVED from the predicate the title states, not hand-listed. The
    // list was `[aider, pi, generic]` while the predicate held for twice
    // that many rows, so inventing a root for `kiro` changed nothing here
    // - the very drift this case is the guard against.
    const quiet = INSTALL_TARGET_IDS.filter(
      (target) =>
        runtimeFactsFor(target).sessionAdapter === null &&
        runtimeFactsFor(target).sessionRuntime === null,
    );
    // Both sides non-empty, or the filter is doing the asserting.
    expect(`quiet ${quiet.length > 0}, loud ${quiet.length < INSTALL_TARGET_IDS.length}`).toBe(
      "quiet true, loud true",
    );
    const noisy = quiet.filter(
      (target) =>
        runtimeFactsFor(target).sessionRoots.length > 0 ||
        resolveSessionRoots(target, ONE).length > 0,
    );
    expect(noisy.join(",")).toBe("");
  });

  test("derivation is a pure function of the injected home and environment", () => {
    const first = ROWS.map((row) => resolveSessionRoots(row.target, ONE));
    const again = ROWS.map((row) => resolveSessionRoots(row.target, ONE));
    expect(JSON.stringify(again)).toBe(JSON.stringify(first));
  });

  test("derivation does not read the real process environment", () => {
    const key = "GROK_HOME";
    const saved = process.env[key];
    process.env[key] = "/tmp/host-facts-must-not-read-this";
    try {
      const roots = resolveSessionRoots(INSTALL_TARGET_ID.grok, ONE);
      expect(roots.map((root) => root.path).join("\n")).not.toContain(
        "host-facts-must-not-read-this",
      );
    } finally {
      if (saved === undefined) delete process.env[key];
      else process.env[key] = saved;
    }
  });

  test("a different home and environment give different roots", () => {
    const one = resolveSessionRoots(INSTALL_TARGET_ID.grok, ONE);
    const two = resolveSessionRoots(INSTALL_TARGET_ID.grok, TWO);
    expect(one.map((root) => root.path)).toEqual([join("/home/one", ".grok", "sessions")]);
    expect(two.map((root) => root.path)).toEqual([join("/home/two/grok-elsewhere", "sessions")]);
  });

  test("the opencode spool honours XDG_DATA_HOME and falls back to ~/.local/share", () => {
    expect(resolveSessionRoots(INSTALL_TARGET_ID.opencode, ONE).map((r) => r.path)).toEqual([
      join("/home/one", ".local", "share", "open-second-brain", "opencode"),
    ]);
    expect(resolveSessionRoots(INSTALL_TARGET_ID.opencode, TWO).map((r) => r.path)).toEqual([
      join("/home/two/xdg-data", "open-second-brain", "opencode"),
    ]);
  });

  test("native Windows adds the %APPDATA% Cursor layout", () => {
    const win = {
      home: "C:\\Users\\one",
      env: { APPDATA: "C:\\Users\\one\\AppData\\Roaming" },
      platform: "win32",
    };
    expect(resolveSessionRoots(INSTALL_TARGET_ID.cursor, win).map((r) => r.id)).toContain(
      "cursor-workspace-storage-windows",
    );
  });

  test("the cursor roots are the three layouts the transcript scanner already probes", () => {
    expect(resolveSessionRoots(INSTALL_TARGET_ID.cursor, ONE).map((r) => r.path)).toEqual([
      join("/home/one", ".config", "Cursor", "User", "workspaceStorage"),
      join("/home/one", "Library", "Application Support", "Cursor", "User", "workspaceStorage"),
      join("/home/one", ".cursor", "workspaceStorage"),
    ]);
  });

  test("the codex roots are the four subdirectories the scanner walks, under CODEX_HOME", () => {
    // `src/core/discipline/transcripts/codex.ts` probes exactly these
    // four because the CLI has moved its transcripts between releases.
    expect(resolveSessionRoots(INSTALL_TARGET_ID.codex, ONE).map((r) => r.path)).toEqual([
      join("/home/one", ".codex", "sessions"),
      join("/home/one", ".codex", "session"),
      join("/home/one", ".codex", "history"),
      join("/home/one", ".codex", ".tmp"),
    ]);
    const relocated: HostContext = {
      home: "/home/two",
      platform: "linux",
      env: { CODEX_HOME: "/home/two/codex-elsewhere" },
    };
    expect(resolveSessionRoots(INSTALL_TARGET_ID.codex, relocated).map((r) => r.path)).toEqual([
      join("/home/two/codex-elsewhere", "sessions"),
      join("/home/two/codex-elsewhere", "session"),
      join("/home/two/codex-elsewhere", "history"),
      join("/home/two/codex-elsewhere", ".tmp"),
    ]);
  });

  test("a resolved cursor root reports the SQLite format and no adapter", () => {
    const [first] = resolveSessionRoots(INSTALL_TARGET_ID.cursor, ONE);
    expect(`${first?.adapter} ${first?.format}`).toBe("null cursor-state-vscdb");
  });
});

describe("host probes", () => {
  test("a declared probe names a binary and an argv", () => {
    const defects: string[] = [];
    for (const row of ROWS) {
      const probe = row.hostProbe;
      if (probe === null) continue;
      if (probe.bin.trim() === "") defects.push(`${row.target}: no binary`);
      if (probe.argv.length === 0) defects.push(`${row.target}: empty argv`);
      // `answers` is what `--friction` prints as the probe's evidence
      // cell, so a placeholder there is a blank column on the operator's
      // screen rather than a missing string in a table.
      const defect = citationDefect(probe.answers);
      if (defect !== null) defects.push(`${row.target}: answers is ${defect}`);
    }
    expect(defects.join("\n")).toBe("");
  });

  test("copilot-cli declares the registration probe it already runs", () => {
    const probe = runtimeFactsFor(INSTALL_TARGET_ID.copilotCli).hostProbe;
    expect(`${probe?.bin} ${probe?.argv.join(" ")}`).toBe("copilot mcp list");
  });

  test("codex declares the plain-text registration probe, not the JSON one", () => {
    // The shared probe reads the first whitespace-delimited token of each
    // output line, which is the name column of `codex mcp list`. Under
    // `--json` that token is `"name":` on every host, so a JSON probe
    // would answer "nothing registered" everywhere.
    const probe = runtimeFactsFor(INSTALL_TARGET_ID.codex).hostProbe;
    expect(`${probe?.bin} ${probe?.argv.join(" ")}`).toBe("codex mcp list");
  });

  test("a target with no probe declares null rather than an empty command", () => {
    expect(runtimeFactsFor(INSTALL_TARGET_ID.cursor).hostProbe).toBeNull();
  });
});

describe("the module stays a leaf that reads nothing", () => {
  const source = readFileSync(MODULE_PATH, "utf8");

  test("it never resolves a home directory or an environment of its own", () => {
    // The whole point of taking `{home, env}`: the caller supplies them,
    // exactly as `InstallEnv` does, so the same row answers for a machine
    // that is not this one.
    const forbidden = ["homedir(", "process.env"].filter((token) => source.includes(token));
    expect(forbidden.join(",")).toBe("");
  });

  test("it imports nothing from the install subsystem", () => {
    // Importing it back from the install aggregator would close a cycle
    // `tests/core/architecture/import-cycles.test.ts` gates. Relative
    // specifiers only - that is the edge set that ratchet builds its
    // graph from.
    // Each specifier once: the re-exports of the paths door name the same edge.
    expect([...new Set([...source.matchAll(/from\s+"(\.[^"]+)"/g)].map((m) => m[1]!))]).toEqual([
      // The files door declares the real path helpers this module reads and
      // forwards; it imports nothing of the install subsystem either.
      "../fs/index.ts",
      // The session-adapter vocabulary, a leaf fact of the paths door
      // since group 1 of `cut-remaining-cycles` moved it below both this
      // module and the adapters that re-export it.
      "../paths/index.ts",
      "./platform-dirs.ts",
      // A leaf of its own: the table of released spellings imports nothing.
      "../short-name.ts",
    ]);
  });
});

const CLAUDE_ROOT_SHAPE = {
  glob: "*/*.jsonl",
  adapter: SESSION_ADAPTER_ID.claude,
  format: "claude-code-transcript-jsonl",
};

/** A temp home holding `.claude/projects` and, for each name, `<home>/<name>/projects`. */
function homeWith(siblings: readonly string[]): string {
  const home = mkdtempSync(join(tmpdir(), "o2b-host-facts-siblings-"));
  mkdirSync(join(home, ".claude", "projects"), { recursive: true });
  for (const name of siblings) mkdirSync(join(home, name, "projects"), { recursive: true });
  return home;
}

describe("the claude code session roots", () => {
  test("no variable and no setting: one root, ~/.claude/projects", () => {
    const roots = resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, ONE);
    expect(roots.map((root) => [root.id, root.path])).toEqual([
      ["claude-code-projects", join("/home/one", ".claude", "projects")],
    ]);
    expect(roots[0]?.adapter).toBe(SESSION_ADAPTER_ID.claude);
  });

  test("CLAUDE_CONFIG_DIR set: two roots, the profile's first; set to the default home: one root", () => {
    // A home of this test's own, and absolute paths on every platform: a root is resolved, so
    // on Windows a drive-less `/profile/claude` would gain the working drive's letter.
    const home = homeWith([]);
    try {
      const configDir = join(home, "profile", "claude");
      const profile: HostContext = { home, env: { CLAUDE_CONFIG_DIR: configDir } };
      expect(
        resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, profile).map((r) => r.path),
      ).toEqual([join(configDir, "projects"), join(home, ".claude", "projects")]);
      const same: HostContext = { home, env: { CLAUDE_CONFIG_DIR: join(home, ".claude") } };
      expect(
        resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, same).map((r) => r.path),
      ).toEqual([join(home, ".claude", "projects")]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test.skipIf(IS_WINDOWS)(
    "the operator's extra roots are added once, after the declared ones, deduplicated by real path",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "o2b-host-facts-extra-"));
      try {
        const projects = join(dir, "projects");
        mkdirSync(projects, { recursive: true });
        // A symlink to the same folder under a different name: the dedup
        // has to resolve the real path, or both spellings are kept.
        const linked = join(dir, "linked-projects");
        symlinkSync(projects, linked);
        const ctx: HostContext = {
          home: "/home/one",
          env: { CLAUDE_CONFIG_DIR: dir },
          // The same folder twice - once through the link - plus a third,
          // so the extra numbering stays checked.
          claudeSessionRoots: [linked, projects, join(dir, "elsewhere")],
        };
        const roots = resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, ctx);
        expect(roots.map((root) => root.id)).toEqual([
          "claude-code-projects-profile",
          "claude-code-projects",
          "claude-code-projects-extra-1",
        ]);
        expect(roots[0]?.path).toBe(join(dir, "projects"));
        expect(roots[1]?.path).toBe(join("/home/one", ".claude", "projects"));
        expect(roots[2]?.path).toBe(join(dir, "elsewhere"));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  test.skipIf(IS_WINDOWS)(
    "a CLAUDE_CONFIG_DIR whose projects is the default one in fact keeps the default spelling",
    () => {
      const home = mkdtempSync(join(tmpdir(), "o2b-host-facts-spelling-"));
      try {
        mkdirSync(join(home, ".claude", "projects"), { recursive: true });
        // `CLAUDE_CONFIG_DIR` names the same `.claude` through a link: the
        // ledgers are keyed by path, so the one root must keep the default
        // spelling and logs recorded under it do not become new.
        symlinkSync(join(home, ".claude"), join(home, ".claude-linked"));
        const ctx: HostContext = {
          home,
          env: { CLAUDE_CONFIG_DIR: join(home, ".claude-linked") },
        };
        expect(resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, ctx)).toEqual([
          {
            id: "claude-code-projects",
            path: join(home, ".claude", "projects"),
            glob: "*/*.jsonl",
            adapter: SESSION_ADAPTER_ID.claude,
            format: "claude-code-transcript-jsonl",
          },
        ]);
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

  test("an empty CLAUDE_CONFIG_DIR is no profile root", () => {
    const empty: HostContext = { home: "/home/one", env: { CLAUDE_CONFIG_DIR: "" } };
    expect(resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, empty).map((r) => r.path)).toEqual(
      [join("/home/one", ".claude", "projects")],
    );
  });

  test("a profile root's glob and adapter are the declared log shape", () => {
    const profile: HostContext = {
      home: "/home/one",
      env: { CLAUDE_CONFIG_DIR: "/profile/claude" },
    };
    const [root] = resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, profile);
    expect(root?.glob).toBe("*/*.jsonl");
    expect(root?.adapter).toBe(SESSION_ADAPTER_ID.claude);
  });

  describe("the sibling profile folders", () => {
    test("two profiles beside the default: three roots, in name order, each with the glob and adapter", () => {
      const home = homeWith([".claude-two", ".claude-one"]);
      try {
        const roots = resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, { home, env: {} });
        expect(roots.map((root) => root.id)).toEqual([
          "claude-code-projects",
          "claude-code-projects-sibling-1",
          "claude-code-projects-sibling-2",
        ]);
        expect(roots.map((root) => root.path)).toEqual([
          join(home, ".claude", "projects"),
          join(home, ".claude-one", "projects"),
          join(home, ".claude-two", "projects"),
        ]);
        for (const root of roots.slice(1)) {
          expect(root).toMatchObject(CLAUDE_ROOT_SHAPE);
        }
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    test("a sibling that is not a profile gives no root: no projects, projects as a file, a file named .claude.json", () => {
      const home = homeWith([]);
      try {
        mkdirSync(join(home, ".claude-backup"));
        mkdirSync(join(home, ".claude-old"));
        writeFileSync(join(home, ".claude-old", "projects"), "not a folder");
        writeFileSync(join(home, ".claude.json"), "{}");
        expect(resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, { home, env: {} })).toEqual([
          {
            id: "claude-code-projects",
            path: join(home, ".claude", "projects"),
            ...CLAUDE_ROOT_SHAPE,
          },
        ]);
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    test.skipIf(IS_WINDOWS)(
      "a sibling that is the default in fact is dropped and the default spelling kept",
      () => {
        const home = homeWith([]);
        try {
          symlinkSync(join(home, ".claude"), join(home, ".claude-linked"));
          const roots = resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, { home, env: {} });
          expect(roots.map((root) => root.path)).toEqual([join(home, ".claude", "projects")]);
        } finally {
          rmSync(home, { recursive: true, force: true });
        }
      },
    );

    test("a home that does not exist gives the default root alone and throws nothing", () => {
      const missing = join(tmpdir(), "o2b-host-facts-no-such-home");
      rmSync(missing, { recursive: true, force: true });
      const roots = resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, {
        home: missing,
        env: {},
      });
      expect(roots.map((root) => root.path)).toEqual([join(missing, ".claude", "projects")]);
    });

    test("the full order with every source named", () => {
      const home = homeWith([".claude-b", ".claude-a"]);
      const extra = join(home, "srv", "claude", "projects");
      mkdirSync(extra, { recursive: true });
      try {
        const roots = resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, {
          home,
          env: { CLAUDE_CONFIG_DIR: join(home, "profile", "claude") },
          claudeSessionRoots: [extra],
        });
        expect(roots.map((root) => [root.id, root.path])).toEqual([
          ["claude-code-projects-profile", join(home, "profile", "claude", "projects")],
          ["claude-code-projects", join(home, ".claude", "projects")],
          ["claude-code-projects-sibling-1", join(home, ".claude-a", "projects")],
          ["claude-code-projects-sibling-2", join(home, ".claude-b", "projects")],
          ["claude-code-projects-extra-1", extra],
        ]);
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });
  });

  test("a root is absolute: a relative CLAUDE_CONFIG_DIR is resolved against the working folder", () => {
    const relative: HostContext = { home: "/home/one", env: { CLAUDE_CONFIG_DIR: "cfg/claude" } };
    const roots = resolveSessionRootsFor(SESSION_RUNTIME_ID.claudeCode, relative);
    expect(roots[0]?.path).toBe(resolve("cfg", "claude", "projects"));
    expect(isAbsolute(roots[0]?.path ?? "")).toBe(true);
    for (const root of roots) expect(isAbsolute(root.path)).toBe(true);
  });
});
