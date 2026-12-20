/**
 * Appends one apply-evidence event to the store of the vault at argv[2],
 * in a process of its own: what the write of another session looks like
 * to a read pass of the process that started this one.
 */
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { appendApplyEvidence } from "../../../../src/core/rules/apply-evidence.ts";

const vault = process.argv[2]!;
const slug = process.argv[3] ?? "one";
appendApplyEvidence(
  vault,
  {
    pref_id: `pref-${slug}`,
    artifact: "[[notes/b]]",
    agent: "claude",
    result: "applied",
  },
  { platformDirsEnv: processDirsEnv() },
);
