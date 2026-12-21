/**
 * Owner protection as a required input of the custody files.
 *
 * On POSIX the keyfile is created `0600` inside a `0700` directory, so
 * no other local account can read the key. Windows ignores those mode
 * arguments: the equivalent there is an explicit ACL, which only host
 * code may set, because it starts the ACL tools. The custody files
 * therefore receive the protection as an interface named for their
 * subject, supplied by host or entry code at the existing call point -
 * in production, `restrictToOwner` from `core/runtime/owner-acl.ts`,
 * whose signature this type mirrors exactly.
 *
 * Every custody entry point that takes this interface refuses by name
 * when it is absent, before any write or effect, through
 * {@link requireOwnerProtection}: owner protection is required wherever
 * protection ran before, and nothing silently skips it.
 *
 * The interface also carries the warning channel of the custody files:
 * a repair the protection cannot make is reported through `warn`, which
 * the host implementation writes to standard error, so the portable
 * files write to no stream of their own. The text and the
 * warn-and-continue behaviour are the ones the files had before.
 */

/** The type of the restriction, its brand and its one check, defined in the paths kernel. */
export type { OwnerProtection, OwnerRestriction, OwnerWarning } from "../../paths/index.ts";
export { requireOwnerProtection } from "../../paths/index.ts";
