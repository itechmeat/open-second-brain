export { computeContentHash, verifyContentHash } from "./content-hash.ts";
export type { ContentHashInput, ContentHashVerification } from "./content-hash.ts";
export {
  DEGRADATION_CODE,
  DegradationNoticeError,
  degradationNotice,
  emitDegradationNotice,
  formatDegradationNotice,
} from "./degradation.ts";
export type { DegradationCode, DegradationNotice, DegradationNoticeInput } from "./degradation.ts";
export {
  DIGEST_ALGORITHM,
  canonicalJson,
  digestVerifies,
  sealWithDigest,
  sha256Hex,
  sha256HexOfFile,
} from "./digest.ts";
export {
  GATE_MODE,
  GATE_MODES,
  STAMP_VERDICT,
  checkStamp,
  compareStamps,
  formatStampMismatch,
  isGateMode,
} from "./stamp.ts";
export type { GateMode, StampCheck, StampMismatch, StampTokens, StampVerdict } from "./stamp.ts";
export type { Safeguard } from "./safeguard.ts";
export {
  CLAUSE_SEP,
  SWEEP_ORIGIN,
  UNCERTAIN_MAX_PER_CODE,
  forwardSweepNotices,
  pushUncertain,
  readSweptDir,
  readSweptFile,
  reportSweptFailure,
  reportSweptSkip,
  sweptFailurePath,
  sweptFailureReason,
  uncertainStream,
} from "./swept-read.ts";
export type { SweepOrigin, SweptPath, UncertainAdmission, UncertainEntry } from "./swept-read.ts";
