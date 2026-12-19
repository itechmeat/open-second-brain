// One row of the store migration model (`invariants.md`, `decisions.md`).
// `backupBeforeImportRow` declares the durable facts, the mechanism and the two
// predicates; `backupBeforeImportMachine` is the same bounded machine for every row.

module backupBeforeImportRow {
  import domain.* from "./domain"

  pure val SKIP_TEST_RESTORE = "skipTestRestore"

  pure val BACKUP_BEFORE_IMPORT: Spec = {
    initial: Set("two"),
    attemptChoices: Set("copyBackup", "verifyBackup", "importRecords"),
    deliveryChoices: Set("tamper"),
    crashChoices: Set("none"),
    resumeChoices: Set("none"),
  }

  type State = {
    surfaces: int,
    sources: str -> str,
    copies: str -> str,
    manifest: str -> str,
    backupTaken: bool,
    testRestored: bool,
    verified: bool,
    refused: bool,
    imported: bool,
    records: int,
  }

  pure def hashOf(content: str): str =
    if (content == "v1") "h1"
    else if (content == "v2") "h2"
    else if (content == "v3") "h3"
    else if (content == "tampered") "hx"
    else ""

  pure def manifestOf(contents: str -> str): str -> str =
    contents
      .set("s1", hashOf(contents.get("s1")))
      .set("s2", hashOf(contents.get("s2")))
      .set("s3", hashOf(contents.get("s3")))

  pure def copyMatches(s: State, key: str): bool =
    s.manifest.get(key) != "" and hashOf(s.copies.get(key)) == s.manifest.get(key)

  pure def matchingCount(s: State): int =
    (if (copyMatches(s, "s1")) 1 else 0)
    + (if (copyMatches(s, "s2")) 1 else 0)
    + (if (copyMatches(s, "s3")) 1 else 0)

  pure def backupBeforeImportInit(picked: str, rule: str): State =
    {
      surfaces: 3,
      sources: Map("s1" -> "v1", "s2" -> "v2", "s3" -> "v3"),
      copies: Map("s1" -> "", "s2" -> "", "s3" -> ""),
      manifest: Map("s1" -> "", "s2" -> "", "s3" -> ""),
      backupTaken: false, testRestored: false, verified: false, refused: false,
      imported: false, records: 0,
    }

  pure def backupBeforeImportEnabled(s: State, kind: str, choice: str, rule: str): bool =
    if (kind == "attempt")
      if (choice == "copyBackup") not(s.backupTaken)
      else if (choice == "verifyBackup") not(s.testRestored)
      else if (choice == "importRecords") s.testRestored and not(s.imported)
      else false
    else if (kind == "deliver")
      choice == "tamper" and s.backupTaken and not(s.testRestored)
    else false

  pure def backupBeforeImportStep(s: State, kind: str, choice: str, rule: str): State =
    if (kind == "deliver")
      // A synced surface changes the backup copy while its manifest keeps
      // the hash of the bytes that were copied.
      { ...s, copies: s.copies.set("s1", "tampered") }
    else if (kind == "attempt" and choice == "copyBackup") {
      // The copies and their manifest hashes are taken from the sources.
      val copied = s.sources
      {
        ...s, copies: copied, manifest: manifestOf(copied), backupTaken: true,
      }
    } else if (kind == "attempt" and choice == "verifyBackup") {
      // A direct verification takes the copy and manifest first; a test
      // restore then compares every restored copy hash with its manifest.
      val copied = if (s.backupTaken) s.copies else s.sources
      val hashes = if (s.backupTaken) s.manifest else manifestOf(s.sources)
      val passed =
        hashOf(copied.get("s1")) == hashes.get("s1")
        and hashOf(copied.get("s2")) == hashes.get("s2")
        and hashOf(copied.get("s3")) == hashes.get("s3")
      val ok = if (rule == SKIP_TEST_RESTORE) true else passed
      {
        ...s, copies: copied, manifest: hashes, backupTaken: true,
        testRestored: true, verified: ok, refused: not(ok),
      }
    } else if (kind == "attempt" and choice == "importRecords") {
      if (s.verified)
        { ...s, imported: true, records: 2, refused: false }
      else
        { ...s, imported: false, records: 0, refused: true }
    } else s

  /** No record is imported unless every backup's test restore matched its manifest. */
  pure def backupBeforeImportHolds(s: State): bool =
    s.imported implies
      (s.backupTaken and s.testRestored and matchingCount(s) == s.surfaces and s.verified)

  /** A verified, fully matching backup has been imported. */
  pure def backupBeforeImportReached(s: State): bool =
    s.backupTaken and s.testRestored and matchingCount(s) == s.surfaces
      and s.imported and s.records == 2
}

module backupBeforeImportMachine {
  import domain.* from "./domain"
  import backupBeforeImportRow.*

  const rule: str
  const guided: bool
  const INITIAL: str
  const SCHEDULE: List[Step]

  var state: State
  var idx: int
  var act: str
  var choice: str

  action init = {
    nondet picked = BACKUP_BEFORE_IMPORT.initial.filter(c => not(guided) or c == INITIAL).oneOf()
    all {
      state' = backupBeforeImportInit(picked, rule),
      idx' = 0,
      act' = "init",
      choice' = picked,
    }
  }

  action attempt = {
    nondet c = BACKUP_BEFORE_IMPORT.attemptChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "attempt",
      backupBeforeImportEnabled(state, "attempt", c, rule),
      state' = backupBeforeImportStep(state, "attempt", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "attempt",
      choice' = c,
    }
  }

  action deliver = {
    nondet c = BACKUP_BEFORE_IMPORT.deliveryChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "deliver",
      backupBeforeImportEnabled(state, "deliver", c, rule),
      state' = backupBeforeImportStep(state, "deliver", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "deliver",
      choice' = c,
    }
  }

  action crash = {
    nondet c = BACKUP_BEFORE_IMPORT.crashChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "crash",
      backupBeforeImportEnabled(state, "crash", c, rule),
      state' = backupBeforeImportStep(state, "crash", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "crash",
      choice' = c,
    }
  }

  action resume = {
    nondet c = BACKUP_BEFORE_IMPORT.resumeChoices.filter(c => not(guided) or c == SCHEDULE[idx].choice).oneOf()
    all {
      not(guided) or SCHEDULE[idx].act == "resume",
      backupBeforeImportEnabled(state, "resume", c, rule),
      state' = backupBeforeImportStep(state, "resume", c, rule),
      idx' = if (guided) idx + 1 else idx,
      act' = "resume",
      choice' = c,
    }
  }

  action idle = {
    all {
      not(guided) or (SCHEDULE.indices().contains(idx) and SCHEDULE[idx].act == "idle"),
      state' = state,
      idx' = if (guided) idx + 1 else idx,
      act' = "idle",
      choice' = "idle",
    }
  }

  action step = any { attempt, deliver, crash, resume, idle }
}

module backupBeforeImportModel {
  import domain.* from "./domain"
  import backupBeforeImportRow.*
  import backupBeforeImportMachine(rule = NO_RULE, guided = false, INITIAL = "", SCHEDULE = []).*
  val backupBeforeImport = backupBeforeImportHolds(state)
  val backupBeforeImportUnreached = not(backupBeforeImportReached(state))
}

module backupBeforeImportControl {
  import domain.* from "./domain"
  import backupBeforeImportRow.*
  import backupBeforeImportMachine(rule = SKIP_TEST_RESTORE, guided = false, INITIAL = "", SCHEDULE = []).*
  val backupBeforeImport = backupBeforeImportHolds(state)
}
