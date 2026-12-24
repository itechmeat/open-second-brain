/**
 * The topic fold's share of a state digest (`../store/state-digest.ts`,
 * design Decision 2 of the change `decouple-storage-and-diagnostics`):
 * the topic owner constructs it, and every caller of a digest operation
 * passes it explicitly. Storage reads which records belong to the topic
 * fold and the fingerprint of that fold from here, so it never imports
 * the topic feature.
 */

import type { StoreRecord } from "../store-engine/index.ts";
import type { TopicDigestContributor } from "../store/state-digest.ts";
import { foldTopics, topicsFingerprint } from "./fold.ts";
import { isTopicRecordKind } from "./records.ts";

/** The topic contribution every state digest takes. */
export const TOPIC_DIGEST_CONTRIBUTOR: TopicDigestContributor = Object.freeze({
  isRecordKind: (kind: string): boolean => isTopicRecordKind(kind),
  fingerprint: (records: ReadonlyArray<StoreRecord>): unknown =>
    topicsFingerprint(foldTopics(records)),
});
