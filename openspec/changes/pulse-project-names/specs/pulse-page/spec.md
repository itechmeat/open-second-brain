# pulse-page Specification Delta

## ADDED Requirements

### Requirement: The page heads a named project by its display name

The Markdown page SHALL head a project that has a display name by that name, rendered defensively and then through the literal renderer as every record text is; a project without one, an old 2.2.0 group and "Outside projects" SHALL be headed as before. The order of the groups and the items under each heading SHALL NOT change by a name.

#### Scenario: A named project
- **WHEN** the display name `My App` is set for the project of key `my-app`
- **THEN** the page's heading for the group is `## My App`, its items keep their tokens, and the groups come in the order they had without the name

#### Scenario: A name with markup
- **WHEN** a display name holds `[x](http://e)` and `<b>`
- **THEN** a CommonMark render of the page holds no link and no tag from it

### Requirement: The snapshot carries each group's display name

Each snapshot group SHALL carry `display_name`: the project's display name when the setting holds a valid entry for its key, else `null` for a project without a name, an old 2.2.0 group and "Outside projects". The snapshot SHALL read the setting beside the board language and the order, so a change of the `settings` shards alone rebuilds the snapshot and the page. A build that cannot read the `settings` stream whole SHALL keep the names of the snapshot on disk. The schema SHALL stay 2.

#### Scenario: A settings-only change
- **WHEN** only a `settings` shard that sets a display name changes and a board entry point or a watch tick runs
- **THEN** the snapshot and the page are rebuilt with the name, and no board record was written

#### Scenario: The settings cannot be read whole
- **WHEN** `my-app` is shown as `My App` and a rebuild runs while a `settings` shard cannot be read
- **THEN** the rebuilt snapshot still carries `display_name` `My App` for `my-app`

### Requirement: A snapshot built without a setting this release applies is rebuilt once

The snapshot SHALL carry `settings_applied`, the shared setting keys whose values the build applied (`pulse.language`, `pulse.project_order` and `pulse.project_names` in this release). The cheap check SHALL take a snapshot whose `settings_applied` is absent or lacks a key the running release applies as changed, whatever its stamps. A build that cannot read the `settings` stream whole SHALL write the list of the snapshot on disk, or none.

#### Scenario: The first entry point after the update
- **WHEN** a machine updated from 2.3.0 finds the 2.3.0 snapshot on disk, the stamps of every shard unchanged since it was built, and the settings hold a display name and an order
- **THEN** the first entry point rebuilds the snapshot with `display_name`, `project_order` and `settings_applied`, the page shows the name and the order, and the next entry point with unchanged stamps keeps the file

#### Scenario: An older release reads the new snapshot
- **WHEN** a machine on 2.3.0 reads a snapshot written by 2.3.1
- **THEN** it takes the snapshot as its previous one, as before this change
