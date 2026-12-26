# rule-bundle-import Specification

## Purpose

What an import of a rule bundle may change in a brain that already holds rules, how each carried row is reported, and who may restore with trust.

## Requirements

### Requirement: An import nobody vouched for leaves what the owner decided

An import without `--trusted-restore` SHALL NOT change the status, the pin or the words of a rule the brain holds as `confirmed` or `quarantine`, or pinned, and SHALL NOT bring back a rule the owner rejected or a tombstoned one. Every other row SHALL land `unconfirmed`, unpinned, at low confidence, with a trial that begins at the import. This holds in a brain in files and in a brain on the store.

#### Scenario: A confirmed rule with the same words

- **WHEN** a bundle holds a rule the brain has confirmed, with the same words, and is imported without `--trusted-restore`
- **THEN** nothing is written for the rule and it is listed as kept
- **AND** `--trusted-restore` is named as the way to the state of the bundle only where the revision of the rule here is not ahead of the row

#### Scenario: A confirmed rule with other words

- **WHEN** the row of the bundle holds other words at a higher revision
- **THEN** the rule stays as it is and the row is listed as failed with `rule_held`

#### Scenario: A pinned rule on trial

- **WHEN** the brain holds an unconfirmed rule that is pinned, and the bundle holds the rule too
- **THEN** its pin, status and words stay

#### Scenario: A rule the owner rejected

- **WHEN** the owner rejected a rule and a bundle from before the rejection is imported without `--trusted-restore`
- **THEN** the rule stays rejected and the row is listed as failed with `rule_retired_by_owner`

#### Scenario: A rule the owner retired in another way

- **WHEN** the owner merged a rule into another one or deleted its line from a rules page, and a bundle that holds it is imported without `--trusted-restore`
- **THEN** in a brain on the store it stays retired and the row is listed as failed with `rule_retired_by_owner`
- **AND** in a brain in files a merged rule lands as a fresh trial, as before

#### Scenario: A tombstoned rule

- **WHEN** a rule was tombstoned, by the owner or by an agent, and a bundle that holds it is imported without `--trusted-restore`
- **THEN** the rule stays tombstoned and the row is listed as failed with `rule_retired_by_owner`
- **AND** where the revision of the tombstoned rule is ahead of the row, or equal with other words or scope, the row fails with `revision_conflict` and names no `--trusted-restore`

#### Scenario: A rule a dream pass retired

- **WHEN** a dream pass retired a rule as stale and the bundle holds it
- **THEN** the rule lands as a fresh trial

### Requirement: Every carried row is answered

Each preference row of a bundle SHALL be listed exactly once, as restored, as kept or as failed with a reason. The command SHALL exit 1 when a row failed, and a kept rule SHALL NOT count as a failure.

#### Scenario: Only kept rules

- **WHEN** every rule of the bundle is in the brain already, confirmed and with the same words
- **THEN** the command lists each as kept and exits 0

#### Scenario: One refused row

- **WHEN** one row is refused and the others are restored or kept
- **THEN** the command names the refused rule with its reason and exits 1

### Requirement: A restore the owner vouched for takes effect

An import with `--trusted-restore` SHALL make the status, the pin and the words of the bundle hold for a rule it lists as restored, also where the owner recorded other words or another pin, or retired the rule. It SHALL NOT change whose rule it is: a rule whose words a record of an agent holds SHALL stay an agent's rule, open to what later passes learn. A row whose revision is lower than that of a live rule in the brain SHALL be refused with `revision_conflict`.

#### Scenario: The owner rejected the rule since

- **WHEN** the owner rejected a confirmed rule in a brain on the store and restores a bundle from before with `--trusted-restore`
- **THEN** the rule reads as confirmed with the words of the bundle

#### Scenario: An agent's rule the owner retired

- **WHEN** the restored rule was recorded by an agent, retired by the owner, and has the words of the bundle
- **THEN** it is confirmed again, and the restore writes no words of it with the owner's authority
- **AND** the words the rejection itself recorded as the owner's stay the owner's, as before

#### Scenario: A later pass

- **WHEN** a dream pass has reason to retire the restored rule, and the owner had not tombstoned it
- **THEN** it can

#### Scenario: An older bundle

- **WHEN** the rule in the brain is not retired and has a higher revision than the row
- **THEN** the row is listed as failed with `revision_conflict` and the rule stays as it is

#### Scenario: The same revision with other content

- **WHEN** a live rule has the revision of the row and other words or another scope
- **THEN** the row is listed as failed with `revision_conflict` and the rule stays as it is

#### Scenario: A retired rule of a higher revision

- **WHEN** the owner reworded a rule and rejected it after the bundle was made
- **THEN** the rule comes back with the words and the revision of the bundle

### Requirement: What the bundle gives no value for stays and is named

In a brain on the store, an import with `--trusted-restore` SHALL leave each field the owner set on a rule that the row gives no value for, a privacy mark, an expiry date, notes, an owner, aliases, a scope and a commitment among them, for a live rule and for a retired one it brings back. In every brain the import SHALL list, for each restored rule, the fields that stayed although the row gives no value for them.

#### Scenario: A rule marked private since the bundle was made

- **WHEN** the owner marked a rule private and then rejected it in a brain on the store, and restores the earlier bundle with `--trusted-restore`
- **THEN** the rule is confirmed and still private, an export that others receive leaves it out, and no record of the restore reaches the shared part
- **AND** the import names the privacy mark for this rule

#### Scenario: An expiry date set since

- **WHEN** the owner gave a rule an expiry date after the bundle was made and restores the bundle
- **THEN** the expiry date stays and is named

#### Scenario: A scope set since

- **WHEN** the owner gave a rule a scope and rejected it in a brain on the store, and restores the earlier bundle
- **THEN** the scope stays and is named, and the content hash of the rule matches its words and that scope

#### Scenario: A successor of a live rule

- **WHEN** the owner closed a live rule with a successor and restores a bundle of a higher revision
- **THEN** the link to the successor stays and is named

#### Scenario: A rule the owner superseded

- **WHEN** the owner superseded a rule in a brain on the store, which tombstones it, and restores the earlier bundle
- **THEN** the rule is confirmed, without the link, the time and the reason of its tombstone

#### Scenario: A retired rule in files

- **WHEN** the rule is retired in a brain in files
- **THEN** it is written anew with what the bundle holds, and its retired page still shows the earlier fields

#### Scenario: Nothing beside the bundle

- **WHEN** the restored rule holds no field beside the row, or only an owner the restore itself stamped on it
- **THEN** no field is named for it

### Requirement: A forgotten rule stays forgotten

In a brain on the store, an import SHALL NOT bring back a rule the owner forgot, with or without `--trusted-restore`. The row SHALL be listed as failed with `rule_forgotten`, and the message SHALL say how the owner records the rule again.

#### Scenario: A trusted restore of a forgotten rule

- **WHEN** the owner forgot a rule and restores a bundle that holds it with `--trusted-restore`
- **THEN** the rule is not in the brain, is not listed as restored, and the command exits 1

### Requirement: Only the owner restores with trust

`o2b brain bank-import` with `--trusted-restore` SHALL be one of the owner's commands: the program refuses it without proof of the owner, whatever wrote its arguments, and the gate refuses it in an agent's shell where it is written out. An import without the flag, the help of the command, and a search or a message argument that only names it SHALL pass. The refusal, the help and the documents SHALL say that the agent hands the command to the owner.

#### Scenario: An agent runs the command

- **WHEN** an agent's shell call holds the import with the flag, alone or after another command
- **THEN** the call is refused before it runs and names the command as the owner's

#### Scenario: The flag is computed

- **WHEN** an agent's shell with no terminal runs the import with the flag in a variable
- **THEN** the program exits 1 with reason `owner-only`, and no rule is changed

#### Scenario: An agent writes about the command

- **WHEN** an agent's shell call searches for the flag, or commits with a message given by `-m` that names it
- **THEN** the call passes
