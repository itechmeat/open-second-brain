/**
 * The topic reader of the `o2b://` surface (task 3.5): `o2b://topic/{id}`
 * answers one topic (design D8) by its id, as the page the human view
 * renders for it.
 *
 * Reach: a caller below local reach folds the `shared` partition alone,
 * so a private topic answers exactly as an absent one, and its existence
 * does not cross. An id the caller sees no topic for falls back to the
 * rule-topic reader (the alias of one minor version), as for any value. A
 * local caller also sees its private topics, which the human view never
 * shows.
 */

import "../core/maintenance/board-dream-work.ts";
import { resolvedTransportReach, TRANSPORT_REACH } from "../core/paths/index.ts";
import { withPrivateWithheld } from "../core/store/caller-reach.ts";
import { openTopics } from "../core/topics/index.ts";
import { openView } from "../core/view/index.ts";
import { INVALID_PARAMS } from "../core/serving/index.ts";
import { MCPError } from "./protocol.ts";
import { MIME_MARKDOWN, type ResourceContent, type ResourceContext } from "./resources-shared.ts";

/** The closing line of a page over topics that could not be read in full. */
const PARTIAL_READ_LINE =
  "The topics stream could not be read in full, so entries may be missing; run `o2b brain doctor`.";

/**
 * The topic page for `id`, or `null` when the caller sees no topic with
 * that id (absent, or private below local reach). Fenced below local
 * reach, as all agent-written stored text is.
 */
export async function readTopicById(
  ctx: ResourceContext,
  uri: string,
  id: string,
): Promise<ResourceContent | null> {
  const { runTopicShowWithPage } = await openView().topicPage();
  const { TopicActionError, topicRefusalCode, TopicWriteError } = await openTopics().actions();
  const pages = await openTopics().groups("pages", "show");
  const remote = resolvedTransportReach(ctx.reach) !== TRANSPORT_REACH.local;
  const configPath = ctx.configPath ?? undefined;
  try {
    const shown = withPrivateWithheld(remote, () =>
      runTopicShowWithPage(
        { action: "show", topic: id },
        configPath !== undefined ? { configPath } : {},
        // Named one by one: the censuses of what a tool reaches follow members, not a group.
        {
          heldRecordCounts: pages.heldRecordCounts,
          heldRecordIds: pages.heldRecordIds,
          renderedTopics: pages.renderedTopics,
          runTopicShow: pages.runTopicShow,
          topicArchivePath: pages.topicArchivePath,
          topicFolders: pages.topicFolders,
          topicPagePath: pages.topicPagePath,
        },
      ),
    );
    const partial = shown["incomplete"] === true ? `\n${PARTIAL_READ_LINE}\n` : "";
    return { uri, mimeType: MIME_MARKDOWN, text: `${String(shown["page"])}${partial}` };
  } catch (err) {
    if (err instanceof TopicActionError) return null;
    // Topics read only in part: the id is not known to name none.
    if (err instanceof TopicWriteError) {
      throw new MCPError(INVALID_PARAMS, err.message, { code: topicRefusalCode(err.reason) });
    }
    throw err;
  }
}
