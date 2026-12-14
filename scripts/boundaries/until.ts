/**
 * The condition of an `exceptions` entry (rule M1): one fixed form per
 * kind of target, decided by the owner the module catalogue plans for
 * the file. A validated shim takes the form of its target. With a base,
 * a module the base does not record as declared carries no entry that
 * names a shim or whose import is removed.
 */

import { PERMITTED } from "./allow.ts";
import type { Catalogue } from "./catalogue.ts";
import type { DeclaredModule } from "./declarations.ts";
import type { Finding } from "./gate.ts";
import type { ShimTargets } from "./shims.ts";
import { SOURCE_PREFIX } from "./units.ts";

/** The form of a file planned into the declaring module. */
export const CLAIMED_FORM = "this file is claimed into this module";
/** The form of a file planned for a module the declaring module may not import. */
export const REMOVED_FORM = "the import is removed";
/** The form of a file planned for no module. */
export const UNASSIGNED_FORM = "a module claims this file and the import uses its door";

/** The form of a file planned for `owner`, a module the declaring module may import. */
export function ownerForm(owner: string): string {
  return `${owner} claims this file and the import uses its door`;
}

/** What the form check reads besides the declarations. */
export interface UntilInputs {
  readonly catalogue: Catalogue;
  /** The planned module of each source file. */
  readonly moduleOf: ReadonlyMap<string, string>;
  readonly shims: ShimTargets;
  /** Per module, the `imports` of the entries M2 accepts; no other entry is checked. */
  readonly accepted: ReadonlyMap<string, ReadonlySet<string>>;
  /** The modules the base records as declared, or `null` without a base. */
  readonly baseModules: ReadonlySet<string> | null;
}

/**
 * The form the condition of an entry of `module` takes for the source
 * file `path`, or `null` when the catalogue has no row of `module`, which
 * the agreement with the catalogue already refuses.
 */
export function untilForm(
  module: string,
  path: string,
  inputs: Pick<UntilInputs, "catalogue" | "moduleOf" | "shims">,
): string | null {
  const rows = inputs.catalogue.modules;
  const own = rows.findIndex((row) => row.name === module);
  if (own < 0) return null;
  const owner = inputs.moduleOf.get(inputs.shims.get(path) ?? path);
  if (owner === undefined) return UNASSIGNED_FORM;
  if (owner === module) return CLAIMED_FORM;
  const index = rows.findIndex((row) => row.name === owner);
  const permitted = PERMITTED[rows[own]!.layer].has(rows[index]!.layer) && index < own;
  return permitted ? ownerForm(owner) : REMOVED_FORM;
}

function forbidden(module: DeclaredModule, imports: string, detail: string): Finding {
  return { class: "forbidden", rule: "M1", path: module.path, target: imports, detail };
}

/** One M1 finding at most per entry of every declaration with valid fields. */
export function untilFindings(
  modules: ReadonlyArray<DeclaredModule>,
  inputs: UntilInputs,
  findings: Finding[],
): void {
  for (const module of modules) {
    const accepted = inputs.accepted.get(module.name);
    if (module.fields === null || accepted === undefined) continue;
    const declaring = inputs.baseModules !== null && !inputs.baseModules.has(module.name);
    for (const entry of module.fields.exceptions) {
      if (!accepted.has(entry.imports)) continue;
      const path = `${SOURCE_PREFIX}${entry.imports}`;
      const form = untilForm(module.name, path, inputs);
      if (form === null) continue;
      if (declaring && inputs.shims.has(path)) {
        findings.push(
          forbidden(module, entry.imports, "a declaring change carries no entry that names a shim"),
        );
      } else if (declaring && form === REMOVED_FORM) {
        findings.push(
          forbidden(
            module,
            entry.imports,
            "a declaring change carries no entry whose import is removed",
          ),
        );
      } else if (entry.until !== form) {
        findings.push(forbidden(module, entry.imports, `until must read "${form}"`));
      }
    }
  }
}
