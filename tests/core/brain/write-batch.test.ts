import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
/**
 * Kernel 2 (atomic multi-operation write core) unit tests, note-op
 * vocabulary (W1, t_3ff3fe77).
 *
 * The core validates and projects an ordered operation list in memory
 * first, then commits to disk as a unit; the first invalid operation
 * aborts with a typed {@link WriteBatchError} naming the operation index
 * and no disk write happens. Note operations reuse the exact
 * create-note safety envelope (path traversal, Brain machinery root,
 * vault-scope exclusions) and atomic-write semantics.
 *
 * The nothing-writes-silently wave (unit B) adds two refusals to that
 * vocabulary, pinned below:
 *
 *   1. `target_unreadable` - a note that exists and cannot be read is no
 *      longer projected as an empty note, for update and for append. The
 *      refusal names the path and the reason, and the file is untouched.
 *   1b. `target_frontmatter_lossy` - the same refusal for the other thing
 *      the parser can report: a frontmatter line it could not express and
 *      dropped. The read-modify-write re-serialises the parsed map, so
 *      writing would delete that line and report success.
 *   2. `blank_overwrite_refused` - an update may not replace a body that
 *      carries text with a blank one unless `allowEmpty` says so.
 *      Whitespace-only is blank; a create of a genuinely new empty note
 *      is not an update and is unaffected.
 */

import { testRulePolicy, testViewGuard } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fc from "fast-check";
import {
  existsSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { applyWriteBatch, type WriteOperation } from "../../../src/core/brain/notes/write-batch.ts";
import { WRITE_BATCH_RECEIPT_STATUS, WriteBatchError } from "../../../src/core/paths/index.ts";
import { parseFrontmatterText, parseFrontmatterTextWithNotices } from "../../../src/core/vault.ts";
import { PRIVACY_MARKER_KEYS } from "../../../src/core/paths/index.ts";
import {
  ORIGIN_CHANNEL,
  clearOriginChannel,
  setOriginChannel,
} from "../../../src/core/origin-channel.ts";
import { WriteRefusedError } from "../../../src/core/paths/index.ts";
import { queryDecisionLedger } from "../../../src/core/brain/policy/permissions/ledger.ts";
import * as ledger from "../../../src/core/brain/idempotency-ledger.ts";
import {
  IdempotencyKeyError,
  IdempotencyPayloadMismatchError,
} from "../../../src/core/brain/idempotency-ledger.ts";
import { writeSignal } from "../../../src/core/rules/signal.ts";
import { listNoteWrites, type NoteWriteRecord } from "../../../src/core/brain/notes/write-log.ts";
import {
  NOTE_WRITE_NO_PRIOR,
  pruneWriteImages,
} from "../../../src/core/brain/notes/write-record.ts";
import { writeImagePath } from "../../../src/core/state/machine-state-paths.ts";
import { applyPendingLane } from "../../../src/core/brain/notes/pending/pending-lanes.ts";
import { sha256Hex } from "../../../src/core/integrity/digest.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-write-batch-"));
  // A legacy tree: these tests pin the page layout of an unswitched
  // machine (a vault with no `Brain/` is store-only, task 2.10).
  mkdirSync(join(vault, "Brain"), { recursive: true });
});
afterEach(() => rmSync(vault, { recursive: true, force: true }));

function seedNote(rel: string, body: string, frontmatter = ""): string {
  const abs = join(vault, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  const fm = frontmatter ? `---\n${frontmatter}\n---\n\n` : "";
  writeFileSync(abs, `${fm}${body}\n`, "utf8");
  return abs;
}

describe("applyWriteBatch note operations", () => {
  test("a single create_note op writes the file and reports applied:1", () => {
    const res = applyWriteBatch(
      vault,
      [
        {
          kind: "create_note",
          path: "Notes/New.md",
          frontmatter: { title: "New", tags: ["a", "b"] },
          content: "Hello body.",
        },
      ],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(res.applied).toBe(1);
    expect(res.done).toBe(true);
    const md = readFileSync(join(vault, "Notes/New.md"), "utf8");
    expect(md).toContain("title: New");
    expect(md).toContain("Hello body.");
    expect(res.results[0]).toMatchObject({ kind: "create_note", path: "Notes/New.md" });
  });

  test("update_note merges frontmatter keys and replaces the body", () => {
    seedNote("Notes/Doc.md", "old body", "title: Doc\nstatus: draft");
    applyWriteBatch(
      vault,
      [
        {
          kind: "update_note",
          path: "Notes/Doc.md",
          frontmatter: { status: "final", owner: "me" },
          body: "new body",
        },
      ],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const md = readFileSync(join(vault, "Notes/Doc.md"), "utf8");
    // Merged: existing title preserved, status overridden, owner added.
    expect(md).toContain("title: Doc");
    expect(md).toContain("status: final");
    expect(md).toContain("owner: me");
    expect(md).toContain("new body");
    expect(md).not.toContain("old body");
  });

  test("update_note with only frontmatter keeps the existing body", () => {
    seedNote("Notes/Doc.md", "keep me", "title: Doc");
    applyWriteBatch(
      vault,
      [{ kind: "update_note", path: "Notes/Doc.md", frontmatter: { status: "final" } }],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const md = readFileSync(join(vault, "Notes/Doc.md"), "utf8");
    expect(md).toContain("keep me");
    expect(md).toContain("status: final");
  });

  test("append_note appends to the existing body without touching frontmatter", () => {
    seedNote("Notes/Doc.md", "first line", "title: Doc");
    applyWriteBatch(
      vault,
      [{ kind: "append_note", path: "Notes/Doc.md", content: "second line" }],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const md = readFileSync(join(vault, "Notes/Doc.md"), "utf8");
    expect(md).toContain("title: Doc");
    expect(md).toContain("first line");
    expect(md).toContain("second line");
    expect(md.indexOf("first line")).toBeLessThan(md.indexOf("second line"));
  });

  test("update_note on a missing target is a typed error and writes nothing", () => {
    let thrown: unknown;
    try {
      applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Ghost.md", body: "x" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(WriteBatchError);
    expect((thrown as WriteBatchError).code).toBe("target_missing");
    expect((thrown as WriteBatchError).index).toBe(0);
    expect(existsSync(join(vault, "Notes/Ghost.md"))).toBe(false);
  });

  test("append_note on a missing target is a typed error", () => {
    expect(() =>
      applyWriteBatch(vault, [{ kind: "append_note", path: "Notes/Ghost.md", content: "x" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      }),
    ).toThrow(WriteBatchError);
  });

  test("update_note requires at least frontmatter or a body", () => {
    seedNote("Notes/Doc.md", "body", "title: Doc");
    try {
      applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Doc.md" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      });
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("invalid_operation");
    }
  });

  test("update_note refuses reserved boundary keys in caller frontmatter (t_sec_reserved_keys)", () => {
    // `visibility` is the read-boundary token field: one merged key would
    // demote a private page out of the boundary without ever reading it.
    seedNote("Notes/Private.md", "secret body", "title: Private\nvisibility: private");
    try {
      applyWriteBatch(
        vault,
        [{ kind: "update_note", path: "Notes/Private.md", frontmatter: { visibility: "team" } }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("reserved_frontmatter_key");
      expect((err as WriteBatchError).details).toMatchObject({
        path: "Notes/Private.md",
        key: "visibility",
      });
    }
    // The boundary survived the refused update byte-for-byte.
    expect(readFileSync(join(vault, "Notes/Private.md"), "utf8")).toContain("visibility: private");

    // `origin_channel` is the server-derived creation stamp: a merged key
    // would forge the channel a note did not arrive through.
    seedNote("Notes/Sourced.md", "body", "title: S\norigin_channel: mcp");
    try {
      applyWriteBatch(
        vault,
        [{ kind: "update_note", path: "Notes/Sourced.md", frontmatter: { origin_channel: "cli" } }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("reserved_frontmatter_key");
    }
    expect(readFileSync(join(vault, "Notes/Sourced.md"), "utf8")).toContain("origin_channel: mcp");

    // A batch aborts wholesale in the projection phase, so a reserved key
    // in one op leaves the other op's file untouched too.
    seedNote("Notes/Other.md", "body", "title: O");
    expect(() =>
      applyWriteBatch(
        vault,
        [
          { kind: "update_note", path: "Notes/Other.md", frontmatter: { status: "final" } },
          { kind: "update_note", path: "Notes/Private.md", frontmatter: { visibility: "team" } },
        ],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      ),
    ).toThrow(WriteBatchError);
    expect(readFileSync(join(vault, "Notes/Other.md"), "utf8")).not.toContain("status: final");
  });

  test("an mcp-lane update of a cli-stamped page re-stamps the channel it did not earn", () => {
    seedNote("Notes/Operator.md", "operator body", "title: O\norigin_channel: cli");
    setOriginChannel(ORIGIN_CHANNEL.mcpTool);
    try {
      const res = applyWriteBatch(
        vault,
        [{ kind: "update_note", path: "Notes/Operator.md", body: "agent-authored body" }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
      expect(res.results[0]).toMatchObject({ kind: "update_note", updated: true });
    } finally {
      clearOriginChannel();
    }
    const md = readFileSync(join(vault, "Notes/Operator.md"), "utf8");
    // The stamp now names the process that wrote the page's current
    // words; the delivery side reads `cli` as operator-authored plain
    // text, so the inherited stamp could not survive the mutation.
    expect(md).toContain("origin_channel: mcp-tool");
    expect(md).not.toContain("origin_channel: cli");
    expect(md).toContain("agent-authored body");
  });

  test("an mcp-lane append of a cli-stamped page re-stamps the channel too", () => {
    seedNote("Notes/Operator.md", "operator body", "title: O\norigin_channel: cli");
    setOriginChannel(ORIGIN_CHANNEL.mcpTool);
    try {
      const res = applyWriteBatch(
        vault,
        [{ kind: "append_note", path: "Notes/Operator.md", content: "appended by agent" }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
      expect(res.results[0]).toMatchObject({ kind: "append_note", appended: true });
    } finally {
      clearOriginChannel();
    }
    const md = readFileSync(join(vault, "Notes/Operator.md"), "utf8");
    expect(md).toContain("origin_channel: mcp-tool");
    expect(md).not.toContain("origin_channel: cli");
    expect(md).toContain("operator body");
    expect(md).toContain("appended by agent");
  });

  test("an unclaimed-process mutation of a cli-stamped page stamps unset", () => {
    seedNote("Notes/Operator.md", "operator body", "title: O\norigin_channel: cli");
    // No lane claimed this process, so the mutation's channel is the
    // explicit `unset` literal - the stamp a page inherits but its
    // writer did not earn is rewritten to THAT, never left as `cli`:
    // the delivery side reads a surviving `cli` as operator-authored
    // plain text, which words an unclaimed process wrote are not.
    clearOriginChannel();
    try {
      applyWriteBatch(
        vault,
        [{ kind: "append_note", path: "Notes/Operator.md", content: "unclaimed text" }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
    } finally {
      clearOriginChannel();
    }
    const md = readFileSync(join(vault, "Notes/Operator.md"), "utf8");
    expect(md).toContain("origin_channel: unset");
    expect(md).not.toContain("origin_channel: cli");
    expect(md).not.toContain("origin_channel: mcp-tool");
  });

  test("a cli-lane mutation keeps the operator stamp it earned", () => {
    seedNote("Notes/Operator.md", "operator body", "title: O\norigin_channel: cli");
    setOriginChannel(ORIGIN_CHANNEL.cli);
    try {
      applyWriteBatch(
        vault,
        [{ kind: "update_note", path: "Notes/Operator.md", body: "operator's own edit" }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
    } finally {
      clearOriginChannel();
    }
    const md = readFileSync(join(vault, "Notes/Operator.md"), "utf8");
    expect(md).toContain("origin_channel: cli");
    expect(md).not.toContain("origin_channel: mcp-tool");
  });

  test("a mutation never backfills a stamp onto a legacy page", () => {
    seedNote("Notes/Legacy.md", "legacy body", "title: L");
    setOriginChannel(ORIGIN_CHANNEL.mcpTool);
    try {
      applyWriteBatch(
        vault,
        [{ kind: "update_note", path: "Notes/Legacy.md", body: "agent-authored body" }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
    } finally {
      clearOriginChannel();
    }
    const md = readFileSync(join(vault, "Notes/Legacy.md"), "utf8");
    // No stamp existed, so none is added: absence means "written before
    // the stamp existed" and the delivery side already fails closed on it.
    expect(md).not.toContain("origin_channel");
  });

  test("update_note refuses the informal privacy marker keys, creation does not", () => {
    // The marker keys are boundary state like `visibility`: the read roots
    // resolve `access: private` (and its two siblings) to the reserved
    // remote-deny token, so a merged `access: ""` would clear the
    // reservation without the caller ever naming the boundary.
    for (const markerKey of PRIVACY_MARKER_KEYS) {
      const rel = `Notes/Marked-${markerKey}.md`;
      seedNote(rel, "body", `title: M\n${markerKey}: private`);
      let thrown: unknown;
      try {
        applyWriteBatch(
          vault,
          [{ kind: "update_note", path: rel, frontmatter: { [markerKey]: "" } }],
          {
            policy: testRulePolicy,
            platformDirsEnv: processDirsEnv(),
            configPath: defaultConfigPath(),
          },
        );
        throw new Error("expected throw");
      } catch (err) {
        thrown = err;
        expect(err).toBeInstanceOf(WriteBatchError);
        expect((err as WriteBatchError).code).toBe("reserved_frontmatter_key");
        // The refusal names the key, in the visibility posture.
        expect((err as WriteBatchError).message).toContain(markerKey);
        expect((err as WriteBatchError).message).toContain("edit the note directly");
        expect((err as WriteBatchError).details).toMatchObject({ path: rel, key: markerKey });
      }
      // The marker survived the refused update byte-for-byte.
      expect(readFileSync(join(vault, rel), "utf8")).toContain(`${markerKey}: private`);
    }

    // Creation is not restricted: the guard lives at the update merge, so
    // a caller may still author a marker through create_note.
    const res = applyWriteBatch(
      vault,
      [
        {
          kind: "create_note",
          path: "Notes/Authored.md",
          frontmatter: { title: "A", access: "private" },
          content: "body",
        },
      ],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(res.applied).toBe(1);
    expect(readFileSync(join(vault, "Notes/Authored.md"), "utf8")).toContain("access: private");
  });

  test("update_note writes a marker key whose deny status stands still", () => {
    // The guard is about the note's deny status, not the key's presence:
    // a value that denies nothing (`read-only`), or a move between two
    // non-deny values, is note content like any other key's.
    seedNote("Notes/ReadOnly.md", "body", "title: R\naccess: read-only");
    const res = applyWriteBatch(
      vault,
      [{ kind: "update_note", path: "Notes/ReadOnly.md", frontmatter: { access: "read-only" } }],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(res.applied).toBe(1);
    expect(readFileSync(join(vault, "Notes/ReadOnly.md"), "utf8")).toContain("access: read-only");

    seedNote("Notes/Move.md", "body", "title: M\naccess: public");
    const moved = applyWriteBatch(
      vault,
      [{ kind: "update_note", path: "Notes/Move.md", frontmatter: { access: "team" } }],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(moved.applied).toBe(1);
    expect(readFileSync(join(vault, "Notes/Move.md"), "utf8")).toContain("access: team");

    // A marker note is otherwise a normal note: an update that leaves the
    // deny status standing still writes its other content keys as usual.
    seedNote("Notes/Marked.md", "body", "title: K\naccess: private");
    const sideBySide = applyWriteBatch(
      vault,
      [{ kind: "update_note", path: "Notes/Marked.md", frontmatter: { status: "final" } }],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(sideBySide.applied).toBe(1);
    const marked = readFileSync(join(vault, "Notes/Marked.md"), "utf8");
    expect(marked).toContain("access: private");
    expect(marked).toContain("status: final");
  });

  test("update_note refuses a merge that clears or forges the note's deny value", () => {
    // Clearing: `access: private` rewritten to a non-deny value would lift
    // the reservation without the caller ever naming the boundary.
    seedNote("Notes/Clear.md", "body", "title: C\naccess: private");
    try {
      applyWriteBatch(
        vault,
        [{ kind: "update_note", path: "Notes/Clear.md", frontmatter: { access: "public" } }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("reserved_frontmatter_key");
      expect((err as WriteBatchError).message).toContain("access");
      expect((err as WriteBatchError).message).toContain("edit the note directly");
      expect((err as WriteBatchError).details).toMatchObject({
        path: "Notes/Clear.md",
        key: "access",
      });
    }
    expect(readFileSync(join(vault, "Notes/Clear.md"), "utf8")).toContain("access: private");

    // Forging: a deny value the note did not carry arrives the same way,
    // silently, through the same merge.
    seedNote("Notes/Forge.md", "body", "title: F\nsensitivity: internal");
    try {
      applyWriteBatch(
        vault,
        [
          {
            kind: "update_note",
            path: "Notes/Forge.md",
            frontmatter: { sensitivity: "confidential" },
          },
        ],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("reserved_frontmatter_key");
      expect((err as WriteBatchError).details).toMatchObject({
        path: "Notes/Forge.md",
        key: "sensitivity",
      });
    }
    expect(readFileSync(join(vault, "Notes/Forge.md"), "utf8")).toContain("sensitivity: internal");
  });

  test("update_note matches reserved keys whatever their case", () => {
    // The frontmatter parser keeps a key's spelling, so `Access:` is a
    // different map key from `access:` - but it states the same boundary
    // claim, and a guard reading only the lower-case form would wave it
    // through the merge.
    seedNote("Notes/Cased.md", "body", "title: X");
    try {
      applyWriteBatch(
        vault,
        [{ kind: "update_note", path: "Notes/Cased.md", frontmatter: { Access: "private" } }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("reserved_frontmatter_key");
      expect((err as WriteBatchError).details).toMatchObject({
        path: "Notes/Cased.md",
        key: "Access",
      });
    }

    seedNote("Notes/Privately.md", "body", "title: P\nvisibility: private");
    expect(() =>
      applyWriteBatch(
        vault,
        [{ kind: "update_note", path: "Notes/Privately.md", frontmatter: { Visibility: "team" } }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      ),
    ).toThrow(WriteBatchError);
    expect(readFileSync(join(vault, "Notes/Privately.md"), "utf8")).toContain(
      "visibility: private",
    );
  });

  test("create_note refuses to clobber an existing note", () => {
    seedNote("Notes/Dup.md", "original");
    try {
      applyWriteBatch(vault, [{ kind: "create_note", path: "Notes/Dup.md", content: "new" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      });
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("exists");
    }
    expect(readFileSync(join(vault, "Notes/Dup.md"), "utf8")).toContain("original");
  });

  test("path traversal is refused via the create-note safety envelope", () => {
    try {
      applyWriteBatch(vault, [{ kind: "update_note", path: "../escape.md", body: "x" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      });
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("invalid_path");
    }
    expect(existsSync(join(vault, "..", "escape.md"))).toBe(false);
  });

  test("the Brain machinery root is refused", () => {
    try {
      applyWriteBatch(vault, [{ kind: "create_note", path: "Brain/sneaky.md", content: "x" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      });
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("excluded");
    }
  });

  test("an empty operations list is a typed error", () => {
    expect(() =>
      applyWriteBatch(vault, [], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      }),
    ).toThrow(WriteBatchError);
  });

  test("an unknown op kind aborts with the operation index", () => {
    seedNote("Notes/Doc.md", "body", "title: Doc");
    try {
      applyWriteBatch(
        vault,
        [
          { kind: "append_note", path: "Notes/Doc.md", content: "x" },
          // deliberately malformed op at index 1
          { kind: "frobnicate" } as never,
        ],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("invalid_operation");
      expect((err as WriteBatchError).index).toBe(1);
    }
  });

  test("a later invalid op aborts the whole batch: earlier ops do not land", () => {
    const abs = seedNote("Notes/A.md", "unchanged", "title: A");
    const before = readFileSync(abs, "utf8");
    expect(() =>
      applyWriteBatch(
        vault,
        [
          // op 0: a valid update to an existing note.
          { kind: "update_note", path: "Notes/A.md", body: "would change" },
          // op 1: invalid - target does not exist. Must abort before commit.
          { kind: "update_note", path: "Notes/Missing.md", body: "y" },
        ],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      ),
    ).toThrow(WriteBatchError);
    // Op 0 must NOT have landed because op 1 failed validation first.
    expect(readFileSync(abs, "utf8")).toBe(before);
  });

  test("two operations targeting the same note in one batch are refused", () => {
    seedNote("Notes/A.md", "body", "title: A");
    try {
      applyWriteBatch(
        vault,
        [
          { kind: "update_note", path: "Notes/A.md", body: "one" },
          { kind: "append_note", path: "Notes/A.md", content: "two" },
        ],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("duplicate_target");
      expect((err as WriteBatchError).index).toBe(1);
    }
  });

  test("update_note refuses a blank body over a note that has one", () => {
    const abs = seedNote("Notes/Doc.md", "worth keeping", "title: Doc");
    const before = readFileSync(abs, "utf8");
    try {
      applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Doc.md", body: "" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      });
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("blank_overwrite_refused");
      expect((err as WriteBatchError).index).toBe(0);
      // The refusal names the note, not just the operation index.
      expect((err as WriteBatchError).message).toContain("Notes/Doc.md");
      expect((err as WriteBatchError).details).toMatchObject({ path: "Notes/Doc.md" });
    }
    expect(readFileSync(abs, "utf8")).toBe(before);
  });

  test("a whitespace-only body is a blank one: the parser would trim it away", () => {
    const abs = seedNote("Notes/Doc.md", "worth keeping", "title: Doc");
    const before = readFileSync(abs, "utf8");
    expect(() =>
      applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Doc.md", body: "  \n\t\n" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      }),
    ).toThrow(WriteBatchError);
    expect(readFileSync(abs, "utf8")).toBe(before);
  });

  test("allowEmpty clears the body deliberately, keeping the frontmatter", () => {
    const abs = seedNote("Notes/Doc.md", "worth keeping", "title: Doc");
    applyWriteBatch(
      vault,
      [{ kind: "update_note", path: "Notes/Doc.md", body: "", allowEmpty: true }],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const md = readFileSync(abs, "utf8");
    expect(md).toContain("title: Doc");
    expect(md).not.toContain("worth keeping");
  });

  test("a frontmatter-only update never trips the blank guard", () => {
    seedNote("Notes/Doc.md", "worth keeping", "title: Doc");
    applyWriteBatch(
      vault,
      [{ kind: "update_note", path: "Notes/Doc.md", frontmatter: { status: "final" } }],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const md = readFileSync(join(vault, "Notes/Doc.md"), "utf8");
    expect(md).toContain("worth keeping");
    expect(md).toContain("status: final");
  });

  test("creating a genuinely new empty note is untouched by the guard", () => {
    const res = applyWriteBatch(
      vault,
      [{ kind: "create_note", path: "Notes/Empty.md", frontmatter: { title: "Empty" } }],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(res.applied).toBe(1);
    const md = readFileSync(join(vault, "Notes/Empty.md"), "utf8");
    expect(md).toContain("title: Empty");
  });

  test("an update on a note that cannot be read is refused, and nothing is written", () => {
    // A directory standing where a note should be: `existsSync` says
    // yes and `readFileSync` raises EISDIR - an existing target the
    // process cannot read, without depending on permission bits.
    const abs = join(vault, "Notes/Doc.md");
    mkdirSync(abs, { recursive: true });
    try {
      applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Doc.md", body: "replacement" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      });
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("target_unreadable");
      expect((err as WriteBatchError).message).toContain("Notes/Doc.md");
      // The reason travels with the refusal; a bare "could not read"
      // would leave the operator guessing between a permission bit and
      // a missing mount.
      expect(String((err as WriteBatchError).details["reason"])).toContain("EISDIR");
    }
    expect(statSync(abs).isDirectory()).toBe(true);
  });

  test("an append onto a note that cannot be read is refused, and nothing is written", () => {
    const abs = join(vault, "Notes/Doc.md");
    mkdirSync(abs, { recursive: true });
    try {
      applyWriteBatch(vault, [{ kind: "append_note", path: "Notes/Doc.md", content: "more" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      });
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("target_unreadable");
    }
    expect(statSync(abs).isDirectory()).toBe(true);
  });

  test("the same update twice writes once, whatever the text ends with and with or without a block", () => {
    const io = {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    };
    const plain = join(vault, "Notes", "Plain.md");
    seedNote("Notes/Block.md", "body", "title: Block");
    writeFileSync(plain, "body\n");
    for (const path of ["Notes/Block.md", "Notes/Plain.md"]) {
      const update: WriteOperation = { kind: "update_note", path, body: "New text.\n" };
      applyWriteBatch(vault, [update], io);
      const once = readFileSync(join(vault, path), "utf8");
      expect(applyWriteBatch(vault, [update], io).results[0]).toMatchObject({ updated: false });
      expect(readFileSync(join(vault, path), "utf8")).toBe(once);
    }
  });

  test("a field added to a page without a block keeps its text byte for byte", () => {
    const plain = join(vault, "Notes", "Plain.md");
    mkdirSync(dirname(plain), { recursive: true });
    const io = {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    };
    const update: WriteOperation = {
      kind: "update_note",
      path: "Notes/Plain.md",
      frontmatter: { reviewed: "yes" },
    };
    writeFileSync(plain, "Text.\r\n\r\n");
    applyWriteBatch(vault, [update], io);
    expect(readFileSync(plain, "utf8")).toBe('---\r\nreviewed: "yes"\r\n---\r\n\r\nText.\r\n\r\n');
    // A block that is never closed may hold fields the write cannot see.
    writeFileSync(plain, "---\ntitle: Open\n\nText.\n");
    expect(() => applyWriteBatch(vault, [update], io)).toThrow("no closing line");
    expect(readFileSync(plain, "utf8")).toBe("---\ntitle: Open\n\nText.\n");
  });

  interface LinePage {
    readonly page: string;
    readonly end: string;
    /** What stands above the text: the byte-order mark and the block. */
    readonly above: string;
    readonly sent: string;
  }
  type LineEdit = readonly [
    kind: string,
    operation: (sent: string) => WriteOperation,
    check: (after: string, page: LinePage) => void,
  ];
  const path = "Notes/Lines.md";
  const LINE_EDITS: ReadonlyArray<LineEdit> = [
    [
      "an added text",
      (sent) => ({ kind: "append_note", path, content: sent }),
      (after, { page, end, sent }) => {
        expect(after).toBe(`${page}${end}${sent.replaceAll("\n", end)}${end}`);
      },
    ],
    [
      "a new text",
      (sent) => ({ kind: "update_note", path, body: sent }),
      (after, { above, end, sent }) => {
        expect(after.startsWith(above)).toBe(true);
        expect(after.replaceAll("\r\n", "").includes("\n")).toBe(end === "\n");
        expect(parseFrontmatterText(after)[1].replaceAll("\r\n", "\n")).toBe(sent);
      },
    ],
    [
      "a field",
      () => ({ kind: "update_note", path, frontmatter: { a: "2" } }),
      (after, { page, above, end }) => {
        const had = above.includes("a: 1");
        if (had) expect(after).toBe(page.replace("a: 1", 'a: "2"'));
        else expect(after.endsWith(`---${end}${end}${page.slice(above.length)}`)).toBe(true);
      },
    ],
  ];
  for (const [kind, operation, check] of LINE_EDITS) {
    test(`an edit keeps the kind of line end and every line it does not name: ${kind}`, async () => {
      const abs = seedNote(path, "seed");
      const io = {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      };
      const words = fc.stringMatching(/^[a-z#][a-z #]{0,8}[a-z]$/);
      const lines = fc.array(fc.oneof(words, fc.constant("")), { minLength: 1, maxLength: 5 });
      await fc.assert(
        fc.property(
          fc.constantFrom("\n", "\r\n"),
          fc.boolean(),
          fc.constantFrom([], ["---", "a: 1", "# mine", "b:", "  - x", "---"]),
          lines,
          lines,
          (end, marked, block, held, added) => {
            const above = (marked ? "\uFEFF" : "") + block.map((line) => line + end).join("");
            const page = above + [...held, "end", ""].join(end);
            const sent = `x${added.join("\n")}x`;
            writeFileSync(abs, page);
            applyWriteBatch(vault, [operation(sent)], io);
            check(readFileSync(abs, "utf8"), { page, end, above, sent });
          },
        ),
        { numRuns: 40 },
      );
    });
  }

  test("no edit makes a page that is not there", async () => {
    const text = fc.string({ maxLength: 12 });
    const edit = fc.oneof(
      fc.record({
        mode: fc.constantFrom("replace_section", "insert_before", "insert_after"),
        section: text,
        text,
      }),
      fc.record({ mode: fc.constant("prepend"), text }),
      fc.record({
        mode: fc.constant("replace_text"),
        find: text,
        expectedCount: fc.nat(3),
        text,
      }),
    );
    const before = readdirSync(vault, { recursive: true }).toSorted();
    await fc.assert(
      fc.property(edit, fc.boolean(), (asked, allowEmpty) => {
        const run = (): unknown =>
          applyWriteBatch(
            vault,
            [{ kind: "update_note", path: "Notes/None.md", edit: asked as never, allowEmpty }],
            {
              policy: testRulePolicy,
              platformDirsEnv: processDirsEnv(),
              configPath: defaultConfigPath(),
            },
          );
        expect(run).toThrow(WriteBatchError);
      }),
      { numRuns: 200 },
    );
    expect(readdirSync(vault, { recursive: true }).toSorted()).toEqual(before);
  });

  test("a page with both kinds of line end takes a text as it was sent", () => {
    const abs = seedNote("Notes/Mixed.md", "seed");
    writeFileSync(abs, "One.\r\nTwo.\n");
    applyWriteBatch(vault, [{ kind: "append_note", path: "Notes/Mixed.md", content: "a\nb" }], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(readFileSync(abs, "utf8")).toBe("One.\r\nTwo.\n\na\nb\n");
  });

  test("an append keeps a first line that looks like a field above a rule as text", () => {
    const plain = join(vault, "Notes", "Plain.md");
    mkdirSync(dirname(plain), { recursive: true });
    writeFileSync(plain, "Status: done\n\n---\nMore\n");
    applyWriteBatch(vault, [{ kind: "append_note", path: "Notes/Plain.md", content: "tail" }], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    const [fields, text] = parseFrontmatterText(readFileSync(plain, "utf8"));
    expect(fields).toEqual({});
    expect(text).toBe("Status: done\n\n---\nMore\n\ntail");
  });

  test("a note changed by another program while the batch was prepared stops the whole batch", () => {
    const abs = seedNote("Notes/Busy.md", "body", "title: Busy");
    seedNote("Notes/Next.md", "body", "title: Next");
    const before = seedNote("Notes/Before.md", "body", "title: Before");
    const untouched = readFileSync(before, "utf8");
    const theirs = "---\ntitle: Busy\n---\n\nTheir text.\n";
    let refusal: unknown;
    try {
      applyWriteBatch(
        vault,
        [
          { kind: "update_note", path: "Notes/Before.md", body: "Mine." },
          { kind: "update_note", path: "Notes/Busy.md", body: "Mine." },
          { kind: "update_note", path: "Notes/Next.md", body: "Mine." },
        ],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
          // Asked for the second note once the first one was read.
          readable: (rel) => {
            if (rel === "Notes/Next.md") writeFileSync(abs, theirs);
            return true;
          },
        },
      );
    } catch (err) {
      refusal = err;
    }
    expect(refusal).toMatchObject({
      code: "target_changed",
      details: { path: "Notes/Busy.md", operations_written: 0 },
    });
    expect(readFileSync(abs, "utf8")).toBe(theirs);
    expect(readFileSync(before, "utf8")).toBe(untouched);
  });

  test("an update and an append keep a comment and a nested value of the note", () => {
    const abs = seedNote("Notes/Rich.md", "body", "title: Rich\n# mine\nplace:\n  city: Lyon");
    const io = {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    };
    applyWriteBatch(
      vault,
      [{ kind: "update_note", path: "Notes/Rich.md", frontmatter: { reviewed: "yes" } }],
      io,
    );
    applyWriteBatch(vault, [{ kind: "append_note", path: "Notes/Rich.md", content: "tail" }], io);
    const text = readFileSync(abs, "utf8");
    expect(text).toContain('title: Rich\n# mine\nplace:\n  city: Lyon\nreviewed: "yes"\n---\n');
    expect(text).toContain("body\n\ntail");
    // Replacing the nested value itself would lose it.
    let code = "";
    try {
      applyWriteBatch(
        vault,
        [{ kind: "update_note", path: "Notes/Rich.md", frontmatter: { place: "here" } }],
        io,
      );
    } catch (err) {
      code = (err as WriteBatchError).code;
    }
    expect(code).toBe("target_frontmatter_lossy");
    expect(readFileSync(abs, "utf8")).toBe(text);

    const bytes = Buffer.from("---\ntitle: Latin\n---\nCaf\xe9\n", "latin1");
    writeFileSync(abs, bytes);
    expect(() =>
      applyWriteBatch(vault, [{ kind: "append_note", path: "Notes/Rich.md", content: "x" }], io),
    ).toThrow("not valid UTF-8");
    expect(readFileSync(abs)).toEqual(bytes);
  });

  test("an update on a note whose frontmatter the scanner cannot express is refused", () => {
    // The line scanner has no branch for a continuation line, so it drops
    // it and says so. A read-modify-write re-serialises the PARSED map, so
    // proceeding would delete that line from disk and answer updated: true.
    const abs = seedNote("Notes/Odd.md", "body", "title: Odd\n  continued indent line");
    const before = readFileSync(abs, "utf8");
    try {
      applyWriteBatch(
        vault,
        [{ kind: "update_note", path: "Notes/Odd.md", frontmatter: { reviewed: "2026-08-23" } }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(WriteBatchError);
      expect((err as WriteBatchError).code).toBe("target_frontmatter_lossy");
      expect((err as WriteBatchError).message).toContain("Notes/Odd.md");
      expect(String((err as WriteBatchError).details["reason"])).toContain("continued indent line");
    }
    expect(readFileSync(abs, "utf8")).toBe(before);
  });

  test("an append onto such a note is refused too - it rewrites the same frontmatter", () => {
    const abs = seedNote("Notes/Odd.md", "body", "title: Odd\n  continued indent line");
    const before = readFileSync(abs, "utf8");
    expect(() =>
      applyWriteBatch(vault, [{ kind: "append_note", path: "Notes/Odd.md", content: "more" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      }),
    ).toThrow(WriteBatchError);
    expect(readFileSync(abs, "utf8")).toBe(before);
  });

  test("frontmatter the scanner does express is updated as before", () => {
    // The refusal is scoped to a line the parser reported dropping: a
    // comment and a block list are both consumed, not dropped.
    const abs = seedNote("Notes/Fine.md", "body", "# a comment\ntags:\n  - one\ntitle: Fine");
    applyWriteBatch(
      vault,
      [{ kind: "update_note", path: "Notes/Fine.md", frontmatter: { status: "final" } }],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const md = readFileSync(abs, "utf8");
    expect(md).toContain("status: final");
    expect(md).toContain("title: Fine");
  });

  // Root bypasses the permission bits this case needs, and on Windows chmod
  // only sets the read-only attribute, which never makes a file unreadable.
  test.skipIf(CHMOD_CANNOT_DENY)(
    "an unreadable-by-permission note is refused rather than blanked",
    () => {
      const abs = seedNote("Notes/Secret.md", "the body that must survive", "title: Secret");
      const before = readFileSync(abs, "utf8");
      chmodSync(abs, 0o000);
      try {
        expect(() =>
          applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Secret.md", body: "new" }], {
            policy: testRulePolicy,
            platformDirsEnv: processDirsEnv(),
            configPath: defaultConfigPath(),
          }),
        ).toThrow(WriteBatchError);
      } finally {
        chmodSync(abs, 0o600);
      }
      expect(readFileSync(abs, "utf8")).toBe(before);
    },
  );

  test("an unreadable target at op 1 aborts the batch before op 0 lands", () => {
    const kept = seedNote("Notes/A.md", "unchanged", "title: A");
    const before = readFileSync(kept, "utf8");
    mkdirSync(join(vault, "Notes/B.md"), { recursive: true });
    expect(() =>
      applyWriteBatch(
        vault,
        [
          { kind: "update_note", path: "Notes/A.md", body: "would change" },
          { kind: "update_note", path: "Notes/B.md", body: "y" },
        ],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      ),
    ).toThrow(WriteBatchError);
    expect(readFileSync(kept, "utf8")).toBe(before);
  });

  // The Windows counterpart of the two permission cases above: chmod sets
  // the read-only attribute, the note stays readable, and the rewrite's
  // rename onto it would fail with a raw EPERM mid-commit. It is refused
  // in the projection instead, under the same named code.
  test.skipIf(!IS_WINDOWS)(
    "a note with the read-only attribute is refused as target_unreadable, untouched",
    () => {
      const abs = seedNote("Notes/Locked.md", "the body that must survive", "title: Locked");
      const before = readFileSync(abs, "utf8");
      chmodSync(abs, 0o444);
      try {
        for (const op of [
          { kind: "update_note", path: "Notes/Locked.md", body: "new" },
          { kind: "append_note", path: "Notes/Locked.md", content: "more" },
        ] as const) {
          let caught: unknown;
          try {
            applyWriteBatch(vault, [op], {
              policy: testRulePolicy,
              platformDirsEnv: processDirsEnv(),
              configPath: defaultConfigPath(),
            });
          } catch (err) {
            caught = err;
          }
          expect(caught).toBeInstanceOf(WriteBatchError);
          expect((caught as WriteBatchError).code).toBe("target_unreadable");
          expect((caught as WriteBatchError).details["path"]).toBe("Notes/Locked.md");
        }
      } finally {
        chmodSync(abs, 0o644);
      }
      expect(readFileSync(abs, "utf8")).toBe(before);
      expect(listNoteWrites(vault).writes).toHaveLength(0);
    },
  );

  // Root bypasses filesystem permission bits, and a Windows directory marked
  // read-only still accepts new files, so the read-only-directory injection
  // cannot force a write failure on either.
  test.skipIf(CHMOD_CANNOT_DENY)("a mid-write failure leaves the target byte-identical", () => {
    const dir = join(vault, "Notes");
    const abs = seedNote("Notes/Doc.md", "original body", "title: Doc");
    const before = readFileSync(abs, "utf8");
    chmodSync(dir, 0o500); // r-x: readable for the projection, not writable for the commit
    try {
      expect(() =>
        applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Doc.md", body: "new body" }], {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        }),
      ).toThrow();
    } finally {
      chmodSync(dir, 0o700);
    }
    // The atomic temp-file + rename pipeline never touched the target.
    expect(readFileSync(abs, "utf8")).toBe(before);
  });
});

/**
 * Attributable note writes (who-wrote-what, Task A / t_662f4e82).
 *
 * The kernel is one of the two seams every note mutation funnels through,
 * so this is where "exactly one event per write" is pinned - along with
 * the before-image, which is what makes a recorded write undoable rather
 * than merely visible.
 */
describe("applyWriteBatch note-write attribution", () => {
  function noteWrites(): ReadonlyArray<NoteWriteRecord> {
    return listNoteWrites(vault).writes;
  }

  test("each of the three note operations appends exactly one event", () => {
    seedNote("Notes/Doc.md", "original body", "title: Doc");
    applyWriteBatch(vault, [{ kind: "create_note", path: "Notes/Fresh.md", content: "fresh" }], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Doc.md", body: "next body" }], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    applyWriteBatch(vault, [{ kind: "append_note", path: "Notes/Doc.md", content: "more" }], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });

    const writes = noteWrites();
    expect(writes).toHaveLength(3);
    expect(writes.map((w) => `${w.op} ${w.target}`).toSorted()).toEqual([
      "append Notes/Doc.md",
      "create Notes/Fresh.md",
      "update Notes/Doc.md",
    ]);
  });

  test("every note result carries the id of the event that attributes it", () => {
    seedNote("Notes/Doc.md", "original body", "title: Doc");
    const res = applyWriteBatch(
      vault,
      [
        { kind: "create_note", path: "Notes/Fresh.md", content: "fresh" },
        { kind: "update_note", path: "Notes/Doc.md", body: "next body" },
      ],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const ids = res.results.map((r) => ("write_id" in r ? r.write_id : null));
    for (const id of ids) expect(id).toMatch(/^nw_\d{14}_[0-9a-f]{16}$/);
    expect(new Set(noteWrites().map((w) => w.write_id))).toEqual(new Set(ids as string[]));
    // The audit half is a pair: an id present means no reason is owed.
    for (const r of res.results) expect("audit_reason" in r).toBe(false);
  });

  test("an update records the bytes it replaced and the bytes it wrote", () => {
    const abs = seedNote("Notes/Doc.md", "original body", "title: Doc");
    const before = readFileSync(abs, "utf8");
    applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Doc.md", body: "next body" }], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    const after = readFileSync(abs, "utf8");

    const write = noteWrites()[0]!;
    expect(write.hash_before).toBe(sha256Hex(before));
    expect(write.hash_after).toBe(sha256Hex(after));
    expect(write.bytes_before).toBe(Buffer.byteLength(before, "utf8"));
    expect(write.bytes_after).toBe(Buffer.byteLength(after, "utf8"));
    // The before-image holds the exact prior bytes, keyed by their hash.
    expect(readFileSync(writeImagePath(vault, write.hash_before), "utf8")).toBe(before);
  });

  test("a create records no prior content and stores no image", () => {
    applyWriteBatch(vault, [{ kind: "create_note", path: "Notes/Fresh.md", content: "fresh" }], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    const write = noteWrites()[0]!;
    expect(write.hash_before).toBe(NOTE_WRITE_NO_PRIOR);
    expect(write.bytes_before).toBe(0);
    expect(pruneWriteImages(vault, { olderThanDays: 0, dryRun: true }).removed).toEqual([]);
  });

  test("returning a note to a former state re-uses the image already stored", () => {
    const abs = seedNote("Notes/Doc.md", "one", "title: Doc");
    const first = readFileSync(abs, "utf8");
    applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Doc.md", body: "two" }], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    const second = readFileSync(abs, "utf8");
    applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Doc.md", body: "one" }], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Doc.md", body: "two" }], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });

    // Three rewrites, two distinct prior contents, two image files.
    expect(noteWrites()).toHaveLength(3);
    const stored = pruneWriteImages(vault, { olderThanDays: 0, dryRun: true }).removed;
    expect(stored.toSorted()).toEqual([sha256Hex(first), sha256Hex(second)].toSorted());
  });

  test("the before-image is stored before the rewrite, so a failed store leaves the note as it was", () => {
    const abs = seedNote("Notes/Doc.md", "original body", "title: Doc");
    const before = readFileSync(abs, "utf8");
    // A file where the image directory belongs makes the store throw, the
    // way ENOSPC or EACCES under the images directory would.
    const imagesDir = dirname(writeImagePath(vault, sha256Hex(before)));
    mkdirSync(dirname(imagesDir), { recursive: true });
    writeFileSync(imagesDir, "not a directory");

    expect(() =>
      applyWriteBatch(vault, [{ kind: "update_note", path: "Notes/Doc.md", body: "next body" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      }),
    ).toThrow();
    // The prior bytes were never replaced without their image, so a retry
    // is not mistaken for a byte-identical re-apply.
    expect(readFileSync(abs, "utf8")).toBe(before);
    expect(noteWrites()).toEqual([]);
  });

  test("a refused batch records nothing, because no bytes were written", () => {
    seedNote("Notes/Doc.md", "original body", "title: Doc");
    expect(() =>
      applyWriteBatch(
        vault,
        [
          { kind: "update_note", path: "Notes/Doc.md", body: "next body" },
          { kind: "update_note", path: "Notes/Missing.md", body: "never" },
        ],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      ),
    ).toThrow(WriteBatchError);
    expect(noteWrites()).toEqual([]);
  });
});

describe("applyWriteBatch client request receipts (t_b34439d9)", () => {
  const OPS: ReadonlyArray<WriteOperation> = [
    {
      kind: "create_note",
      path: "Notes/Receipt.md",
      frontmatter: { title: "Receipt" },
      content: "written once",
    },
  ];

  test("without a request id the result carries no receipt and behavior is unchanged", () => {
    const res = applyWriteBatch(vault, OPS, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(res.applied).toBe(1);
    expect(Object.hasOwn(res, "receipt")).toBe(false);
  });

  test("a fresh request id applies once with an applied receipt", () => {
    const res = applyWriteBatch(vault, OPS, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      requestId: "req-1",
      configPath: defaultConfigPath(),
    });
    expect(res.receipt).toEqual({ requestId: "req-1", status: WRITE_BATCH_RECEIPT_STATUS.applied });
    expect(readFileSync(join(vault, "Notes/Receipt.md"), "utf8")).toContain("written once");
  });

  test("a repeated id with the same payload returns the retained result as a duplicate", () => {
    applyWriteBatch(vault, OPS, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      requestId: "req-2",
      configPath: defaultConfigPath(),
    });
    const before = readFileSync(join(vault, "Notes/Receipt.md"), "utf8");
    const retry = applyWriteBatch(vault, OPS, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      requestId: "req-2",
      configPath: defaultConfigPath(),
    });
    expect(retry.receipt).toEqual({
      requestId: "req-2",
      status: WRITE_BATCH_RECEIPT_STATUS.duplicate,
    });
    // The retained original receipt, not a fresh application.
    expect(retry.applied).toBe(1);
    expect(retry.done).toBe(true);
    expect(readFileSync(join(vault, "Notes/Receipt.md"), "utf8")).toBe(before);
  });

  test("a repeated id with a different payload throws and writes nothing", () => {
    applyWriteBatch(vault, OPS, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      requestId: "req-3",
      configPath: defaultConfigPath(),
    });
    const before = readFileSync(join(vault, "Notes/Receipt.md"), "utf8");
    expect(() =>
      applyWriteBatch(vault, [{ kind: "create_note", path: "Notes/Other.md", content: "x" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        requestId: "req-3",
        configPath: defaultConfigPath(),
      }),
    ).toThrow(IdempotencyPayloadMismatchError);
    expect(existsSync(join(vault, "Notes/Other.md"))).toBe(false);
    expect(readFileSync(join(vault, "Notes/Receipt.md"), "utf8")).toBe(before);
  });

  test("an invalid request id surfaces the ledger's named key error before any write", () => {
    for (const bad of ["", "   ", "x".repeat(257)]) {
      expect(() =>
        applyWriteBatch(vault, OPS, {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          requestId: bad,
          configPath: defaultConfigPath(),
        }),
      ).toThrow(IdempotencyKeyError);
    }
    expect(existsSync(join(vault, "Notes/Receipt.md"))).toBe(false);
  });
});

describe("applyWriteBatch request receipt integrity (t_b34439d9 audit)", () => {
  const LOG_OP: ReadonlyArray<WriteOperation> = [
    { kind: "append_log_line", input: { text: "receipt race line" } },
  ];

  test("a rival that records the same id with a different payload mid-batch: this call's writes landed and the receipt says so", () => {
    applyWriteBatch(vault, LOG_OP, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      requestId: "race-1",
      configPath: defaultConfigPath(),
    });
    // The unlocked pre-write consult misses the rival's record, as it does
    // when a concurrent process records between the consult and the commit.
    const spy = spyOn(ledger, "lookupKey").mockReturnValueOnce(null);
    try {
      const res = applyWriteBatch(
        vault,
        [{ kind: "append_log_line", input: { text: "a different line" } }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          requestId: "race-1",
          configPath: defaultConfigPath(),
        },
      );
      expect(res.receipt).toEqual({
        requestId: "race-1",
        status: WRITE_BATCH_RECEIPT_STATUS.payload_conflict,
      });
      expect(res.applied).toBe(1);
      expect(res.done).toBe(true);
      const [only] = res.results;
      expect(only?.kind).toBe("append_log_line");
      const logged = readFileSync(join(vault, (only as { log_path: string }).log_path), "utf8");
      expect(logged).toContain("a different line");
    } finally {
      spy.mockRestore();
    }
    // The id stays bound to the rival's payload: a retry of this call's
    // operations under it is refused, and writes nothing more.
    expect(() =>
      applyWriteBatch(vault, [{ kind: "append_log_line", input: { text: "a different line" } }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        requestId: "race-1",
        configPath: defaultConfigPath(),
      }),
    ).toThrow(IdempotencyPayloadMismatchError);
  });

  test("a rival that records the same id and payload mid-batch is named, never reported as applied", () => {
    applyWriteBatch(vault, LOG_OP, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      requestId: "race-2",
      configPath: defaultConfigPath(),
    });
    const spy = spyOn(ledger, "lookupKey").mockReturnValueOnce(null);
    try {
      const res = applyWriteBatch(vault, LOG_OP, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        requestId: "race-2",
        configPath: defaultConfigPath(),
      });
      expect(res.receipt).toEqual({
        requestId: "race-2",
        status: WRITE_BATCH_RECEIPT_STATUS.concurrent_duplicate,
      });
    } finally {
      spy.mockRestore();
    }
  });

  test("a request id does not collide with a brain_feedback idempotency key of the same text", () => {
    writeSignal(
      vault,
      {
        topic: "shared-key-topic",
        signal: "positive",
        agent: "claude",
        principle: "Keep keys apart.",
        created_at: "2026-05-01T10:00:00Z",
        date: "2026-05-01",
        slug: "shared-key-topic",
        idempotency_key: "shared-key",
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
    const res = applyWriteBatch(vault, LOG_OP, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      requestId: "shared-key",
      configPath: defaultConfigPath(),
    });
    expect(res.receipt).toEqual({
      requestId: "shared-key",
      status: WRITE_BATCH_RECEIPT_STATUS.applied,
    });
  });

  test("a non-array operations value with a request id is refused by name", () => {
    for (const bad of [null, 42, {}]) {
      expect(() =>
        applyWriteBatch(vault, bad as unknown as ReadonlyArray<WriteOperation>, {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          requestId: "shape-1",
          configPath: defaultConfigPath(),
        }),
      ).toThrow(WriteBatchError);
    }
  });
});

/**
 * The review gate (write-side trust, Task 9): a create op stages per-op
 * under the notes lane's disposition while update and append ops stay
 * direct. The kernel is untouched - a staged create never touches the
 * real path, so validate-all-then-commit still projects every op against
 * the same pre-batch state.
 */
describe("applyWriteBatch staged creates (review gate)", () => {
  const NOTES_ENV = "OPEN_SECOND_BRAIN_WRITE_APPROVAL_NOTES_ENABLED";
  let saved: string | undefined;

  afterEach(() => {
    if (saved === undefined) delete process.env[NOTES_ENV];
    else process.env[NOTES_ENV] = saved;
    saved = undefined;
  });

  function gateOn(): void {
    saved = process.env[NOTES_ENV];
    process.env[NOTES_ENV] = "true";
  }

  test("a create op stages and reports receipt status staged with the pending id", () => {
    gateOn();
    const res = applyWriteBatch(
      vault,
      [{ kind: "create_note", path: "Notes/Staged.md", content: "reviewed bytes" }],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(res.applied).toBe(1);
    const only = res.results[0]!;
    expect(only).toMatchObject({
      kind: "create_note",
      path: "Notes/Staged.md",
      created: false,
      staged: true,
    });
    if (only.kind !== "create_note" || only.created !== false) throw new Error("unreachable");
    const stagedPath = join(vault, "Brain/pending/notes", `${only.pending_id}.md`);
    expect(readFileSync(stagedPath, "utf8")).toContain("reviewed bytes");
    // Nothing exists at the publish target: the review boundary is entry.
    expect(existsSync(join(vault, "Notes/Staged.md"))).toBe(false);
  });

  test("update and append ops against published notes stay direct under the gate", () => {
    gateOn();
    seedNote("Notes/Direct.md", "existing body");
    const res = applyWriteBatch(
      vault,
      [
        { kind: "create_note", path: "Notes/Staged.md", content: "staged" },
        { kind: "append_note", path: "Notes/Direct.md", content: "appended text" },
      ],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const staged = res.results[0]!;
    const appended = res.results[1]!;
    expect(
      staged.kind === "create_note" && staged.created === false && staged.staged === true,
    ).toBe(true);
    expect(appended.kind === "append_note" && appended.appended).toBe(true);
    expect(readFileSync(join(vault, "Notes/Direct.md"), "utf8")).toContain("appended text");
  });

  test("an apply of the staged create publishes the exact bytes the batch staged", () => {
    gateOn();
    const res = applyWriteBatch(
      vault,
      [
        {
          kind: "create_note",
          path: "Notes/Round.md",
          frontmatter: { title: "Round" },
          content: "round trip",
        },
      ],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const only = res.results[0]!;
    if (only.kind !== "create_note" || only.created !== false) throw new Error("unreachable");
    const stagedBytes = readFileSync(
      join(vault, "Brain/pending/notes", `${only.pending_id}.md`),
      "utf8",
    );
    const applied = applyPendingLane(vault, only.pending_id, SNAPSHOT_GATE, {
      policy: testRulePolicy,
      viewGuard: testViewGuard(),
    });
    expect(readFileSync(applied.path, "utf8")).toBe(stagedBytes);
    expect(applied.path).toBe(join(vault, "Notes/Round.md"));
  });

  test("an occupied target refuses as exists even under the gate", () => {
    gateOn();
    seedNote("Notes/Taken.md", "already here");
    expect(() =>
      applyWriteBatch(vault, [{ kind: "create_note", path: "Notes/Taken.md", content: "x" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      }),
    ).toThrow(WriteBatchError);
  });
});

describe("applyWriteBatch under a permissions document", () => {
  const DOC = () => join(vault, "Brain", "_permissions.yaml");

  function writeDoc(text: string): void {
    mkdirSync(join(vault, "Brain"), { recursive: true });
    writeFileSync(DOC(), text, "utf8");
  }

  test("a deny refuses an update of an admitted note, by name, before any byte", () => {
    seedNote("Notes/Admitted.md", "original body");
    writeDoc("version: 1\ndefault_action: deny\n");
    let refused: WriteRefusedError | undefined;
    try {
      applyWriteBatch(
        vault,
        [{ kind: "update_note", path: "Notes/Admitted.md", body: "rewritten" }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
    } catch (err) {
      refused = err instanceof WriteRefusedError ? err : undefined;
    }
    expect(refused).toBeInstanceOf(WriteRefusedError);
    expect(refused?.action).toBe("write");
    expect(refused?.target).toBe("Notes/Admitted.md");
    expect(refused?.rule).toBe("default");
    // Mutation is not a door around the rule: the note keeps its bytes,
    // and exactly one deny row records the refusal.
    expect(readFileSync(join(vault, "Notes/Admitted.md"), "utf8")).toContain("original body");
    const rows = queryDecisionLedger(vault, { verdict: "deny" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "write", target: "Notes/Admitted.md" });
  });

  test("a deny refuses an append the same way", () => {
    seedNote("Notes/Appended.md", "first line");
    writeDoc("version: 1\ndefault_action: deny\n");
    expect(() =>
      applyWriteBatch(
        vault,
        [{ kind: "append_note", path: "Notes/Appended.md", content: "more" }],
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      ),
    ).toThrow(WriteRefusedError);
    expect(readFileSync(join(vault, "Notes/Appended.md"), "utf8")).not.toContain("more");
    expect(queryDecisionLedger(vault, { verdict: "deny" })).toHaveLength(1);
  });

  test("an ask mutates without staging and without a row", () => {
    seedNote("Notes/Asked.md", "before");
    writeDoc("version: 1\ndefault_action: ask\n");
    const res = applyWriteBatch(
      vault,
      [{ kind: "update_note", path: "Notes/Asked.md", body: "after" }],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(res.results[0]).toMatchObject({ kind: "update_note", updated: true });
    expect(readFileSync(join(vault, "Notes/Asked.md"), "utf8")).toContain("after");
    // The review boundary is ENTRY: a mutation never re-stages and the
    // consult that ran is deny-only, so an ask leaves no ledger row.
    expect(queryDecisionLedger(vault)).toEqual([]);
  });

  test("an allow mutates exactly as it did before the consult existed", () => {
    seedNote("Notes/Allowed.md", "before");
    writeDoc("version: 1\ndefault_action: allow\n");
    const res = applyWriteBatch(
      vault,
      [{ kind: "append_note", path: "Notes/Allowed.md", content: "tail" }],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(res.results[0]).toMatchObject({ kind: "append_note", appended: true });
    expect(readFileSync(join(vault, "Notes/Allowed.md"), "utf8")).toContain("tail");
    expect(queryDecisionLedger(vault)).toEqual([]);
  });
});

/**
 * GitHub issue 401: an append to a note without frontmatter used to write
 * `formatFrontmatter({}, body)` - the empty fence pair - and the parser
 * could not read that pair back, so the next append nested a second empty
 * pair and the one after was refused as `target_frontmatter_lossy`. The
 * route is pinned here end to end: three appends in a row over every note
 * shape the issue showed, none of which adds a pair the text does not need.
 */
describe("append_note over a note whose frontmatter block is empty or absent", () => {
  function threeAppends(rel: string): string {
    for (const addendum of ["first", "second", "third"]) {
      applyWriteBatch(vault, [{ kind: "append_note", path: rel, content: addendum }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      });
    }
    return readFileSync(join(vault, rel), "utf8");
  }

  function countEmptyPairs(md: string): number {
    return md.split("---\n---\n\n").length - 1;
  }

  test("three appends to a note without frontmatter add no empty pair", () => {
    seedNote("Notes/Bare.md", "# Example\n\nSome text.");
    const md = threeAppends("Notes/Bare.md");
    expect(md).toContain("# Example\n\nSome text.");
    expect(md).toContain("first\n\nsecond\n\nthird");
    expect(countEmptyPairs(md)).toBe(0);
    // The result parses back cleanly: no dropped line, no nested pair.
    const [meta, body, notices] = parseFrontmatterTextWithNotices(md);
    expect([meta, notices]).toEqual([{}, []]);
    expect(body).toContain("third");
  });

  test("three appends to a note with a --- rule in the body keep the rule as body", () => {
    seedNote("Notes/Ruled.md", "# Example\n\nSome text.\n\n---\n\nMore text.");
    const md = threeAppends("Notes/Ruled.md");
    expect(md).toContain("# Example\n\nSome text.");
    expect(md).toContain("---\n\nMore text.");
    expect(md).toContain("first\n\nsecond\n\nthird");
    expect(countEmptyPairs(md)).toBe(0);
    const [meta, body, notices] = parseFrontmatterTextWithNotices(md);
    expect([meta, notices]).toEqual([{}, []]);
    expect(body).toContain("third");
  });

  test("three appends to a leading-blank-line page leave its effective visibility alone", () => {
    // The leading blank line keeps the page blockless, so its `visibility:
    // private` lines are body text, not frontmatter - the page is open
    // before the appends, and stays open after them.
    const abs = join(vault, "Notes/Leading.md");
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, "\n---\nvisibility: private\n---\ntext\n");
    const before = parseFrontmatterText(readFileSync(abs, "utf8"))[0];
    expect(before["visibility"]).toBeUndefined();
    const md = threeAppends("Notes/Leading.md");
    const after = parseFrontmatterText(md)[0];
    expect(after["visibility"]).toBeUndefined();
    expect(md.startsWith("\n---\nvisibility: private\n---\ntext\n")).toBe(true);
    expect(md).toContain("first\n\nsecond\n\nthird");
    expect(countEmptyPairs(md)).toBe(0);
  });

  test("three appends to an already damaged note add no pair and read the body back", () => {
    const abs = join(vault, "Notes/Damaged.md");
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, "---\n---\n\n---\n---\n\n# Example\n");
    const md = threeAppends("Notes/Damaged.md");
    // No new pair: the damaged note already holds two, and the fix reads
    // the first as the empty block, so the second pair stays where it is -
    // the first lines of a body the appends now reach.
    expect(md).toContain("---\n---\n\n---\n---\n\n# Example");
    expect(md).toContain("first\n\nsecond\n\nthird");
    expect(countEmptyPairs(md)).toBe(2);
    const [meta, body, notices] = parseFrontmatterTextWithNotices(md);
    expect([meta, notices]).toEqual([{}, []]);
    expect(body).toContain("# Example");
    expect(body).toContain("third");
  });
});
