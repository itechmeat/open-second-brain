/**
 * The deterministic page stub shared by the portable graph import and
 * the scaffold verb. Pure; no I/O.
 */

import type { FrontmatterMap } from "../../types.ts";

/**
 * Render a deterministic page stub. Single-target relations land in
 * frontmatter (the only form O2B's frontmatter parser round-trips);
 * body wikilinks list the links. Multi-target relations are flattened
 * into the body links (type not preserved - a documented limitation of
 * the frontmatter parser).
 *
 * Exported for `notes/scaffold-stub.ts` (B3), which materialises a note
 * for a dangling wikilink target. That verb needs exactly this shape and
 * for exactly this reason: every byte it emits is DERIVED - the title
 * from the target the link spelled, the body links from the documents the
 * index says referenced it - so a scaffolded note contains no prose
 * pretending to be the user's.
 */
export function renderStub(
  title: string,
  links: ReadonlyArray<string>,
  relations: Readonly<Record<string, ReadonlyArray<string>>>,
): [FrontmatterMap, string] {
  const meta: FrontmatterMap = { title };
  const bodyTargets = new Set(links);
  for (const [relation, targets] of Object.entries(relations)) {
    if (targets.length === 1) meta[relation] = `[[${targets[0]}]]`;
    else for (const t of targets) bodyTargets.add(t);
  }
  const sorted = [...bodyTargets].filter((t) => t.length > 0).toSorted();
  const body = sorted.length > 0 ? sorted.map((t) => `- [[${t}]]`).join("\n") + "\n" : "";
  return [meta, body];
}

/** One unresolved link target and the documents that reference it. */
export interface DanglingLinkTarget {
  /** The target spelling the link carried, verbatim. */
  readonly target: string;
  /** Vault-relative paths of the referencing documents, sorted. */
  readonly sources: ReadonlyArray<string>;
}
