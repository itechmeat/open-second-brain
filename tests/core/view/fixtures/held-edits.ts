import { join } from "node:path";

/**
 * Where a private edit waits that neither the store nor the view may take:
 * a folder of the machine's own state, named here as a person finds it.
 */
export function heldEditsDir(store: { readonly deviceStateDir: string }): string {
  return join(store.deviceStateDir, "view", "held-edits");
}
