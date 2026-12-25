/**
 * The two lines a migration writes in the log of its own machine: the event
 * of its snapshot, and the one that says its import begins. It imports them
 * like any other line, and no other machine has them before it runs.
 */
const OWN_LINES: ReadonlySet<unknown> = new Set(["snapshot", "store-migration-import"]);

export const isOwnLine = (record: { readonly body: Readonly<Record<string, unknown>> }): boolean =>
  OWN_LINES.has(record.body["event_type"]);
