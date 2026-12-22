/**
 * A second process of the machine that chose the brain store before a
 * rollback cleared the switch, and appends only now: past the gate check,
 * which its command made earlier.
 *
 * argv: <store root> <device> <log|topic> <text>
 */
import { appendRecord } from "../../../../src/core/store/appender.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";

const [root, device, form, text] = process.argv.slice(2) as [string, string, string, string];
const store = openStore({ root, device });
const { record } =
  form === "log"
    ? appendRecord(store, {
        partition: "shared",
        stream: "log",
        kind: "log-event",
        agent: "late",
        body: { timestamp: new Date().toISOString(), event_type: "note", body: { text } },
      })
    : appendRecord(store, {
        partition: "shared",
        stream: "topics",
        kind: "topic-create",
        agent: "late",
        body: { authority: "human", title: text },
      });
process.stdout.write(record.id);
