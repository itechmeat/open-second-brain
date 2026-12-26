/**
 * The one rule for "this vault keeps a legacy brain" (design D14 item 1,
 * D11): its `Brain/` folder holds a file a fresh bootstrap does not write.
 * A tree of only what bootstrap writes (its settings, the manual, the
 * identity marker, the Bases views, empty lane folders) and the metadata
 * files an operating system drops into folders is a fresh install: there
 * is nothing to migrate, and the machine is store-only.
 *
 * The rule lies with what a bootstrap leaves (`brain/vault-identity.ts`),
 * so the fresh-install switch (`fresh-switch.ts`, run by `o2b
 * init` and `o2b store init`), `o2b init`'s store step and the migration
 * availability (status block and doctor) answer from the same rule.
 *
 * The write routing (`store-only.ts`) still reads an unswitched machine
 * with any `Brain/` folder as legacy: a bootstrapped vault becomes
 * store-only through its recorded switch, not by its folder's contents,
 * so a vault bootstrapped without a store keeps working as before.
 */

export { holdsLegacyBrain, holdsLegacyData, OS_METADATA_NAMES } from "../brain/vault-identity.ts";
