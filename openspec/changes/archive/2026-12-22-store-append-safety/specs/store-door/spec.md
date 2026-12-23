# Spec Delta

## ADDED Requirements

### Requirement: A damaged saved clock is refused

Only a missing clock file SHALL count as no saved clock. A clock file that does not hold exactly one valid stamp SHALL be refused under the clock lock by every append. The refusal SHALL keep the bytes of the file, write no blob and no line, release the lock, and name the file and `o2b store clock restore`. A pass that writes files beside its records SHALL be refused before its first file.

#### Scenario: The clock file is damaged

- **WHEN** the clock file is empty, cut, of another shape or holds an invalid stamp, and a record is appended with a wall clock behind, equal to or ahead of the last record
- **THEN** the append is refused, and the store and the device-local state hold the bytes they held before

#### Scenario: A pass that writes pages

- **WHEN** a render of the view, a topic planning or a live dream pass starts over a damaged clock
- **THEN** it is refused before it writes a page or asks a model

#### Scenario: The clock file is missing

- **WHEN** no clock file exists for the device
- **THEN** the append is stamped by the wall clock and what the process has read

#### Scenario: The doctor looks at the clock

- **WHEN** the clock file of this device is damaged or cannot be read
- **THEN** the doctor reports an error that names the file and what to do

### Requirement: A read over a damaged clock is answered

A command, a tool or a hook that only reads SHALL answer over a damaged clock file as over a good one. Raising the clock from a read SHALL then save nothing and leave the bytes of the file. The process SHALL name the file and `o2b store clock restore` once on the error stream. A write that a read makes on the way SHALL wait: a status that finds a pending hand-over of the dream owner role SHALL leave it pending and say why.

#### Scenario: A read command

- **WHEN** a command that reads the store runs over a damaged clock file
- **THEN** it exits as with a good one, says once what is damaged, and the file keeps its bytes

#### Scenario: A hand-over is pending

- **WHEN** the owner's device is asked for the dream owner status while a request for the role waits and the clock is damaged
- **THEN** the status names the damaged clock as what holds the hand-over back, and the first look after the restore releases the role

### Requirement: No stamp is issued that no reader accepts

After the largest counter a stamp can hold, the send rule SHALL go to the next millisecond with counter 0. A stamp whose text would not read back, or whose month names no shard, SHALL be neither saved nor written; the append SHALL be refused before a blob or a line is written. A saved clock that holds such a stamp SHALL count as damaged.

#### Scenario: The largest counter

- **WHEN** the saved clock stands at the largest counter, ahead of the wall clock, and one or more records are appended
- **THEN** every new record reads back and orders after the ones before it

#### Scenario: The end of the calendar

- **WHEN** the next stamp would stand past year 9999
- **THEN** the append is refused, and the store and the saved clock keep their bytes

### Requirement: A lost clock is set again from the store

`o2b store clock restore` SHALL set the saved clock no lower than every record of this device on this machine, every other record the receive rule admits, and the wall clock. It SHALL keep a damaged file aside and leave a clock that reads as it is. While a shard cannot be read in full or holds a stamp this device cannot have issued, it SHALL name it and go on only with `--force`. It SHALL say what the records cannot tell, and when it sets the clock over a day ahead.

#### Scenario: The next record after a restore

- **WHEN** the clock is damaged, the wall clock stands behind the last record, and the command has run
- **THEN** the next record orders after every record of this device and the damaged bytes are in a file beside the clock

#### Scenario: A stamp from a broken clock

- **WHEN** a record of another device is stamped more than a day ahead of the wall clock
- **THEN** the restored clock does not take it over, and the answer names the shard, the number of such records and the reason

#### Scenario: A stamp this device cannot have issued

- **WHEN** a record of this device is stamped for another month than its shard is named by
- **THEN** the stamp does not count, and the command refuses and names the shard, the records and the month
- **AND** with `--force` it sets the clock without them

#### Scenario: A line past the largest counter

- **WHEN** an earlier release wrote a line whose only fault is a counter past the largest one
- **THEN** the command sets the clock past it without `--force`, names the line, and changes no line
- **AND** the next record reads back and orders after every record of this device

#### Scenario: A shard cannot be read

- **WHEN** a shard has a gap or cannot be opened
- **THEN** the command changes nothing, names the shard and exits 1
- **AND** with `--force` it sets the clock and names the shard as not counted

#### Scenario: The clock reads

- **WHEN** the saved clock is valid
- **THEN** the command changes nothing and exits 0

### Requirement: Errors of a caller leave a stream read

A stream read SHALL rethrow unchanged every value that a function supplied by the caller throws: the filter, the month test, the checkpoint, the listing observer and the collection hint. It SHALL name a shard as unreadable only for a failure of that shard. The rule SHALL hold for the engine, the older stream reader, the reader that continues from recorded positions and the reader of a dream window on both sides of its boundary.

#### Scenario: A filter throws

- **WHEN** the filter throws for a record of a healthy shard, the record's body having arrived or not
- **THEN** the read throws the same value and no result names the shard as unreadable

#### Scenario: A shard is damaged

- **WHEN** a shard has a gap and the caller's functions succeed
- **THEN** the read names the shard and returns the records it could read

#### Scenario: A record of an odd shape

- **WHEN** a verified log event holds an object as its type, or an application carries a stamp no date can hold
- **THEN** the read leaves the record out and returns the others

### Requirement: Creation without an identifier source is refused by name

`initStore` SHALL refuse a `newStoreId` that is not a function before any disk access, with an error that names it, also when a store id is given. It SHALL not call the source when a store id is given.

#### Scenario: The source is missing

- **WHEN** `initStore` is called without `newStoreId`, or with a value that is no function
- **THEN** it throws an error that names `newStoreId` and touches no file
