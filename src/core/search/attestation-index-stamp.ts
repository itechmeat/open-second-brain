/**
 * The attestation index stamp, supplied by entry code to the audit
 * manifest collector: the search index's embedding ABI, hashed, or
 * `null` when no index exists. An index that EXISTS but cannot be read
 * is not "no index": the peek's three outcomes are kept apart, and an
 * unreadable one refuses the manifest - signing a corrupt index as the
 * null stamp would make it digest-identical to a vault with no index,
 * and the recomputed manifest at verify time would call the same
 * corruption a match.
 */

import { canonicalJson, sha256Hex } from "../integrity/index.ts";
import { peekEmbeddingAbiSync } from "./store/embedding-abi.ts";
import { resolveConfiguredIndexPath } from "./paths.ts";

/** The index stamp token for `vault`, or null when no index exists. */
export function attestationIndexStamp(vault: string): string | null {
  const peek = peekEmbeddingAbiSync(resolveConfiguredIndexPath(vault));
  if (peek.kind === "absent") return null;
  if (peek.kind === "unreadable") {
    throw new Error(`attestation: the search index exists but could not be read: ${peek.detail}`);
  }
  return sha256Hex(canonicalJson(peek.value));
}
