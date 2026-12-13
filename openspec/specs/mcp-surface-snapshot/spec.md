# mcp-surface-snapshot Specification

## Purpose

The recorded state of what the MCP server of Open Second Brain lists (tools with their descriptions and schemas, the tool sets of the named profiles, resources and resource templates) and of the registry metadata of every tool, and the check that fails when the code and the record differ without a regenerated record.

## Requirements

### Requirement: The tool list of the default server is recorded

The repository SHALL hold `tests/contract/snapshots/mcp-tools.txt`, generated from the tool registry: the `tools/list` answer of the default server, with every listed tool in answer order and its name, description, input schema and, where it has one, output schema, with keys in the order a host receives them.

#### Scenario: A description outside the Hermes set changes

- **WHEN** the description of a tool that the Hermes plugin does not vendor is edited and the snapshot is not regenerated
- **THEN** the test fails and names the snapshot file and the first differing line

#### Scenario: A property is removed from an input schema

- **WHEN** a property or an entry of `required` is removed from any input schema and the snapshot is not regenerated
- **THEN** the test fails

#### Scenario: Two tools change places

- **WHEN** the order of two tools in the registry is swapped and the snapshot is not regenerated
- **THEN** the test fails

### Requirement: The tool sets of the named profiles are recorded

The repository SHALL hold `tests/contract/snapshots/mcp-profiles.txt`, which records for every named tool profile its scope, the tools its `tools/list` answers in order, the tools it keeps callable without listing, and the tools it withholds.

#### Scenario: A tool leaves the writer server

- **WHEN** a tool is removed from the writer scope and the snapshot is not regenerated
- **THEN** the test fails and the differing line names that tool under the profile `writer`

#### Scenario: A tool becomes listed in the compact profile

- **WHEN** a tool is added to the first pass of the catalog scope and the snapshot is not regenerated
- **THEN** the test fails

### Requirement: The registry metadata of every tool is recorded

The repository SHALL hold `tests/contract/snapshots/mcp-registry-meta.txt`, with one line per tool of the registry in registry order that states its `kind`, its `previewBudget` or the absence of one, and its `hidden` mark. A test SHALL read the rendered text back and prove that it names exactly the tools of the registry in order and that every scope gives a tool the `kind` and `previewBudget` the text states.

#### Scenario: A tool changes its dispatch class

- **WHEN** the `kind` of a tool changes from read to write or back, and the snapshot is not regenerated
- **THEN** the test fails and names the metadata file and the line of that tool, and does not name the tools file, whose content is unchanged

#### Scenario: A preview budget changes

- **WHEN** the `previewBudget` of a tool is changed, added or removed and the snapshot is not regenerated
- **THEN** the test fails

#### Scenario: The registry is split into several files

- **WHEN** the tool definitions are moved into several registration files without an intended change
- **THEN** all four snapshot files are unchanged and the test passes

### Requirement: The two texts determine every profile's answer

A test SHALL rebuild the `tools/list` answer of every named profile from the rendered tools text and the rendered profiles text alone, and SHALL compare it, as serialised text, with the answer of a server object built for that profile on a temporary vault.

#### Scenario: A profile alters a definition

- **WHEN** a scope or a profile is changed so that it lists a tool with a description or schema different from the default server's
- **THEN** the test fails

#### Scenario: A profile lists a tool the default server hides

- **WHEN** a profile lists a tool that the default server does not list
- **THEN** the test fails

#### Scenario: The profiles renderer drops a block

- **WHEN** the renderer of the profiles text leaves out a profile or a listed tool
- **THEN** the test fails, also after the snapshot files are regenerated

### Requirement: The record is what the registered servers answer

A test SHALL compare the rendered tools text with the `tools/list` answer of a server built with no runtime option, and SHALL prove that this default server answers as the server of the profile `full` does, and that a server built with the scope `writer` and nothing else answers as the server of the profile `writer` does. These comparisons SHALL need no snapshot file.

#### Scenario: The server adds a field to its answer

- **WHEN** the server starts sending a further field for each tool and the renderer is not extended
- **THEN** the test fails although the snapshot files are unchanged

#### Scenario: The default of the server changes

- **WHEN** a server built with no runtime option no longer lists what the profile `full` lists
- **THEN** the test fails

#### Scenario: The tools renderer drops a schema

- **WHEN** the renderer of the tools text leaves out a description or a schema
- **THEN** the test fails, also after the snapshot files are regenerated

### Requirement: The resource lists are recorded

The repository SHALL hold `tests/contract/snapshots/mcp-resources.txt` with the answers of `resources/list` and `resources/templates/list`, and a test SHALL compare the rendered text with those two answers of the server of every named profile.

#### Scenario: The description of a resource changes

- **WHEN** the name or description of a resource or a resource template is edited and the snapshot is not regenerated
- **THEN** the test fails

#### Scenario: One profile answers other resources

- **WHEN** the server of one named profile answers a resource list that differs from the rendered text
- **THEN** the test fails for that profile

### Requirement: A difference fails the test and says what to do

A test in the suite SHALL compare the bytes of each snapshot file with the UTF-8 encoding of what the code renders and SHALL fail when they are not equal. For each file that is not the same the failure SHALL give exactly one diagnostic: that the file is missing; that its bytes are not valid UTF-8; or the number of the first differing line with the recorded and the rendered line. It SHALL name the file by its path with forward slashes, and the update command.

#### Scenario: A differing line

- **WHEN** the test fails because one line of a snapshot file differs
- **THEN** its message holds the path of the snapshot file, the line number, both versions of the line and the text `bun run scripts/mcp-surface.ts`

#### Scenario: A snapshot file is deleted

- **WHEN** one of the four files does not exist
- **THEN** the test fails and reports that file as missing, with no line number

#### Scenario: A file that differs only in its final line feed

- **WHEN** a snapshot file lacks its final line feed and is otherwise equal to what the code renders
- **THEN** the test fails and reports the position after the last line

#### Scenario: Bytes that are not text

- **WHEN** a snapshot file holds a byte sequence that is not valid UTF-8
- **THEN** the test fails and reports that, and does not treat the file as equal to any text

### Requirement: One command regenerates the record

`bun run scripts/mcp-surface.ts` SHALL rewrite the four snapshot files from the code and report which of them changed. With `--check` it SHALL write nothing and exit with code 1 when a file is not the same, through the same comparison the write form uses. The command SHALL construct no server and read no configuration, vault or user state. `CLAUDE.md` SHALL name the files and the command.

#### Scenario: A tool description changes

- **WHEN** the description of a tool is edited and the update script runs
- **THEN** the snapshot changes in the lines of that description only, and the test passes

#### Scenario: Nothing changed

- **WHEN** the update script runs on an unchanged tree
- **THEN** it rewrites no file and reports each as unchanged

### Requirement: The record cannot silently lose a value

The renderers SHALL refuse, with an error that names the tool or profile, what they cannot record without loss. In the wire projection of a tool (name, description, input and output schema, not its handler) that is a value JSON cannot state, a property present with no value, an array with holes or a structure that contains itself. Elsewhere it is two tools of one name, an unknown `kind`, a preview budget that is not a finite number above zero, or a name the line format cannot hold.

#### Scenario: A schema holds a function

- **WHEN** an input schema or an output schema holds a value that is not a string, a finite number, a boolean, null, an array or a plain object
- **THEN** rendering fails with an error that names the tool

#### Scenario: A schema contains itself

- **WHEN** an input schema or an output schema refers to itself
- **THEN** rendering fails with an error that names the tool, before anything is written

### Requirement: The check is cheap and the same on every platform

The test SHALL run in process, start no child process, and write only below temporary directories it removes. The snapshot files SHALL be text with line feeds on every platform. The check SHALL read and write only its own four files in `tests/contract/snapshots/`.

#### Scenario: The Windows shards

- **WHEN** the suite runs on Windows
- **THEN** the test compares the same bytes as on Linux, and a timing file changes only when the new test file takes more than five seconds there

#### Scenario: The other snapshot change merged first

- **WHEN** `tests/contract/snapshots/` already holds the files of the CLI surface snapshot
- **THEN** this check leaves them alone and passes
