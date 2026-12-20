/**
 * The artifacts one doctor finding names, as the views that filter
 * findings by reach ask them: the brief view, the doctor tool and the
 * repair driver take the one projection here.
 *
 * It sits in `core/delivery`, which holds every input it reads: the
 * naming contract of a finding (`policy/signals/naming.ts`), the record
 * spellings of the store log (`log-events-at-reach.ts`), the record id of
 * a source (`temporal/period-common.ts`), the rich wikilink parser
 * (`link-graph/parse-wikilink.ts`) and path containment
 * (`path-safety.ts`).
 */

import { pathIsInside, vaultRelative } from "../../../path-safety.ts";
import type { ArtifactRef } from "../../artifact-ref-view.ts";
import { extractWikilinkRichBodies, parseWikilinkRich } from "../../link-graph/parse-wikilink.ts";
import { recordRefs } from "../../log-events-at-reach.ts";
import type { DoctorIssueNaming } from "../../policy/signals/naming.ts";
import { extractId } from "../../wikilink.ts";

/**
 * Every artifact one doctor finding names: its page (vault-relative when
 * inside the vault), its target, the referencing sources, and the
 * wikilinks its message spells. The semantic-health codes carry no
 * structured target and name their subjects inside the message as
 * `[[pref-x]]`; they are read through the shared wikilink lexer, a
 * structural read of link syntax rather than a match on prose. A finding
 * survives a view only when every reference passes it. A record id - the
 * target, an id-shaped source, a message wikilink - is asked under every
 * spelling it answers to ({@link recordRefs}), so a broken backlink to
 * `pref-x` names the reserved `ret-x` it became.
 */
export function doctorIssueRefs(
  vault: string | null,
  issue: DoctorIssueNaming,
): ReadonlyArray<ArtifactRef> {
  return [
    issue.path === undefined ? undefined : vaultRelativeOrSelf(vault, issue.path),
    ...recordRefs(issue.target),
    ...(issue.sources ?? []).flatMap((source) => [source, ...recordRefs(extractId(source))]),
    ...extractWikilinkRichBodies(issue.message).flatMap((b) =>
      recordRefs(parseWikilinkRich(b).target),
    ),
  ];
}

/** The in-vault form of a path, or the path itself when it lies outside. */
function vaultRelativeOrSelf(vault: string | null, path: string): string {
  return vault !== null && pathIsInside(path, vault) ? vaultRelative(path, vault) : path;
}
