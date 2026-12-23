import { stripBrainIdPrefix } from "../../../core/brain/wikilink.ts";
import { brainVerbContext, parse } from "../helpers.ts";
import { fail } from "../../output.ts";

/**
 * `o2b brain audit <pref-id>` - render a preference's full mutation
 * audit trail (create / promote / update / retire / merge). The trail
 * is keyed by the original `pref-<slug>` id, so a `ret-<slug>` or bare
 * `<slug>` argument is normalised to the same file. Read-only.
 */
export async function cmdBrainAudit(argv: string[]): Promise<number> {
  const rules = await (await import("../../../core/rules/index.ts")).openRules().groups("evidence");
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    json: { type: "boolean" },
  });
  const raw = positional[0];
  if (!raw) return fail("usage: o2b brain audit <pref-id>");
  const slug = stripBrainIdPrefix(raw);
  if (slug.length === 0) {
    return fail(`audit: empty preference slug after stripping prefix from '${raw}'`);
  }
  const prefId = `pref-${slug}`;

  const { vault } = brainVerbContext(flags);

  let result;
  try {
    result = rules.readPrefAudit(vault, prefId);
  } catch (exc) {
    return fail(`audit failed: ${(exc as Error).message ?? exc}`);
  }

  if (flags["json"]) {
    process.stdout.write(JSON.stringify({ pref_id: prefId, ...result }, null, 2) + "\n");
  } else {
    process.stdout.write(rules.renderPrefAudit(prefId, result.records) + "\n");
  }
  return 0;
}
