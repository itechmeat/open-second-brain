/**
 * Deterministic session codec (Vault portability suite, Feature 1).
 *
 * The codec's version, escape marker, `expand` and `compress` are facts of
 * the rules module, an earlier owner that signals and the memory pages may
 * import; this module re-exports them by name so existing callers and
 * tests keep their path.
 */

export {
  CODEC_ESC,
  CODEC_ESC_LITERAL,
  CODEC_VERSION,
  compress,
  expand,
} from "../../rules/lifecycle/session-codec.ts";
